"use client";

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { plotPos, SEEDS, type Character, type GardenLayout, type PlantState } from "@/lib/garden";
import type { MapPlot } from "./GardenMap";

/**
 * Vườn lớp 3D, góc nhìn chéo (isometric), phong cách low-poly dựng bằng khối hình học (không dùng ảnh bên ngoài).
 * Ô lưới (x, y) ↔ tọa độ 3D (x + 0.5, 0, y + 0.5). Chỉ lo phần vẽ; logic (di chuyển, online, giọng nói) nằm ở GardenMap.
 */

type Pos = { x: number; y: number };
export type Garden3DProps = {
  className: string;
  layout: GardenLayout;
  plots: MapPlot[];
  pos: Record<string, Pos>;
  /** Nhân vật đang hiện (bạn online + em) */
  visibleIds: string[];
  meId: string | null;
  walking: boolean;
  nearbyId: string | null;
  /** Bạn đang nghe được (giọng nói) */
  linked: Record<string, number>;
  voiceOn: Set<string>;
  hearRadius: number | null;
  onTile: (x: number, y: number) => void;
  /** Đang hiển thị: false thì dừng vẽ (khi chuyển về 2D) */
  active?: boolean;
};

const C = {
  grass: "#86c66b",
  grassDark: "#6fae55",
  path: "#e7d3a8",
  soil: "#8b5a2b",
  soilDark: "#6b4423",
  wood: "#a0703f",
  woodDark: "#7a5230",
  stone: "#cfc8ba",
  stoneDark: "#a8a091",
  trunk: "#6b3f1d",
  water: "#5fa8f0",
};

const mix = (a: string, b: string, t: number) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
/** Màu lá theo độ héo: 1 héo vàng úa, 2 khô nâu */
const wiltColor = (c: string, wilt: number) => (wilt === 2 ? mix(c, "#8b6b3e", 0.8) : wilt === 1 ? mix(c, "#b5a642", 0.55) : c);

// Hạt giả ngẫu nhiên ổn định theo số
function rand(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------- Mặt đất, hàng rào, lối đi ----------------

function grassTexture() {
  const size = 256;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const g = cv.getContext("2d")!;
  g.fillStyle = C.grass;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const x = rand(i) * size;
    const y = rand(i + 99) * size;
    g.fillStyle = rand(i + 7) > 0.5 ? C.grassDark : "#9bd37f";
    g.globalAlpha = 0.35 + rand(i + 3) * 0.4;
    g.fillRect(x, y, 2, 5 + rand(i + 5) * 4);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const Ground = memo(function Ground({ w, h, onClick }: { w: number; h: number; onClick: (e: ThreeEvent<MouseEvent>) => void }) {
  const tex = useMemo(() => {
    const t = grassTexture();
    t.repeat.set(w / 4, h / 4);
    return t;
  }, [w, h]);
  return (
    <group>
      {/* Đế đất bên dưới cho có độ dày */}
      <mesh position={[w / 2, -0.26, h / 2]} receiveShadow>
        <boxGeometry args={[w + 0.6, 0.5, h + 0.6]} />
        <meshStandardMaterial color="#7a5230" />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[w / 2, 0, h / 2]} receiveShadow onClick={onClick}>
        <planeGeometry args={[w + 0.6, h + 0.6]} />
        <meshStandardMaterial map={tex} />
      </mesh>
      {/* Lối đi đầu vườn */}
      <mesh position={[w / 2, 0.012, 2.05]} receiveShadow onClick={onClick}>
        <boxGeometry args={[w - 2, 0.02, 0.9]} />
        <meshStandardMaterial color={C.path} />
      </mesh>
    </group>
  );
});

const Fence = memo(function Fence({ w, h }: { w: number; h: number }) {
  const posts: [number, number][] = [];
  for (let x = 0.5; x <= w - 0.5; x += 1) posts.push([x, 0.5], [x, h - 0.5]);
  for (let y = 1.5; y <= h - 1.5; y += 1) posts.push([0.5, y], [w - 0.5, y]);
  return (
    <group>
      {posts.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.22, z]} castShadow>
          <boxGeometry args={[0.12, 0.44, 0.12]} />
          <meshStandardMaterial color={C.wood} />
        </mesh>
      ))}
      {[
        [w / 2, 0.5, w - 1, 0],
        [w / 2, h - 0.5, w - 1, 0],
        [0.5, h / 2, h - 1, 1],
        [w - 0.5, h / 2, h - 1, 1],
      ].map(([x, z, len, vert], i) =>
        [0.16, 0.32].map((y) => (
          <mesh key={`${i}-${y}`} position={[x, y, z]} rotation-y={vert ? Math.PI / 2 : 0} castShadow>
            <boxGeometry args={[len, 0.05, 0.06]} />
            <meshStandardMaterial color={C.woodDark} />
          </mesh>
        )),
      )}
    </group>
  );
});

// ---------------- Cảnh vật: cây cổ thụ, ghế đá, ao, bụi hoa ----------------

const OldTree = memo(function OldTree({ x, y }: { x: number; y: number }) {
  const cx = x + 1;
  const cz = y + 0.5;
  const blobs: [number, number, number, number, string][] = [
    [0, 2.1, 0, 1.05, "#3a7d33"],
    [-0.7, 1.7, 0.2, 0.75, "#2f6b2a"],
    [0.7, 1.75, -0.1, 0.8, "#357a30"],
    [0.1, 2.75, -0.1, 0.7, "#4a9440"],
    [-0.2, 1.65, -0.6, 0.65, "#2f6b2a"],
    [0.3, 1.6, 0.65, 0.6, "#3e8636"],
  ];
  return (
    <group position={[cx, 0, cz]}>
      <mesh position={[0, 0.75, 0]} castShadow>
        <cylinderGeometry args={[0.22, 0.34, 1.5, 7]} />
        <meshStandardMaterial color={C.trunk} flatShading />
      </mesh>
      {[0, 2.1, 4.2].map((a, i) => (
        <mesh key={i} position={[Math.cos(a) * 0.32, 0.08, Math.sin(a) * 0.32]} rotation-y={-a} castShadow>
          <boxGeometry args={[0.45, 0.12, 0.14]} />
          <meshStandardMaterial color={C.trunk} />
        </mesh>
      ))}
      {blobs.map(([bx, by, bz, r, col], i) => (
        <mesh key={i} position={[bx, by, bz]} castShadow receiveShadow>
          <icosahedronGeometry args={[r, 0]} />
          <meshStandardMaterial color={col} flatShading />
        </mesh>
      ))}
    </group>
  );
});

const BenchZones = memo(function BenchZones({ layout }: { layout: GardenLayout }) {
  return (
    <group>
      {layout.benchZones.map((b, i) => (
        <group key={b.id}>
          <mesh position={[b.zone.x + b.zone.w / 2, 0.02, b.zone.y + b.zone.h / 2]} receiveShadow>
            <boxGeometry args={[b.zone.w - 0.1, 0.04, b.zone.h - 0.1]} />
            <meshStandardMaterial color={C.stone} />
          </mesh>
          {/* đường ron gạch */}
          {Array.from({ length: b.zone.w - 1 }, (_, k) => (
            <mesh key={k} position={[b.zone.x + 1 + k, 0.042, b.zone.y + b.zone.h / 2]}>
              <boxGeometry args={[0.02, 0.005, b.zone.h - 0.2]} />
              <meshStandardMaterial color={C.stoneDark} />
            </mesh>
          ))}
          {b.benches.map((s, j) => (
            <group key={j} position={[s.x + s.w / 2, 0, s.y + 0.5]}>
              <mesh position={[0, 0.32, 0]} castShadow receiveShadow>
                <boxGeometry args={[s.w - 0.4, 0.1, 0.45]} />
                <meshStandardMaterial color="#b8b3a8" flatShading />
              </mesh>
              {[-1, 1].map((k) => (
                <mesh key={k} position={[k * (s.w / 2 - 0.45), 0.15, 0]} castShadow>
                  <boxGeometry args={[0.18, 0.3, 0.35]} />
                  <meshStandardMaterial color="#8a857a" />
                </mesh>
              ))}
            </group>
          ))}
          <Html position={[b.zone.x + b.zone.w / 2, 0.06, b.zone.y + b.zone.h / 2]} center zIndexRange={[10, 0]}>
            <div className="pointer-events-none whitespace-nowrap text-[10px] font-medium text-stone-500">Ghế đá {i + 1}</div>
          </Html>
        </group>
      ))}
    </group>
  );
});

function Pond({ r }: { r: GardenLayout["pond"] }) {
  const water = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (water.current) water.current.position.y = 0.03 + Math.sin(clock.elapsedTime * 1.5) * 0.008;
  });
  const cx = r.x + r.w / 2;
  const cz = r.y + r.h / 2;
  const stones = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    return [cx + Math.cos(a) * (r.w / 2 + 0.05), cz + Math.sin(a) * (r.h / 2 + 0.05), 0.1 + rand(i) * 0.08] as const;
  });
  return (
    <group>
      <mesh ref={water} position={[cx, 0.03, cz]} scale={[r.w / 2, 1, r.h / 2]} receiveShadow>
        <cylinderGeometry args={[1, 1, 0.04, 32]} />
        <meshStandardMaterial color={C.water} roughness={0.15} metalness={0.1} transparent opacity={0.9} />
      </mesh>
      {stones.map(([x, z, s], i) => (
        <mesh key={i} position={[x, 0.05, z]} castShadow>
          <dodecahedronGeometry args={[s, 0]} />
          <meshStandardMaterial color={i % 2 ? "#9ca3af" : "#b6b0a4"} flatShading />
        </mesh>
      ))}
      {/* lá sen */}
      {[0.3, -0.5].map((dx, i) => (
        <mesh key={i} position={[cx + dx, 0.06, cz + (i ? 0.2 : -0.25)]} rotation-x={-Math.PI / 2}>
          <circleGeometry args={[0.18, 10]} />
          <meshStandardMaterial color="#3f9a4a" side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

/** Bụi cây, hoa trang trí rải ở chỗ trống (cố định theo bản đồ) */
const Decor = memo(function Decor({ layout, plotCount }: { layout: GardenLayout; plotCount: number }) {
  const items = useMemo(() => {
    const busy = new Set(layout.blocked);
    for (let i = 0; i < plotCount; i++) {
      const p = plotPos(i);
      busy.add(`${p.x},${p.y + 1}`);
      busy.add(`${p.x},${p.y - 1}`);
    }
    for (const b of layout.benchZones) for (let x = b.zone.x; x < b.zone.x + b.zone.w; x++) for (let y = b.zone.y; y < b.zone.y + b.zone.h; y++) busy.add(`${x},${y}`);
    const out: { x: number; z: number; kind: number; seed: number }[] = [];
    // dọc hàng rào
    for (let x = 1; x < layout.w - 1; x++) {
      for (const y of [1, layout.h - 2]) {
        if (busy.has(`${x},${y}`) || rand(x * 31 + y) < 0.55) continue;
        out.push({ x: x + 0.5, z: y + 0.5 + (y === 1 ? -0.25 : 0.25), kind: rand(x + y * 7) > 0.5 ? 0 : 1, seed: x * 13 + y });
      }
    }
    return out;
  }, [layout, plotCount]);
  const flowerColors = ["#f472b6", "#fbbf24", "#a78bfa", "#f87171", "#ffffff"];
  return (
    <group>
      {items.map((it, i) =>
        it.kind === 0 ? (
          <mesh key={i} position={[it.x, 0.18, it.z]} scale={0.8 + rand(it.seed) * 0.4} castShadow>
            <icosahedronGeometry args={[0.24, 0]} />
            <meshStandardMaterial color={rand(it.seed + 1) > 0.5 ? "#4d9a3f" : "#5aa84a"} flatShading />
          </mesh>
        ) : (
          <group key={i} position={[it.x, 0, it.z]}>
            {[0, 1, 2].map((k) => (
              <mesh key={k} position={[(rand(it.seed + k) - 0.5) * 0.4, 0.09, (rand(it.seed + k + 9) - 0.5) * 0.3]}>
                <sphereGeometry args={[0.06, 6, 5]} />
                <meshStandardMaterial color={flowerColors[Math.floor(rand(it.seed + k * 3) * flowerColors.length)]} />
              </mesh>
            ))}
          </group>
        ),
      )}
    </group>
  );
});

// ---------------- Cây của học sinh ----------------

function Leaf({ y, angle, size, color, droop }: { y: number; angle: number; size: number; color: string; droop: number }) {
  return (
    <mesh position={[Math.cos(angle) * size * 0.55, y, Math.sin(angle) * size * 0.55]} rotation={[0, -angle, 0.5 + droop]} scale={[size, size * 0.16, size * 0.45]} castShadow>
      <sphereGeometry args={[0.5, 6, 4]} />
      <meshStandardMaterial color={color} flatShading />
    </mesh>
  );
}

const Plant3D = memo(function Plant3D({ seed, state }: { seed: string; state: PlantState }) {
  const def = SEEDS[seed];
  if (!def) return null;
  const leaf = wiltColor(def.leaf, state.wilt);
  const droop = state.wilt ? 0.6 : 0;
  if (state.phase === "seed") {
    return (
      <group>
        <mesh position={[0, 0.16, 0]} scale={[1, 0.45, 1]} castShadow>
          <sphereGeometry args={[0.16, 8, 6]} />
          <meshStandardMaterial color={C.soilDark} flatShading />
        </mesh>
        <mesh position={[0.03, 0.23, 0]}>
          <sphereGeometry args={[0.045, 6, 5]} />
          <meshStandardMaterial color="#d6b36a" />
        </mesh>
      </group>
    );
  }
  const leaves = Math.min(state.leaves, 14);
  if (def.kind === "tree") {
    // Cây thân gỗ: từ mầm → cây non → cây lớn có trái
    const size = state.phase === "sprout" ? 0.25 : Math.min(1, 0.35 + leaves * 0.06);
    const trunkH = 0.25 + size * 0.75;
    const canopyR = 0.12 + size * 0.36;
    const fruits = Math.min(state.fruits, 12);
    return (
      <group rotation-z={droop * 0.25}>
        <mesh position={[0, 0.12 + trunkH / 2, 0]} castShadow>
          <cylinderGeometry args={[0.03 + size * 0.03, 0.05 + size * 0.04, trunkH, 6]} />
          <meshStandardMaterial color={state.wilt === 2 ? "#7a5a3a" : C.trunk} flatShading />
        </mesh>
        {state.phase === "sprout" ? (
          <>
            <Leaf y={0.12 + trunkH} angle={0.3} size={0.16} color={leaf} droop={droop} />
            <Leaf y={0.12 + trunkH} angle={Math.PI + 0.3} size={0.16} color={leaf} droop={droop} />
          </>
        ) : (
          <>
            <mesh position={[0, 0.12 + trunkH + canopyR * 0.6, 0]} castShadow>
              <icosahedronGeometry args={[canopyR, 0]} />
              <meshStandardMaterial color={leaf} flatShading />
            </mesh>
            <mesh position={[canopyR * 0.5, 0.12 + trunkH + canopyR * 0.3, canopyR * 0.2]} castShadow>
              <icosahedronGeometry args={[canopyR * 0.7, 0]} />
              <meshStandardMaterial color={mix(leaf, "#ffffff", 0.08)} flatShading />
            </mesh>
            {Array.from({ length: fruits }, (_, i) => {
              const a = i * 2.4;
              const yy = 0.12 + trunkH + canopyR * (0.2 + (i % 3) * 0.35);
              return (
                <mesh key={i} position={[Math.cos(a) * canopyR * 0.95, yy, Math.sin(a) * canopyR * 0.95]} castShadow>
                  <sphereGeometry args={[0.055, 8, 6]} />
                  <meshStandardMaterial color={def.fruit} roughness={0.4} />
                </mesh>
              );
            })}
          </>
        )}
      </group>
    );
  }
  // Cây hoa: thân mảnh, lá xoắn quanh thân, ra hoa khi trưởng thành
  const h = state.phase === "sprout" ? 0.18 : Math.min(0.85, 0.25 + leaves * 0.05);
  const blooms = state.phase === "mature" ? Math.min(1 + Math.floor(state.fruits / 2), 4) : 0;
  return (
    <group rotation-z={droop * 0.35}>
      <mesh position={[0, 0.12 + h / 2, 0]} castShadow>
        <cylinderGeometry args={[0.018, 0.025, h, 5]} />
        <meshStandardMaterial color={mix(leaf, "#3f6212", 0.3)} />
      </mesh>
      {Array.from({ length: state.phase === "sprout" ? 2 : Math.min(leaves, 10) }, (_, i) => (
        <Leaf key={i} y={0.14 + (h * (i + 1)) / (Math.min(leaves, 10) + 1.5)} angle={i * 2.3} size={0.12 + Math.min(i, 4) * 0.012} color={leaf} droop={droop} />
      ))}
      {Array.from({ length: blooms }, (_, i) => {
        const bx = i === 0 ? 0 : Math.cos(i * 2.1) * 0.16;
        const bz = i === 0 ? 0 : Math.sin(i * 2.1) * 0.16;
        const by = 0.12 + h + (i === 0 ? 0.04 : -0.08);
        const s = i === 0 ? 1 : 0.7;
        if (seed === "sunflower")
          return (
            <group key={i} position={[bx, by, bz]} rotation-x={-0.5} scale={s}>
              {Array.from({ length: 10 }, (_, k) => (
                <group key={k} rotation-y={(k / 10) * Math.PI * 2}>
                  <mesh position={[0.1, 0, 0]} rotation-z={-0.1} scale={[1, 0.25, 0.45]}>
                    <sphereGeometry args={[0.07, 6, 4]} />
                    <meshStandardMaterial color={def.bloom} />
                  </mesh>
                </group>
              ))}
              <mesh scale={[1, 0.4, 1]}>
                <sphereGeometry args={[0.07, 8, 6]} />
                <meshStandardMaterial color={def.center} />
              </mesh>
            </group>
          );
        if (seed === "lotus")
          return (
            <group key={i} position={[bx, by, bz]} scale={s}>
              {Array.from({ length: 8 }, (_, k) => (
                <mesh key={k} rotation={[0.5, (k / 8) * Math.PI * 2, 0]} position={[Math.cos((k / 8) * Math.PI * 2) * 0.05, 0.04, Math.sin((k / 8) * Math.PI * 2) * 0.05]}>
                  <coneGeometry args={[0.05, 0.16, 5]} />
                  <meshStandardMaterial color={def.bloom} flatShading />
                </mesh>
              ))}
              <mesh position={[0, 0.06, 0]}>
                <cylinderGeometry args={[0.04, 0.03, 0.04, 8]} />
                <meshStandardMaterial color={def.center} />
              </mesh>
            </group>
          );
        // hoa hồng: nụ nhiều lớp
        return (
          <group key={i} position={[bx, by, bz]} scale={s}>
            <mesh>
              <dodecahedronGeometry args={[0.085, 0]} />
              <meshStandardMaterial color={def.bloom} flatShading />
            </mesh>
            <mesh position={[0, 0.03, 0]}>
              <dodecahedronGeometry args={[0.05, 0]} />
              <meshStandardMaterial color={def.center} flatShading />
            </mesh>
          </group>
        );
      })}
    </group>
  );
});

const Plot = memo(function Plot({ p, mine, near }: { p: MapPlot; mine: boolean; near: boolean }) {
  const pp = plotPos(p.plot);
  const ring = mine ? "#f59e0b" : near ? "#ffffff" : null;
  return (
    <group position={[pp.x + 0.5, 0, pp.y + 0.5]}>
      {ring && (
        <mesh position={[0, 0.03, 0]}>
          <boxGeometry args={[1.0, 0.05, 1.0]} />
          <meshStandardMaterial color={ring} emissive={ring} emissiveIntensity={0.25} />
        </mesh>
      )}
      <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.88, 0.12, 0.88]} />
        <meshStandardMaterial color={C.soil} flatShading />
      </mesh>
      {/* luống đất có rãnh */}
      {[-0.22, 0, 0.22].map((dz) => (
        <mesh key={dz} position={[0, 0.125, dz]}>
          <boxGeometry args={[0.8, 0.012, 0.05]} />
          <meshStandardMaterial color={C.soilDark} />
        </mesh>
      ))}
      {p.seed ? (
        <group scale={1.45}>
          <Plant3D seed={p.seed} state={p.state} />
        </group>
      ) : null}
      <Html position={[0, 0.02, 0.62]} center zIndexRange={[20, 0]}>
        <div
          className={`pointer-events-none whitespace-nowrap rounded px-1 text-[9px] font-semibold leading-tight text-amber-50 ${mine ? "bg-amber-600" : "bg-[#5b3b20]/85"}`}
        >
          {p.name.trim().split(/\s+/).at(-1)}
          {!p.seed && <span className="font-normal opacity-80"> · chưa gieo</span>}
        </div>
      </Html>
    </group>
  );
});

// ---------------- Nhân vật ----------------

function Hair({ c }: { c: Character }) {
  const m = <meshStandardMaterial color={c.hairColor} flatShading />;
  return (
    <group position={[0, 0.78, 0]}>
      {c.hair === "xu" ? (
        [
          [0, 0.07, 0],
          [0.07, 0.04, 0.03],
          [-0.07, 0.04, 0.03],
          [0, 0.04, -0.07],
          [0.05, 0.05, -0.05],
          [-0.05, 0.05, -0.05],
        ].map((p, i) => (
          <mesh key={i} position={p as [number, number, number]}>
            <icosahedronGeometry args={[0.07, 0]} />
            {m}
          </mesh>
        ))
      ) : (
        <mesh position={[0, 0.02, -0.01]} scale={[1.08, 0.75, 1.08]}>
          <sphereGeometry args={[0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 1.7]} />
          {m}
        </mesh>
      )}
      {c.hair === "dai" && (
        <mesh position={[0, -0.12, -0.08]}>
          <boxGeometry args={[0.24, 0.22, 0.06]} />
          {m}
        </mesh>
      )}
      {c.hair === "buoc" && (
        <mesh position={[0, -0.04, -0.15]} rotation-x={0.6}>
          <capsuleGeometry args={[0.04, 0.12, 3, 6]} />
          {m}
        </mesh>
      )}
      {c.hair === "bui" && (
        <mesh position={[0, 0.12, -0.04]}>
          <sphereGeometry args={[0.065, 8, 6]} />
          {m}
        </mesh>
      )}
    </group>
  );
}

function Accessory({ c }: { c: Character }) {
  if (c.acc === "kinh")
    return (
      <group position={[0, 0.72, 0.115]}>
        {[-0.045, 0.045].map((x) => (
          <mesh key={x} position={[x, 0, 0]}>
            <torusGeometry args={[0.028, 0.007, 6, 12]} />
            <meshStandardMaterial color="#111827" />
          </mesh>
        ))}
      </group>
    );
  if (c.acc === "mu")
    return (
      <group position={[0, 0.85, 0]}>
        <mesh>
          <sphereGeometry args={[0.135, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#dc2626" flatShading />
        </mesh>
        <mesh position={[0, 0.005, 0.12]}>
          <boxGeometry args={[0.18, 0.015, 0.12]} />
          <meshStandardMaterial color="#b91c1c" />
        </mesh>
      </group>
    );
  if (c.acc === "no")
    return (
      <group position={[0.09, 0.88, 0]}>
        {[-1, 1].map((k) => (
          <mesh key={k} position={[0, 0, k * 0.04]} rotation-x={(k * Math.PI) / 2}>
            <coneGeometry args={[0.035, 0.07, 4]} />
            <meshStandardMaterial color="#ec4899" />
          </mesh>
        ))}
      </group>
    );
  return null;
}

/** Nhân vật low-poly: di chuyển mượt tới ô đích, quay mặt theo hướng đi, vung tay chân khi bước */
const Person3D = memo(function Person3D({
  c,
  target,
  label,
  isMe,
  talking,
  voice,
}: {
  c: Character;
  target: Pos;
  label: string;
  isMe: boolean;
  talking: boolean;
  voice: boolean;
}) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const legs = useRef<THREE.Mesh[]>([]);
  const arms = useRef<THREE.Mesh[]>([]);
  const first = useRef(true);
  useFrame(({ clock }, dt) => {
    const g = root.current;
    if (!g) return;
    const tx = target.x + 0.5;
    const tz = target.y + 0.5;
    if (first.current) {
      g.position.set(tx, 0, tz);
      first.current = false;
    }
    const dx = tx - g.position.x;
    const dz = tz - g.position.z;
    const dist = Math.hypot(dx, dz);
    const speed = isMe ? 7 : 3.5;
    if (dist > 0.01) {
      const step = Math.min(dist, speed * dt);
      g.position.x += (dx / dist) * step;
      g.position.z += (dz / dist) * step;
      const want = Math.atan2(dx, dz);
      let diff = want - g.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      g.rotation.y += diff * Math.min(1, dt * 12);
    }
    const moving = dist > 0.02;
    const t = clock.elapsedTime * 12;
    const swing = moving ? Math.sin(t) * 0.6 : 0;
    legs.current.forEach((l, i) => l && (l.rotation.x = i ? swing : -swing));
    arms.current.forEach((a, i) => a && (a.rotation.x = i ? -swing : swing));
    if (body.current) body.current.position.y = moving ? Math.abs(Math.sin(t)) * 0.035 : Math.sin(clock.elapsedTime * 2) * 0.006;
  });
  return (
    <group ref={root}>
      {talking && (
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 0]}>
          <ringGeometry args={[0.32, 0.4, 24]} />
          <meshBasicMaterial color="#34d399" transparent opacity={0.85} />
        </mesh>
      )}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.011, 0]}>
        <circleGeometry args={[0.2, 16]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.18} />
      </mesh>
      <group ref={body} scale={1.3}>
        {[-0.06, 0.06].map((x, i) => (
          <mesh key={x} ref={(m) => void (legs.current[i] = m!)} position={[x, 0.2, 0]} castShadow>
            <boxGeometry args={[0.08, 0.26, 0.09]} />
            <meshStandardMaterial color={c.pants} />
          </mesh>
        ))}
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[0.26, 0.28, 0.16]} />
          <meshStandardMaterial color={c.shirt} flatShading />
        </mesh>
        {[-0.17, 0.17].map((x, i) => (
          <mesh key={x} ref={(m) => void (arms.current[i] = m!)} position={[x, 0.47, 0]} castShadow>
            <boxGeometry args={[0.07, 0.24, 0.08]} />
            <meshStandardMaterial color={c.shirt} />
          </mesh>
        ))}
        <mesh position={[0, 0.74, 0]} castShadow>
          <sphereGeometry args={[0.13, 12, 10]} />
          <meshStandardMaterial color={c.skin} />
        </mesh>
        {[-0.045, 0.045].map((x) => (
          <mesh key={x} position={[x, 0.75, 0.118]}>
            <sphereGeometry args={[0.017, 6, 5]} />
            <meshBasicMaterial color="#1f2937" />
          </mesh>
        ))}
        <mesh position={[0, 0.7, 0.123]} scale={[1, 0.5, 0.5]}>
          <sphereGeometry args={[0.022, 6, 4]} />
          <meshBasicMaterial color="#e11d48" />
        </mesh>
        <Hair c={c} />
        <Accessory c={c} />
      </group>
      <Html position={[0, 1.42, 0]} center zIndexRange={[40, 20]}>
        <div
          className={`pointer-events-none whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] leading-tight text-white shadow ${isMe ? "bg-teal-700 font-bold" : "bg-black/60 font-medium"}`}
        >
          {label}
          {voice ? (talking ? " 🔊" : " 🎧") : ""}
        </div>
      </Html>
    </group>
  );
});

// ---------------- Camera góc chéo ----------------

const ISO = new THREE.Vector3(14, 16, 14);

function CameraRig({
  follow,
  center,
  zoom,
  overview,
  pan,
  dragged,
}: {
  follow: React.RefObject<Pos | null>;
  center: THREE.Vector3;
  zoom: number;
  overview: boolean;
  /** Độ lệch khi kéo bản đồ (chế độ toàn cảnh / giáo viên) */
  pan: React.RefObject<THREE.Vector3>;
  /** Vừa kéo bản đồ: bỏ qua cú bấm ngay sau đó */
  dragged: React.RefObject<boolean>;
}) {
  const { camera, size, gl } = useThree();
  const look = useRef(center.clone());
  const following = !overview && !!follow.current;
  // Kéo để di chuyển bản đồ (khi không đi theo nhân vật)
  useEffect(() => {
    const el = gl.domElement;
    let start: { x: number; y: number } | null = null;
    let moved = 0;
    const right = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const down = (e: PointerEvent) => {
      start = { x: e.clientX, y: e.clientY };
      moved = 0;
      dragged.current = false;
    };
    const move = (e: PointerEvent) => {
      if (!start || following) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = { x: e.clientX, y: e.clientY };
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 6) return;
      dragged.current = true;
      const cam = camera as THREE.OrthographicCamera;
      right.set(1, 0, 0).applyQuaternion(cam.quaternion).setY(0).normalize();
      fwd.set(0, 0, -1).applyQuaternion(cam.quaternion).setY(0).normalize();
      // Màn hình nhìn chéo: 1px theo chiều dọc ứng với quãng dài hơn trên mặt đất
      const k = 1 / cam.zoom;
      pan.current.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k * 1.6);
    };
    const up = () => {
      start = null;
    };
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [gl, camera, following, pan, dragged]);
  useFrame((_, dt) => {
    const f = follow.current;
    const want = overview || !f ? center.clone().add(pan.current) : new THREE.Vector3(f.x + 0.5, 0, f.y + 0.5);
    look.current.lerp(want, Math.min(1, dt * 4));
    camera.position.copy(look.current).add(ISO);
    camera.lookAt(look.current);
    const cam = camera as THREE.OrthographicCamera;
    const z = zoom * (size.width / 900);
    if (Math.abs(cam.zoom - z) > 0.01) {
      cam.zoom += (z - cam.zoom) * Math.min(1, dt * 6);
      cam.updateProjectionMatrix();
    }
  });
  return null;
}

// ---------------- Cảnh tổng ----------------

export default function Garden3D(props: Garden3DProps) {
  const { layout, plots, pos, visibleIds, meId, nearbyId, linked, voiceOn, hearRadius, onTile, className, active = true } = props;
  const [zoomLevel, setZoomLevel] = useState(meId ? 2.4 : 1);
  const [overview, setOverview] = useState(!meId);
  const follow = useRef<Pos | null>(null);
  const pan = useRef(new THREE.Vector3());
  const dragged = useRef(false);
  follow.current = meId ? (pos[meId] ?? null) : null;
  const center = useMemo(() => new THREE.Vector3(layout.w / 2, 0, layout.h / 2), [layout]);
  // Toàn cảnh: zoom vừa khung; theo nhân vật: gần hơn
  const baseZoom = 900 / (Math.max(layout.w, layout.h) * 1.15);
  const zoom = overview && meId ? baseZoom : baseZoom * zoomLevel;

  const byId = useMemo(() => new Map(plots.map((p) => [p.id, p])), [plots]);
  const clickTile = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (dragged.current) return;
    onTile(Math.floor(e.point.x), Math.floor(e.point.z));
  };

  return (
    <div className="relative h-[62vh] min-h-[420px] w-full touch-none select-none overflow-hidden bg-gradient-to-b from-sky-200 to-sky-100" data-testid="garden-3d">
      <Canvas
        orthographic
        shadows
        frameloop={active ? "always" : "never"}
        dpr={[1, 2]}
        camera={{ position: [center.x + ISO.x, ISO.y, center.z + ISO.z], zoom: baseZoom, near: 0.1, far: 200 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
        }}
      >
        <hemisphereLight args={["#e0f2fe", "#4d7c0f", 0.9]} />
        <directionalLight
          position={[center.x + 12, 22, center.z + 6]}
          intensity={1.6}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-layout.w}
          shadow-camera-right={layout.w}
          shadow-camera-top={layout.h}
          shadow-camera-bottom={-layout.h}
          shadow-camera-near={1}
          shadow-camera-far={80}
          shadow-bias={-0.0005}
          target-position={[center.x, 0, center.z]}
        />
        <CameraRig follow={follow} center={center} zoom={zoom} overview={overview || !meId} pan={pan} dragged={dragged} />
        <group onClick={clickTile}>
          <Ground w={layout.w} h={layout.h} onClick={clickTile} />
          <Fence w={layout.w} h={layout.h} />
          <BenchZones layout={layout} />
          <Pond r={layout.pond} />
          <Decor layout={layout} plotCount={plots.length} />
          {layout.oldTrees.map((t, i) => (
            <OldTree key={i} x={t.x} y={t.y} />
          ))}
          {plots.map((p) => (
            <Plot key={p.id} p={p} mine={p.id === meId} near={p.id === nearbyId} />
          ))}
        </group>
        {meId && hearRadius && pos[meId] && (
          <mesh rotation-x={-Math.PI / 2} position={[pos[meId].x + 0.5, 0.025, pos[meId].y + 0.5]}>
            <ringGeometry args={[hearRadius - 0.04, hearRadius, 64]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.55} />
          </mesh>
        )}
        {visibleIds.map((id) => {
          const p = byId.get(id);
          const at = pos[id];
          if (!p || !at) return null;
          return (
            <Person3D
              key={id}
              c={p.character}
              target={at}
              label={p.name.trim().split(/\s+/).slice(-2).join(" ")}
              isMe={id === meId}
              talking={id in linked}
              voice={voiceOn.has(id) || (id === meId && hearRadius != null)}
            />
          );
        })}
        <Html position={[3.6, 0.05, 1.05]} center zIndexRange={[10, 0]}>
          <div className="pointer-events-none whitespace-nowrap rounded-md bg-[#7c4a1e] px-3 py-1 text-sm font-bold text-amber-100 shadow">
            Vườn lớp {className}
          </div>
        </Html>
      </Canvas>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button
          type="button"
          className="btn-secondary btn-sm bg-white/90"
          aria-label="Phóng to"
          onClick={() => {
            if (meId) setOverview(false);
            setZoomLevel((z) => Math.min(3, z * 1.25));
          }}
        >
          ＋
        </button>
        <button type="button" className="btn-secondary btn-sm bg-white/90" aria-label="Thu nhỏ" onClick={() => setZoomLevel((z) => Math.max(1, z / 1.25))} disabled={!!meId && overview}>
          －
        </button>
        {meId ? (
          <button
            type="button"
            className="btn-secondary btn-sm bg-white/90 text-[11px]"
            onClick={() => {
              pan.current.set(0, 0, 0);
              setOverview((o) => !o);
            }}
          >
            {overview ? "Theo em" : "Toàn cảnh"}
          </button>
        ) : (
          <button
            type="button"
            className="btn-secondary btn-sm bg-white/90 text-[11px]"
            onClick={() => {
              pan.current.set(0, 0, 0);
              setZoomLevel(1);
            }}
          >
            Về giữa
          </button>
        )}
      </div>
    </div>
  );
}
