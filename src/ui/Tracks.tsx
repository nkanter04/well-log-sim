import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { curveVisible, trackVisible, useStore, viewNow, type CurveDisplay } from "../model/store";
import { NUC_CURVES } from "../physics/nuclear";
import { compPaint, columnLegend, volumesPaint, classesPaint, t2Paint, mineralsPaint, mineralsLegend, mineralCurves } from "./columns";
import { TrackMenu } from "./TrackMenu";
import { Overview } from "./Overview";
import { tvdAt } from "../petro/curveops";
import { bedSpan } from "../model/types";
import { hexToRgba, toNormPoints } from "../render/lineRenderer";
import { Crosshair, HEADER_BASE_PX, HEADER_ROW_PX, LogTrack, niceStep, type TrackCurve } from "./LogTrack";

const GRAB_PX = 6;

// Points for a curve and scale are kept, so that a change to one curve does not redo the others.
const made = new WeakMap<object, { depths: ArrayLike<number>; min: number; max: number; log: boolean; points: Float32Array }>();
function pointsFor(depths: ArrayLike<number>, values: ArrayLike<number>, d: CurveDisplay): Float32Array {
  const m = made.get(values);
  if (m && m.depths === depths && m.min === d.min && m.max === d.max && m.log === d.log) return m.points;
  const points = toNormPoints(depths, values, d);
  made.set(values, { depths, min: d.min, max: d.max, log: d.log, points });
  return points;
}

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
    series: { key, points: pointsFor(depths, values, d), color: hexToRgba(d.color, alpha), width: d.width },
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
  const brush = useStore((s) => s.brush);
  const zones = useStore((s) => s.zones);
  const core = useStore((s) => s.core);
  const t2 = useStore((s) => s.t2);
  const classNames = useStore((s) => s.classNames);
  const pick = useStore((s) => s.pick);
  const seen = useStore((s) => viewNow(s));
  const [menu, setMenu] = useState<string | null>(null);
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
    for (const c of NUC_CURVES) {
      const vals = sim.curves[`n:${c.id}`];
      const d = display[`n:${c.id}`];
      if (vals && d?.track) out.push({ track: d.track, c: mkCurve(`n:${c.id}`, `${c.id.toUpperCase()} sim`, c.unit, d, sim.depths, vals) });
    }
    return out;
  }, [sim, tools, display]);

  // Core plugs on the porosity and permeability scales of the matching results.
  const coreCurves = useMemo(() => {
    const out: Array<{ track: string; c: TrackCurve }> = [];
    if (!core.length) return out;
    const z = core.map((c) => c.depth);
    const add = (key: string, like: string, label: string, unit: string, v: number[]) => {
      const d = display[like];
      if (d?.track) out.push({ track: d.track, c: { ...mkCurve(key, label, unit, { ...d, color: "#db2777" }, z, v), dots: true } });
    };
    add("core:phi", "f:PHIE", "Core porosity", "V/V", core.map((c) => c.phi));
    add("core:k", "f:PERM", "Core permeability", "MD", core.map((c) => c.k));
    if (core.some((c) => c.sw != null)) add("core:sw", "f:SW", "Core Sw", "V/V", core.map((c) => c.sw ?? NaN));
    return out;
  }, [core, display]);

  const paints = useMemo(() => {
    const fc = (m: string) => field?.curves.find((c) => c.mnemonic === m);
    return {
      comp: compPaint(model),
      volumes: volumesPaint(fc("CSH"), fc("PHIE"), fc("SW")),
      classes: classesPaint(fc("RCLASS"), classNames),
      t2: t2Paint(t2),
      minerals: mineralsPaint(field?.curves ?? []),
    };
  }, [model, field, classNames, t2]);

  const byTrack = useMemo(() => {
    const m = new Map<string, TrackCurve[]>();
    for (const t of tracks) m.set(t.id, []);
    if (refCurve && m.has("model")) m.get("model")!.push(refCurve);
    // Draw order: field (back), model, simulated (front).
    const st = useStore.getState();
    for (const { track, c } of [...fieldCurves, ...modelCurves, ...simCurves, ...coreCurves]) {
      if (!curveVisible(st, c.key)) continue;
      if (!m.has(track)) m.set(track, []);
      m.get(track)!.push(c);
    }
    return m;
  }, [tracks, fieldCurves, modelCurves, simCurves, coreCurves, refCurve, seen]);

  const has = (m: string) => !!field?.curves.some((c) => c.mnemonic === m);
  const shown = tracks.filter((t) => {
    if (!trackVisible(useStore.getState(), t.id)) return false;
    if (t.kind === "comp") return model.beds.some((b) => b.comp);
    if (t.kind === "volumes") return has("CSH") && has("PHIE") && has("SW");
    if (t.kind === "classes") return has("RCLASS");
    if (t.kind === "t2") return !!t2;
    if (t.kind === "minerals") return mineralCurves(field?.curves ?? []).length > 0;
    return t.id === "model" || (byTrack.get(t.id)?.length ?? 0) > 0;
  });
  // Bring newly added result tracks into view.
  const nShown = useRef(tracks.length);
  const well = useStore((s) => s.activeWell);
  const lastWell = useRef(well);
  useEffect(() => {
    if (tracks.length > nShown.current && lastWell.current === well) wrap.current?.scrollTo({ left: wrap.current.scrollWidth });
    nShown.current = tracks.length;
    lastWell.current = well;
  }, [tracks.length, well]);
  useEffect(() => { wrap.current?.scrollTo({ left: 0 }); }, [seen]);
  const headerRows = Math.max(2, ...shown.map((t) => byTrack.get(t.id)?.length ?? 0));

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
    <div className={`tracks ${pick ? "picking" : ""}`} ref={wrap}>
      {pick && <div className="pick-bar">{pick.label} <button className="link" onClick={() => useStore.getState().patch({ pick: null })}>Cancel</button></div>}
      {menu && <TrackMenu id={menu} onClose={() => setMenu(null)} />}
      <Overview />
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
            showBoundaries={isModel || t.kind === "comp"}
            brush={brush}
            zones={zones}
            fills={t.fills}
            width={t.width}
            paint={t.kind && t.kind !== "curves" ? paints[t.kind] : undefined}
            head={t.kind === "minerals" ? mineralsLegend(field?.curves ?? []) : t.kind && t.kind !== "curves" ? columnLegend(t.kind, model, classNames) : undefined}
            onHead={() => setMenu(menu === t.id ? null : t.id)}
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
  const survey = useStore((s) => s.survey);
  const zones = useStore((s) => s.zones);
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
  const W = survey ? 112 : 64;
  const hasLog = useStore((s) => !!s.field);
  useEffect(() => {
    const c = cv.current;
    if (!c || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const w = W;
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
      g.fillText(d.toFixed(digits), survey ? 58 : w - 8, y);
      if (survey) g.fillText(tvdAt(survey.path, d).toFixed(1), w - 6, y);
    }
    const col = getComputedStyle(document.documentElement).getPropertyValue("--zone").trim();
    for (const z of zones) {
      const y0 = Math.max(0, ((z.top - view.top) / span) * h), y1 = Math.min(h, ((z.base - view.top) / span) * h);
      if (y1 <= y0) continue;
      g.fillStyle = col;
      g.fillRect(0, y0, 3, y1 - y0);
      if (y1 - y0 > 40) {
        g.save();
        g.translate(10, (y0 + y1) / 2);
        g.rotate(-Math.PI / 2);
        g.textAlign = "center";
        g.fillText(z.name, 0, 0);
        g.restore();
      }
    }
  }, [view, h, survey, zones, W]);
  return (
    <div className="track depth" style={{ flex: `0 0 ${W + 2}px`, minWidth: W + 2, left: hasLog ? 46 : 0 }}>
      <div className="track-head" style={{ height: HEADER_BASE_PX + headerRows * HEADER_ROW_PX }}>
        <div className="track-title">Depth</div>
        <div className="curve-head empty">{survey ? "ft MD · TVD" : "ft MD"}</div>
      </div>
      <div className="track-body" ref={box}>
        <canvas ref={cv} className="layer" style={{ width: W }} />
        <Crosshair view={view} />
      </div>
    </div>
  );
}
