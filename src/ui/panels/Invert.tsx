import { create } from "zustand";
import { useStore, useWork, uid } from "../../model/store";
import { gridOf, inputs, onGrid, paramsAt, PHI_TRACK, SW_TRACK, zoneAt } from "../../model/interp";
import type { InterpretParams } from "../../petro/logcalc";
import { JOINT_LOGS, MIN_PHIE, type JointLog, type JointSetup, type samplePoint } from "../../inversion/joint";
import type { LayerDatum, LayerResult } from "../../inversion/layers";
import { bedIndexAt } from "../../physics/live";
import { bedSpan } from "../../model/types";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV } from "../../petro/compose";
import { salinityFromRw } from "../../petro/fluids";
import { tryJob } from "../../jobs/client";
import { Check, download, f, Grid, Hint, Num, NumField, PickField, Section, sig, Tabs, toCsv } from "../kit";
import { Plot, span } from "../Plot";
import { NeedLogs } from "./Interpret";
import { resample } from "../../petro/curveops";

type LM = "resistivity" | "composition" | "property";
interface IS {
  tab: "joint" | "layers"; logs: JointLog[]; sigma: Partial<Record<JointLog, number>>; structure: "laminated" | "dispersed"; invaded: boolean; phiMax: number; hold: boolean;
  mode: LM; from: number | null; to: number | null; ri: boolean; noInv: boolean; mcmc: number; curve: string; vres: number;
  layer: { r: LayerResult; first: number; well: string; tops: Array<[number, number]>; mode: LM } | null;
  sample: { depth: number; well: string; r: ReturnType<typeof samplePoint> } | null;
}
export const useInv = create<IS & { set: (p: Partial<IS>) => void }>((set) => ({
  tab: "joint", logs: ["rhob", "nphi", "rt"], sigma: {}, structure: "laminated", invaded: true, phiMax: 0.42, hold: false, mode: "composition", from: null, to: null, ri: false, noInv: false, mcmc: 0, curve: "", vres: 2, layer: null, sample: null, set,
}));

export function InvertPanel() {
  const s = useWork();
  const q = useInv();
  if (!s.field) return <NeedLogs />;
  return (
    <>
      <Tabs value={q.tab} onChange={(tab) => q.set({ tab })} options={[["joint", "Depth by depth"], ["layers", "Bed by bed"]]} />
      {q.tab === "joint" ? <Joint /> : <Layers />}
    </>
  );
}

function setupJoint(p: InterpretParams): { setup: JointSetup; data: Partial<Record<JointLog, Float64Array>>; depth: Float64Array } | null {
  const s = useStore.getState(), q = useInv.getState();
  const i = inputs(s);
  if (!i) return null;
  const data: Partial<Record<JointLog, Float64Array>> = { rhob: i.rhob, nphi: i.nphi, gr: i.gr, pef: i.pef, dt: i.dt, rt: i.rt, rv: i.rv };
  const logs = q.logs.filter((l) => data[l]);
  const matrix: Record<string, number> = p.matrix === "limestone" ? { calcite: 1 } : p.matrix === "dolomite" ? { dolomite: 1 } : { quartz: 1 };
  const model = q.structure === "laminated" ? "laminated" as const : p.model === "laminated" || p.model === "archie" ? "juhasz" as const : p.model;
  return {
    depth: i.depth, data,
    setup: {
      base: { ...DEFAULT_COMP, structure: q.structure, phish: p.sw.phish, matrix },
      cls: { ...DEFAULT_CLASSES[0], model, a: p.sw.a, m: p.sw.m, n: p.sw.n, rsh: p.sw.rsh, rshv: p.sw.rshv ?? p.sw.rsh, rwb: p.sw.rwb, qvsh: p.sw.qvsh },
      env: { ...(s.model.env ?? DEFAULT_ENV), tempF: p.rwTempF, salinity: salinityFromRw(p.sw.rw, p.rwTempF), hcRho: p.rhoh },
      logs, sigma: q.sigma, grClean: p.grClean, grShale: p.grShale, shale: { rhob: p.rhobSh, nphi: p.nphiSh, ...(i.dt ? { dt: p.dtSh } : {}) },
      sxoExp: q.invaded ? p.sxoExp : 1, bounds: { phi: [0.005, q.phiMax], csh: [0, 1], sw: [0.02, 1] },
    },
  };
}
function Joint() {
  const s = useWork();
  const q = useInv();
  const i = inputs(s)!;
  const avail = { rhob: i.rhob, nphi: i.nphi, gr: i.gr, pef: i.pef, dt: i.dt, rt: i.rt, rv: i.rv };
  const p = s.interp.base;
  const run = async () => {
    const j = setupJoint(s.interp.base);
    if (!j) return;
    const known = q.hold ? s.field!.curves.find((c) => c.mnemonic === "CSH") : undefined;
    if (q.hold && !known) return s.setStatus("Run the interpretation first. It supplies the shale volume to hold.");
    if (j.setup.logs.length < (q.hold ? 2 : 3)) return s.setStatus(q.hold ? "Choose at least two logs to solve for porosity and saturation." : "Choose at least three logs. There are three unknowns at each depth.");
    // Zones with their own parameters are inverted with them.
    const parts: Array<{ setup: JointSetup; from: number; to: number }> = [];
    let last: InterpretParams | null = null;
    j.depth.forEach((z, k) => {
      if (s.ioo && (z < s.ioo[0] || z > s.ioo[1])) { last = null; return; }
      const own = paramsAt(s, zoneAt(s.zones, z));
      if (own !== last) parts.push({ setup: own === s.interp.base ? j.setup : setupJoint(own)!.setup, from: k, to: k + 1 });
      else parts[parts.length - 1].to = k + 1;
      last = own;
    });
    if (!parts.length) return s.setStatus("No samples lie in the interval of operation.");
    const r = await tryJob("Joint inversion", "joint", { parts, data: j.data, n: j.depth.length, holdCsh: known && onGrid(known, j.depth) });
    if (!r) return;
    const st = useStore.getState();
    const d = j.depth;
    st.ensureTrack(PHI_TRACK);
    st.ensureTrack(SW_TRACK);
    const fitT = { id: "jfit", title: "Joint inversion misfit", width: 0.6 };
    st.ensureTrack({ id: "corr", title: "Gamma ray · SP" });
    const mk = (mnemonic: string, unit: string, description: string, values: Float64Array, track: string | null, color: string, min: number, max: number, log = false) => ({ mnemonic, unit, description, values, depths: d, family: "other" as const, style: { track, color, min, max, log, width: 1.5 } });
    st.addCurves("Joint inversion", [
      mk("CSH_J", "V/V", "Shale volume, joint inversion", r.csh, "corr", "#6b7a3a", 0, 1),
      mk("PHIE_J", "V/V", "Shale-free porosity, joint inversion", r.phie, "phi", "#c2410c", 0.4, 0),
      mk("PHIT_J", "V/V", "Total porosity, joint inversion", r.phit, null, "#9a3412", 0.4, 0),
      mk("SW_J", "V/V", "Water saturation, joint inversion", r.sw, "sw", "#c2410c", 1, 0),
      mk("CSH_J_SD", "V/V", "Shale volume standard deviation", r.cshSd, null, "#a8a29e", 0, 0.5),
      mk("PHIE_J_SD", "V/V", "Porosity standard deviation", r.phieSd, null, "#a8a29e", 0, 0.1),
      mk("SW_J_SD", "V/V", "Saturation standard deviation", r.swSd, null, "#a8a29e", 0, 0.5),
      mk("MISFIT_J", "", "Misfit in noise units; above 2 the model does not explain the logs", r.misfit, "jfit", "#b91c1c", 0, 5),
    ], { track: fitT, quiet: true });
    const units: Record<JointLog, string> = { rhob: "G/C3", nphi: "V/V", rt: "OHMM", rv: "OHMM", gr: "GAPI", pef: "B/E", dt: "US/F" };
    st.addCurves("Joint inversion", j.setup.logs.map((l) => {
      const m = s.interp.roles[l === "dt" ? "dt" : l]!;
      const own = s.display[`f:${m}`];
      return { mnemonic: `${m}_JFIT`, unit: units[l], description: `${m} recalculated from the joint inversion`, values: r.fit[l]!, depths: d, family: "other" as const, style: { ...own, track: null, color: "#7b8794", width: 1 } };
    }));
  };
  const pickAt = () => s.patch({ pick: { label: "Click a depth to sample its uncertainty", done: async (z) => {
    const j = setupJoint(paramsAt(s, zoneAt(s.zones, z)));
    if (!j) return;
    let k = 0;
    j.depth.forEach((d, n) => { if (Math.abs(d - z) < Math.abs(j.depth[k] - z)) k = n; });
    const data = Object.fromEntries(j.setup.logs.map((l) => [l, j.data[l]![k]]).filter(([, v]) => Number.isFinite(v as number)));
    if (Object.keys(data).length < 3) return s.setStatus("Fewer than three logs have data at that depth.");
    const r = await tryJob("Sampling", "jointSample", { setup: j.setup, data, steps: 8000 });
    if (r) q.set({ sample: { depth: j.depth[k], well: s.activeWell, r } });
  } } });
  return (
    <>
      <Section title="Joint inversion">
        <Hint>Finds the shale volume, porosity and water saturation whose calculated logs match all chosen logs at once. It uses the parameters set in the Petrophysical calculator, including those of each zone.</Hint>
        <table className="tbl"><thead><tr><th /><th>Log</th><th>Noise</th><th>Unit</th></tr></thead><tbody>
          {JOINT_LOGS.map((l) => (
            <tr key={l.id} className={avail[l.id] ? "" : "off"}>
              <td><input type="checkbox" disabled={!avail[l.id]} aria-label={`Use ${l.name}`} checked={q.logs.includes(l.id) && !!avail[l.id]} onChange={(e) => q.set({ logs: e.target.checked ? [...q.logs, l.id] : q.logs.filter((x) => x !== l.id) })} /></td>
              <td>{l.name}</td><td><Num value={q.sigma[l.id] ?? l.sigma} min={0.0001} label={`${l.name} noise`} onChange={(v) => q.set({ sigma: { ...q.sigma, [l.id]: v } })} /></td><td className="dim">{l.unit}</td>
            </tr>
          ))}
        </tbody></table>
        <Grid>
          <PickField label="Shale is" value={q.structure} options={[{ id: "laminated", name: "Laminated" }, { id: "dispersed", name: "Dispersed" }]} onChange={(v) => q.set({ structure: v as "laminated" })} />
          <NumField label="Highest porosity" value={q.phiMax} min={0.1} max={0.48} onChange={(v) => q.set({ phiMax: v })} />
        </Grid>
        <Check label="Density and neutron read the flushed zone" title="Uses the flushing exponent from the calculator" checked={q.invaded} onChange={(v) => q.set({ invaded: v })} />
        <Check label="Hold the calculated shale volume" title="Solves only for porosity and saturation" checked={q.hold} onChange={(v) => q.set({ hold: v })} />
        <button className="primary full" onClick={run}>{s.ioo ? "Run on the interval of operation" : "Run on the whole log"}</button>
        <Hint>Calibrated to your shale: {sig(p.rhobSh)} g/cc, neutron {sig(p.nphiSh)}, Rh {sig(p.sw.rsh)} Ω·m, porosity {sig(p.sw.phish)}. Hydrocarbon {sig(p.rhoh)} g/cc.</Hint>
      </Section>
      <Section title="Uncertainty at one depth"><button className="full" onClick={pickAt}>Pick a depth</button><Hint>Samples every combination the logs allow at that depth, so trade-offs between shale, porosity and saturation are visible.</Hint></Section>
    </>
  );
}

const RES_FIELD: Array<[RegExp, string]> = [[/(AT|AHT|AF|AO|M2R)?10$|M2R1$/, "a10"], [/20$|M2R2$/, "a20"], [/30$|M2R3$/, "a30"], [/60$|M2R6$/, "a60"], [/90$|M2R9$|^ILD$|^RT$/, "a90"], [/^LLD$|^RLA5$/, "lld"], [/^LLS$|^RLA3$/, "lls"]];
function Layers() {
  const s = useStore();
  const q = useInv();
  const [from, to] = [q.from ?? +(s.ioo?.[0] ?? s.view.top).toFixed(1), q.to ?? +(s.ioo?.[1] ?? s.view.bottom).toFixed(1)];
  const first = bedIndexAt(s.model.boundaries, from), last = bedIndexAt(s.model.boundaries, to);
  const composed = s.model.beds.slice(first, last + 1).every((b) => b.comp);
  const n = last - first + 1;
  const tools = RES_FIELD.map(([re, id]) => ({ id, c: s.field!.curves.find((c) => (c.set ?? "Input") === "Input" && c.family.startsWith("res") && re.test(c.mnemonic.toUpperCase())) })).filter((x) => x.c);
  const run = async () => {
    const g = gridOf(s)!;
    const depths = g.filter((d) => d >= from && d <= to);
    if (depths.length < 5) return s.setStatus("The interval holds too few samples.");
    if (n > 60) return s.setStatus(`That is ${n} beds. Shorten the interval to 60 beds or fewer.`);
    const at = (v: Float64Array, d: Float64Array) => resample(d, v, depths, 3);
    const data: LayerDatum[] = [];
    if (q.mode === "property") {
      const c = s.field!.curves.find((x) => x.mnemonic === q.curve);
      if (!c) return s.setStatus("Choose a curve.");
      const v = at(c.values, c.depths);
      const [a, b] = span(v);
      data.push({ id: c.mnemonic, kind: "nuc", values: v, sigma: 0.02 * (b - a) });
    } else {
      for (const t of tools) data.push({ id: t.id, kind: "res", values: at(t.c!.values, t.c!.depths), sigma: 0.03 });
      if (q.mode === "composition") {
        const i = inputs(s)!;
        const add = (id: string, v: Float64Array | undefined, sigma: number) => v && data.push({ id, kind: "nuc", values: at(v, i.depth), sigma });
        add("rhob", i.rhob, 0.02); add("nphi", i.nphi, 0.02); add("gr", i.gr, 8);
      }
    }
    if (!data.length) return s.setStatus("No matching curves. Array induction names such as AT10 to AT90 or LLD and LLS are recognized.");
    const setup = { mode: q.mode, model: s.model, tools: s.tools, depths, data, first, last, invertRi: q.ri, noInvasion: q.noInv, vres: q.vres, iterations: 15, mcmc: q.mode === "property" ? 0 : q.mcmc };
    const r = await tryJob("Bed inversion", "layers", setup);
    if (!r) return;
    const st = useStore.getState();
    if (q.mode !== "property") st.setModel(r.model);
    else {
      const v = depths.map((d) => r.value[bedIndexAt(s.model.boundaries, d) - first][0]);
      const own = s.display[`f:${q.curve}`];
      st.addCurves("Bed inversion", [{ mnemonic: `${q.curve}_BED`, unit: s.field!.curves.find((x) => x.mnemonic === q.curve)!.unit, description: `${q.curve} with shoulder-bed smoothing removed`, values: v, depths, family: "other", style: { ...own, color: "#7b8794" } }]);
    }
    q.set({ layer: { r, first, well: s.activeWell, tops: Array.from({ length: n }, (_, k) => bedSpan(s.model, first + k)), mode: q.mode } });
  };
  return (
    <Section title="Bed inversion">
      <Hint>Changes bed properties until the simulated logs match the measured ones, which removes shoulder-bed and invasion effects. Bed boundaries stay where the Model has them.</Hint>
      <PickField label="Solve for" value={q.mode} options={[{ id: "composition", name: "Shale, porosity and saturation" }, { id: "resistivity", name: "Rt, Rxo and invasion" }, { id: "property", name: "True bed values of one curve" }]} onChange={(v) => q.set({ mode: v as LM })} />
      <Grid><NumField label="From" unit="ft" digits={7} value={from} onChange={(v) => q.set({ from: v })} /><NumField label="To" unit="ft" digits={7} value={to} onChange={(v) => q.set({ to: v })} /></Grid>
      <button className="link" onClick={() => q.set({ from: null, to: null })}>{s.ioo ? "Follow interval of operation" : "Follow visible interval"}</button>
      {q.mode === "resistivity" && <><Check label="No invasion (Rxo = Rt)" checked={q.noInv} onChange={(v) => q.set({ noInv: v })} />{!q.noInv && <Check label="Also solve for the invasion radius" checked={q.ri} onChange={(v) => q.set({ ri: v })} />}</>}
      {q.mode === "property" ? <Grid><PickField label="Curve" value={q.curve} options={s.field!.curves.map((c) => c.mnemonic)} onChange={(v) => q.set({ curve: v })} /><NumField label="Tool resolution" unit="ft" value={q.vres} min={0.2} onChange={(v) => q.set({ vres: v })} /></Grid>
        : <PickField label="Uncertainty" value={String(q.mcmc)} options={[{ id: "0", name: "Quick estimate" }, { id: "400", name: "Sampling, 400 steps" }, { id: "1500", name: "Sampling, 1500 steps (slow)" }]} onChange={(v) => q.set({ mcmc: +v })} />}
      {q.mode === "composition" && !composed && <><p className="err">Some beds have no rock makeup.</p><button className="full" onClick={s.composeFromLogs}>Fill beds from interpretation</button></>}
      {q.mode !== "property" && <Hint>{tools.length ? `Resistivity logs used: ${tools.map((t) => t.c!.mnemonic).join(", ")}.` : "No array resistivity curves recognized."}</Hint>}
      <button className="primary full" disabled={q.mode === "composition" && !composed} onClick={run}>Invert {n} beds</button>
      <Hint>The result replaces the bed properties. Undo brings the old ones back.</Hint>
    </Section>
  );
}

export function InvertPlot() {
  const s = useWork();
  const { tab, layer, sample } = useInv();
  if (tab === "layers") {
    if (!layer || layer.well !== s.activeWell) return <div className="empty">Run a bed inversion to see each bed's values and how the fit improved.</div>;
    const r = layer.r;
    const factor = (k: number) => layer.mode === "resistivity" && k < 2;
    return (
      <div className="stack">
        <Plot name="Convergence" height={230} x={{ label: "Iteration", min: 0, max: Math.max(1, r.history.length - 1) }} y={{ label: "Misfit (noise units)", min: 0.1, max: 10 ** Math.ceil(Math.log10(Math.max(...r.history, 1.01))), log: true }}
          lines={[{ x: r.history.map((_, i) => i), y: r.history, color: "#257de0", width: 2 }, { x: [0, r.history.length], y: [1, 1], dash: [4, 3], tag: "noise level" }]} note={`Final misfit ${f(r.misfit)}`} />
        <div className="scroll pad"><table className="tbl"><thead><tr><th>Bed</th><th>Top (ft)</th><th>Base (ft)</th>{r.names.map((n) => <th key={n} colSpan={2}>{n}</th>)}</tr></thead><tbody>
          {r.value.map((v, j) => <tr key={j}><td>{layer.first + j + 1}</td><td>{f(layer.tops[j][0], 1)}</td><td>{f(layer.tops[j][1], 1)}</td>
            {v.map((x, k) => [<td key={k}>{sig(x)}</td>, <td key={`${k}e`} className="dim">{r.chain ? `${sig(r.chain.low[j][k])} to ${sig(r.chain.high[j][k])}` : factor(k) ? `×/÷ ${sig(r.sd[j][k])}` : `± ${sig(r.sd[j][k])}`}</td>])}</tr>)}
        </tbody></table>
          <Hint>{r.chain ? "Ranges hold 80 % of the sampled answers." : "Errors are one standard deviation, near the best fit."}</Hint>
          <button className="link" onClick={() => download("bed_inversion.csv", toCsv([["Bed", "Top (ft)", "Base (ft)", ...r.names.flatMap((n) => [n, `${n} error`])], ...r.value.map((v, j) => [layer.first + j + 1, layer.tops[j][0], layer.tops[j][1], ...v.flatMap((x, k) => [x, r.sd[j][k]])])]), "text/csv")}>Save table</button>
        </div>
      </div>
    );
  }
  const c = (m: string) => s.field?.curves.find((x) => x.mnemonic === m);
  const a = c("SW"), b = c("SW_J"), pa = c("PHIE"), pb = c("PHIE_J"), g = s.field && gridOf(s);
  const sm = sample?.well === s.activeWell ? sample : null;
  // Saturation means nothing without pore space, so near-solid shale and tight rock are left out.
  const pore = pa && pb && g ? (() => { const u = onGrid(pa, g), v = onGrid(pb, g); return u.map((x, i) => (x > 1.5 * MIN_PHIE && v[i] > 1.5 * MIN_PHIE ? 1 : NaN)); })() : null;
  return (
    <div className="stack">
      {sm && (
        <div className="pad"><h4>Allowed answers at {f(sm.depth)} ft</h4>
          <table className="tbl"><thead><tr><th /><th>Best fit</th><th>Low</th><th>Mid</th><th>High</th></tr></thead><tbody>
            {["Clean-rock porosity", "Shale volume", "Water saturation"].map((n, i) => <tr key={n}><td>{n}</td><td>{f(sm.r.fit.x[i], 3)}</td><td>{f(sm.r.chain.low[i], 3)}</td><td>{f(sm.r.chain.mid[i], 3)}</td><td>{f(sm.r.chain.high[i], 3)}</td></tr>)}
          </tbody></table><Hint>Low and High hold 80 % of the samples. Misfit {f(sm.r.fit.misfit)} noise units.</Hint></div>
      )}
      {b && a && g ? <Plot select height={340} name="Saturation comparison" x={{ label: "Sw from the calculator (v/v)", min: 0, max: 1 }} y={{ label: "Sw from joint inversion (v/v)", min: 0, max: 1 }} points={[{ x: onGrid(a, g).map((x, i) => x * (pore?.[i] ?? 1)), y: onGrid(b, g), depth: g }]} note="Porosity above 3 % only" lines={[{ x: [0, 1], y: [0, 1], dash: [4, 3], tag: "equal" }]} /> : null}
      {pb && pa && g ? <Plot select height={340} name="Porosity comparison" x={{ label: "Porosity from the calculator (v/v)", min: 0, max: 0.4 }} y={{ label: "Porosity from joint inversion (v/v)", min: 0, max: 0.4 }} points={[{ x: onGrid(pa, g), y: onGrid(pb, g), depth: g }]} lines={[{ x: [0, 0.4], y: [0, 0.4], dash: [4, 3], tag: "equal" }]} /> : null}
      {!b && !sm && <div className="empty">Run the joint inversion. Results go on the tracks, and this space compares them with the step-by-step interpretation.</div>}
    </div>
  );
}
export { uid };
