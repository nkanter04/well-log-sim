// Canvas crossplot / line plot with axes, reference lines, hover and box selection.
import { useEffect, useMemo, useRef, useState } from "react";
import { niceStep } from "./LogTrack";
import { download } from "./kit";
import { useHover, useStore } from "../model/store";

export interface Axis { label: string; min: number; max: number; log?: boolean }
export interface Points {
  x: ArrayLike<number>; y: ArrayLike<number>;
  depth?: ArrayLike<number>;
  color?: string;
  /** Continuous color: values scaled over [min, max] on one blue ramp. */
  c?: { v: ArrayLike<number>; min: number; max: number; label: string };
  /** Class number per point, with class colors. */
  cls?: { v: ArrayLike<number>; colors: string[] };
  r?: number; name?: string; label?: (i: number) => string;
}
export interface Line { x: ArrayLike<number>; y: ArrayLike<number>; color?: string; width?: number; dash?: number[]; name?: string; tag?: string; ticks?: Array<{ x: number; y: number; text: string }> }
export interface Bar { x0: number; x1: number; y: number; color?: string }
export interface Heat { nx: number; ny: number; v: ArrayLike<number>; x: [number, number]; y: [number, number]; max: number }
export interface Handle { x: number; y: number; name: string; onMove: (x: number, y: number) => void }

const RAMP = ["#b6d5f8", "#84b9f3", "#519ced", "#257de0", "#1b64be", "#0f4a96"];
export function ramp(t: number): string {
  const u = Math.min(0.9999, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.floor(u), k = u - i;
  const h = (s: string, o: number) => parseInt(s.slice(o, o + 2), 16);
  return `rgb(${[1, 3, 5].map((o) => Math.round(h(RAMP[i], o) * (1 - k) + h(RAMP[i + 1], o) * k)).join(",")})`;
}
const M = { l: 58, r: 14, t: 12, b: 42 };
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "#888";
const fmt = (v: number) => (v === 0 ? "0" : Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3 ? v.toExponential(0) : String(+v.toPrecision(4)));

export function Plot(p: {
  x: Axis; y: Axis; points?: Points[]; lines?: Line[]; bars?: Bar[]; heat?: Heat; handles?: Handle[];
  select?: boolean; name?: string; height?: number; onClick?: (x: number, y: number) => void; showHoverDepth?: boolean; note?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [rect, setRect] = useState<[number, number, number, number] | null>(null);
  const drag = useRef<{ x: number; y: number; h: number } | null>(null);
  const hover = useHover((s) => s.depth);
  const [avail, setAvail] = useState(0);
  const H = p.height ?? Math.max(260, avail);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      setW(Math.floor(e.contentRect.width));
      setAvail(Math.floor(e.contentRect.height));
    });
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const g = useMemo(() => {
    const ax = (a: Axis, a0: number, a1: number) => {
      const L = a.log ? Math.log10 : (v: number) => v;
      const lo = L(a.min), hi = L(a.max);
      return { to: (v: number) => a0 + ((L(v) - lo) / (hi - lo)) * (a1 - a0), inv: (q: number) => { const t = lo + ((q - a0) / (a1 - a0)) * (hi - lo); return a.log ? 10 ** t : t; } };
    };
    return { X: ax(p.x, M.l, w - M.r), Y: ax(p.y, H - M.b, M.t) };
  }, [p.x.min, p.x.max, p.x.log, p.y.min, p.y.max, p.y.log, w, H]);

  const draw = (c: HTMLCanvasElement, dpr: number, solid: boolean) => {
    if (!w) return;
    c.width = w * dpr;
    c.height = H * dpr;
    const q = c.getContext("2d")!;
    q.scale(dpr, dpr);
    if (solid) {
      q.fillStyle = css("--track-bg");
      q.fillRect(0, 0, w, H);
    }
    const { X, Y } = g;
    const text = css("--text"), dim = css("--text-dim");
    if (p.heat) {
      const { nx, ny, v, x, y, max } = p.heat;
      const img = document.createElement("canvas");
      img.width = nx;
      img.height = ny;
      const id = new ImageData(nx, ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const t = Math.min(1, Math.max(0, v[j * nx + i] / max));
        const o = 4 * ((ny - 1 - j) * nx + i);
        const m = ramp(t).match(/\d+/g)!;
        id.data[o] = +m[0]; id.data[o + 1] = +m[1]; id.data[o + 2] = +m[2]; id.data[o + 3] = Math.min(255, 900 * t);
      }
      img.getContext("2d")!.putImageData(id, 0, 0);
      q.imageSmoothingEnabled = true;
      q.drawImage(img, X.to(x[0]), Y.to(y[1]), X.to(x[1]) - X.to(x[0]), Y.to(y[0]) - Y.to(y[1]));
    }
    q.font = "11px system-ui, sans-serif";
    q.lineWidth = 1;
    const ticks = (a: Axis, n: number) => {
      const lo = Math.min(a.min, a.max), hi = Math.max(a.min, a.max);
      const out: Array<[number, boolean]> = [];
      if (a.log) {
        for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (let m = 1; m < 10; m++) {
          const v = m * 10 ** e;
          if (v >= lo * 0.999 && v <= hi * 1.001) out.push([v, m === 1 || (hi / lo < 50 && (m === 2 || m === 5))]);
        }
      } else {
        const s = niceStep((hi - lo) / n);
        for (let k = Math.ceil(lo / s - 1e-9); k * s <= hi + 1e-9 * s; k++) out.push([+(k * s).toPrecision(10), true]);
      }
      return out;
    };
    q.textAlign = "center";
    q.textBaseline = "top";
    for (const [v, m] of ticks(p.x, Math.max(3, w / 90))) {
      const x = Math.round(X.to(v)) + 0.5;
      q.strokeStyle = css(m ? "--grid-strong" : "--grid");
      q.beginPath(); q.moveTo(x, M.t); q.lineTo(x, H - M.b); q.stroke();
      if (m) { q.fillStyle = dim; q.fillText(fmt(v), x, H - M.b + 5); }
    }
    q.textAlign = "right";
    q.textBaseline = "middle";
    for (const [v, m] of ticks(p.y, Math.max(3, H / 60))) {
      const y = Math.round(Y.to(v)) + 0.5;
      q.strokeStyle = css(m ? "--grid-strong" : "--grid");
      q.beginPath(); q.moveTo(M.l, y); q.lineTo(w - M.r, y); q.stroke();
      if (m) { q.fillStyle = dim; q.fillText(fmt(v), M.l - 6, y); }
    }
    q.fillStyle = text;
    q.textAlign = "center";
    q.textBaseline = "bottom";
    q.fillText(p.x.label, (M.l + w - M.r) / 2, H - 4);
    q.save();
    q.translate(12, (M.t + H - M.b) / 2);
    q.rotate(-Math.PI / 2);
    q.textBaseline = "middle";
    q.fillText(p.y.label, 0, 0);
    q.restore();

    q.save();
    q.beginPath();
    q.rect(M.l, M.t, w - M.l - M.r, H - M.t - M.b);
    q.clip();
    for (const b of p.bars ?? []) {
      const x0 = X.to(b.x0), x1 = X.to(b.x1), y0 = Y.to(p.y.min), y1 = Y.to(b.y);
      q.fillStyle = b.color ?? css("--s1");
      q.fillRect(Math.min(x0, x1) + 1, y1, Math.max(1, Math.abs(x1 - x0) - 2), y0 - y1);
    }
    for (const s of p.points ?? []) {
      const r = s.r ?? 2.4;
      q.globalAlpha = s.x.length > 3000 ? 0.55 : 0.8;
      for (let i = 0; i < s.x.length; i++) {
        const x = X.to(s.x[i]), y = Y.to(s.y[i]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (s.cls) {
          const k = s.cls.v[i];
          q.fillStyle = Number.isFinite(k) && k >= 0 ? s.cls.colors[k] ?? dim : dim;
        } else if (s.c) q.fillStyle = Number.isFinite(s.c.v[i]) ? ramp((s.c.v[i] - s.c.min) / (s.c.max - s.c.min || 1)) : dim;
        else q.fillStyle = s.color ?? css("--s1");
        q.beginPath(); q.arc(x, y, r, 0, 7); q.fill();
      }
      q.globalAlpha = 1;
    }
    for (const l of p.lines ?? []) {
      q.strokeStyle = l.color ?? text;
      q.lineWidth = l.width ?? 1.5;
      q.setLineDash(l.dash ?? []);
      q.beginPath();
      let on = false;
      for (let i = 0; i < l.x.length; i++) {
        const x = X.to(l.x[i]), y = Y.to(l.y[i]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) { on = false; continue; }
        if (on) q.lineTo(x, y); else q.moveTo(x, y);
        on = true;
      }
      q.stroke();
      q.setLineDash([]);
      q.fillStyle = dim;
      q.textAlign = "left";
      q.textBaseline = "bottom";
      for (const t of l.ticks ?? []) {
        q.beginPath(); q.arc(X.to(t.x), Y.to(t.y), 2, 0, 7); q.fill();
        q.fillText(t.text, X.to(t.x) + 4, Y.to(t.y) - 2);
      }
      if (l.tag) {
        // Label at the last point that is inside the plot.
        const inside = (x: number, y: number) => x > M.l && x < w - M.r && y > M.t + (p.note ? 32 : 14) && y < H - M.b - 1;
        spot: for (let i = l.x.length - 1; i >= 0; i--) {
          const x1 = X.to(l.x[i]), y1 = Y.to(l.y[i]);
          // Walk back along each segment, so long lines that leave the plot still get a label.
          const px = i ? X.to(l.x[i - 1]) : x1, py = i ? Y.to(l.y[i - 1]) : y1;
          for (let k = 0; k <= 20; k++) {
            const x = x1 + ((px - x1) * k) / 21, y = y1 + ((py - y1) * k) / 21;
            if (!inside(x, y)) continue;
            q.fillStyle = text;
            q.textAlign = x > w / 2 ? "right" : "left";
            q.fillText(l.tag, x + (x > w / 2 ? -4 : 4), y - 3);
            break spot;
          }
        }
      }
    }
    q.restore();
    if (p.note) {
      q.textAlign = "right";
      q.textBaseline = "top";
      const nw = q.measureText(p.note).width;
      q.fillStyle = css("--panel");
      q.fillRect(w - M.r - nw - 8, M.t + 1, nw + 7, 15);
      q.fillStyle = dim;
      q.fillText(p.note, w - M.r - 4, M.t + 3);
    }
  };
  useEffect(() => { if (cv.current) draw(cv.current, window.devicePixelRatio || 1, false); });

  // Marker for the depth under the pointer on the log tracks.
  const mark = useMemo(() => {
    if (hover == null || tip || p.showHoverDepth === false) return null;
    for (const s of p.points ?? []) {
      if (!s.depth || s.depth.length < 2) continue;
      let b = -1, bd = 1.5;
      for (let i = 0; i < s.depth.length; i++) { const d = Math.abs(s.depth[i] - hover); if (d < bd) { bd = d; b = i; } }
      if (b >= 0 && Number.isFinite(s.x[b]) && Number.isFinite(s.y[b])) return [g.X.to(s.x[b]), g.Y.to(s.y[b])];
    }
    return null;
  }, [hover, p.points, g, tip]);

  const pos = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const near = (x: number, y: number) => {
    let best: { d: number; s: Points; i: number } | null = null;
    for (const s of p.points ?? []) for (let i = 0; i < s.x.length; i++) {
      const d = Math.hypot(g.X.to(s.x[i]) - x, g.Y.to(s.y[i]) - y);
      if (d < 9 && (!best || d < best.d)) best = { d, s, i };
    }
    return best;
  };
  const down = (e: React.PointerEvent) => {
    const [x, y] = pos(e);
    const h = (p.handles ?? []).findIndex((q) => Math.hypot(g.X.to(q.x) - x, g.Y.to(q.y) - y) < 12);
    box.current!.setPointerCapture(e.pointerId);
    drag.current = { x, y, h };
  };
  const move = (e: React.PointerEvent) => {
    const [x, y] = pos(e);
    const d = drag.current;
    if (d && d.h >= 0) return p.handles![d.h].onMove(g.X.inv(Math.min(w - M.r, Math.max(M.l, x))), g.Y.inv(Math.min(H - M.b, Math.max(M.t, y))));
    if (d && p.select) return setRect([Math.min(d.x, x), Math.min(d.y, y), Math.abs(x - d.x), Math.abs(y - d.y)]);
    const n = near(x, y);
    if (n) {
      const dep = n.s.depth?.[n.i];
      if (dep !== undefined) useHover.getState().set(dep);
      const cv = n.s.c ? `, ${n.s.c.label} ${fmt(n.s.c.v[n.i])}` : "";
      setTip({ x, y, text: n.s.label ? n.s.label(n.i) : `${dep !== undefined ? `${dep.toFixed(1)} ft: ` : ""}${fmt(n.s.x[n.i])}, ${fmt(n.s.y[n.i])}${cv}` });
    } else if (x > M.l && x < w - M.r && y > M.t && y < H - M.b && !(p.points?.length)) setTip({ x, y, text: `${fmt(g.X.inv(x))}, ${fmt(g.Y.inv(y))}` });
    else setTip(null);
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    const [x, y] = pos(e);
    if (d && d.h < 0 && Math.hypot(x - d.x, y - d.y) < 4) {
      p.onClick?.(g.X.inv(x), g.Y.inv(y));
      if (p.select) useStore.getState().patch({ brush: [] });
    } else if (rect && p.select) {
      const [a, b, rw, rh] = rect;
      const hit: number[] = [];
      let step = 0.5;
      for (const s of p.points ?? []) if (s.depth) {
        if (s.depth.length > 1) step = Math.abs(s.depth[1] - s.depth[0]) || 0.5;
        for (let i = 0; i < s.x.length; i++) {
          const u = g.X.to(s.x[i]), v = g.Y.to(s.y[i]);
          if (u >= a && u <= a + rw && v >= b && v <= b + rh) hit.push(s.depth[i]);
        }
      }
      useStore.getState().patch({ brush: intervals(hit, step), status: `${hit.length} samples selected, shaded on the logs` });
    }
    setRect(null);
  };
  const legend = [
    ...(p.points ?? []).filter((s) => s.name).map((s) => ({ n: s.name!, c: s.color ?? "var(--s1)", dot: true })),
    ...(p.lines ?? []).filter((l) => l.name).map((l) => ({ n: l.name!, c: l.color ?? "var(--text)", dot: false })),
  ];
  const cbar = p.points?.find((s) => s.c)?.c;
  const copyTable = () => {
    const rows: string[] = [];
    for (const s of p.points ?? []) {
      rows.push([s.depth ? "Depth (ft)" : "", p.x.label, p.y.label, s.c?.label ?? ""].filter(Boolean).join(","));
      for (let i = 0; i < s.x.length; i++) if (Number.isFinite(s.x[i]) && Number.isFinite(s.y[i])) rows.push([...(s.depth ? [s.depth[i]] : []), s.x[i], s.y[i], ...(s.c ? [s.c.v[i]] : [])].join(","));
    }
    for (const l of p.lines ?? []) {
      rows.push(`${l.name ?? l.tag ?? "Line"}: ${p.x.label},${p.y.label}`);
      for (let i = 0; i < l.x.length; i++) rows.push(`${l.x[i]},${l.y[i]}`);
    }
    for (const b of p.bars ?? []) rows.push(`${b.x0},${b.x1},${b.y}`);
    download(`${p.name ?? "plot"}.csv`, rows.join("\n"), "text/csv");
  };
  return (
    <figure className="plot">
      <div className="plot-box" ref={box} style={{ height: p.height ?? undefined, flex: p.height ? undefined : 1 }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { setTip(null); if (tip) useHover.getState().set(null); }}>
        <canvas ref={cv} style={{ width: w, height: H }} role="img" aria-label={`${p.name ?? "Plot"}: ${p.y.label} against ${p.x.label}`} />
        {mark && <i className="plot-mark" style={{ left: mark[0], top: mark[1] }} />}
        {(p.handles ?? []).map((h) => <i key={h.name} className="plot-handle" title={h.name} style={{ left: g.X.to(h.x), top: g.Y.to(h.y) }}><b>{h.name}</b></i>)}
        {rect && <i className="plot-rect" style={{ left: rect[0], top: rect[1], width: rect[2], height: rect[3] }} />}
        {tip && !rect && <span className="tip" style={{ left: Math.min(tip.x + 12, w - 190), top: Math.max(0, tip.y - 26) }}>{tip.text}</span>}
      </div>
      <figcaption>
        {legend.map((l, i) => <span key={i} className="key"><i style={{ background: l.c, height: l.dot ? 8 : 3, width: l.dot ? 8 : 14, borderRadius: l.dot ? 8 : 2 }} />{l.n}</span>)}
        {cbar && <span className="key">{cbar.label} {fmt(cbar.min)} <i className="cbar" style={{ background: `linear-gradient(90deg, ${RAMP.join(",")})` }} /> {fmt(cbar.max)}</span>}
        <span className="grow" />
        <button className="link" onClick={() => { const c = document.createElement("canvas"); draw(c, 3, true); c.toBlob((b) => b && download(`${p.name ?? "plot"}.png`, b)); }}>Save image</button>
        <button className="link" onClick={copyTable}>Save data</button>
      </figcaption>
    </figure>
  );
}

/** Merge sample depths into continuous intervals. */
export function intervals(d: number[], step: number): Array<[number, number]> {
  const s = d.slice().sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  for (const z of s) {
    const l = out[out.length - 1];
    if (l && z - step / 2 <= l[1] + step * 0.6) l[1] = z + step / 2;
    else out.push([z - step / 2, z + step / 2]);
  }
  return out;
}
/** Nice range covering the data, with a small margin. */
export function span(v: ArrayLike<number>, log = false): [number, number] {
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i]) && (!log || v[i] > 0)) { a = Math.min(a, v[i]); b = Math.max(b, v[i]); }
  if (!(b >= a)) return log ? [0.1, 100] : [0, 1];
  if (log) return [10 ** Math.floor(Math.log10(a) - 1e-6), 10 ** Math.ceil(Math.log10(b) + 1e-6)];
  const m = 0.05 * (b - a) || Math.abs(a) * 0.05 || 1;
  return [a - m, b + m];
}
