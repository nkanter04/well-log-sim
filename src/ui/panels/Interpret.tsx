import { useMemo } from "react";
import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { inputGaps, inputs, interpretNow, openExample, paramsAt, payTable, saturationGaps, toStandard, tvdOf } from "../../model/interp";
import { arps, formationTemp, rwFromSalinity, salinityFromRw } from "../../petro/fluids";
import { VSH_METHODS, type InterpretParams, type monteCarlo } from "../../petro/logcalc";
import { SW_MODELS, type SwParams } from "../../petro/saturation";
import { tryJob } from "../../jobs/client";
import { pickFiles } from "../files";
import { Check, download, f, Field, Grid, Hint, Num, NumField, PickField, Section, sig, toCsv } from "../kit";
import { Plot, span } from "../Plot";

type Mc = ReturnType<typeof monteCarlo>;
const useInt = create<{ zone: string; runs: number; mc: Record<string, { name: string; r: Mc }>; mcWell: string; set: (p: object) => void }>((set) => ({ zone: "", runs: 400, mc: {}, mcWell: "", set }));
const MATS = [{ id: "sandstone", name: "Sandstone" }, { id: "limestone", name: "Limestone" }, { id: "dolomite", name: "Dolomite" }];
const GRAIN = { sandstone: [2.65, 55.5], limestone: [2.71, 47.5], dolomite: [2.87, 43.5] } as const;

export function InterpretPanel() {
  const s = useWork();
  const { zone, set } = useInt();
  if (!s.field) return <NeedLogs />;
  const z = s.zones.find((x) => x.id === zone) ?? null;
  const p = paramsAt(s, z);
  const own = z && s.interp.byZone[z.id];
  const up = (q: Partial<InterpretParams>) => s.setParams(z?.id ?? null, q);
  const sw = (q: Partial<SwParams>) => up({ sw: { ...p.sw, ...q } });
  const ran = s.field.curves.some((c) => c.mnemonic === "PHIE");
  const lam = p.model === "laminated";
  const sat = useMemo(() => saturationGaps(s), [s.field, s.interp.roles]);
  const r = s.interp.roles;
  const gaps = useMemo(() => inputGaps(s, p), [s.field, s.interp.roles, p]);
  const pct = (x: number) => (x < 0.995 ? (x * 100).toFixed(0) : "100");
  const pickShale = () => s.patch({ pick: { label: "Click in the middle of a thick, clean shale", done: (d) => {
    const i = inputs(useStore.getState());
    if (!i) return;
    const med = (a?: Float64Array) => {
      if (!a) return undefined;
      const v = Array.from(a).filter((x, k) => Math.abs(i.depth[k] - d) <= 2 && Number.isFinite(x)).sort((x, y) => x - y);
      return v.length ? +v[v.length >> 1].toPrecision(4) : undefined;
    };
    const g = med(i.gr), b = med(i.rhob), n = med(i.nphi), rs = med(i.rt), rv = med(i.rv), dt = med(i.dt);
    up({ ...(g ? { grShale: g } : {}), ...(b ? { rhobSh: b } : {}), ...(n ? { nphiSh: n } : {}), ...(dt ? { dtSh: dt } : {}), sw: { ...p.sw, ...(rs ? { rsh: rs } : {}), ...(rv ? { rshv: rv } : {}) } });
    s.setStatus(`Shale readings taken from ${(d - 2).toFixed(1)} to ${(d + 2).toFixed(1)} ft`);
  } } });
  const pickWater = () => s.patch({ pick: { label: "Click in a clean, water-bearing interval", done: (d) => {
    const st = useStore.getState();
    const c = (m: string) => st.field!.curves.find((x) => x.mnemonic === m);
    const ph = c("PHIE"), v = c("CSH"), rt = c(r.rt ?? "");
    if (!ph || !v || !rt) return s.setStatus("Run the interpretation once first, so there is a porosity to use.");
    const inp = inputs(st)!;
    const w: number[] = [];
    ph.values.forEach((x, k) => {
      if (Math.abs(ph.depths[k] - d) > 2 || !(x > 0.02)) return;
      const cs = v.values[k];
      const ct = lam ? (1 / inp.rt![k] - cs / p.sw.rsh) / Math.max(0.1, 1 - cs) : 1 / inp.rt![k];
      const phis = lam ? x / (1 - cs) : x;
      if (ct > 0) w.push(Math.pow(phis, p.sw.m) / (p.sw.a * ct));
    });
    w.sort((a, b) => a - b);
    if (!w.length) return s.setStatus("No usable samples there. Pick a cleaner interval.");
    const rw = +w[w.length >> 1].toPrecision(3);
    sw({ rw });
    s.setStatus(`Rw ${rw} Ω·m, assuming Sw = 1 from ${(d - 2).toFixed(1)} to ${(d + 2).toFixed(1)} ft`);
  } } });
  return (
    <>
      <Section title="Parameters">
        <PickField label="For" value={z?.id ?? "all"} options={[{ id: "all", name: "Whole well (default)" }, ...s.zones.map((x) => ({ id: x.id, name: `${x.name}${s.interp.byZone[x.id] ? " (own values)" : ""}` }))]} onChange={(v) => set({ zone: v })} />
        {z && !own && <Hint>{z.name} uses the whole-well values. Changing anything here gives it its own set.</Hint>}
        {own && <button className="link" onClick={() => { const { [z!.id]: _, ...q } = s.interp.byZone; s.setInterp({ byZone: q }); }}>Go back to whole-well values</button>}
        {gaps.map((g) => (
          <div key={g.role} className="gap">
            <p className="err">{g.text}</p>
            {g.missing && <PickField label="Use this curve" value="" empty="Choose a curve…" options={s.field!.curves.filter((c) => (c.set ?? "Input") !== "Interpretation").map((c) => ({ id: c.mnemonic, name: `${c.mnemonic}${c.unit ? ` (${c.unit})` : ""}` }))} onChange={(v) => v && s.setRole(g.role, v)} />}
          </div>
        ))}
        {p.grClean === p.grShale && p.shaleFrom === "gr" && <p className="err">Clean and shale gamma ray are the same number, so shale volume cannot be calculated.</p>}
        <button className="primary full" onClick={interpretNow}>{ran ? "Recalculate" : "Run interpretation"}</button>
        {ran && <Check label="Update results while I change values" checked={s.interp.live} onChange={(v) => s.setInterp({ live: v })} />}
        {sat.noRt > 0.02 && <p className="err">No saturation for {pct(sat.noRt)} % of samples because deep resistivity has no reading there.</p>}
        {sat.noAnswer > 0.02 && <p className="err">No saturation for {pct(sat.noAnswer)} % of samples{lam ? ". Resistivity there is higher than this much shale allows. Shale volume is too high, shale resistivity too low, or the shale is not laminated. In a deviated well, use horizontal resistivity (Rh)." : " because the saturation model has no solution with these values."}</p>}
      </Section>

      <Section title="1. Shale volume">
        <Grid>
          <PickField label="From" value={p.shaleFrom} options={[{ id: "gr", name: "Gamma ray" }, { id: "nd", name: "Neutron and density" }, { id: "min", name: "Lower of the two" }, { id: "rhrv", name: "Rh and Rv" }, { id: "input", name: "An input curve" }]} onChange={(v) => up({ shaleFrom: v as "gr" })} />
          {(p.shaleFrom === "gr" || p.shaleFrom === "min") && <PickField label="Gamma ray to shale" value={p.vsh} options={VSH_METHODS} onChange={(v) => up({ vsh: v as "linear" })} />}
          <NumField label="GR clean" unit="API" value={p.grClean} onChange={(v) => up({ grClean: v })} />
          <NumField label="GR shale" unit="API" value={p.grShale} onChange={(v) => up({ grShale: v })} />
        </Grid>
        <button className="full" onClick={pickShale}>Read shale values from a shale bed</button>
        <Grid cols={3}>
          <NumField label="Shale density" unit="g/cc" value={p.rhobSh} min={1.5} max={3} onChange={(v) => up({ rhobSh: v })} />
          <NumField label="Shale neutron" unit="v/v" title="Limestone units" value={p.nphiSh} onChange={(v) => up({ nphiSh: v })} />
          <NumField label="Shale porosity" unit="v/v" value={p.sw.phish} min={0} max={0.5} onChange={(v) => sw({ phish: v })} />
          <NumField label="Shale R" unit="Ω·m" value={p.sw.rsh} min={0.05} onChange={(v) => sw({ rsh: v })} />
          <NumField label="Shale Rv" unit="Ω·m" value={p.sw.rshv ?? p.sw.rsh} min={0.05} onChange={(v) => sw({ rshv: v })} />
        </Grid>
        {p.shaleFrom === "gr" && p.vsh === "linear" && !lam && p.model !== "archie" && <Hint>The linear gamma-ray index equals shale volume only for laminated shale. For dispersed shale use a curved transform.</Hint>}
      </Section>

      <Section title="2. Porosity">
        <Grid>
          <PickField label="From" value={p.porosity} options={[{ id: "nd", name: "Neutron and density (RMS)" }, { id: "density", name: "Density" }, { id: "neutron", name: "Neutron" }, { id: "sonic", name: "Sonic (Wyllie)" }]} onChange={(v) => up({ porosity: v as "nd" })} />
          <PickField label="Matrix" value={p.matrix} options={MATS} onChange={(v) => { const [rho, dt] = GRAIN[v as "sandstone"]; up({ matrix: v as "sandstone", rhoma: rho, dtma: dt }); }} />
          <PickField label="Neutron curve units" value={p.neutronUnits} options={MATS} onChange={(v) => up({ neutronUnits: v as "limestone" })} />
          <NumField label="Grain density" unit="g/cc" value={p.rhoma} min={2} max={3.2} onChange={(v) => up({ rhoma: v })} />
          <NumField label="Water density" unit="g/cc" value={p.rhow} min={0.8} max={1.3} onChange={(v) => up({ rhow: v })} />
          <NumField label="Hydrocarbon density" unit="g/cc" value={p.rhoh} min={0.02} max={1.05} onChange={(v) => up({ rhoh: v })} />
          {p.porosity === "sonic" && <><NumField label="Δt matrix" unit="µs/ft" value={p.dtma} onChange={(v) => up({ dtma: v })} /><NumField label="Δt fluid" unit="µs/ft" value={p.dtf} onChange={(v) => up({ dtf: v })} /><NumField label="Δt shale" unit="µs/ft" value={p.dtSh} onChange={(v) => up({ dtSh: v })} /></>}
        </Grid>
        <Check label="Correct for hydrocarbon by repeating porosity and saturation" checked={p.iterate} onChange={(v) => up({ iterate: v })} />
        {p.iterate && <NumField label="Flushing exponent (Sxo = Sw to this power)" title="0.2 is common for good flushing; 1 means no flushing" value={p.sxoExp} min={0.05} max={1} onChange={(v) => up({ sxoExp: v })} />}
      </Section>

      <Section title="3. Water saturation">
        <PickField label="Model" value={p.model} options={SW_MODELS} onChange={(v) => up({ model: v as "archie" })} />
        <Hint>{SW_MODELS.find((m) => m.id === p.model)?.use}.</Hint>
        {lam && <PickField label="Where shale alone conducts more than the log" value={p.noAnswer ?? "blank"} options={[{ id: "blank", name: "Leave Sw blank" }, { id: "archie", name: "Archie on the log resistivity" }]} onChange={(v) => up({ noAnswer: v as "blank" })} />}
        {lam && p.noAnswer === "archie" && <Hint>There the laminated model has no answer. Archie on the log resistivity gives an upper limit of Sw, so hydrocarbon is not overstated by it. The SW_LIMIT curve marks these samples. Check the shale values first.</Hint>}
        <Grid cols={3}>
          <NumField label="a" value={p.sw.a} min={0.1} onChange={(v) => sw({ a: v })} />
          <NumField label="m" value={p.sw.m} min={1} max={4} onChange={(v) => sw({ m: v })} />
          <NumField label="n" value={p.sw.n} min={1} max={6} onChange={(v) => sw({ n: v })} />
          <NumField label="Rw" unit="Ω·m" value={p.sw.rw} min={0.002} onChange={(v) => sw({ rw: v })} />
          <Field label="Salinity" unit="ppm NaCl"><Num label="Salinity" value={Math.round(salinityFromRw(p.sw.rw, p.rwTempF))} digits={6} min={100} max={259000} onChange={(v) => sw({ rw: +rwFromSalinity(v, p.rwTempF).toPrecision(4) })} /></Field>
          <NumField label="Rw is at" unit="°F" value={p.rwTempF} onChange={(v) => up({ rwTempF: v, sw: { ...p.sw, tempF: v } })} />
          {p.model === "dualWater" && <NumField label="Bound-water R" unit="Ω·m" value={p.sw.rwb} min={0.005} onChange={(v) => sw({ rwb: v })} />}
          {p.model === "waxmanSmits" && <NumField label="Shale Qv" unit="meq/cc" value={p.sw.qvsh} min={0} onChange={(v) => sw({ qvsh: v })} />}
        </Grid>
        <button className="full" onClick={pickWater}>Find Rw in a water zone</button>
        <Check label="Correct Rw for temperature with depth" checked={p.tempCorrect} onChange={(v) => up({ tempCorrect: v })} />
        {p.tempCorrect && <Grid><NumField label="Surface" unit="°F" value={p.surfF} onChange={(v) => up({ surfF: v })} /><NumField label="Gradient" unit="°F/100 ft" value={p.gradF} onChange={(v) => up({ gradF: v })} /></Grid>}
        {p.tempCorrect && <TempHint p={p} />}
      </Section>

      <Section title="4. Permeability" open={false}>
        <PickField label="Method" value={p.perm} options={[{ id: "timur", name: "Timur" }, { id: "tixier", name: "Tixier" }, { id: "coates", name: "Coates" }, { id: "transform", name: "Porosity transform" }]} onChange={(v) => up({ perm: v as "timur" })} />
        {p.perm === "transform" ? (
          <>
            <Grid><NumField label="A in log k = A + B·φ" value={p.ka} onChange={(v) => up({ ka: v })} /><NumField label="B" value={p.kb} onChange={(v) => up({ kb: v })} /></Grid>
            {s.core.length > 3 && <button onClick={() => {
              const c = s.core.filter((q) => q.k > 0 && q.phi > 0);
              const x = c.map((q) => q.phi), y = c.map((q) => Math.log10(q.k));
              const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length;
              const kb = x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / x.reduce((a, v) => a + (v - mx) ** 2, 0);
              up({ kb: +kb.toPrecision(4), ka: +(my - kb * mx).toPrecision(4) });
            }}>Fit to {s.core.length} core plugs</button>}
          </>
        ) : <Hint>These hold only where water is at its irreducible saturation, so ignore them in and near water zones.</Hint>}
      </Section>

      {ran && <PaySection />}
    </>
  );
}
/** Rw at the depth in view. Separate, so that scrolling redraws only this line. */
function TempHint({ p }: { p: InterpretParams }) {
  const mid = useStore((s) => Math.round((s.view.top + s.view.bottom) / 2));
  const T = formationTemp(mid, p.surfF, p.gradF);
  return <Hint>At {mid} ft: {f(T, 0)} °F, Rw {sig(arps(p.sw.rw, p.rwTempF, T))} Ω·m.</Hint>;
}
export const NeedLogs = () => <Section title="No logs yet"><Hint>Open a log file, or use the synthetic example.</Hint><button className="primary full" onClick={pickFiles}>Open log file…</button><button className="full" onClick={openExample}>Load the example well</button></Section>;

function PaySection() {
  const s = useWork();
  const { runs, set } = useInt();
  const c = s.interp.cut, u = s.interp.unc;
  const rows = useMemo(() => payTable(s), [s.field, s.zones, s.survey, s.interp.cut]);
  const cut = (q: Partial<typeof c>) => s.setInterp({ cut: { ...c, ...q } });
  const unc = (q: Partial<typeof u>) => s.setInterp({ unc: { ...u, ...q } });
  const run = async () => {
    const inp = inputs(s);
    if (!inp) return;
    const d = s.survey ? inp.depth.map((x) => tvdOf(s.survey, x)) : inp.depth;
    const out: Record<string, { name: string; r: Mc }> = {};
    for (const r of rows) {
      // Work on the zone only, with its own parameters.
      const a = inp.depth.findIndex((x) => x >= r.zone.top - 1), last = inp.depth.findIndex((x) => x > r.zone.base + 1);
      const b = last < 0 ? inp.depth.length : last;
      const cutArr = Object.fromEntries(Object.entries({ ...inp, depth: d }).filter(([, v]) => v).map(([k, v]) => [k, (v as Float64Array).slice(a, b)])) as unknown as typeof inp;
      const v = await tryJob(`Uncertainty, ${r.zone.name}`, "monteCarlo", { input: cutArr, params: paramsAt(s, s.zones.find((z) => z.id === r.zone.id) ?? null), unc: u, zone: { top: tvdOf(s.survey, r.zone.top), base: tvdOf(s.survey, r.zone.base) }, cut: c, runs, cosDev: 1 });
      if (!v) return;
      out[r.zone.id] = { name: r.zone.name, r: v };
    }
    set({ mc: out, mcWell: s.activeWell });
  };
  return (
    <>
      <Section title="5. Net pay" note={s.survey ? "true vertical feet" : "measured feet"}>
        <Grid cols={3}>
          <NumField label="Shale below" value={c.csh} min={0} max={1} onChange={(v) => cut({ csh: v })} />
          <NumField label="Porosity above" value={c.phi} min={0} max={1} onChange={(v) => cut({ phi: v })} />
          <NumField label="Sw below" value={c.sw} min={0} max={1} onChange={(v) => cut({ sw: v })} />
        </Grid>
        <div className="scroll"><table className="tbl"><thead><tr><th>Zone</th><th>Gross</th><th>Net</th><th>Pay</th><th title="Net rock with no saturation answer. It adds nothing to pay or hydrocarbon thickness">No Sw</th><th>φ</th><th>Sw</th><th title="Hydrocarbon pore thickness over the pay">HC ft</th><th title="Hydrocarbon pore thickness with no cutoffs">HC ft, all</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.zone.id}><td>{r.zone.name}</td><td>{f(r.gross, 1)}</td><td>{f(r.net, 1)}</td><td>{f(r.pay, 1)}</td><td>{f(r.unknown, 1)}</td><td>{f(r.phi, 3)}</td><td>{f(r.sw, 3)}</td><td>{f(r.hpt)}</td><td>{f(r.hptAll)}</td></tr>)}
        </tbody></table></div>
        <button className="link" onClick={() => download("net_pay.csv", toCsv([["Zone", "Top (ft)", "Base (ft)", "Gross (ft)", "Net (ft)", "Pay (ft)", "Net without Sw (ft)", "Porosity", "Sw", "Shale", "Hydrocarbon thickness (ft)", "Hydrocarbon thickness, no cutoffs (ft)"], ...rows.map((r) => [r.zone.name, r.zone.top, r.zone.base, r.gross, r.net, r.pay, r.unknown, r.phi, r.sw, r.csh, r.hpt, r.hptAll])]), "text/csv")}>Save table</button>
        {rows.some((r) => r.unknown > 0.02 * r.net) && <p className="err">Some net rock has no saturation, so pay and hydrocarbon thickness are too low. See No Sw in the table and step 3.</p>}
        <Hint>Porosity is the shale-free part of bulk volume. Averages are weighted by thickness, and Sw also by porosity.</Hint>
      </Section>
      <Section title="6. Uncertainty" open={false}>
        <Hint>Standard deviations. Rw and shale resistivity are fractions of their value.</Hint>
        <Grid cols={3}>
          {([["GR clean", "grClean"], ["GR shale", "grShale"], ["Grain density", "rhoma"], ["Rw (fraction)", "rw"], ["m", "m"], ["n", "n"], ["Shale R (fraction)", "rsh"], ["HC density", "rhoh"], ["Shale density", "rhobSh"], ["Shale neutron", "nphiSh"]] as const).map(([n, k]) => <NumField key={k} label={n} value={u[k]} min={0} onChange={(v) => unc({ [k]: v })} />)}
          <NumField label="Runs" value={runs} min={50} max={3000} onChange={(v) => set({ runs: Math.round(v) })} />
        </Grid>
        <button className="primary full" onClick={run}>Run uncertainty</button>
      </Section>
    </>
  );
}

export function InterpretPlot() {
  const s = useWork();
  const { mc, mcWell } = useInt();
  if (!s.field?.curves.some((c) => c.mnemonic === "PHIE")) return <div className="empty">Run the interpretation to see how it compares with core and what the net pay looks like.</div>;
  const phie = s.field.curves.find((c) => c.mnemonic === "PHIE")!, phit = s.field.curves.find((c) => c.mnemonic === "PHIT")!, csh = s.field.curves.find((c) => c.mnemonic === "CSH")!;
  const core = s.core.map((c) => {
    let b = 0;
    phie.depths.forEach((d, i) => { if (Math.abs(d - c.depth) < Math.abs(phie.depths[b] - c.depth)) b = i; });
    return { c, x: s.interp.base.model === "laminated" ? phie.values[b] / Math.max(0.05, 1 - csh.values[b]) : phit.values[b] };
  }).filter((q) => Number.isFinite(q.x));
  const bias = core.length ? core.reduce((a, q) => a + q.x - q.c.phi, 0) / core.length : 0;
  const rms = core.length ? Math.sqrt(core.reduce((a, q) => a + (q.x - q.c.phi) ** 2, 0) / core.length) : 0;
  const res = mcWell === s.activeWell ? Object.values(mc) : [];
  return (
    <div className="stack">
      {core.length > 0 && <Plot name="Core porosity check" height={360} x={{ label: "Core porosity (v/v)", min: 0, max: 0.4 }} y={{ label: s.interp.base.model === "laminated" ? "Log porosity of the sandstone laminae (v/v)" : "Log total porosity (v/v)", min: 0, max: 0.4 }}
        points={[{ x: core.map((q) => q.c.phi), y: core.map((q) => q.x), depth: core.map((q) => q.c.depth), r: 3.5 }]} lines={[{ x: [0, 0.4], y: [0, 0.4], dash: [4, 3], tag: "equal" }]} select note={`Log minus core: average ${f(bias, 3)}, RMS ${f(rms, 3)}, ${core.length} plugs`} />}
      {res.map(({ name, r }) => {
        const v = r.hptAll;
        const [a, b] = span(v);
        const n = 30, h = new Array(n).fill(0);
        for (const x of v) h[Math.min(n - 1, Math.floor(((x - a) / (b - a)) * n))]++;
        const top = Math.max(...h) * 1.15;
        const ln = (x: number, t: string) => ({ x: [x, x], y: [0, top * 0.96], dash: [4, 3], tag: `${t} ${f(x)}` });
        return <Plot key={name} name={`${name} hydrocarbon thickness`} height={280} x={{ label: `${name}: hydrocarbon pore thickness over pay (ft)`, min: a, max: b }} y={{ label: "Runs", min: 0, max: top }}
          bars={h.map((y, i) => ({ x0: a + ((b - a) * i) / n, x1: a + ((b - a) * (i + 1)) / n, y }))} lines={[ln(r.hpt.low, "Low"), ln(r.hpt.mid, "Mid"), ln(r.hpt.high, "High")]} note="Low and High leave 10 % of runs outside on each side" />;
      })}
      {!core.length && !res.length && <div className="empty">Load core to check porosity, or run Uncertainty to see the range of hydrocarbon thickness.</div>}
    </div>
  );
}
export { toStandard };
/** There is something to plot: results with core beside them, or an uncertainty run. */
export const useInterpretPlotReady = () => {
  const mc = useInt((q) => Object.keys(q.mc).length > 0);
  return useStore((s) => mc || (s.core.length > 0 && !!s.field?.curves.some((c) => c.mnemonic === "PHIE")));
};
