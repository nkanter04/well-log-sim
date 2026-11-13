import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LineRenderer, type LineSeries } from "../render/lineRenderer";

export interface Scale {
  log: boolean;
  min: number;
  max: number;
}

export interface View {
  top: number;
  bottom: number;
}

export interface LegendItem {
  label: string;
  color: string;
  dashed?: boolean;
}

interface Props {
  title: string;
  legend: LegendItem[];
  series: LineSeries[];
  scale: Scale;
  view: View;
  boundaries: number[];
  highlight?: [number, number] | null;
  width?: number;
  /** Extra overlay drawing (CSS pixel coordinates). */
  onPointerDown?: (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLCanvasElement>, depthAt: (y: number) => number) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onDoubleClick?: (depth: number) => void;
  cursor?: string;
}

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

export function LogTrack(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<LineRenderer | null>(null);
  const size = useSize(box);
  const [glError, setGlError] = useState<string | null>(null);

  useEffect(() => {
    if (!gl.current) return;
    try {
      renderer.current = new LineRenderer(gl.current);
    } catch (e) {
      setGlError(String(e));
    }
    return () => renderer.current?.dispose();
  }, []);

  // Curves (WebGL).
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
    const xmin = p.scale.log ? Math.log10(p.scale.min) : p.scale.min;
    const xmax = p.scale.log ? Math.log10(p.scale.max) : p.scale.max;
    r.draw(p.series, { xmin, xmax, ytop: p.view.top, ybottom: p.view.bottom });
  }, [p.series, p.view, p.scale, size]);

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

    // Vertical grid.
    g.lineWidth = 1;
    if (p.scale.log) {
      const lo = Math.log10(p.scale.min);
      const hi = Math.log10(p.scale.max);
      for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) {
        for (let m = 1; m < 10; m++) {
          const v = Math.log10(m) + e;
          if (v < lo - 1e-9 || v > hi + 1e-9) continue;
          const x = Math.round(((v - lo) / (hi - lo)) * w) + 0.5;
          g.strokeStyle = m === 1 ? gridStrong : grid;
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x, h);
          g.stroke();
        }
      }
    }

    // Horizontal depth grid.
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

    // Bed boundaries.
    g.strokeStyle = cssVar("--boundary");
    g.setLineDash([4, 3]);
    for (const b of p.boundaries) {
      const y = Math.round(yOf(b)) + 0.5;
      if (y < 0 || y > h) continue;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.setLineDash([]);
  }, [p.view, p.scale, p.boundaries, p.highlight, size]);

  const depthAt = (y: number) => p.view.top + (y / size.h) * (p.view.bottom - p.view.top);

  return (
    <div className="track" style={p.width ? { flex: `0 0 ${p.width}px` } : undefined}>
      <div className="track-head">
        <div className="track-title">{p.title}</div>
        <div className="legend">
          {p.legend.map((l) => (
            <span key={l.label} className="legend-item">
              <i style={{ background: l.color, opacity: l.dashed ? 0.6 : 1 }} />
              {l.label}
            </span>
          ))}
        </div>
        {p.scale.log && (
          <div className="scale-row">
            <span>{p.scale.min}</span>
            <span>Ω·m</span>
            <span>{p.scale.max}</span>
          </div>
        )}
      </div>
      <div className="track-body" ref={box}>
        <canvas ref={ov} className="layer" />
        <canvas
          ref={gl}
          className="layer"
          style={{ cursor: p.cursor }}
          onPointerDown={(e) => p.onPointerDown?.(e, depthAt)}
          onPointerMove={(e) => p.onPointerMove?.(e, depthAt)}
          onPointerUp={(e) => p.onPointerUp?.(e)}
          onDoubleClick={(e) => {
            const r = (e.target as HTMLElement).getBoundingClientRect();
            p.onDoubleClick?.(depthAt(e.clientY - r.top));
          }}
        />
        {glError && <div className="gl-error">{glError}</div>}
      </div>
    </div>
  );
}

export function niceStep(raw: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / e;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
}
