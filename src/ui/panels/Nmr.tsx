import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { inputs } from "../../model/interp";
import { onGrid } from "../../model/interp";
import { bedIndexAt } from "../../physics/live";
import { volumes } from "../../petro/compose";
import { echoTrain, invertEchoes, nmrLogs, T2_AXIS, T2_BINS, t2Distribution, type NmrRock } from "../../physics/nmr";
import { useHover } from "../../model/store";
import { nearest } from "../columns";
import { f, Grid, Hint, NumField, PickField, Section, sig } from "../kit";
import { Plot } from "../Plot";
import type { State } from "../../model/store";

interface NS { swir: number; t2: number; cutoff: number; noise: number; te: number; alpha: number; cs: number; cc: number; from: "logs" | "beds"; depth: number | null; set: (p: Partial<NS>) => void }
const useNmr = create<NS>((set) => ({ swir: 0.15, t2: 250, cutoff: 33, noise: 0.004, te: 0.6, alpha: 1, cs: 4, cc: 10, from: "logs", depth: null, set: (p) => set(p) }));

/** Rock description for the NMR model at every sample. */
function rocks(s: State, q: NS): { depth: Float64Array; at: (i: number) => NmrRock | null } | null {
  const tempF = s.model.env?.tempF ?? 180, hcRho = s.model.env?.hcRho ?? s.interp.base.rhoh;
  const mk = (phie: number, csh: number, sw: number, phish: number): NmrRock | null => {
    if (![phie, csh, sw].every(Number.isFinite)) return null;
    const w = phie * sw, bvi = Math.min(w, phie * q.swir);
    // Larger pores relax more slowly; tie the free-water peak to porosity.
    return { clayWater: csh * phish, bvi, ffiWater: w - bvi, hc: phie - w, hcRho, t2Large: q.t2 * (phie > 0 ? Math.max(0.1, phie / Math.max(0.05, 1 - csh) / 0.25) : 1), tempF };
  };
  if (q.from === "logs") {
    const i = s.field && inputs(s);
    const c = (m: string) => { const x = s.field?.curves.find((y) => y.mnemonic === m); return x && i ? onGrid(x, i.depth) : undefined; };
    const p = c("PHIE"), v = c("CSH"), w = c("SW");
    if (!i || !p || !v || !w) return null;
    return { depth: i.depth, at: (k) => mk(p[k], v[k], w[k], s.interp.base.sw.phish) };
  }
  if (!s.model.beds.some((b) => b.comp)) return null;
  const top = s.field?.top ?? s.view.top, bot = s.field?.bottom ?? s.view.bottom;
  const n = Math.min(4000, Math.floor((bot - top) * 2) + 1);
  const depth = Float64Array.from({ length: n }, (_, i) => top + (i * (bot - top)) / (n - 1));
  return { depth, at: (k) => { const c = s.model.beds[bedIndexAt(s.model.boundaries, depth[k])].comp; if (!c) return null; const v = volumes(c); return mk(v.phie, v.csh, c.sw, c.phish); } };
}

export function NmrPanel() {
  const s = useWork();
  const q = useNmr();
  const r = rocks(s, q);
  const run = () => {
    if (!r) return;
    const n = r.depth.length;
    const dist = new Float32Array(n * T2_BINS);
    const o = { TCMR: new Float64Array(n).fill(NaN), CBW: new Float64Array(n).fill(NaN), BVI: new Float64Array(n).fill(NaN), FFI: new Float64Array(n).fill(NaN), T2LM: new Float64Array(n).fill(NaN), KSDR: new Float64Array(n).fill(NaN), KTIM: new Float64Array(n).fill(NaN) };
    for (let i = 0; i < n; i++) {
      const k = r.at(i);
      if (!k) continue;
      const d = t2Distribution(k);
      dist.set(d, i * T2_BINS);
      const l = nmrLogs(d, q.cutoff, q.cs, q.cc);
      o.TCMR[i] = l.phi; o.CBW[i] = l.cbw; o.BVI[i] = l.bvi; o.FFI[i] = l.ffi; o.T2LM[i] = l.t2lm; o.KSDR[i] = l.kSdr; o.KTIM[i] = l.kCoates;
    }
    s.ensureTrack({ id: "t2", title: "T2 distribution", kind: "t2" });
    s.ensureTrack({ id: "nmrphi", title: "NMR porosity" });
    s.ensureTrack({ id: "perm", title: "Permeability", width: 0.8 });
    const st = (track: string | null, color: string, min: number, max: number, log = false) => ({ track, color, min, max, log });
    s.addCurves("NMR simulation", [
      { mnemonic: "TCMR", unit: "V/V", description: "NMR total porosity", values: o.TCMR, depths: r.depth, style: st("nmrphi", "#334155", 0.4, 0) },
      { mnemonic: "CBW", unit: "V/V", description: "Clay-bound water", values: o.CBW, depths: r.depth, style: st("nmrphi", "#7d8a55", 0.4, 0) },
      { mnemonic: "BVI", unit: "V/V", description: "Capillary-bound water", values: o.BVI, depths: r.depth, style: st("nmrphi", "#2563eb", 0.4, 0) },
      { mnemonic: "FFI", unit: "V/V", description: "Free fluid", values: o.FFI, depths: r.depth, style: st("nmrphi", "#15803d", 0.4, 0) },
      { mnemonic: "T2LM", unit: "MS", description: "Logarithmic mean T2", values: o.T2LM, depths: r.depth, style: st(null, "#7c3aed", 0.3, 3000, true) },
      { mnemonic: "KSDR", unit: "MD", description: "SDR permeability", values: o.KSDR, depths: r.depth, style: st("perm", "#0f766e", 0.01, 10000, true) },
      { mnemonic: "KTIM", unit: "MD", description: "Timur-Coates permeability from NMR", values: o.KTIM, depths: r.depth, style: st("perm", "#be185d", 0.01, 10000, true) },
    ]);
    s.patch({ t2: { depths: r.depth, dist }, status: "Simulated NMR distributions and logs" });
  };
  return (
    <>
      <Section title="NMR simulation">
        <PickField label="Rock from" value={q.from} options={[{ id: "logs", name: "Interpretation curves" }, { id: "beds", name: "Model beds" }]} onChange={(v) => q.set({ from: v as "logs" })} />
        {!r && <p className="err">{q.from === "logs" ? "Run the interpretation first, or use model beds." : "Give beds a rock makeup in the Earth model first."}</p>}
        <Grid>
          <NumField label="Irreducible Sw" value={q.swir} min={0.01} max={0.9} onChange={(v) => q.set({ swir: v })} />
          <NumField label="Large-pore T2" unit="ms" title="For water in rock of 25 % porosity; scaled with porosity" value={q.t2} min={35} max={2500} onChange={(v) => q.set({ t2: v })} />
          <NumField label="Free-fluid cutoff" unit="ms" title="33 ms for sandstone, about 92 ms for carbonate" value={q.cutoff} min={4} max={1000} onChange={(v) => q.set({ cutoff: v })} />
          <NumField label="SDR constant" value={q.cs} min={0.01} onChange={(v) => q.set({ cs: v })} />
          <NumField label="Coates constant" value={q.cc} min={1} onChange={(v) => q.set({ cc: v })} />
        </Grid>
        <button className="primary full" disabled={!r} onClick={run}>Simulate along the well</button>
        <Hint>Both permeability equations assume water-wet rock. Oil and gas shift the T2 mean, which upsets the SDR estimate.</Hint>
      </Section>
      <Section title="Echo train at one depth">
        <button className="full" disabled={!r} onClick={() => s.patch({ pick: { label: "Click a depth", done: (d) => q.set({ depth: d }) } })}>{q.depth == null ? "Pick a depth" : `${f(q.depth, 1)} ft, pick another`}</button>
        <Grid cols={3}>
          <NumField label="Noise" unit="v/v" value={q.noise} min={0} max={0.1} onChange={(v) => q.set({ noise: v })} />
          <NumField label="Echo spacing" unit="ms" value={q.te} min={0.1} max={5} onChange={(v) => q.set({ te: v })} />
          <NumField label="Smoothing" value={q.alpha} min={0.001} onChange={(v) => q.set({ alpha: v })} />
        </Grid>
        <Hint>Shows how noise and smoothing change the distribution recovered from the echoes.</Hint>
      </Section>
    </>
  );
}

export function NmrPlot() {
  const s = useWork();
  useStore((q) => q.view);
  const q = useNmr();
  const hover = useHover((x) => x.depth);
  const r = rocks(s, q);
  if (!r) return <div className="empty">Choose a rock source on the left.</div>;
  const z = q.depth ?? hover ?? (s.view.top + s.view.bottom) / 2;
  const i = nearest(r.depth, z);
  const k = r.at(i);
  if (!k) return <div className="empty">No rock description at {f(z, 1)} ft. Hover over another depth.</div>;
  const d = t2Distribution(k);
  const e = echoTrain(d, q.te, 1000, q.noise, 5);
  const inv = invertEchoes(e, q.alpha);
  const a = nmrLogs(d, q.cutoff, q.cs, q.cc), b = nmrLogs(inv, q.cutoff, q.cs, q.cc);
  const top = Math.max(...d, ...inv) * 1.15;
  return (
    <div className="stack">
      <Plot height={300} name="T2 distribution" x={{ label: "T2 (ms)", min: 0.3, max: 3000, log: true }} y={{ label: "Porosity per bin (v/v)", min: 0, max: top }} lines={[{ x: T2_AXIS, y: d, color: "#257de0", width: 2.2, name: "True" }, { x: T2_AXIS, y: inv, color: "#f47230", width: 2.2, name: "Recovered from echoes" }, { x: [3, 3], y: [0, top], dash: [4, 3], tag: "clay" }, { x: [q.cutoff, q.cutoff], y: [0, top], dash: [4, 3], tag: "free fluid" }]} note={`${f(r.depth[i], 1)} ft`} />
      <Plot height={250} name="Echo train" x={{ label: "Time (ms)", min: 0, max: 1000 * q.te }} y={{ label: "Signal (v/v)", min: -0.03, max: Math.max(0.05, a.phi * 1.15) }} points={[{ x: e.t, y: e.y, r: 1.2, color: "#257de0" }]} />
      <div className="pad"><table className="tbl"><thead><tr><th /><th>Total φ</th><th>Clay</th><th>Bound</th><th>Free</th><th>T2 mean (ms)</th><th>k SDR</th><th>k Coates</th></tr></thead><tbody>
        {([["True", a], ["Recovered", b]] as const).map(([n, l]) => <tr key={n}><td>{n}</td><td>{f(l.phi, 3)}</td><td>{f(l.cbw, 3)}</td><td>{f(l.bvi, 3)}</td><td>{f(l.ffi, 3)}</td><td>{sig(l.t2lm)}</td><td>{l.kSdr < 1e-3 ? "< 0.001" : sig(l.kSdr)}</td><td>{l.kCoates < 1e-3 ? "< 0.001" : sig(l.kCoates)}</td></tr>)}
      </tbody></table></div>
    </div>
  );
}
