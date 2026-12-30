import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { filtrate, inInterval, quartiles, runFlushed, workspace } from "../../model/additions";
import { tvdOf } from "../../model/interp";
import { robustRange } from "../../las/catalog";
import { salinityFromRw } from "../../petro/fluids";
import { cumulative, fluidName, rwFromSp, spK } from "../../petro/flushed";
import { Check, download, f, Grid, Hint, NumField, PickField, Section, sig, Tabs, toCsv } from "../kit";
import { Plot, type Line } from "../Plot";
import { NeedLogs } from "./Interpret";
import { askDepth, attempt, IntervalField, readAt, style } from "./shared";

interface FS {
  tab: "rw" | "sxo" | "sum"; rmf: Record<string, number>; shale: Record<string, number>; sand: Record<string, number>; activity: boolean; zone: string;
  dens: { well: string; low: number; mid: number; high: number; n: number } | null; pay: boolean; perm: string; sums: { well: string; hc: number; phih: number; kh: number } | null;
  set: (p: Partial<FS>) => void;
}
export const useFluid = create<FS>((set) => ({ tab: "rw", rmf: {}, shale: {}, sand: {}, activity: true, zone: "", dens: null, pay: true, perm: "", sums: null, set: (p) => set(p) }));

export function FlushedPanel() {
  const s = useWork();
  const q = useFluid();
  if (!s.field) return <NeedLogs />;
  return (
    <>
      <Tabs value={q.tab} onChange={(tab) => q.set({ tab })} options={[["rw", "Water from SP"], ["sxo", "Flushed zone"], ["sum", "Running totals"]]} />
      {q.tab === "rw" ? <WaterSp /> : q.tab === "sxo" ? <Flushed /> : <Totals />}
    </>
  );
}

/** Filtrate resistivity at the temperature Rw is given for: typed for this well, or found. */
function useRmf() {
  const s = useWork();
  const typed = useFluid((q) => q.rmf[s.activeWell]);
  const found = filtrate(s, s.interp.base.rwTempF);
  return { rmf: typed ?? +found.rmf.toPrecision(3), from: typed === undefined ? found.from : "" };
}
function RmfField() {
  const s = useWork();
  const q = useFluid();
  const { rmf, from } = useRmf();
  return (
    <>
      <NumField label="Filtrate resistivity" unit={`Ω·m at ${f(s.interp.base.rwTempF, 0)} °F`} value={rmf} min={0.005} onChange={(v) => q.set({ rmf: { ...q.rmf, [s.activeWell]: v } })} />
      {from && <Hint>From {from}. Type the header value, corrected to this temperature, if you have a better one.</Hint>}
    </>
  );
}

function WaterSp() {
  const s = useWork();
  const q = useFluid();
  const { rmf } = useRmf();
  const id = s.activeWell, T = s.interp.base.rwTempF;
  if (!s.interp.roles.sp) return <Section title="Water resistivity from SP"><Hint>Needs an SP curve. SP exists only in water-based mud.</Hint></Section>;
  const a = q.shale[id], b = q.sand[id], ssp = b - a;
  const rw = Number.isFinite(ssp) ? rwFromSp(ssp, rmf, T, q.activity) : NaN;
  const near = Number.isFinite(rw) && Math.abs(ssp) < 10;
  const read = (k: "shale" | "sand", label: string) => askDepth(label, (d) => { const v = readAt("sp", d); if (Number.isFinite(v)) q.set({ [k]: { ...useFluid.getState()[k], [id]: +v.toFixed(1) } }); });
  return (
    <Section title="Water resistivity from SP">
      <div className="row"><button onClick={() => read("shale", "Click in a thick shale")}>Read shale</button><button onClick={() => read("sand", "Click in a thick, clean, water-bearing bed")}>Read water bed</button></div>
      <Grid>
        <NumField label="SP in shale" unit="mV" value={a} onChange={(v) => q.set({ shale: { ...q.shale, [id]: v } })} />
        <NumField label="SP in water bed" unit="mV" value={b} onChange={(v) => q.set({ sand: { ...q.sand, [id]: v } })} />
      </Grid>
      <RmfField />
      <Check label="Correct for ion activity (sodium chloride water)" checked={q.activity} onChange={(v) => q.set({ activity: v })} />
      {Number.isFinite(rw) && rw > 0 ? (
        <>
          <p>Deflection {f(ssp, 1)} mV at {f(spK(T), 0)} mV per decade gives <b>Rw {sig(rw)} Ω·m</b> at {f(T, 0)} °F, about {sig(salinityFromRw(rw, T) / 1000)} thousand ppm. The calculator now uses {sig(s.interp.base.sw.rw)} Ω·m.</p>
          <button className="full" onClick={() => { s.setParams(null, { sw: { ...useStore.getState().interp.base.sw, rw: +rw.toPrecision(3) } }); s.setStatus(`Rw ${sig(rw)} Ω·m is now used in the interpretation`); }}>Use this Rw in the interpretation</button>
        </>
      ) : <Hint>Read or type both SP values.</Hint>}
      {Number.isFinite(ssp) && !(rw > 0) && <p className="err">No answer: these values fall outside the range of the relation.</p>}
      {near && <p className="err">The deflection is too small to give a reliable Rw.</p>}
      <Hint>The full deflection needs a clean, permeable, water-filled bed thicker than about 20 ft. Shale, thin beds and hydrocarbon shrink it, which moves Rw toward the filtrate value. Treat the result as a check on Rw from a water zone.</Hint>
    </Section>
  );
}

function Flushed() {
  const s = useWork();
  const q = useFluid();
  const { rmf } = useRmf();
  const ran = s.field!.curves.some((c) => c.mnemonic === "PHIE");
  const obm = s.model.env?.mud === "OBM";
  const run = () => attempt(() => {
    const r = runFlushed(s, rmf);
    if (!r) throw new Error("Needs shallow and deep resistivity, and the interpretation.");
    const c = (mnemonic: string, unit: string, description: string, values: Float64Array, st: ReturnType<typeof style>) => ({ mnemonic, unit, description, values, depths: r.depth, style: st });
    s.addCurves("Flushed zone", [
      c("SXO", "V/V", "Water saturation near the well", r.sxo, style("sw", "#f47230", 1, 0)),
      c("MOVHC", "V/V", "Hydrocarbon moved by the filtrate, bulk volume", r.movable, style("movable", "#15803d", 0, 0.3)),
      c("RESHC", "V/V", "Hydrocarbon left behind near the well, bulk volume", r.residual, style("movable", "#b45309", 0, 0.3)),
      c("SW_SXO", "", "Sw over Sxo: below about 0.7 suggests movable hydrocarbon", r.mhi, style(null, "#7c3aed", 0, 1.2)),
      c("SW_RATIO", "V/V", "Sw from the resistivity ratio, without porosity", r.swRatio, style(null, "#64748b", 1, 0)),
      c("RHOH", "G/C3", "Hydrocarbon density from density and neutron", r.rhoh, style("rhoh", "#d1495b", 0, 1)),
    ], { track: { id: "movable", title: "Movable hydrocarbon", width: 0.8 }, quiet: true });
    if (r.rhoh.some(Number.isFinite)) s.ensureTrack({ id: "rhoh", title: "Hydrocarbon density", width: 0.7 });
    const inside = inInterval(s, q.zone);
    q.set({ dens: { well: s.activeWell, ...quartiles(r.rhoh.filter((_, i) => inside(r.depth[i]))) } });
    s.setStatus("Added flushed-zone saturation and movable hydrocarbon");
  });
  const d = q.dens?.well === s.activeWell ? q.dens : null;
  return (
    <>
      <Section title="Flushed zone">
        <PickField label="Shallow resistivity" value={s.interp.roles.rxo} options={s.field!.curves.filter((c) => c.family.startsWith("res")).map((c) => c.mnemonic)} onChange={(v) => s.setInterp({ roles: { ...s.interp.roles, rxo: v } })} />
        <RmfField />
        <IntervalField label="Hydrocarbon density from" value={q.zone} onChange={(v) => q.set({ zone: v })} />
        <button className="primary full" disabled={!ran || !s.interp.roles.rxo || obm} onClick={run}>Calculate</button>
        {!ran && <Hint>Run the interpretation first.</Hint>}
        {obm && <p className="err">The model environment is set to oil-based mud. Its filtrate does not conduct, so Sxo cannot come from resistivity.</p>}
        <Hint>Uses the same saturation model and parameters as Interpret, with filtrate in place of formation water. A pad curve such as Rxo is best. A 10-in array curve reads partly past the flushed zone.</Hint>
      </Section>
      {d && (
        <Section title="Hydrocarbon density" note={`${d.n} samples`}>
          {d.n < 5 ? <p>Too little hydrocarbon stays near the well here to see its density.</p> : <>
            <p>Middle value <b>{f(d.mid)} g/cc</b>, half of samples between {f(d.low)} and {f(d.high)}. That is {fluidName(d.mid)}.</p>
            <button className="full" onClick={() => { s.setParams(null, { rhoh: +d.mid.toFixed(3) }); s.setStatus(`Hydrocarbon density ${f(d.mid)} g/cc is now used in the interpretation`); }}>Use it in the interpretation</button>
          </>}
          <Hint>Compare with the gradient under Pressure. The answer is sensitive: 0.01 g/cc in density or 0.01 in neutron can move it by 0.1 g/cc or more, and shale or a wrong grain density moves it further.</Hint>
        </Section>
      )}
    </>
  );
}

function Totals() {
  const s = useWork();
  const q = useFluid();
  const w = workspace(s)!;
  const perms = s.field!.curves.filter((c) => /^(MD|MDARCY)$/i.test(c.unit)).map((c) => c.mnemonic);
  const perm = perms.includes(q.perm) ? q.perm : perms.includes("PERM_RC") ? "PERM_RC" : perms[0];
  const ph = w.cur("PHIE"), sw = w.cur("SW"), v = w.cur("CSH");
  const run = () => {
    if (!ph || !sw || !v) return;
    const inside = inInterval(s, q.zone), cut = s.interp.cut, tvd = w.g.map((d) => tvdOf(s.survey, d)), k = perm ? w.cur(perm) : undefined;
    const net = (i: number) => inside(w.g[i]) && (!q.pay || (v[i] <= cut.csh && ph[i] >= cut.phi));
    const pay = (i: number) => net(i) && (!q.pay || sw[i] <= cut.sw);
    const ids = Array.from(w.g.keys()).filter((i) => inside(w.g[i]));
    if (!ids.length) return;
    const lo = tvd[ids[0]], hi = tvd[ids[ids.length - 1]];
    const sum = (x: ArrayLike<number>, keep: (i: number) => boolean) => cumulative(tvd, x, keep, lo, hi);
    const hc = sum(ph.map((p, i) => p * (1 - sw[i])), pay), phih = sum(ph, net), kh = k && sum(k, net);
    const pct = (a: Float64Array) => { const t = a[ids[0]] || 1; return a.map((x) => x / t); };
    s.addCurves("Totals", [
      { mnemonic: "HCFT", unit: "FT", description: "Hydrocarbon pore thickness summed from the base", values: hc, depths: w.g, style: style("totals", "#15803d", 0, Math.max(1, Math.ceil(hc[ids[0]]))) },
      { mnemonic: "STORAGE", unit: "V/V", description: "Share of storage capacity (porosity × thickness) below this depth", values: pct(phih), depths: w.g, style: style("totals", "#257de0", 0, 1) },
      ...(kh ? [{ mnemonic: "FLOW", unit: "V/V", description: `Share of flow capacity (${perm} × thickness) below this depth`, values: pct(kh), depths: w.g, style: style("totals", "#f47230", 0, 1) }] : []),
    ], { track: { id: "totals", title: "Running totals" }, quiet: true });
    q.set({ sums: { well: s.activeWell, hc: hc[ids[0]], phih: phih[ids[0]], kh: kh ? kh[ids[0]] : NaN } });
    s.setStatus("Added running totals");
  };
  const t = q.sums?.well === s.activeWell ? q.sums : null;
  return (
    <Section title="Running totals" note={s.survey ? "true vertical feet" : "measured feet"}>
      <Grid><IntervalField value={q.zone} onChange={(z) => q.set({ zone: z })} /><PickField label="Permeability" value={perm} options={perms} onChange={(x) => q.set({ perm: x })} /></Grid>
      <Check label="Use the net pay cutoffs from the calculator" checked={q.pay} onChange={(x) => q.set({ pay: x })} />
      <button className="primary full" disabled={!ph || !sw || !v} onClick={run}>Calculate</button>
      {(!ph || !sw) && <Hint>Run the interpretation first.</Hint>}
      {t && <table className="tbl kv"><tbody><tr><td>Hydrocarbon thickness</td><td>{f(t.hc)} ft</td></tr><tr><td>Storage capacity, φh</td><td>{f(t.phih)} ft</td></tr>{Number.isFinite(t.kh) && <tr><td>Flow capacity, kh</td><td>{sig(t.kh)} mD·ft</td></tr>}</tbody></table>}
      <Hint>Curves count from the base up. Where flow rises faster than storage, a few feet carry most of the production. Timur, Tixier and Coates permeabilities do not hold in water zones.</Hint>
    </Section>
  );
}

export function FlushedPlot() {
  const s = useWork();
  const q = useFluid();
  const w = s.field && workspace(s);
  if (!w) return <div className="empty">Open a log file or load the example well to begin.</div>;
  const inside = inInterval(s, q.zone), id = Array.from(w.g.keys()).filter((i) => inside(w.g[i]));
  const take = (a: ArrayLike<number>) => id.map((i) => a[i]);
  const depth = take(w.g);
  if (q.tab === "rw") {
    const { sp, gr } = w.inp;
    if (!sp || !gr) return <div className="empty">SP against gamma ray appears here when the well has both.</div>;
    const r = robustRange(sp, 0.001, 0.999)!, g = robustRange(gr, 0.001, 0.999)!, m = 0.08 * (r[1] - r[0]);
    const a = q.shale[s.activeWell], b = q.sand[s.activeWell];
    const ln = (y: number, tag: string): Line[] => (Number.isFinite(y) ? [{ x: [g[0], g[1]], y: [y, y], dash: [5, 3], tag }] : []);
    return <Plot select name="SP-gamma ray" x={{ label: "Gamma ray (API)", min: g[0], max: g[1] }} y={{ label: "SP (mV)", min: r[0] - m, max: r[1] + m }} points={[{ x: take(gr), y: take(sp), depth }]} lines={[...ln(a, "shale"), ...ln(b, "water bed")]} note="Shale and clean water rock form the two ends" />;
  }
  if (q.tab === "sxo") {
    const sxo = w.cur("SXO"), sw = w.cur("SW");
    if (!sxo || !sw) return <div className="empty">Calculate the flushed zone to compare its water saturation with the undisturbed rock.</div>;
    const xs = Array.from({ length: 60 }, (_, i) => 0.02 + (0.98 * i) / 59);
    return <Plot select name="Sxo-Sw" x={{ label: "Water saturation, undisturbed (v/v)", min: 0, max: 1 }} y={{ label: "Water saturation near the well (v/v)", min: 0, max: 1 }} points={[{ x: take(sw), y: take(sxo), depth }]}
      lines={[{ x: [0, 1], y: [0, 1], width: 2, name: "Nothing moved" }, { x: xs, y: xs.map((v) => v ** 0.2), dash: [5, 3], color: "#16a34a", name: "Usual flushing" }, { x: [0, 0.7], y: [0, 1], dash: [2, 3], color: "#d97706", name: "Ratio 0.7" }]} note="Points below the solid line point to a wrong Rmf, Rw or shallow curve" />;
  }
  const a = w.cur("STORAGE"), b = w.cur("FLOW");
  if (!a || !b) return <div className="empty">Calculate running totals to see which layers carry the flow.</div>;
  const ok = id.filter((i) => Number.isFinite(a[i]) && Number.isFinite(b[i])).reverse();
  return (
    <>
      <Plot select name="Flow-storage" x={{ label: "Share of storage capacity, from the base", min: 0, max: 1 }} y={{ label: "Share of flow capacity", min: 0, max: 1 }} points={[{ x: ok.map((i) => a[i]), y: ok.map((i) => b[i]), depth: ok.map((i) => w.g[i]), r: 1.6 }]} lines={[{ x: [0, 1], y: [0, 1], dash: [4, 3], tag: "uniform rock" }]} note="Steep parts carry flow, flat parts store" />
      <button className="link" onClick={() => download("flow_storage.csv", toCsv([["Depth (ft)", "Storage share", "Flow share"], ...ok.map((i) => [w.g[i], a[i], b[i]])]), "text/csv")}>Save table</button>
    </>
  );
}
