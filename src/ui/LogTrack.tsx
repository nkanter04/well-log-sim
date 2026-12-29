import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LineRenderer, type LineSeries } from "../render/lineRenderer";
import { useHover, useStore, type Fill, type View } from "../model/store";

export interface TrackCurve {
  key: string;
  label: string;
  unit: string;
  color: string;
  min: number;
  max: number;
  log: boolean;
  series: LineSeries;
  /** Core or tie points drawn as dots; same normalized x as the lines. */
  dots?: boolean;
}

/** Custom painting for tracks that are not made of curves. */
export type Paint = (g: CanvasRenderingContext2D, w: number, h: number, yOf: (d: number) => number, depthAt: (y: number) => number) => void;

interface Props {
  title: string;
  curves: TrackCurve[];
  view: View;
  boundaries: number[];
  showBoundaries: boolean;
  highlight?: [number, number] | null;
  headerRows: number;
  onPointerDown?: (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onDoubleClick?: (depth: number) => void;
  cursor?: string;
  paint?: Paint;
  fills?: Fill[];
  brush: Array<[number, number]>;
  zones?: Array<{ name: string; top: number; base: number }>;
  width?: number;
  head?: React.ReactNode;
  onHead?: () => void;
}

export const HEADER_ROW_PX = 17;
export const HEADER_BASE_PX = 26;

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e.contentRect;
      setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function fmtScale(v: number): string {
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 10000) return `${+(v / 1000).toPrecision(3)}k`;
  if (a >= 1000) return v.toFixed(0);
  if (a >= 10) return String(+v.toFixed(1));
  if (a >= 1) return String(+v.toFixed(2));
  return String(+v.toPrecision(2));
}

export function LogTrack(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<LineRenderer | null>(null);
  const size = useSize(box);
  const [glError, setGlError] = useState<string | null>(null);
  const gridCurve = p.curves[0];

  useEffect(() => {
    if (!gl.current) return;
    try {
      renderer.current = new LineRenderer(gl.current);
    } catch (e) {
      setGlError(String(e));
    }
    return () => renderer.current?.dispose();
  }, []);

  // Curves (WebGL). Points are pre-normalised to x ∈ [0, 1].
  useEffect(() => {
    const c = gl.current;
    const r = renderer.current;
    if (!c || !r || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    r.draw(
      p.curves.filter((x) => !x.dots).map((x) => x.series),
      { xmin: 0, xmax: 1, ytop: p.view.top, ybottom: p.view.bottom },
    );
  }, [p.curves, p.view, size]);

  // Grid + boundaries (2D canvas).
  useEffect(() => {
    const c = ov.current;
    if (!c || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const { w, h } = size;
    const yOf = (d: number) => ((d - p.view.top) / (p.view.bottom - p.view.top)) * h;
    const grid = cssVar("--grid");
    const gridStrong = cssVar("--grid-strong");

    if (p.highlight) {
      const [a, b] = p.highlight;
      const y0 = Math.max(0, yOf(a));
      const y1 = Math.min(h, yOf(b));
      if (y1 > y0) {
        g.fillStyle = cssVar("--highlight");
        g.fillRect(0, y0, w, y1 - y0);
      }
    }

    p.paint?.(g, w, h, yOf, (y) => p.view.top + (y / h) * (p.view.bottom - p.view.top));
    for (const f of p.fills ?? []) paintFill(g, w, h, p.view, p.curves, f);

    g.lineWidth = 1;
    const vline = (x: number, strong: boolean) => {
      const xx = Math.round(x) + 0.5;
      g.strokeStyle = strong ? gridStrong : grid;
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, h);
      g.stroke();
    };
    if (p.paint) {
      // Image and column tracks carry no value grid.
    } else if (gridCurve?.log && gridCurve.min > 0 && gridCurve.max > 0) {
      const lo = Math.log10(Math.min(gridCurve.min, gridCurve.max));
      const hi = Math.log10(Math.max(gridCurve.min, gridCurve.max));
      for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) {
        for (let m = 1; m < 10; m++) {
          const v = Math.log10(m) + e;
          if (v < lo - 1e-9 || v > hi + 1e-9) continue;
          vline(((v - lo) / (hi - lo)) * w, m === 1);
        }
      }
    } else {
      for (let k = 0; k <= 10; k++) vline((k / 10) * w, k % 5 === 0);
    }

    const span = p.view.bottom - p.view.top;
    const major = niceStep(span / 8);
    const minor = major / 5;
    for (let d = Math.ceil(p.view.top / minor) * minor; d <= p.view.bottom; d += minor) {
      const y = Math.round(yOf(d)) + 0.5;
      const isMajor = Math.abs(d / major - Math.round(d / major)) < 1e-6;
      g.strokeStyle = isMajor ? gridStrong : grid;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }

    if (p.showBoundaries) {
      g.strokeStyle = cssVar("--boundary");
      g.setLineDash([4, 3]);
      // Skip drawing boundaries closer than 2 px together (dense models zoomed out).
      let lastY = -10;
      for (const b of p.boundaries) {
        const y = Math.round(yOf(b)) + 0.5;
        if (y < 0 || y > h || y - lastY < 2) continue;
        lastY = y;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      g.setLineDash([]);
    }

    for (const c of p.curves) {
      if (!c.dots) continue;
      const q = c.series.points;
      g.fillStyle = c.color;
      g.strokeStyle = cssVar("--track-bg");
      for (let i = 0; i < q.length; i += 2) {
        const y = yOf(q[i + 1]);
        if (q[i] > 1e29 || y < -5 || y > h + 5) continue;
        g.beginPath();
        g.arc(q[i] * w, y, 3, 0, 7);
        g.fill();
        g.stroke();
      }
    }
    // Selected intervals: a bar on the left edge and a light tint.
    for (const [a, b] of p.brush) {
      const y0 = yOf(a), y1 = Math.max(yOf(b), y0 + 1);
      if (y1 < 0 || y0 > h) continue;
      g.fillStyle = cssVar("--brush");
      g.fillRect(0, y0, w, y1 - y0);
      g.fillStyle = cssVar("--accent");
      g.fillRect(0, y0, 3, y1 - y0);
    }
    for (const z of p.zones ?? []) {
      g.strokeStyle = cssVar("--zone");
      g.lineWidth = 1.5;
      for (const d of [z.top, z.base]) {
        const y = Math.round(yOf(d));
        if (y < 0 || y > h) continue;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
    }
  }, [p.view, p.curves, p.paint, p.fills, p.brush, p.zones, gridCurve?.log, gridCurve?.min, gridCurve?.max, p.boundaries, p.showBoundaries, p.highlight, size]);

  const depthAt = (y: number) => p.view.top + (y / size.h) * (p.view.bottom - p.view.top);

  return (
    <div className="track" style={{ flexGrow: p.width ?? 1, minWidth: Math.round(130 * (p.width ?? 1)) }}>
      <div className="track-head" style={{ height: HEADER_BASE_PX + p.headerRows * HEADER_ROW_PX }}>
        <button className="track-title" onClick={p.onHead} title="Track settings">{p.title}</button>
        {p.head}
        {p.curves.map((c) => (
          <div className="curve-head" key={c.key} title={`${c.label} (${c.unit})`}>
            <span>{fmtScale(c.min)}</span>
            <span className="curve-name" style={{ borderColor: c.color }}>
              <i style={{ background: c.color }} />
              {c.label}
              {c.unit && <em>{c.unit}</em>}
            </span>
            <span>{fmtScale(c.max)}</span>
          </div>
        ))}
        {p.curves.length === 0 && !p.head && <div className="curve-head empty">no curves</div>}
      </div>
      <div className="track-body" ref={box}>
        <canvas ref={ov} className="layer" />
        <canvas
          ref={gl}
          className="layer"
          style={{ cursor: p.cursor }}
          onPointerDown={(e) => {
            const pick = useStore.getState().pick;
            if (pick) {
              const r = e.currentTarget.getBoundingClientRect();
              useStore.getState().patch({ pick: null });
              return pick.done(Math.round(depthAt(e.clientY - r.top) * 100) / 100);
            }
            p.onPointerDown?.(e, depthAt);
          }}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            useHover.getState().set(depthAt(e.clientY - r.top));
            p.onPointerMove?.(e, depthAt);
          }}
          onPointerLeave={() => useHover.getState().set(null)}
          onPointerUp={(e) => p.onPointerUp?.(e)}
          onDoubleClick={(e) => {
            const r = (e.target as HTMLElement).getBoundingClientRect();
            p.onDoubleClick?.(depthAt(e.clientY - r.top));
          }}
        />
        <Crosshair view={p.view} />
        {glError && <div className="gl-error">{glError}</div>}
      </div>
    </div>
  );
}

/** Horizontal hover line; subscribes to the hover store only. */
export function Crosshair({ view }: { view: View }) {
  const depth = useHover((s) => s.depth);
  if (depth == null || depth < view.top || depth > view.bottom) return null;
  const pct = ((depth - view.top) / (view.bottom - view.top)) * 100;
  return <div className="crosshair" style={{ top: `${pct}%` }} />;
}

export function niceStep(raw: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / e;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
}

/** Normalized x of a series at depth z; NaN in gaps. */
function xAt(q: Float32Array, z: number): number {
  const n = q.length / 2;
  if (n < 2) return NaN;
  const up = q[1] <= q[2 * n - 1];
  let lo = 0, hi = n - 1;
  if (up ? z < q[1] || z > q[2 * n - 1] : z > q[1] || z < q[2 * n - 1]) return NaN;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (up ? q[2 * m + 1] <= z : q[2 * m + 1] >= z) lo = m;
    else hi = m;
  }
  const a = q[2 * lo], b = q[2 * hi];
  if (a > 1e29 || b > 1e29) return NaN;
  const d = q[2 * hi + 1] - q[2 * lo + 1];
  return d ? a + ((b - a) * (z - q[2 * lo + 1])) / d : a;
}

function paintFill(g: CanvasRenderingContext2D, w: number, h: number, view: View, curves: TrackCurve[], f: Fill) {
  const side = (k: string) => (k === "left" ? () => 0 : k === "right" ? () => 1 : (() => {
    const c = curves.find((x) => x.key === k);
    return c ? (z: number) => xAt(c.series.points, z) : null;
  })());
  const A = side(f.a), B = side(f.b);
  if (!A || !B) return;
  g.fillStyle = f.color;
  g.globalAlpha = 0.45;
  for (let y = 0; y < h; y++) {
    const z = view.top + ((y + 0.5) / h) * (view.bottom - view.top);
    const a = Math.min(1, Math.max(0, A(z))), b = Math.min(1, Math.max(0, B(z)));
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if ((f.when === "left" && a >= b) || (f.when === "right" && a <= b)) continue;
    g.fillRect(Math.min(a, b) * w, y, Math.abs(a - b) * w, 1);
  }
  g.globalAlpha = 1;
}
