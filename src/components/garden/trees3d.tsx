"use client";

import { useFrame } from "@react-three/fiber";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Cây 3D chân thật hơn cho vườn lớp: tán lá gồm nhiều khối lá gồ ghề (đổ bóng, tối ở dưới, sáng ở trên)
 * phủ thêm hàng trăm phiến lá có hình lá thật; thân có vân vỏ cây; quả có hình dạng theo loài; tán đung đưa nhẹ.
 * Mọi hình đều dựng bằng code (không tải ảnh ngoài), hình học và vân dùng chung để nhẹ máy.
 */

export function rand(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export const mix = (a: string, b: string, t: number) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
/** Màu theo độ héo: 1 héo vàng úa, 2 khô nâu */
export const wiltColor = (c: string, wilt: number) => (wilt === 2 ? mix(c, "#8b6b3e", 0.8) : wilt === 1 ? mix(c, "#b5a642", 0.55) : c);

const isBrowser = typeof document !== "undefined";

function canvas(w: number, h: number) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext("2d")!] as const;
}

// ---------------- Vân, hình dùng chung ----------------

let _leafTex: THREE.Texture | null = null;
/** Phiến lá: hình lá có gân giữa, gân phụ, sáng ở giữa tối ở mép (màu trắng xám để tô theo màu lá) */
export function leafTexture() {
  if (_leafTex || !isBrowser) return _leafTex!;
  const [cv, g] = canvas(64, 128);
  const W = 64;
  const H = 128;
  g.beginPath();
  g.moveTo(W / 2, H - 4);
  g.bezierCurveTo(W * 0.02, H * 0.72, W * 0.1, H * 0.22, W / 2, 3);
  g.bezierCurveTo(W * 0.9, H * 0.22, W * 0.98, H * 0.72, W / 2, H - 4);
  g.closePath();
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, "#9a9a9a");
  grd.addColorStop(0.45, "#f2f2f2");
  grd.addColorStop(0.55, "#ffffff");
  grd.addColorStop(1, "#8c8c8c");
  g.fillStyle = grd;
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = "rgba(255,255,220,0.75)";
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(W / 2, H - 4);
  g.lineTo(W / 2, 6);
  g.stroke();
  g.strokeStyle = "rgba(60,60,60,0.35)";
  g.lineWidth = 1.2;
  for (let i = 0; i < 7; i++) {
    const y = H - 18 - i * 15;
    g.beginPath();
    g.moveTo(W / 2, y);
    g.quadraticCurveTo(W * 0.3, y - 6, W * 0.08, y - 16);
    g.moveTo(W / 2, y);
    g.quadraticCurveTo(W * 0.7, y - 6, W * 0.92, y - 16);
    g.stroke();
  }
  g.restore();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _leafTex = t;
  return t;
}

let _barkTex: THREE.Texture | null = null;
/** Vỏ cây: các vệt dọc lượn sóng, nứt sẫm màu */
export function barkTexture() {
  if (_barkTex || !isBrowser) return _barkTex!;
  const [cv, g] = canvas(128, 256);
  g.fillStyle = "#8a5a33";
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 70; i++) {
    const x0 = rand(i) * 128;
    const w = 1 + rand(i + 3) * 3.5;
    g.strokeStyle = rand(i + 5) > 0.45 ? `rgba(40,22,10,${0.35 + rand(i + 9) * 0.4})` : `rgba(190,140,95,${0.25 + rand(i + 11) * 0.3})`;
    g.lineWidth = w;
    g.beginPath();
    for (let y = 0; y <= 256; y += 16) {
      const x = x0 + Math.sin(y * 0.05 + i) * 3 + (rand(i * 7 + y) - 0.5) * 2;
      if (y === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  // vết nứt ngang ngắn
  for (let i = 0; i < 40; i++) {
    g.fillStyle = "rgba(35,18,8,0.45)";
    g.fillRect(rand(i + 200) * 128, rand(i + 300) * 256, 3 + rand(i + 400) * 6, 1.5);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _barkTex = t;
  return t;
}

let _peelTex: THREE.Texture | null = null;
/** Vỏ cam sần: dùng làm bumpMap */
function peelTexture() {
  if (_peelTex || !isBrowser) return _peelTex!;
  const [cv, g] = canvas(64, 64);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = rand(i) > 0.5 ? "#606060" : "#a0a0a0";
    g.beginPath();
    g.arc(rand(i + 1) * 64, rand(i + 2) * 64, 0.8 + rand(i + 3) * 1.2, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  _peelTex = t;
  return t;
}

const clumpCache = new Map<number, THREE.BufferGeometry>();
/** Khối lá gồ ghề, đáy hơi phẳng; màu đỉnh (vertex color) tối ở dưới, sáng ở trên để có chiều sâu */
export function clumpGeometry(variant: number) {
  const v = variant % 5;
  const hit = clumpCache.get(v);
  if (hit) return hit;
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 2);
  geo.deleteAttribute("normal");
  geo.deleteAttribute("uv");
  geo = mergeVertices(geo);
  const p = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const o = v * 17.3 + 1;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n =
      Math.sin(x * 3.1 + o) * Math.cos(y * 2.7 - o * 0.7) * 0.5 +
      Math.sin(z * 3.7 + y * 1.9 + o * 1.3) * 0.35 +
      Math.sin((x + z) * 7.3 + y * 5.1 + o) * 0.15;
    const r = 1 + n * 0.17;
    p.setXYZ(i, x * r, y * r * (y < 0 ? 0.8 : 1), z * r);
    const shade = Math.max(0.45, 0.58 + 0.42 * ((y + 1) / 2) + n * 0.18);
    col[i * 3] = shade * 0.94;
    col[i * 3 + 1] = shade;
    col[i * 3 + 2] = shade * 0.86;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  clumpCache.set(v, geo);
  return geo;
}

let _blade: THREE.BufferGeometry | null = null;
/**
 * Phiến lá 3D (cho hoa, mầm, cánh hoa): dài theo +X (0..1), rộng theo Z, mặt hướng +Y,
 * hai mép hơi cong lên, chóp rủ xuống.
 */
export function bladeGeometry() {
  if (_blade) return _blade;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(0.22, 0.12, 0.3, 0.55, 0, 1);
  s.bezierCurveTo(-0.3, 0.55, -0.22, 0.12, 0, 0);
  const geo = new THREE.ShapeGeometry(s, 10);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const w = p.getX(i);
    const len = p.getY(i);
    // (rộng, dài, 0) → (dài, cong, rộng)
    p.setXYZ(i, len, w * w * 2.2 - len * len * 0.28, w);
  }
  geo.computeVertexNormals();
  _blade = geo;
  return geo;
}

const LEAF_PLANE = new THREE.PlaneGeometry(0.62, 1).translate(0, 0.42, 0);

// ---------------- Tán lá ----------------

export type Clump = { p: [number, number, number]; r: number; s?: [number, number, number] };

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);

/** Điểm trên mặt khối lá k theo hạt n: trả về vị trí và hướng ra ngoài */
export function surfacePoint(clumps: Clump[], n: number, out: THREE.Vector3, dir: THREE.Vector3, yBias = 0.15) {
  const c = clumps[Math.floor(rand(n * 3.7) * clumps.length) % clumps.length];
  const a = rand(n + 0.5) * Math.PI * 2;
  const e = Math.asin(Math.min(1, Math.max(-1, rand(n + 1.5) * 2 - 1 + yBias)));
  dir.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a));
  const s = c.s ?? [1, 1, 1];
  out.set(c.p[0] + dir.x * c.r * s[0], c.p[1] + dir.y * c.r * s[1] * (dir.y < 0 ? 0.8 : 1), c.p[2] + dir.z * c.r * s[2]);
  return out;
}

export const Canopy = memo(function Canopy({
  clumps,
  color,
  leafCount,
  leafSize,
  leafStretch = 1,
  seed = 0,
  sparse = false,
}: {
  clumps: Clump[];
  color: string;
  leafCount: number;
  leafSize: number;
  /** >1: lá dài (xoài) */
  leafStretch?: number;
  seed?: number;
  /** Khô lá: khối lá thưa, nhỏ lại */
  sparse?: boolean;
}) {
  const base = useMemo(() => mix(color, "#9ccc3c", 0.22), [color]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: mix(base, "#000000", 0.08), vertexColors: true, roughness: 0.9 }), [base]);
  const leafMat = useMemo(
    () => new THREE.MeshStandardMaterial({ map: leafTexture(), color: base, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }),
    [base],
  );
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < leafCount; i++) {
      const n = seed * 101 + i * 1.37;
      surfacePoint(clumps, n, _v, _d);
      _v.addScaledVector(_d, (rand(n + 4) - 0.6) * leafSize * 0.35);
      // lá nằm áp theo mặt tán (mặt lá hướng ra ngoài, hơi ngửa lên), xoay ngẫu nhiên quanh hướng đó
      _d.y += 0.35;
      _d.normalize();
      _q.setFromUnitVectors(FRONT, _d);
      _q2.setFromAxisAngle(_d, rand(n + 6) * Math.PI * 2);
      _q.premultiply(_q2);
      const k = leafSize * (0.7 + rand(n + 7) * 0.6);
      _sc.set(k, k * leafStretch, k);
      _m.compose(_v, _q, _sc);
      mesh.setMatrixAt(i, _m);
      // sáng tối khác nhau từng lá; lá phía trên sáng hơn
      const l = 0.85 + rand(n + 8) * 0.35 + _d.y * 0.15;
      _c.setRGB(l * (0.95 + rand(n + 9) * 0.1), l, l * (0.9 + rand(n + 10) * 0.08));
      mesh.setColorAt(i, _c);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [clumps, leafCount, leafSize, leafStretch, seed]);
  return (
    <group>
      {clumps.map((c, i) => {
        const s = c.s ?? [1, 1, 1];
        const k = sparse ? 0.7 : 0.9;
        return (
          <mesh
            key={i}
            geometry={clumpGeometry(seed + i)}
            material={mat}
            position={c.p}
            scale={[c.r * s[0] * k, c.r * s[1] * k, c.r * s[2] * k]}
            castShadow
            receiveShadow
          />
        );
      })}
      {leafCount > 0 && <instancedMesh key={leafCount} ref={ref} args={[LEAF_PLANE, leafMat, leafCount]} receiveShadow />}
    </group>
  );
});

/** Đung đưa nhẹ theo gió */
export function Sway({ children, amount = 0.025, phase = 0 }: { children: React.ReactNode; amount?: number; phase?: number }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!g.current) return;
    const t = clock.elapsedTime;
    g.current.rotation.z = Math.sin(t * 1.1 + phase) * amount;
    g.current.rotation.x = Math.sin(t * 0.8 + phase * 1.7) * amount * 0.6;
  });
  return <group ref={g}>{children}</group>;
}

// ---------------- Thân, cành ----------------

export function Limb({
  from,
  to,
  r0,
  r1,
  material,
}: {
  from: [number, number, number];
  to: [number, number, number];
  r0: number;
  r1: number;
  material: THREE.Material;
}) {
  const { pos, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    const len = d.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(UP, d.normalize());
    return { pos: a.lerp(b, 0.5), quat, len };
  }, [from, to]);
  return (
    <mesh position={pos} quaternion={quat} material={material} castShadow receiveShadow>
      <cylinderGeometry args={[r1, r0, len, 10, 1]} />
    </mesh>
  );
}

export function useBarkMaterial(tint: string) {
  return useMemo(() => {
    const t = barkTexture().clone();
    t.needsUpdate = true;
    t.repeat.set(2, 1.5);
    return new THREE.MeshStandardMaterial({ map: t, color: tint, roughness: 0.95 });
  }, [tint]);
}

// ---------------- Quả ----------------

let _appleGeo: THREE.BufferGeometry | null = null;
function appleGeometry() {
  if (_appleGeo) return _appleGeo;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const a = -Math.PI / 2 + t * Math.PI;
    // lõm ở đỉnh và đáy, phình ở giữa
    const r = Math.cos(a) * (1 + 0.12 * Math.sin(t * Math.PI)) + 0.02;
    const y = Math.sin(a) * 0.9 - (t > 0.85 ? (t - 0.85) * 1.2 : 0) + (t < 0.1 ? (0.1 - t) * 0.8 : 0);
    pts.push(new THREE.Vector2(Math.max(0.001, r), y));
  }
  _appleGeo = new THREE.LatheGeometry(pts, 20);
  return _appleGeo;
}

const SPHERE = new THREE.SphereGeometry(1, 18, 14);
const STEM = new THREE.CylinderGeometry(0.08, 0.1, 1, 5);

export type FruitKind = "orange" | "apple" | "mango";

export const Fruits = memo(function Fruits({
  kind,
  color,
  clumps,
  count,
  size,
  seed,
}: {
  kind: FruitKind;
  color: string;
  clumps: Clump[];
  count: number;
  size: number;
  seed: number;
}) {
  const mat = useMemo(() => {
    if (kind === "orange")
      return new THREE.MeshStandardMaterial({ color, roughness: 0.55, bumpMap: peelTexture(), bumpScale: 1.2 });
    if (kind === "apple") return new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    return new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: mix(color, "#000000", 0.85) });
  }, [kind, color]);
  const blush = useMemo(() => new THREE.MeshStandardMaterial({ color: mix(color, "#65a30d", 0.55), roughness: 0.45 }), [color]);
  const stemMat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#5b3a1a", roughness: 0.9 }), []);
  const items = useMemo(() => {
    const out: { p: [number, number, number]; tilt: number }[] = [];
    const v = new THREE.Vector3();
    const d = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      // quả treo ở nửa dưới và hai bên tán (chỗ nhìn thấy được)
      surfacePoint(clumps, seed * 7 + i * 2.13 + 50, v, d, kind === "mango" ? -0.45 : -0.15);
      out.push({ p: [v.x + d.x * size * 0.9, v.y + d.y * size * 0.5 - (kind === "mango" ? size * 0.6 : 0), v.z + d.z * size * 0.4], tilt: (rand(i + seed) - 0.5) * 0.5 });
    }
    return out;
  }, [clumps, count, seed, size, kind]);
  return (
    <group>
      {items.map(({ p, tilt }, i) => (
        <group key={i} position={p} rotation-z={tilt}>
          {kind === "apple" ? (
            <>
              <mesh geometry={appleGeometry()} material={mat} scale={size} castShadow />
              <mesh geometry={STEM} material={stemMat} position={[0, size * 0.95, 0]} scale={[size * 0.25, size * 0.5, size * 0.25]} />
            </>
          ) : kind === "mango" ? (
            <>
              <mesh geometry={SPHERE} material={mat} scale={[size * 0.75, size * 1.25, size * 0.68]} castShadow />
              <mesh geometry={SPHERE} material={blush} position={[0, size * 0.55, 0]} scale={[size * 0.45, size * 0.5, size * 0.42]} />
              <mesh geometry={STEM} material={stemMat} position={[0, size * 1.45, 0]} scale={[size * 0.18, size * 0.9, size * 0.18]} />
            </>
          ) : (
            <>
              <mesh geometry={SPHERE} material={mat} scale={[size, size * 0.94, size]} castShadow />
              <mesh geometry={STEM} material={stemMat} position={[0, size * 0.95, 0]} scale={[size * 0.2, size * 0.25, size * 0.2]} />
            </>
          )}
        </group>
      ))}
    </group>
  );
});

// ---------------- Cây ăn quả của học sinh ----------------

/** Bố cục tán theo loài (đơn vị: cây trưởng thành, gốc ở y = 0) */
const SHAPES: Record<FruitKind, { trunk: number; clumps: Clump[]; limbs: [number, number, number][]; stretch: number }> = {
  // Cam: tán tròn dày, thấp
  orange: {
    trunk: 0.42,
    clumps: [
      { p: [0, 0.78, 0], r: 0.34 },
      { p: [0.22, 0.7, 0.08], r: 0.26 },
      { p: [-0.22, 0.72, -0.04], r: 0.27 },
      { p: [0.04, 0.98, -0.02], r: 0.25 },
      { p: [-0.04, 0.66, 0.22], r: 0.24 },
      { p: [0.08, 0.68, -0.22], r: 0.24 },
    ],
    limbs: [
      [0.18, 0.66, 0.05],
      [-0.17, 0.68, -0.03],
      [0, 0.8, 0.12],
    ],
    stretch: 1,
  },
  // Táo: thân chẻ nhánh, tán xòe rộng, dẹt
  apple: {
    trunk: 0.36,
    clumps: [
      { p: [-0.27, 0.68, 0.02], r: 0.27, s: [1.15, 0.78, 1.1] },
      { p: [0.27, 0.7, -0.02], r: 0.27, s: [1.15, 0.78, 1.1] },
      { p: [0, 0.84, 0], r: 0.3, s: [1.1, 0.8, 1.1] },
      { p: [0.02, 0.66, 0.25], r: 0.23, s: [1.1, 0.8, 1] },
      { p: [-0.02, 0.66, -0.25], r: 0.23, s: [1.1, 0.8, 1] },
    ],
    limbs: [
      [-0.26, 0.62, 0.02],
      [0.26, 0.64, -0.02],
      [0, 0.78, 0.18],
    ],
    stretch: 0.9,
  },
  // Xoài: thân cao, tán bầu dục đứng, lá dài
  mango: {
    trunk: 0.48,
    clumps: [
      { p: [0, 0.78, 0], r: 0.28 },
      { p: [0, 1.06, 0], r: 0.27 },
      { p: [0.17, 0.9, 0.07], r: 0.22 },
      { p: [-0.17, 0.92, -0.07], r: 0.22 },
      { p: [0, 1.3, 0], r: 0.2 },
      { p: [0.06, 0.74, -0.2], r: 0.2 },
    ],
    limbs: [
      [0.14, 0.86, 0.05],
      [-0.14, 0.88, -0.05],
    ],
    stretch: 1.35,
  },
};

export const FruitTree3D = memo(function FruitTree3D({
  kind,
  leaf,
  fruit,
  size,
  fruits,
  wilt,
  seed,
}: {
  kind: FruitKind;
  leaf: string;
  fruit: string;
  /** 0.35..1 theo số lá */
  size: number;
  fruits: number;
  wilt: number;
  seed: number;
}) {
  const shape = SHAPES[kind];
  const bark = useBarkMaterial(wilt === 2 ? "#b8a58c" : "#ffffff");
  const clumps = shape.clumps;
  const leafCount = Math.round((wilt === 2 ? 40 : 90) + size * 70);
  return (
    <group scale={size}>
      {/* rễ nổi quanh gốc */}
      {[0, 2.1, 4.2].map((a, i) => (
        <Limb key={i} from={[0, 0.14, 0]} to={[Math.cos(a + seed) * 0.12, 0.1, Math.sin(a + seed) * 0.12]} r0={0.04} r1={0.015} material={bark} />
      ))}
      <Limb from={[0, 0.1, 0]} to={[0.015, 0.12 + shape.trunk, 0]} r0={0.06} r1={0.04} material={bark} />
      {shape.limbs.map((l, i) => (
        <Limb key={i} from={[0.01, 0.06 + shape.trunk, 0]} to={[l[0], l[1], l[2]]} r0={0.035} r1={0.015} material={bark} />
      ))}
      <Sway amount={wilt ? 0.01 : 0.02} phase={seed}>
        <group rotation-z={wilt ? 0.08 * wilt : 0}>
          <Canopy clumps={clumps} color={leaf} leafCount={leafCount} leafSize={0.17} leafStretch={shape.stretch} seed={seed} sparse={wilt === 2} />
          {fruits > 0 && <Fruits kind={kind} color={fruit} clumps={clumps} count={fruits} size={0.075} seed={seed} />}
        </group>
      </Sway>
    </group>
  );
});

// ---------------- Cây cổ thụ, bụi cây ----------------

const OLD_CLUMPS: Clump[] = [
  { p: [0, 2.05, 0], r: 0.95 },
  { p: [-0.75, 1.7, 0.2], r: 0.7 },
  { p: [0.75, 1.75, -0.1], r: 0.75 },
  { p: [0.1, 2.7, -0.1], r: 0.68 },
  { p: [-0.25, 1.6, -0.6], r: 0.62 },
  { p: [0.3, 1.6, 0.65], r: 0.6 },
  { p: [-0.55, 2.35, -0.25], r: 0.55 },
  { p: [0.6, 2.35, 0.3], r: 0.52 },
];
const OLD_LIMBS: [number, number, number][] = [
  [-0.7, 1.6, 0.2],
  [0.7, 1.7, -0.1],
  [0.05, 2.4, -0.1],
  [-0.2, 1.55, -0.55],
  [0.3, 1.55, 0.6],
];

export const OldTree3D = memo(function OldTree3D({ seed }: { seed: number }) {
  const bark = useBarkMaterial("#ffffff");
  return (
    <group rotation-y={seed * 1.3}>
      {[0, 1.3, 2.5, 3.7, 5].map((a, i) => (
        <Limb key={i} from={[0, 0.25, 0]} to={[Math.cos(a) * 0.62, 0.02, Math.sin(a) * 0.62]} r0={0.17} r1={0.05} material={bark} />
      ))}
      <Limb from={[0, 0, 0]} to={[0.05, 1.4, 0]} r0={0.36} r1={0.24} material={bark} />
      {OLD_LIMBS.map((l, i) => (
        <Limb key={i} from={[0.04, 1.25, 0]} to={l} r0={0.15} r1={0.06} material={bark} />
      ))}
      <Sway amount={0.008} phase={seed * 2}>
        <Canopy clumps={OLD_CLUMPS} color="#3d7f34" leafCount={650} leafSize={0.28} seed={seed + 11} />
      </Sway>
    </group>
  );
});

const BUSH_CLUMPS: Clump[] = [
  { p: [0, 0.16, 0], r: 0.2 },
  { p: [0.14, 0.12, 0.05], r: 0.14 },
  { p: [-0.13, 0.12, -0.04], r: 0.15 },
];
export const Bush3D = memo(function Bush3D({ seed, color }: { seed: number; color: string }) {
  return <Canopy clumps={BUSH_CLUMPS} color={color} leafCount={36} leafSize={0.09} seed={seed} />;
});

// ---------------- Phiến lá, cánh hoa ----------------

/** Lá mọc quanh thân: angle quanh trục đứng, tilt nghiêng lên (+) / rủ xuống (−) */
export function Blade({
  y = 0,
  angle,
  tilt,
  length,
  width = 1,
  material,
  offset = 0,
}: {
  y?: number;
  angle: number;
  tilt: number;
  length: number;
  width?: number;
  material: THREE.Material;
  offset?: number;
}) {
  return (
    <group position={[0, y, 0]} rotation-y={-angle}>
      <mesh geometry={bladeGeometry()} material={material} position={[offset, 0, 0]} rotation-z={tilt} scale={[length, length, length * width]} castShadow receiveShadow />
    </group>
  );
}

export function useLeafMaterial(color: string) {
  return useMemo(() => new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6 }), [color]);
}
