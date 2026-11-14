import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore, type CurveDisplay } from "../model/store";
import { bedSpan } from "../model/types";
import { hexToRgba, toNormPoints } from "../render/lineRenderer";
import { Crosshair, HEADER_BASE_PX, HEADER_ROW_PX, LogTrack, niceStep, type TrackCurve } from "./LogTrack";

const GRAB_PX = 6;

function mkCurve(
  key: string,
  label: string,
  unit: string,
  d: CurveDisplay,
  depths: ArrayLike<number>,
  values: ArrayLike<number>,
  alpha = 1,
): TrackCurve {
  return {
    key,
    label,
    unit,
    color: d.color,
    min: d.min,
    max: d.max,
    log: d.log,
    series: { key, points: toNormPoints(depths, values, d), color: hexToRgba(d.color, alpha), width: d.width },
  };
}

export function Tracks() {
  const model = useStore((s) => s.model);
  const tools = useStore((s) => s.tools);
  const sim = useStore((s) => s.sim);
  const view = useStore((s) => s.view);
  const field = useStore((s) => s.field);
  const display = useStore((s) => s.display);
  const tracks = useStore((s) => s.tracks);
  const auto = useStore((s) => s.auto);
  const selected = useStore((s) => s.selectedBed);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "boundary"; index: number } | { kind: "pan"; y0: number; top: number; bottom: number; h: number } | null>(null);
  const [cursor, setCursor] = useState<string>("default");

  // Wheel: scroll; Ctrl/⌘ + wheel: zoom about the cursor.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const body = (e.target as HTMLElement).closest(".track-body");
      if (!body) return;
      e.preventDefault();
      const { view: v, setView } = useStore.getState();
      const span = v.bottom - v.top;
      const rect = body.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const f = Math.exp(e.deltaY * 0.0015);
        const anchor = v.top + ((e.clientY - rect.top) / rect.height) * span;
        const ns = Math.min(20000, Math.max(2, span * f));
        const t = (anchor - v.top) / span;
        setView({ top: anchor - t * ns, bottom: anchor - t * ns + ns });
      } else {
        const d = (e.deltaY / rect.height) * span;
        setView({ top: v.top + d, bottom: v.bottom + d });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Field curves → per-track lists (independent of the model, so drags don't rebuild them).
  const fieldCurves = useMemo(() => {
    const out: Array<{ track: string; c: TrackCurve }> = [];
    for (const f of field?.curves ?? []) {
      const d = display[`f:${f.mnemonic}`];
      if (!d?.track) continue;
      out.push({ track: d.track, c: mkCurve(`f:${f.mnemonic}`, f.mnemonic, f.unit, d, f.depths, f.values) });
    }
    return out;
  }, [field, display]);

  // Faint reference copy of the Rt source log in the Model track, for picking beds.
  const refCurve = useMemo(() => {
    const f = field?.curves.find((c) => c.mnemonic === auto.rtCurve);
    const d = display["m:rt"];
    if (!f || !d) return null;
    return mkCurve(`ref:${f.mnemonic}`, `${f.mnemonic} (ref)`, f.unit, { ...d, color: "#9ca3af", width: 1 }, f.depths, f.values, 0.55);
  }, [field, auto.rtCurve, display]);

  const modelCurves = useMemo(() => {
    const n = model.beds.length;
    const rt = new Float64Array(2 * n);
    const rxo = new Float64Array(2 * n);
    const d = new Float64Array(2 * n);
    const far = 1e5;
    for (let i = 0; i < n; i++) {
      const [a, b] = bedSpan(model, i);
      d[2 * i] = Math.max(a, -far);
      d[2 * i + 1] = Math.min(b, far);
      rt[2 * i] = rt[2 * i + 1] = model.beds[i].rt;
      const inv = model.beds[i].ri > model.borehole.diameter / 2;
      rxo[2 * i] = rxo[2 * i + 1] = inv ? model.beds[i].rxo : NaN;
    }
    const out: Array<{ track: string; c: TrackCurve }> = [];
    const dr = display["m:rt"];
    const dx = display["m:rxo"];
    if (dx?.track) out.push({ track: dx.track, c: mkCurve("m:rxo", "Rxo model", "Ω·m", dx, d, rxo) });
    if (dr?.track) out.push({ track: dr.track, c: mkCurve("m:rt", "Rt model", "Ω·m", dr, d, rt) });
    return out;
  }, [model, display]);

  const simCurves = useMemo(() => {
    const out: Array<{ track: string; c: TrackCurve }> = [];
    if (!sim) return out;
    for (const t of tools) {
      const vals = sim.curves[t.id];
      const d = display[`s:${t.id}`];
      if (!vals || !t.enabled || !d?.track) continue;
      out.push({ track: d.track, c: mkCurve(`s:${t.id}`, t.label, "Ω·m", d, sim.depths, vals) });
    }
    return out;
  }, [sim, tools, display]);

  const byTrack = useMemo(() => {
    const m = new Map<string, TrackCurve[]>();
    for (const t of tracks) m.set(t.id, []);
    if (refCurve && m.has("model")) m.get("model")!.push(refCurve);
    // Draw order: field (back), model, simulated (front).
    for (const { track, c } of [...fieldCurves, ...modelCurves, ...simCurves]) {
      if (!m.has(track)) m.set(track, []);
      m.get(track)!.push(c);
    }
    return m;
  }, [tracks, fieldCurves, modelCurves, simCurves, refCurve]);

  const shown = tracks.filter((t) => t.id === "model" || (byTrack.get(t.id)?.length ?? 0) > 0);
  const headerRows = Math.max(1, ...shown.map((t) => byTrack.get(t.id)?.length ?? 0));

  const highlight = useMemo<[number, number] | null>(
    () => (selected != null && selected < model.beds.length ? bedSpan(model, selected) : null),
    [selected, model],
  );

  // ---- interactions ----
  const nearestBoundary = (y: number, h: number) => {
    const { view: v, model: m } = useStore.getState();
    let best = -1;
    let bestPx = GRAB_PX + 1;
    m.boundaries.forEach((b, i) => {
      const py = ((b - v.top) / (v.bottom - v.top)) * h;
      const dpx = Math.abs(py - y);
      if (dpx < bestPx) {
        bestPx = dpx;
        best = i;
      }
    });
    return best;
  };
  const startPan = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const v = useStore.getState().view;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind: "pan", y0: e.clientY, top: v.top, bottom: v.bottom, h: r.height };
  };
  const modelDown = (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - r.top;
    const i = nearestBoundary(y, r.height);
    if (i >= 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      useStore.getState().checkpoint();
      drag.current = { kind: "boundary", index: i };
    } else {
      const d = depthAt(y);
      const m = useStore.getState().model;
      let bi = 0;
      while (bi < m.boundaries.length && m.boundaries[bi] < d) bi++;
      useStore.getState().selectBed(bi);
      startPan(e);
    }
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number, isModel: boolean) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - r.top;
    const dr = drag.current;
    if (dr?.kind === "boundary") {
      useStore.getState().moveBoundary(dr.index, depthAt(y));
    } else if (dr?.kind === "pan") {
      const dd = ((e.clientY - dr.y0) / dr.h) * (dr.bottom - dr.top);
      useStore.getState().setView({ top: dr.top - dd, bottom: dr.bottom - dd });
    } else if (isModel) {
      setCursor(nearestBoundary(y, r.height) >= 0 ? "ns-resize" : "grab");
    }
  };
  const up = () => {
    drag.current = null;
  };

  return (
    <div className="tracks" ref={wrap}>
      <DepthTrack headerRows={headerRows} />
      {shown.map((t) => {
        const isModel = t.id === "model";
        return (
          <LogTrack
            key={t.id}
            title={t.title}
            curves={byTrack.get(t.id) ?? []}
            view={view}
            boundaries={model.boundaries}
            showBoundaries={isModel}
            highlight={highlight}
            headerRows={headerRows}
            cursor={isModel ? cursor : "grab"}
            onPointerDown={isModel ? modelDown : (e) => startPan(e)}
            onPointerMove={(e, d) => move(e, d, isModel)}
            onPointerUp={up}
            onDoubleClick={isModel ? (d) => useStore.getState().splitBed(d) : undefined}
          />
        );
      })}
    </div>
  );
}

function DepthTrack({ headerRows }: { headerRows: number }) {
  const view = useStore((s) => s.view);
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = cv.current;
    if (!c || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const w = 60;
    c.width = w * dpr;
    c.height = h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const span = view.bottom - view.top;
    const step = niceStep(span / 8);
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--text-dim").trim();
    g.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    g.textAlign = "right";
    g.textBaseline = "middle";
    const digits = step < 1 ? 1 : 0;
    for (let d = Math.ceil(view.top / step) * step; d <= view.bottom; d += step) {
      const y = ((d - view.top) / span) * h;
      if (y < 6 || y > h - 6) continue;
      g.fillText(d.toFixed(digits), w - 8, y);
    }
  }, [view, h]);
  return (
    <div className="track depth">
      <div className="track-head" style={{ height: HEADER_BASE_PX + headerRows * HEADER_ROW_PX }}>
        <div className="track-title">Depth</div>
        <div className="curve-head empty">ft MD</div>
      </div>
      <div className="track-body" ref={box}>
        <canvas ref={cv} className="layer" style={{ width: 60 }} />
        <Crosshair view={view} />
      </div>
    </div>
  );
}
