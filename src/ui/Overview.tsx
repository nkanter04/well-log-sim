import { useEffect, useRef, useState } from "react";
import { useStore } from "../model/store";
import { robustRange } from "../las/catalog";

const W = 38;
/** The whole logged interval at a glance: gamma ray, zones and the visible window, which can be dragged. */
export function Overview() {
  const field = useStore((s) => s.field);
  const gr = useStore((s) => s.interp.roles.gr ?? s.interp.roles.rt);
  const isLog = useStore((s) => !s.interp.roles.gr);
  const view = useStore((s) => s.view);
  const zones = useStore((s) => s.zones);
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
      // One bar per pixel row, from the mean of the samples in it.
      const sum = new Float64Array(h), n = new Float64Array(h);
      f.depths.forEach((d, i) => {
        const k = Math.floor(y(d));
        if (k >= 0 && k < h && Number.isFinite(f.values[i])) { sum[k] += f.values[i]; n[k]++; }
      });
      g.fillStyle = css("--text-dim");
      g.globalAlpha = 0.55;
      let last = NaN;
      for (let k = 0; k < h; k++) {
        const v = n[k] ? sum[k] / n[k] : last;
        last = v;
        const t = (L(v) - L(r[0])) / (L(r[1]) - L(r[0]) || 1);
        if (Number.isFinite(t)) g.fillRect(4, k, Math.max(1, Math.min(1, Math.max(0, t)) * (W - 4)), 1);
      }
      g.globalAlpha = 1;
    }
    g.fillStyle = css("--zone");
    for (const z of zones) g.fillRect(0, y(z.top), 3, Math.max(1, y(z.base) - y(z.top)));
    g.fillStyle = css("--s4");
    for (const [a, b] of brush) g.fillRect(W - 4, y(a), 4, Math.max(1, y(b) - y(a)));
  }, [field, gr, isLog, h, zones, brush]);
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
    <div className="overview" title={`${gr ?? "Whole log"}: click or drag to move the visible interval`} style={{ width: W }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const d = at(e), mid = (view.top + view.bottom) / 2;
        grab.current = d >= view.top && d <= view.bottom ? mid - d : 0;
        go(d + grab.current);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(at(e) + grab.current)}>
      <canvas ref={cv} style={{ width: W, height: h }} />
      <i style={{ top: `${a}%`, height: `${Math.max(0.8, b - a)}%` }} />
    </div>
  );
}
