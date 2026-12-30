import { useEffect, useRef, useState } from "react";
import { useStore } from "../model/store";
import { robustRange } from "../las/catalog";
import { depthTicks } from "./LogTrack";
import { depthUnit, useUi } from "./ui";

const W = 58;
/** The whole logged interval at a glance: one log, and a red bar for the visible part, which can be dragged. */
export function Overview({ head }: { head: number }) {
  const metric = useUi((u) => u.metric);
  const ioo = useStore((s) => s.ioo);
  const field = useStore((s) => s.field);
  const gr = useStore((s) => s.interp.roles.gr ?? s.interp.roles.rt);
  const isLog = useStore((s) => !s.interp.roles.gr);
  const view = useStore((s) => s.view);
  const brush = useStore((s) => s.brush);
  const cv = useRef<HTMLCanvasElement>(null);
  const [h, setH] = useState(0);
  const grab = useRef(0);
  useEffect(() => {
    const el = cv.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!field]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !h || !field) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const y = (d: number) => ((d - field.top) / (field.bottom - field.top)) * h;
    const f = field.curves.find((x) => x.mnemonic === gr);
    const L = isLog ? Math.log10 : (v: number) => v;
    const r = f && robustRange(f.values);
    if (f && r) {
      // One point per pixel row, from the mean of the samples in it.
      const sum = new Float64Array(h), n = new Float64Array(h);
      f.depths.forEach((d, i) => {
        const k = Math.floor(y(d));
        if (k >= 0 && k < h && Number.isFinite(f.values[i])) { sum[k] += f.values[i]; n[k]++; }
      });
      g.strokeStyle = "#5fa52c";
      g.beginPath();
      for (let k = 0; k < h; k++) {
        const t = n[k] ? (L(sum[k] / n[k]) - L(r[0])) / (L(r[1]) - L(r[0]) || 1) : NaN;
        if (Number.isFinite(t)) g.lineTo(3 + Math.min(1, Math.max(0, t)) * (W - 6), k + 0.5);
      }
      g.stroke();
    }
    g.fillStyle = "#111";
    g.font = "11px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const all = { top: field.top, bottom: field.bottom }, u = depthUnit(metric);
    let last = -99;
    for (const { d, major } of depthTicks(all, metric)) {
      if (!major || y(d) - last < 22 || y(d) < 7 || y(d) > h - 7) continue;
      last = y(d);
      g.fillText((d * u.k).toFixed(0), W / 2, last);
    }
    g.fillStyle = css("--s4");
    for (const [a, b] of brush) g.fillRect(W - 4, y(a), 4, Math.max(1, y(b) - y(a)));
    if (ioo) {
      g.strokeStyle = css("--ioo");
      g.setLineDash([5, 3]);
      g.lineWidth = 2;
      for (const d of ioo) { g.beginPath(); g.moveTo(0, y(d)); g.lineTo(W, y(d)); g.stroke(); }
    }
  }, [field, gr, isLog, h, brush, ioo, metric]);
  if (!field) return null;
  const all = field.bottom - field.top || 1;
  const pc = (d: number) => ((d - field.top) / all) * 100;
  const a = Math.max(0, pc(view.top)), b = Math.min(100, pc(view.bottom));
  const at = (e: React.PointerEvent) => {
    const q = e.currentTarget.getBoundingClientRect();
    return field.top + ((e.clientY - q.top) / q.height) * all;
  };
  const go = (mid: number) => {
    const v = useStore.getState().view, half = (v.bottom - v.top) / 2;
    useStore.getState().setView({ top: mid - half, bottom: mid + half });
  };
  return (
    <div className="overview" style={{ paddingTop: head }} title={`${gr ?? "Whole log"}: click or drag to move the visible interval`}>
      <div className="over-in"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const d = at(e), mid = (view.top + view.bottom) / 2;
          grab.current = d >= view.top && d <= view.bottom ? mid - d : 0;
          go(d + grab.current);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(at(e) + grab.current)}>
        <div className="over-bar"><i style={{ top: `${a}%`, height: `${Math.max(1, b - a)}%` }} /></div>
        <div className="over-log" style={{ width: W }}><canvas ref={cv} style={{ width: W, height: h }} /></div>
      </div>
    </div>
  );
}
