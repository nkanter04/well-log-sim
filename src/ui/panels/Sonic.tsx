import { create } from "zustand";
import { useStore } from "../../model/store";
import { inputs, onGrid } from "../../model/interp";
import { bedProps } from "../../physics/nuclear";
import { brine, hydrocarbon } from "../../petro/fluids";
import { dynamicModuli, hill, substituteFluid, velocity, wood } from "../../petro/elastic";
import { tryJob } from "../../jobs/client";
import type { Waveforms, Stc } from "../../physics/sonicWave";
import { f, Grid, Hint, NumField, Section, sig } from "../kit";
import { Plot, type Line } from "../Plot";

interface SS { dtc: number; dts: number; rho: number; dtf: number; rhof: number; freq: number; radius: number; tMax: number; res: { wf: Waveforms; stc: Stc; sMax: number } | null; sw2: number; rho2: number; set: (p: Partial<SS>) => void }
const useSonic = create<SS>((set) => ({ dtc: 85, dts: 145, rho: 2.3, dtf: 200, rhof: 1.1, freq: 8, radius: 4.25, tMax: 5, res: null, sw2: 1, rho2: 0.2, set: (p) => set(p) }));

export function SonicPanel() {
  const s = useStore();
  const q = useSonic();
  const bed = s.selectedBed != null ? bedProps(s.model)[s.selectedBed] : null;
  const inp = s.field ? inputs(s) : null;
  const run = async () => {
    const sMax = Math.max(q.dtf, q.dts) * 1.25;
    const r = await tryJob("Sonic waveforms", "sonic", { rock: { vp: velocity(q.dtc), vs: velocity(q.dts), rho: q.rho, vf: velocity(q.dtf), rhof: q.rhof, radius: q.radius, freqKHz: q.freq, offsets: [10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5], tMax: q.tMax }, sMax });
    if (r) q.set({ res: { ...r, sMax } });
  };
  const cur = (m: string) => { const c = s.field?.curves.find((x) => x.mnemonic === m); return c && inp ? onGrid(c, inp.depth) : undefined; };
  const ready = inp && inp.dt && inp.dts && inp.rhob;
  const moduli = () => {
    if (!ready) return;
    const n = inp.depth.length, E = new Float64Array(n), nu = new Float64Array(n), G = new Float64Array(n), r = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const m = dynamicModuli(inp.dt![i], inp.dts![i], inp.rhob![i]);
      E[i] = m.e; nu[i] = m.nu; G[i] = m.g; r[i] = inp.dts![i] / inp.dt![i];
    }
    const t = { id: "mech", title: "Dynamic elastic" };
    s.addCurves("Elastic", [
      { mnemonic: "E_DYN", unit: "GPA", description: "Dynamic Young's modulus", values: E, depths: inp.depth, style: { track: "mech", color: "#b91c1c", min: 0, max: 80 } },
      { mnemonic: "PR_DYN", unit: "", description: "Dynamic Poisson's ratio", values: nu, depths: inp.depth, style: { track: "mech", color: "#1d4ed8", min: 0, max: 0.5 } },
      { mnemonic: "G_DYN", unit: "GPA", description: "Dynamic shear modulus", values: G, depths: inp.depth, style: { track: null, color: "#78716c", min: 0, max: 40 } },
      { mnemonic: "VPVS", unit: "", description: "Vp/Vs", values: r, depths: inp.depth, style: { track: null, color: "#7c3aed", min: 1.4, max: 2.6 } },
    ], { track: t, quiet: true });
    s.setStatus("Dynamic moduli added. They are stiffer than static ones.");
  };
  const substitute = () => {
    const ph = cur("PHIE"), sw = cur("SW"), v = cur("CSH");
    if (!ready || !ph || !sw || !v) return s.setStatus("Needs density, compressional and shear sonic, and the interpretation.");
    const p = s.interp.base, T = p.rwTempF, P = s.model.env?.psi ?? 4000, ppm = s.model.env?.salinity ?? 80000;
    const w = brine(ppm, T, P), h1 = hydrocarbon(p.rhoh, T, P), h2 = hydrocarbon(q.rho2, T, P);
    const grain = p.matrix === "limestone" ? "calcite" : p.matrix === "dolomite" ? "dolomite" : "quartz";
    const n = inp.depth.length, a = new Float64Array(n).fill(NaN), b = new Float64Array(n).fill(NaN), c = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      // Only porous, mostly shale-free rock can exchange fluid freely.
      if (!(ph[i] > 0.03) || !(v[i] < 0.5) || !Number.isFinite(sw[i])) { a[i] = inp.dt![i]; b[i] = inp.dts![i]; c[i] = inp.rhob![i]; continue; }
      const ks = hill({ [grain]: 1 - v[i], illite: v[i] }).k;
      const r = substituteFluid({ dtc: inp.dt![i], dts: inp.dts![i], rho: inp.rhob![i], phi: ph[i], ks }, wood(w, sw[i], h1), sw[i] * w.rho + (1 - sw[i]) * h1.rho, wood(w, q.sw2, h2), q.sw2 * w.rho + (1 - q.sw2) * h2.rho);
      a[i] = r.dtc; b[i] = r.dts; c[i] = r.rho;
    }
    const like = (role: "dt" | "dts" | "rhob") => ({ ...s.display[`f:${s.interp.roles[role]}`], color: "#111827" });
    s.addCurves("Fluid substitution", [
      { mnemonic: "DTC_FS", unit: "US/F", description: `Compressional slowness with Sw ${q.sw2}, hydrocarbon ${q.rho2} g/cc`, values: a, depths: inp.depth, style: like("dt") },
      { mnemonic: "DTS_FS", unit: "US/F", description: "Shear slowness after fluid substitution", values: b, depths: inp.depth, style: like("dts") },
      { mnemonic: "RHOB_FS", unit: "G/C3", description: "Bulk density after fluid substitution", values: c, depths: inp.depth, style: like("rhob") },
    ]);
    s.setStatus("Added DTC_FS, DTS_FS and RHOB_FS");
  };
  return (
    <>
      <Section title="Waveforms and coherence">
        <Grid>
          <NumField label="Compressional" unit="µs/ft" value={q.dtc} min={40} max={189} onChange={(v) => q.set({ dtc: v })} />
          <NumField label="Shear" unit="µs/ft" value={q.dts} min={60} max={800} onChange={(v) => q.set({ dts: v })} />
          <NumField label="Bulk density" unit="g/cc" value={q.rho} min={1.5} max={3.2} onChange={(v) => q.set({ rho: v })} />
          <NumField label="Mud slowness" unit="µs/ft" value={q.dtf} min={150} max={300} onChange={(v) => q.set({ dtf: v })} />
          <NumField label="Mud density" unit="g/cc" value={q.rhof} min={0.8} max={2.4} onChange={(v) => q.set({ rhof: v })} />
          <NumField label="Hole radius" unit="in" value={q.radius} min={2} max={10} onChange={(v) => q.set({ radius: v })} />
          <NumField label="Source frequency" unit="kHz" value={q.freq} min={2} max={15} onChange={(v) => q.set({ freq: v })} />
          <NumField label="Record length" unit="ms" value={q.tMax} min={2} max={8} onChange={(v) => q.set({ tMax: v })} />
        </Grid>
        <button className="full" disabled={!bed} onClick={() => bed && q.set({ dtc: +bed.flushed.dtc.toFixed(1), dts: +bed.flushed.dts.toFixed(1), rho: +bed.flushed.rhob.toFixed(3), radius: s.model.borehole.diameter / 2 })}>{bed ? `Use bed ${s.selectedBed! + 1}` : "Select a bed to use its rock"}</button>
        <button className="primary full" onClick={run} disabled={q.dts <= q.dtc * 1.16}>Run</button>
        {q.dts <= q.dtc * 1.16 && <p className="err">Shear must be at least 1.16 times slower than compressional in real rock.</p>}
        {q.dts > q.dtf && <Hint>Slow formation: shear is slower than the mud, so a monopole source makes no shear head wave.</Hint>}
        <Hint>Monopole source and eight receivers from 10 to 13.5 ft in a fluid-filled hole with no tool body.</Hint>
      </Section>
      <Section title="Along the well" open={!!s.field}>
        <button className="full" disabled={!ready} onClick={moduli}>Dynamic moduli</button>
        <h4>Replace the pore fluid (Gassmann)</h4>
        <Grid><NumField label="New Sw" value={q.sw2} min={0} max={1} onChange={(v) => q.set({ sw2: v })} /><NumField label="New hydrocarbon density" unit="g/cc" value={q.rho2} min={0.02} max={1} onChange={(v) => q.set({ rho2: v })} /></Grid>
        <button className="full" disabled={!ready} onClick={substitute}>Calculate new logs</button>
        {!ready && <Hint>Needs density, compressional and shear sonic curves.</Hint>}
        <Hint>Gassmann assumes connected pores and low frequency. It is weakest in shaly or tight rock.</Hint>
      </Section>
    </>
  );
}
export function SonicPlot() {
  const q = useSonic();
  const r = q.res;
  if (!r) return <div className="empty">Run waveforms to see arrivals and the slowness-time coherence map.</div>;
  const lines: Line[] = r.wf.w.map((w, k) => {
    const m = Math.max(...Array.from(w, Math.abs)) || 1;
    return { x: Array.from(w, (_, i) => (i * r.wf.dt) / 1000), y: Array.from(w, (v) => r.wf.offsets[k] + (0.42 * v) / m), color: "#257de0", width: 1.2 };
  });
  const heat = stcHeat(r.stc);
  const z0 = 9.6, z1 = 13.9;
  // Arrival = source peak + slanted path through the mud + formation path (µs).
  const lag = (dt: number) => 1000 / q.freq + (2 * q.radius / 12) * Math.sqrt(Math.max(0, q.dtf ** 2 - dt ** 2));
  const arr = (dt: number, tag: string): Line => ({ x: [(lag(dt) + dt * r.wf.offsets[0]) / 1000, (lag(dt) + dt * 13.5) / 1000], y: [r.wf.offsets[0], 13.5], dash: [4, 3], tag });
  return (
    <div className="stack">
      <Plot height={320} name="Waveforms" x={{ label: "Time (ms)", min: 0, max: q.tMax }} y={{ label: "Source to receiver (ft)", min: z1, max: z0 }} lines={[...lines, arr(q.dtc, "P"), ...(q.dts < q.dtf ? [arr(q.dts, "S")] : []), arr(q.dtf, "mud")]} />
      <Plot height={320} name="Coherence" x={{ label: "Slowness (µs/ft)", min: 40, max: r.sMax }} y={{ label: "Time at first receiver (ms)", min: 0, max: r.stc.time[r.stc.time.length - 1] / 1000 }}
        heat={heat} points={[{ x: r.stc.peaks.map((p) => p.dt), y: r.stc.peaks.map((p) => p.t / 1000), color: "#f47230", r: 4, name: "Picked arrivals", label: (i) => `${f(r.stc.peaks[i].dt, 1)} µs/ft, coherence ${f(r.stc.peaks[i].coh)}` }]} />
      <div className="pad"><table className="tbl"><thead><tr><th>Arrival</th><th>Slowness (µs/ft)</th><th>Coherence</th></tr></thead><tbody>{r.stc.peaks.map((p, i) => <tr key={i}><td>{near(p.dt, q)}</td><td>{f(p.dt, 1)}</td><td>{f(p.coh)}</td></tr>)}</tbody></table>
        <Hint>True values: {sig(q.dtc)} and {sig(q.dts)} µs/ft.</Hint></div>
    </div>
  );
}
const near = (dt: number, q: SS) => ([["Compressional", q.dtc], ["Shear or pseudo-Rayleigh", q.dts], ["Mud or Stoneley", q.dtf * 1.05]] as Array<[string, number]>).sort((a, b) => Math.abs(a[1] - dt) - Math.abs(b[1] - dt))[0][0];
/** Coherence is stored slowness-first; the image wants one row per time. */
function stcHeat(s: Stc) {
  const nx = s.slowness.length, ny = s.time.length;
  const v = new Float32Array(nx * ny);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) v[j * nx + i] = s.coh[i * ny + j];
  return { nx, ny, v, x: [s.slowness[0], s.slowness[nx - 1]] as [number, number], y: [0, s.time[ny - 1] / 1000] as [number, number], max: 1 };
}
