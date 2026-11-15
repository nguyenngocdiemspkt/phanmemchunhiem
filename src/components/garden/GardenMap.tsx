"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  benchZoneAt,
  findPath,
  nextGoal,
  plantLabel,
  plotPos,
  SEEDS,
  type Character,
  type GardenLayout,
  type GardenThresholds,
  type PlantState,
} from "@/lib/garden";
import { moveAction } from "@/lib/gardenActions";
import { ChatPanel } from "./ChatPanel";
import { useGardenRealtime } from "./useGardenRealtime";
import { HEAR_RADIUS, useProximityVoice } from "./useProximityVoice";
import dynamic from "next/dynamic";

const Garden3D = dynamic(() => import("./Garden3D"), {
  ssr: false,
  loading: () => <div className="flex h-[62vh] min-h-[420px] items-center justify-center bg-sky-50 text-sm text-slate-500">Đang tải vườn 3D...</div>,
});

export type MapPlot = {
  id: string;
  name: string;
  character: Character;
  seed: string | null;
  state: PlantState;
  score: number;
  fromSheets: number;
  fromDeeds: number;
  deeds: { title: string; points: number; helped: boolean }[];
  plot: number;
  x: number;
  y: number;
};

const STEP_MS = 140;
const SAVE_DELAY_MS = 1200;

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

export function GardenMap({
  classId,
  className,
  plots,
  meId,
  layout,
  thresholds,
}: {
  classId: string;
  className: string;
  plots: MapPlot[];
  meId: string | null;
  layout: GardenLayout;
  thresholds: GardenThresholds;
}) {
  const me = plots.find((p) => p.id === meId) ?? null;
  const blocked = useMemo(() => new Set(layout.blocked), [layout]);
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>(() =>
    Object.fromEntries(plots.map((p) => [p.id, { x: p.x, y: p.y }])),
  );
  const [path, setPath] = useState<{ x: number; y: number }[]>([]);
  const [walking, setWalking] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const posRef = useRef(pos);
  posRef.current = pos;
  const rtcRef = useRef<((from: string, data: unknown) => void) | null>(null);

  const rt = useGardenRealtime({
    classId,
    student: !!meId,
    myPos: () => (meId ? (posRef.current[meId] ?? null) : null),
    onPositions: (list) =>
      setPos((prev) => {
        const next = { ...prev };
        for (const p of list)
          if (p.id !== meId && next[p.id]) next[p.id] = { x: p.x, y: p.y };
        return next;
      }),
    onRtc: (from, data) => rtcRef.current?.(from, data),
  });
  const voice = useProximityVoice({
    meId,
    pos,
    voiceOn: rt.voiceOn,
    ice: rt.ice,
    connected: rt.connected,
    layout,
    send: rt.send,
    rtcRef,
  });
  const { sendMove } = rt;

  const free = useCallback(
    (x: number, y: number) =>
      x >= 1 &&
      y >= 1 &&
      x <= layout.w - 2 &&
      y <= layout.h - 2 &&
      !blocked.has(`${x},${y}`),
    [layout, blocked],
  );

  /** Đi tới ô (x, y) nếu ô đó trống; lưu vị trí khi em dừng lại */
  const moveTo = useCallback(
    (x: number, y: number) => {
      if (!meId || !free(x, y)) return false;
      setPos((prev) => ({ ...prev, [meId]: { x, y } }));
      // Báo ngay cho cả lớp qua realtime; khi em dừng lại thì lưu vị trí (để lần sau vào đứng đúng chỗ)
      sendMove(x, y);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void moveAction(x, y), SAVE_DELAY_MS);
      setWalking(true);
      setSelected(null);
      return true;
    },
    [meId, free, sendMove],
  );

  const step = useCallback(
    (dx: number, dy: number) => {
      if (!meId) return;
      const cur = pos[meId];
      moveTo(cur.x + dx, cur.y + dy);
    },
    [meId, pos, moveTo],
  );

  // Bàn phím
  useEffect(() => {
    if (!meId) return;
    const keys: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      w: [0, -1],
      s: [0, 1],
      a: [-1, 0],
      d: [1, 0],
    };
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = keys[e.key] ?? keys[e.key.toLowerCase()];
      if (!k) return;
      e.preventDefault();
      setPath([]);
      const now = Date.now();
      if (now - last < STEP_MS) return;
      last = now;
      step(k[0], k[1]);
    };
    const onUp = () => setWalking(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
    };
  }, [meId, step]);

  // Đi theo đường đã tìm khi chạm vào bản đồ
  useEffect(() => {
    if (path.length === 0) return;
    const timer = setTimeout(() => {
      const [next, ...rest] = path;
      if (!moveTo(next.x, next.y)) return setPath([]);
      setPath(rest);
      if (rest.length === 0) setWalking(false);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [path, moveTo]);

  useEffect(
    () => () => void (saveTimer.current && clearTimeout(saveTimer.current)),
    [],
  );

  // Ô đất gần nhân vật của em nhất, hoặc ô giáo viên chọn
  const nearby = useMemo(() => {
    if (selected) return plots.find((p) => p.id === selected) ?? null;
    if (!meId) return null;
    const cur = pos[meId];
    let best: MapPlot | null = null;
    let bestD = 2.3;
    for (const p of plots) {
      const pp = plotPos(p.plot);
      const d = Math.hypot(pp.x - cur.x, pp.y - cur.y);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }, [selected, meId, pos, plots]);

  const myZone = meId ? benchZoneAt(layout, pos[meId].x, pos[meId].y) : null;

  /** Bấm vào ô (x, y) trên bản đồ */
  function handleTile(x: number, y: number) {
    const plot = plots.find((p) => {
      const pp = plotPos(p.plot);
      return x === pp.x && (y === pp.y || y === pp.y - 1);
    });
    if (plot && !meId) return setSelected(plot.id);
    if (!meId) return;
    // Bấm vào ô đất: đi tới ô ngay dưới ô đất đó
    const target = plot ? { x, y: plotPos(plot.plot).y + 1 } : { x, y };
    setPath(findPath(pos[meId], target, layout, blocked));
  }

  const visible = plots.filter((p) => p.id === meId || rt.online.has(p.id));
  const onlineCount = plots.filter((p) => rt.online.has(p.id)).length;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-600" data-testid="online-count">
            <span
              className={rt.connected ? "text-emerald-600" : "text-slate-400"}
            >
              ●
            </span>{" "}
            {onlineCount} bạn đang trong vườn
          </span>
          {meId && (
            <div
              className="flex flex-wrap items-center gap-2"
              data-testid="voice-bar"
            >
              {!voice.joined ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => void voice.join()}
                  disabled={!rt.connected}
                >
                  🎧 Vào trò chuyện giọng nói
                </button>
              ) : (
                <>
                  {voice.hasMic && (
                    <button
                      type="button"
                      className={
                        voice.micOn
                          ? "btn-primary btn-sm"
                          : "btn-secondary btn-sm"
                      }
                      onClick={voice.toggleMic}
                      aria-pressed={voice.micOn}
                    >
                      {voice.micOn ? "🎙️ Đang bật mic" : "🔇 Mic đang tắt"}
                    </button>
                  )}
                  <span className="text-xs text-slate-500">
                    {Object.keys(voice.linked).length > 0
                      ? `Đang nghe: ${Object.keys(voice.linked)
                          .map((id) =>
                            plots
                              .find((p) => p.id === id)
                              ?.name.trim()
                              .split(/\s+/)
                              .at(-1),
                          )
                          .join(", ")}`
                      : "Chưa có bạn nào ở gần"}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={voice.leave}
                  >
                    Rời
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {voice.error && <p className="text-xs text-amber-700">{voice.error}</p>}
        <div className="overflow-hidden rounded-2xl border border-emerald-200 shadow-sm">
          <Garden3D
            className={className}
            layout={layout}
            plots={plots}
            pos={pos}
            visibleIds={visible.map((p) => p.id)}
            meId={meId}
            walking={walking}
            nearbyId={nearby?.id ?? null}
            linked={voice.linked}
            voiceOn={rt.voiceOn}
            hearRadius={meId && voice.joined ? HEAR_RADIUS : null}
            onTile={handleTile}
          />
        </div>

        {meId && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Dùng phím mũi tên / W A S D, hoặc chạm vào bản đồ để đi. Đứng cạnh
              ô đất để xem cây; đứng gần bạn để nói chuyện (cùng khu ghế đá thì
              nghe rõ cả nhóm).
              {myZone && (
                <span className="ml-1 font-medium text-stone-600">
                  Em đang ở khu ghế đá.
                </span>
              )}
            </p>
            {/* Nút điều hướng cho điện thoại */}
            <div
              className="grid grid-cols-3 gap-1 sm:hidden"
              aria-label="Điều khiển nhân vật"
            >
              <span />
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Lên"
                onClick={() => step(0, -1)}
              >
                ▲
              </button>
              <span />
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Trái"
                onClick={() => step(-1, 0)}
              >
                ◀
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Xuống"
                onClick={() => step(0, 1)}
              >
                ▼
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Phải"
                onClick={() => step(1, 0)}
              >
                ▶
              </button>
            </div>
          </div>
        )}

        <PlotInfo
          plot={nearby}
          mine={!!me && nearby?.id === me.id}
          thresholds={thresholds}
          start={thresholds.gardenStart}
        />
      </div>
      <ChatPanel
        messages={rt.chat}
        meId={meId}
        canSend={!!meId}
        enabled={rt.chatEnabled}
        connected={rt.connected}
        notice={rt.notice}
        onSend={rt.sendChat}
      />
    </div>
  );
}

function PlotInfo({
  plot,
  mine,
  thresholds,
  start,
}: {
  plot: MapPlot | null;
  mine: boolean;
  thresholds: GardenThresholds;
  start: number;
}) {
  if (!plot)
    return (
      <div className="card text-sm text-slate-500">
        Đi tới cạnh một ô đất để xem cây và điểm của bạn đó.
      </div>
    );
  const seed = plot.seed ? SEEDS[plot.seed] : null;
  const next = nextGoal(plot.score, thresholds);
  return (
    <div className="card" data-testid="plot-info">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">
          {mine ? "Cây của em" : `Cây của ${plot.name}`}
          {seed && (
            <span className="ml-2 font-normal text-slate-500">
              · {seed.name}
            </span>
          )}
        </div>
        <span className="text-sm font-semibold text-teal-800">
          {plot.score} điểm vườn
        </span>
      </div>
      {!seed ? (
        <p className="mt-1 text-sm text-slate-500">
          Chưa gieo hạt trong chu kỳ này.
        </p>
      ) : (
        <p className="mt-1 text-sm">
          <span
            className={`font-medium ${plot.state.wilt ? "text-amber-800" : "text-emerald-700"}`}
          >
            {plantLabel(plot.state, seed.fruitName)}
          </span>
          <span className="text-slate-500">
            {" "}
            · còn {next.need} điểm nữa để {next.goal}
          </span>
          {plot.state.wilt > 0 && mine && (
            <span className="text-slate-500">
              {" "}
              · cố gắng tuần tới và làm việc tốt để cây tươi lại nhé!
            </span>
          )}
        </p>
      )}
      <div className="mt-2 grid gap-1 text-xs text-slate-600 sm:grid-cols-3">
        <span>Khởi đầu: {start}</span>
        <span>Phiếu tuần đã duyệt: {signed(plot.fromSheets)}</span>
        <span>Việc tốt: {signed(plot.fromDeeds)}</span>
      </div>
      {plot.deeds.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-emerald-800">
          {plot.deeds.map((d, i) => (
            <li key={i}>
              ★ {d.helped ? `Được bạn giúp: ${d.title}` : d.title} (
              {signed(d.points)})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
