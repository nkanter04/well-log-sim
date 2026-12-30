import { create } from "zustand";
import { useWork } from "../../model/store";
import { assignRole, DEFAULT_STRESS, estimateShear, inInterval, runStress, workspace, type StressSetup } from "../../model/additions";
import { tvdOf } from "../../model/interp";
import { robustRange } from "../../las/catalog";
import { compactionTrend, impedance, toPpg } from "../../petro/mechanics";
import { Check, f, Grid, Hint, NumField, PickField, Section, sig, Tabs } from "../kit";
import { Plot, span, type Line } from "../Plot";
import { NeedLogs } from "./Interpret";
import { attempt, IntervalField, style } from "./shared";

interface GS { tab: "elastic" | "stress"; color: "SW" | "CSH" | "PHIE"; axes: "ai" | "lm"; zone: string; q: StressSetup; trendZone: string; trendNote: string; ppg: boolean; shear: { well: string; text: string } | null; set: (p: Partial<GS>) => void }
export const useMech = create<GS>((set) => ({ tab: "elastic", color: "SW", axes: "ai", zone: "", q: DEFAULT_STRESS, trendZone: "", trendNote: "", ppg: true, shear: null, set: (p) => set(p) }));

export function MechanicsPanel() {
  const s = useWork();
  const m = useMech();
  if (!s.field) return <NeedLogs />;
  return (
    <>
      <Tabs value={m.tab} onChange={(tab) => m.set({ tab })} options={[["elastic", "Elastic logs"], ["stress", "Stress and strength"]]} />
      {m.tab === "elastic" ? <Elastic /> : <Stress />}
    </>
  );
}

function Elastic() {
  const s = useWork();
  const m = useMech();
  const w = workspace(s)!, { inp } = w;
  const roles = s.interp.roles;
  const shear = () => attempt(() => {
    const r = estimateShear(s);
    if (!r) throw new Error("Needs density, compressional sonic and the interpretation.");
    const like = s.display[`f:${roles.dts ?? roles.dt}`];
    s.addCurves("Elastic", [{ mnemonic: "DTS_EST", unit: "US/F", description: "Shear slowness estimated from compressional, shale and fluids", values: r.dts, depths: r.depth, family: "sonic", style: { ...style("sonic", "#7b8794", 240, 40), ...(roles.dts ? { min: like.min, max: like.max, track: like.track } : {}) } }]);
    m.set({ shear: { well: s.activeWell, text: r.check ? `Against the measured shear log: average difference ${f(r.check.bias, 1)} µs/ft, RMS ${f(r.check.rms, 1)} µs/ft.` : "There is no measured shear log to check it against." } });
    s.setStatus("Added DTS_EST");
  });
  const run = () => {
    if (!inp.dt || !inp.dts || !inp.rhob) return;
    const r = Array.from(inp.dt, (d, i) => impedance(d, inp.dts![i], inp.rhob![i]));
    const c = (mnemonic: string, unit: string, description: string, k: keyof (typeof r)[0], color: string, a: number, b: number, on = true) => ({ mnemonic, unit, description, values: Float64Array.from(r, (x) => x[k]), depths: w.g, style: style(on ? "imp" : null, color, a, b) });
    s.addCurves("Elastic", [
      c("AI", "KM/S.G/CC", "Compressional impedance", "ai", "#1d4ed8", 4, 16), c("SI", "KM/S.G/CC", "Shear impedance", "si", "#be185d", 0, 12),
      c("VPVS", "", "Vp/Vs", "vpvs", "#7c3aed", 1.4, 2.6, false), c("LAMRHO", "GPA.G/CC", "Lambda-rho", "lr", "#0e7490", 0, 100, false), c("MURHO", "GPA.G/CC", "Mu-rho", "mr", "#b45309", 0, 100, false),
    ], { track: { id: "imp", title: "Impedance", width: 0.8 }, quiet: true });
    s.setStatus("Added impedances, Vp/Vs, lambda-rho and mu-rho");
  };
  return (
    <>
      <Section title="Shear from compressional" open={!roles.dts || roles.dts === "DTS_EST"}>
        <button className="primary full" disabled={!inp.dt || !inp.rhob || !w.cur("CSH")} onClick={shear}>Estimate shear slowness</button>
        {!w.cur("CSH") && <Hint>Run the interpretation first.</Hint>}
        {m.shear?.well === s.activeWell && <p>{m.shear.text}</p>}
        {w.cur("DTS_EST") && roles.dts !== "DTS_EST" && <button className="full" onClick={() => assignRole("dts", "DTS_EST")}>Use it as the shear log{roles.dts ? ` instead of ${roles.dts}` : ""}</button>}
        <Hint>Greenberg and Castagna trends for sandstone, limestone, dolomite and shale, mixed by volume, with hydrocarbon handled by Gassmann. Soft or fractured rock departs from these trends.</Hint>
      </Section>
      <Section title="Impedance logs">
        <button className="primary full" disabled={!inp.dt || !inp.dts || !inp.rhob} onClick={run}>Calculate</button>
        <Grid>
          <PickField label="Plot" value={m.axes} options={[{ id: "ai", name: "Impedance and Vp/Vs" }, { id: "lm", name: "Lambda-rho and mu-rho" }]} onChange={(v) => m.set({ axes: v as "ai" })} />
          <PickField label="Color by" value={m.color} options={[{ id: "SW", name: "Water saturation" }, { id: "CSH", name: "Shale volume" }, { id: "PHIE", name: "Porosity" }]} onChange={(v) => m.set({ color: v as "SW" })} />
          <IntervalField value={m.zone} onChange={(v) => m.set({ zone: v })} />
        </Grid>
        <Hint>Where the colors separate, seismic impedance can tell those rocks or fluids apart. Try new fluids under Sonic, Along the well.</Hint>
      </Section>
    </>
  );
}

function Stress() {
  const s = useWork();
  const m = useMech();
  const { inp, g, cur } = workspace(s)!;
  const q = m.q, up = (p: Partial<StressSetup>) => m.set({ q: { ...q, ...p } });
  const ready = inp.rhob && inp.dt && inp.dts;
  const top = tvdOf(s.survey, g[0]);
  const inc = s.survey ? Math.max(...s.survey.stations.filter((x) => x.md >= g[0] - 500 && x.md <= g[g.length - 1] + 500).map((x) => x.inc), 0) : 0;
  const measured = s.pressures.filter((p) => p.fluid !== "skip" && p.p > 0).map((p) => p.p / (tvdOf(s.survey, p.depth) - q.airGap)).sort((a, b) => a - b);
  const eaton = q.pore !== "gradient";
  const fit = () => attempt(() => {
    const v = cur("CSH"), x = q.pore === "sonic" ? inp.dt : inp.rt, inside = inInterval(s, m.trendZone);
    if (!v || !x) throw new Error("Needs the interpretation and the chosen log.");
    const id = Array.from(g.keys()).filter((i) => v[i] > 0.7 && inside(g[i]));
    const t = compactionTrend(id.map((i) => tvdOf(s.survey, g[i])), id.map((i) => x[i]));
    const wrong = q.pore === "sonic" ? t.b >= 0 : t.b <= 0;
    up({ trend: { a: t.a, b: t.b } });
    m.set({ trendNote: `${t.n} shale samples.${wrong ? " The trend runs the wrong way with depth for normal compaction. Use a longer, normally pressured interval." : ""}` });
  });
  const run = () => attempt(() => {
    const o = runStress(s, q);
    if (!o) throw new Error("Needs density, compressional and shear sonic.");
    if (!o.pp.some(Number.isFinite)) throw new Error("No pore pressure. Fit the shale trend, and check that the well has shale.");
    const c = (mnemonic: string, unit: string, description: string, values: Float64Array, st: ReturnType<typeof style>) => ({ mnemonic, unit, description, values, depths: o.depth, style: st });
    const w = (a: Float64Array) => a.map((p, i) => toPpg(p, o.tvd[i]));
    const psi = robustRange(o.sv, 0, 1) ?? [0, 10000], P = Math.ceil(psi[1] / 1000) * 1000;
    s.addCurves("Mechanics", [
      c("SV", "PSI", "Vertical stress", o.sv, style("stress", "#7b8794", 0, P)), c("PP", "PSI", "Pore pressure", o.pp, style("stress", "#257de0", 0, P)),
      c("SHMIN", "PSI", "Smaller horizontal stress", o.sMin, style("stress", "#f47230", 0, P)), c("SHMAX", "PSI", "Larger horizontal stress", o.sMax, style("stress", "#b45309", 0, P)),
      c("PP_MW", "PPG", "Pore pressure as mud weight", w(o.pp), style("mudw", "#257de0", 6, 22)), c("COLL_MW", "PPG", "Mud weight below which the wall fails", w(o.collapse), style("mudw", "#ec4647", 6, 22)),
      c("FRAC_MW", "PPG", "Mud weight equal to the smaller horizontal stress", w(o.sMin), style("mudw", "#f47230", 6, 22)), c("SV_MW", "PPG", "Vertical stress as mud weight", w(o.sv), style("mudw", "#7b8794", 6, 22)),
      c("UCS", "PSI", "Unconfined compressive strength", o.ucs, style("strength", "#6a4ce2", 0, 20000)), c("FRIC", "DEG", "Friction angle", o.angle, style(null, "#78716c", 0, 60)),
      c("BRIT", "V/V", "Brittleness index", o.brit, style("strength", "#00b894", 0, 1)),
    ], { track: { id: "stress", title: "Stress" }, quiet: true });
    s.ensureTrack({ id: "mudw", title: "Safe mud weight" });
    s.ensureTrack({ id: "strength", title: "Strength", width: 0.8 });
    s.setStatus("Added stress, strength and mud weight curves");
  });
  return (
    <>
      <Section title="Vertical stress">
        <Grid cols={2}>
          <NumField label="Mean density above the log" unit="g/cc" value={q.rhoAbove} min={1.5} max={2.8} onChange={(v) => up({ rhoAbove: v })} />
          <NumField label="Water depth" unit="ft" value={q.waterDepth} min={0} onChange={(v) => up({ waterDepth: v })} />
          <NumField label="Rig floor above sea or ground" unit="ft" value={q.airGap} min={0} onChange={(v) => up({ airGap: v })} />
        </Grid>
        <Hint>The log starts at {f(top, 0)} ft, so {top > 1000 ? "most of this stress comes from the density you assume above it" : "little of this stress is assumed"}.</Hint>
      </Section>
      <Section title="Pore pressure">
        <PickField label="From" value={q.pore} options={[{ id: "gradient", name: "A constant gradient" }, { id: "sonic", name: "Shale sonic (Eaton)" }, { id: "resistivity", name: "Shale resistivity (Eaton)" }]} onChange={(v) => { up({ pore: v as "sonic", exponent: v === "resistivity" ? 1.2 : 3, trend: null }); m.set({ trendNote: "" }); }} />
        <Grid>
          {eaton ? <><NumField label="Normal gradient" unit="psi/ft" value={q.normal} min={0.4} max={0.6} onChange={(v) => up({ normal: v })} /><NumField label="Exponent" value={q.exponent} min={0.3} max={6} onChange={(v) => up({ exponent: v })} /><IntervalField label="Normal shale in" value={m.trendZone} onChange={(v) => m.set({ trendZone: v })} /></>
            : <NumField label="Gradient" unit="psi/ft" value={q.grad} min={0.05} max={1.1} onChange={(v) => up({ grad: v })} />}
        </Grid>
        {eaton && <button className="full" onClick={fit}>{q.trend ? "Fit the shale trend again" : "Fit the shale trend"}</button>}
        {eaton && m.trendNote && <p className={/wrong/.test(m.trendNote) ? "err" : ""}>{m.trendNote}</p>}
        {!eaton && measured.length > 0 && <button className="full" onClick={() => up({ grad: +measured[measured.length >> 1].toFixed(4) })}>Use the {measured.length} measured pressures ({f(measured[measured.length >> 1], 3)} psi/ft)</button>}
      </Section>
      <Section title="Horizontal stress and strength">
        <Grid cols={2}>
          <NumField label="Biot coefficient" value={q.biot} min={0.3} max={1} onChange={(v) => up({ biot: v })} />
          <NumField label="Static over dynamic modulus" value={q.staticRatio} min={0.1} max={1} onChange={(v) => up({ staticRatio: v })} />
          <NumField label="Tectonic strain, smaller" unit="microstrain" value={q.strainMin} onChange={(v) => up({ strainMin: v })} />
          <NumField label="Tectonic strain, larger" unit="microstrain" value={q.strainMax} onChange={(v) => up({ strainMax: v })} />
        </Grid>
        <button className="primary full" disabled={!ready} onClick={run}>Calculate</button>
        {!ready && <Hint>Needs density, compressional and shear sonic. Shear can be estimated under Elastic logs.</Hint>}
        {inc > 15 && <p className="err">This well is inclined up to {f(inc, 0)} degrees. The wall-failure mud weight is for a vertical well and is not safe to use here.</p>}
        <Hint>Horizontal stress assumes rock that cannot widen sideways, plus the tectonic strains. Adjust those until the smaller stress matches a leak-off or minifrac test. Strength comes from published sonic trends and needs core to calibrate. Do not plan a well on uncalibrated curves.</Hint>
        <Check label="Plot as mud weight" checked={m.ppg} onChange={(v) => m.set({ ppg: v })} />
      </Section>
    </>
  );
}

export function MechanicsPlot() {
  const s = useWork();
  const m = useMech();
  const w = s.field && workspace(s);
  if (!w) return <div className="empty">Open a log file or load the example well to begin.</div>;
  if (m.tab === "elastic") {
    const lm = m.axes === "lm", x = w.cur(lm ? "LAMRHO" : "AI"), y = w.cur(lm ? "MURHO" : "VPVS"), c = w.cur(m.color);
    if (!x || !y) return <div className="empty">Calculate impedance logs to see whether rocks and fluids separate.</div>;
    const inside = inInterval(s, m.zone), id = Array.from(w.g.keys()).filter((i) => inside(w.g[i])), t = (a: ArrayLike<number>) => id.map((i) => a[i]);
    const a = robustRange(x, 0.002, 0.998)!, b = robustRange(y, 0.002, 0.998)!, e = (r: [number, number]) => ({ min: r[0] - 0.06 * (r[1] - r[0]), max: r[1] + 0.06 * (r[1] - r[0]) });
    return <Plot select name={lm ? "Lambda-mu-rho" : "Impedance"} x={{ label: lm ? "Lambda-rho (GPa·g/cc)" : "Compressional impedance (km/s·g/cc)", ...e(a) }} y={{ label: lm ? "Mu-rho (GPa·g/cc)" : "Vp/Vs", ...e(b) }}
      points={[{ x: t(x), y: t(y), depth: t(w.g), ...(c ? { c: { v: t(c), min: 0, max: m.color === "PHIE" ? 0.35 : 1, label: m.color } } : {}) }]} />;
  }
  const names = m.ppg ? ["PP_MW", "COLL_MW", "FRAC_MW", "SV_MW"] : ["PP", "SHMIN", "SHMAX", "SV"];
  const cs = names.map((n) => w.cur(n));
  if (!cs[0]) return <div className="empty">Calculate stress and strength to see the safe mud range with depth.</div>;
  const label = m.ppg ? ["Pore pressure", "Wall failure", "Smaller horizontal stress", "Vertical stress"] : ["Pore pressure", "Smaller horizontal stress", "Larger horizontal stress", "Vertical stress"];
  const z = Array.from(w.g, (d) => tvdOf(s.survey, d));
  const [z0, z1] = span(z), [a, b] = span(cs.flatMap((c) => robustRange(c ?? [], 0.01, 0.99) ?? []));
  const lines: Line[] = cs.flatMap((c, i) => (c ? [{ x: Array.from(c), y: z, color: ["#257de0", m.ppg ? "#ec4647" : "#f47230", m.ppg ? "#f47230" : "#b45309", "#6b7280"][i], width: 1.6, name: label[i] }] : []));
  const pts = s.pressures.filter((p) => p.fluid !== "skip").map((p) => ({ t: tvdOf(s.survey, p.depth), p: p.p, d: p.depth }));
  return <Plot name="Mud range" x={{ label: m.ppg ? "Equivalent mud weight (lb/gal)" : "Stress and pressure (psi)", min: a, max: b }} y={{ label: s.survey ? "True vertical depth (ft)" : "Depth (ft)", min: z1, max: z0 }} lines={lines}
    points={pts.length ? [{ x: pts.map((p) => (m.ppg ? toPpg(p.p, p.t) : p.p)), y: pts.map((p) => p.t), depth: pts.map((p) => p.d), color: "#7b8794", r: 4, name: "Measured pressure", label: (i) => `${sig(pts[i].p, 5)} psi` }] : []} note={m.ppg ? "Safe mud lies right of blue and red, left of orange" : undefined} />;
}
