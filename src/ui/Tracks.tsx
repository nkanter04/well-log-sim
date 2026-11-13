import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../model/store";
import { bedSpan } from "../model/types";
import { hexToRgba, toPoints, type LineSeries } from "../render/lineRenderer";
import { LogTrack, niceStep, type Scale } from "./LogTrack";

const RES_SCALE: Scale = { log: true, min: 0.2, max: 2000 };
const GRAB_PX = 6;

export function Tracks() {
  const model = useStore((s) => s.model);
  const tools = useStore((s) => s.tools);
  const sim = useStore((s) => s.sim);
  const view = useStore((s) => s.view);
  const field = useStore((s) => s.field);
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
        const ns = Math.min(5000, Math.max(2, span * f));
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

  const toolById = useMemo(() => Object.fromEntries(tools.map((t) => [t.id, t])), [tools]);

  // Model (step) curves.
  const modelSeries = useMemo<LineSeries[]>(() => {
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
      // Rxo is only drawn where the bed is invaded (NaN breaks the line elsewhere).
      rxo[2 * i] = rxo[2 * i + 1] = inv ? model.beds[i].rxo : NaN;
    }
    return [
      { key: "rt", points: toPoints(d, rt, true), color: hexToRgba("#3b6cf0"), width: 2.25 },
      { key: "rxo", points: toPoints(d, rxo, true), color: hexToRgba("#f05a5a", 0.95), width: 1.75 },
    ];
  }, [model]);

  const fieldSeries = useMemo<LineSeries[]>(
    () =>
      (field?.curves ?? [])
        .filter((c) => c.show)
        .map((c) => ({ key: `f:${c.mnemonic}`, points: toPoints(c.depths, c.values, true), color: hexToRgba(c.color, 0.75), width: 1.25 })),
    [field],
  );

  const simSeries = useMemo(() => {
    const ind: LineSeries[] = [];
    const ll: LineSeries[] = [];
    if (sim) {
      for (const [id, vals] of Object.entries(sim.curves)) {
        const t = toolById[id];
        if (!t || !t.enabled) continue;
        const s: LineSeries = { key: id, points: toPoints(sim.depths, vals, true), color: hexToRgba(t.color), width: 1.75 };
        (t.kind === "laterolog" ? ll : ind).push(s);
      }
    }
    return { ind, ll };
  }, [sim, toolById]);

  const indSeries = useMemo(() => [...fieldSeries, ...simSeries.ind], [fieldSeries, simSeries.ind]);
  const llSeries = useMemo(() => [...fieldSeries, ...simSeries.ll], [fieldSeries, simSeries.ll]);

  const highlight = useMemo<[number, number] | null>(() => (selected != null && selected < model.beds.length ? bedSpan(model, selected) : null), [selected, model]);

  const enabledLegend = (kind: "ll" | "ind") =>
    tools
      .filter((t) => t.enabled && (kind === "ll" ? t.kind === "laterolog" : t.kind !== "laterolog"))
      .map((t) => ({ label: t.label, color: t.color }))
      .concat((field?.curves ?? []).filter((c) => c.show).map((c) => ({ label: c.mnemonic, color: c.color, dashed: true })));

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

  const modelDown = (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - r.top;
    const i = nearestBoundary(y, r.height);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (i >= 0) {
      useStore.getState().checkpoint();
      drag.current = { kind: "boundary", index: i };
    } else {
      // Select the bed under the cursor, and start a pan.
      const d = depthAt(y);
      const m = useStore.getState().model;
      let bi = 0;
      while (bi < m.boundaries.length && m.boundaries[bi] < d) bi++;
      useStore.getState().selectBed(bi);
      startPan(e);
    }
  };
  const startPan = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const v = useStore.getState().view;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind: "pan", y0: e.clientY, top: v.top, bottom: v.bottom, h: r.height };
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
      <DepthTrack />
      <LogTrack
        title="Model"
        legend={[
          { label: "Rt", color: "#3b6cf0" },
          { label: "Rxo", color: "#f05a5a" },
        ]}
        series={modelSeries}
        scale={RES_SCALE}
        view={view}
        boundaries={model.boundaries}
        highlight={highlight}
        cursor={cursor}
        onPointerDown={modelDown}
        onPointerMove={(e, d) => move(e, d, true)}
        onPointerUp={up}
        onDoubleClick={(d) => useStore.getState().splitBed(d)}
      />
      <LogTrack
        title="Induction"
        legend={enabledLegend("ind")}
        series={indSeries}
        scale={RES_SCALE}
        view={view}
        boundaries={model.boundaries}
        highlight={highlight}
        cursor="grab"
        onPointerDown={(e) => startPan(e)}
        onPointerMove={(e, d) => move(e, d, false)}
        onPointerUp={up}
      />
      <LogTrack
        title="Laterolog"
        legend={enabledLegend("ll")}
        series={llSeries}
        scale={RES_SCALE}
        view={view}
        boundaries={model.boundaries}
        highlight={highlight}
        cursor="grab"
        onPointerDown={(e) => startPan(e)}
        onPointerMove={(e, d) => move(e, d, false)}
        onPointerUp={up}
      />
    </div>
  );
}

function DepthTrack() {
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
    const w = 56;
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
    <div className="track depth" style={{ flex: "0 0 56px" }}>
      <div className="track-head">
        <div className="track-title">Depth</div>
        <div className="legend">ft</div>
      </div>
      <div className="track-body" ref={box}>
        <canvas ref={cv} className="layer" style={{ width: 56 }} />
      </div>
    </div>
  );
}
