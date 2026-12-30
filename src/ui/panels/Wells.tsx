import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { exampleData, freshWell, useStore, useWork, type State, type WellData } from "../../model/store";
import { applyInterp, payTable, tvdOf } from "../../model/interp";
import { EXAMPLE_FIELD } from "../../model/example";
import { download, f, Grid, Hint, PickField, Section, Tabs, toCsv, Check } from "../kit";
import { MapsPanel, MapView, View3D } from "./Maps";
import { niceStep } from "../LogTrack";

type Mode = "logs" | "map" | "3d";
interface WS { mode: Mode; off: string[]; a: string; b: string; flat: string; tvd: boolean; top: number | null; span: number; set: (p: Partial<WS>) => void }
export const useWells = create<WS>((set) => ({ mode: "logs", off: [], a: "", b: "", flat: "", tvd: false, top: null, span: 300, set: (p) => set(p) }));
const loaded = (s: State) => s.allWells().filter((w) => w.data.field);
const names = (w: Array<{ data: WellData }>) => [...new Set(w.flatMap((x) => x.data.field!.curves.map((c) => c.mnemonic)))].sort();

export function WellsPanel() {
  const s = useWork();
  const q = useWells();
  const w = loaded(s);
  const all = names(w);
  const def = s.interp.roles;
  const zones = [...new Set(w.flatMap((x) => x.data.zones.map((z) => z.name)))];
  const rows = w.flatMap((x) => payTable({ ...s, ...x.data } as State).filter((r) => Number.isFinite(r.hpt)).map((r) => ({ well: x.data.name, r })));
  const example = () => {
    EXAMPLE_FIELD.forEach((_, i) => {
      const name = `Example ${i + 1} (synthetic)`, st = useStore.getState();
      if (st.allWells().some((x) => x.data.name === name && x.data.field)) return;
      st.newWell(exampleData(i, st.tools));
      applyInterp();
    });
    useStore.getState().setStatus("Loaded six interpreted synthetic wells on one structure, free-water level 8582.5 ft below sea level");
  };
  return (
    <>
      <Tabs value={q.mode} onChange={(mode) => q.set({ mode })} options={[["logs", "Correlation"], ["map", "Maps"], ["3d", "3D"]]} />
      <Section title="Wells" note={`${w.length} with logs`}>
        {w.map((x) => (
          <div className="row" key={x.id}>
            <Check label={x.data.name} checked={!q.off.includes(x.id)} onChange={(v) => q.set({ off: v ? q.off.filter((i) => i !== x.id) : [...q.off, x.id] })} />
            <span className="grow" />
            <button className="link" title="Go to" onClick={() => { s.switchWell(x.id); s.setModule("data"); }}>Open</button>
            <button className="link danger" onClick={() => window.confirm(`Close ${x.data.name}? Anything not saved in a project file is lost.`) && s.closeWell(x.id)}>Close</button>
          </div>
        ))}
        <button className="full" onClick={() => s.newWell({ ...freshWell(), name: `Well ${s.allWells().length + 1}` })}>New empty well</button>
        <button className="full" onClick={example}>Load the six-well synthetic field</button>
        <Hint>Opening another log file adds a well. Formation tops come from the zones set for each well under Logs, Formation zones. Zones with the same name are joined across wells.</Hint>
      </Section>
      {q.mode !== "logs" && <MapsPanel off={q.off} three={q.mode === "3d"} />}
      {q.mode === "logs" && <Section title="Display">
        <Grid>
          <PickField label="Left curve" value={q.a || def.gr || ""} options={all} onChange={(v) => q.set({ a: v })} />
          <PickField label="Right curve" value={q.b || def.rt || ""} options={all} onChange={(v) => q.set({ b: v })} />
          <PickField label="Line up on top of" value={q.flat} empty="nothing (true depth)" options={zones} onChange={(v) => q.set({ flat: v, top: null })} />
        </Grid>
        <Check label="Use true vertical depth" checked={q.tvd} onChange={(v) => q.set({ tvd: v, top: null })} />
        <Hint>Wheel to scroll, Ctrl+wheel to zoom.</Hint>
      </Section>}
      {q.mode === "logs" && rows.length > 0 && (
        <Section title="Net pay by well">
          <div className="scroll"><table className="tbl"><thead><tr><th>Well</th><th>Zone</th><th>Gross</th><th>Pay</th><th>φ</th><th>Sw</th><th>HC ft</th></tr></thead><tbody>
            {rows.map(({ well, r }, i) => <tr key={i}><td>{well}</td><td>{r.zone.name}</td><td>{f(r.gross, 1)}</td><td>{f(r.pay, 1)}</td><td>{f(r.phi, 3)}</td><td>{f(r.sw, 3)}</td><td>{f(r.hpt)}</td></tr>)}
          </tbody></table></div>
          <button className="link" onClick={() => download("wells_net_pay.csv", toCsv([["Well", "Zone", "Gross (ft)", "Pay (ft)", "Porosity", "Sw", "Hydrocarbon thickness (ft)"], ...rows.map(({ well, r }) => [well, r.zone.name, r.gross, r.pay, r.phi, r.sw, r.hpt])]), "text/csv")}>Save table</button>
          <Hint>Each well uses its own parameters and cutoffs.</Hint>
        </Section>
      )}
    </>
  );
}

export function WellsView() {
  const { mode, off } = useWells();
  return mode === "map" ? <MapView off={off} /> : mode === "3d" ? <View3D off={off} /> : <Correlation />;
}
function Correlation() {
  const s = useWork();
  const q = useWells();
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const wells = loaded(s).filter((w) => !q.off.includes(w.id));
  const data = useMemo(() => wells.map((w) => {
    const D = (d: number) => (q.tvd ? tvdOf(w.data.survey, d) : d);
    const ref = q.flat ? w.data.zones.find((z) => z.name === q.flat) : undefined;
    const zero = ref ? D(ref.top) : 0;
    const role = w.data.interp.roles;
    const c = (m: string) => { const k = w.data.field!.curves.find((x) => x.mnemonic === m); return k ? { k, st: w.data.display[`f:${k.mnemonic}`], y: k.depths.map((d) => D(d) - zero) } : null; };
    return { id: w.id, name: w.data.name, missing: !!q.flat && !ref, a: c(q.a || role.gr || ""), b: c(q.b || role.rt || ""), zones: w.data.zones.map((z) => ({ name: z.name, top: D(z.top) - zero, base: D(z.base) - zero })), top: D(w.data.field!.top) - zero, bot: D(w.data.field!.bottom) - zero };
  }), [s.wells, s.activeWell, s.field, s.zones, s.display, s.survey, q.off, q.a, q.b, q.flat, q.tvd]);
  const lo = q.top ?? (q.flat ? -q.span / 3 : data.find((d) => d.id === s.activeWell)?.top ?? Math.min(...data.map((d) => d.top)));
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), k = (e.clientY - r.top - 44) / Math.max(1, r.height - 44);
      if (e.ctrlKey || e.metaKey) {
        const n = Math.min(20000, Math.max(5, q.span * Math.exp(e.deltaY * 0.0015)));
        q.set({ span: n, top: lo + k * (q.span - n) });
      } else q.set({ top: lo + (e.deltaY / r.height) * q.span });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [lo, q.span]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !size.w || !data.length) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const H0 = 44, AX = 58, gap = 34, cw = (size.w - AX - gap * (data.length - 1)) / data.length;
    const Y = (d: number) => H0 + ((d - lo) / q.span) * (size.h - H0);
    g.font = "11px system-ui, sans-serif";
    const step = niceStep(q.span / 10);
    for (let d = Math.ceil(lo / step) * step; d < lo + q.span; d += step) {
      const y = Math.round(Y(d)) + 0.5;
      g.fillStyle = css("--text-dim"); g.textAlign = "right"; g.textBaseline = "middle";
      g.fillText(String(+d.toFixed(2)), AX - 6, y);
      g.strokeStyle = css("--grid");
      g.beginPath(); g.moveTo(AX, y); g.lineTo(size.w, y); g.stroke();
    }
    /** Shortens a label to its space, or drops it when nothing readable fits. */
    const cut = (t: string, w: number) => {
      if (g.measureText(t).width <= w) return t;
      let n = t.length;
      while (n > 0 && g.measureText(`${t.slice(0, n)}…`).width > w) n--;
      return n > 2 ? `${t.slice(0, n)}…` : "";
    };
    data.forEach((w, i) => {
      const x0 = AX + i * (cw + gap), half = cw / 2;
      g.fillStyle = css("--track-bg"); g.globalAlpha = 0.6; g.fillRect(x0, H0, cw, size.h - H0); g.globalAlpha = 1;
      g.strokeStyle = css("--border"); g.strokeRect(x0 + 0.5, H0 + 0.5, cw - 1, size.h - H0);
      g.beginPath(); g.moveTo(x0 + half, H0); g.lineTo(x0 + half, size.h); g.stroke();
      g.textAlign = "left"; g.textBaseline = "top"; g.fillStyle = css("--text"); g.font = "600 12px system-ui, sans-serif";
      g.fillText(cut(w.missing ? `${w.name} (no top)` : w.name, cw - 8), x0 + 4, 4);
      g.font = "11px system-ui, sans-serif";
      [w.a, w.b].forEach((k, j) => {
        if (!k?.st) return;
        const l = x0 + j * half;
        g.fillStyle = k.st.color; g.fillRect(l + 4, 30, 8, 3);
        g.fillStyle = css("--text-dim"); g.fillText(cut(half > 110 ? `${k.k.mnemonic} ${k.st.min} to ${k.st.max}` : k.k.mnemonic, half - 17), l + 15, 25);
        const L = k.st.log ? Math.log10 : (v: number) => v, m0 = L(k.st.min), m1 = L(k.st.max);
        g.save(); g.beginPath(); g.rect(l, H0, half, size.h - H0); g.clip();
        g.strokeStyle = k.st.color; g.lineWidth = 1.2; g.beginPath();
        let on = false;
        for (let n = 0; n < k.y.length; n++) {
          const v = k.k.values[n];
          if (!Number.isFinite(v) || k.y[n] < lo - step || k.y[n] > lo + q.span + step) { on = false; continue; }
          const x = l + ((L(v) - m0) / (m1 - m0)) * half, y = Y(k.y[n]);
          if (on) g.lineTo(x, y); else g.moveTo(x, y);
          on = true;
        }
        g.stroke(); g.restore();
      });
      g.lineWidth = 1.5;
      const next = data[i + 1];
      for (const z of w.zones) {
        g.strokeStyle = css("--zone");
        for (const k of ["top", "base"] as const) {
          const y = Y(z[k]);
          if (y > H0) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + cw, y); g.stroke(); }
        }
        const n = next?.zones.find((x) => x.name === z.name);
        if (n) {
          g.save(); g.beginPath(); g.rect(x0 + cw, H0, gap, size.h); g.clip();
          g.fillStyle = css("--brush"); g.beginPath();
          g.moveTo(x0 + cw, Y(z.top)); g.lineTo(x0 + cw + gap, Y(n.top)); g.lineTo(x0 + cw + gap, Y(n.base)); g.lineTo(x0 + cw, Y(z.base)); g.fill();
          for (const k of ["top", "base"] as const) { g.beginPath(); g.moveTo(x0 + cw, Y(z[k])); g.lineTo(x0 + cw + gap, Y(n[k])); g.stroke(); }
          g.restore();
        }
        const yt = Y(z.top);
        if (yt > H0 && yt < size.h) { g.fillStyle = css("--text"); g.textBaseline = "top"; g.fillText(z.name, x0 + 4, yt + 3, half - 8); }
      }
      g.lineWidth = 1;
    });
  });
  return (
    <section className="wells-view" ref={box}>
      {data.length ? <canvas ref={cv} className="layer" role="img" aria-label="Logs of all wells side by side, with zones joined" /> : <div className="empty">Open two or more log files to line them up here.</div>}
    </section>
  );
}
