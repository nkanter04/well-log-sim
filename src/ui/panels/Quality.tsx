import { create } from "zustand";
import { useStore, type FieldCurve } from "../../model/store";
import { assignRole, inInterval, workspace } from "../../model/additions";
import { onGrid } from "../../model/interp";
import { ROLES, type InputRole } from "../../model/well";
import { applyBalance, badHole, balance, DEFAULT_HOLE, repairCurve, type BalanceMode, type HoleLimits } from "../../petro/quality";
import { Check, f, Grid, Hint, NumField, PickField, Section, sig } from "../kit";
import { Plot, span } from "../Plot";
import { NeedLogs } from "./Interpret";
import { attempt, style } from "./shared";

interface QS {
  lim: HoleLimits; bit: number; target: InputRole; from: InputRole[]; done: { well: string; from: string; to: string; role: InputRole; text: string; weak: boolean } | null;
  bal: string; ref: string; zone: string; mode: BalanceMode; hist: { well: string; name: string; before: number[]; after: number[]; ref: number[]; log: boolean } | null;
  set: (p: Partial<QS>) => void;
}
const useQuality = create<QS>((set) => ({ lim: DEFAULT_HOLE, bit: 8.5, target: "rhob", from: ["gr", "nphi", "dt", "rt"], done: null, bal: "", ref: "", zone: "", mode: "two", hist: null, set: (p) => set(p) }));
const name = (r: InputRole) => ROLES.find((x) => x.id === r)!.name;
const isLog = (r: InputRole) => r === "rt" || r === "rxo" || r === "rv";

export function QualityPanel() {
  const s = useStore();
  const q = useQuality();
  const w = s.field && workspace(s);
  if (!w) return <NeedLogs />;
  const { inp } = w;
  const lim = (p: Partial<HoleLimits>) => q.set({ lim: { ...q.lim, ...p } });
  const flagCurve = w.cur("BADHOLE");
  const flag = () => attempt(() => {
    const r = badHole(w.g, { cali: inp.cali, bs: inp.bs ?? q.bit, drho: inp.drho }, q.lim);
    s.addCurves("Quality", [{ mnemonic: "BADHOLE", unit: "", description: "1 where hole condition makes pad logs doubtful", values: r.flag, depths: w.g, style: style("quality", "#b91c1c", 0, 1) }], { track: { id: "quality", title: "Bad hole", width: 0.4 } });
    const n = r.flag.reduce((a, v) => a + (v === 1 ? 1 : 0), 0);
    s.setStatus(`Flagged ${((100 * n) / w.g.length).toFixed(1)} % of samples. Enlarged ${r.why.over}, density correction ${r.why.drho}, rough ${r.why.rough}`);
  });
  const targets = (["rhob", "nphi", "pef", "dt", "dts"] as InputRole[]).filter((r) => inp[r]);
  const preds = (["gr", "rhob", "nphi", "pef", "dt", "rt"] as InputRole[]).filter((r) => r !== q.target && inp[r]);
  const repair = () => attempt(() => {
    const from = q.from.filter((r) => preds.includes(r));
    if (!from.length || !inp[q.target]) throw new Error("Choose at least one log to predict from.");
    const m = s.interp.roles[q.target]!, raw = s.field!.curves.find((c) => c.mnemonic === m)!;
    // Work in the curve's recorded units so that the new curve can stand in for it.
    const r = repairCurve(onGrid(raw, w.g), from.map((x) => (isLog(x) ? inp[x]!.map((v) => (v > 0 ? Math.log10(v) : NaN)) : inp[x]!)), flagCurve!);
    const to = `${m.replace(/_FIX$/, "")}_FIX`;
    const { track, ...d } = s.display[`f:${m}`];
    s.addCurves("Quality", [{ mnemonic: to, unit: raw.unit, description: `${raw.description}, bad hole predicted from ${from.map((x) => s.interp.roles[x]).join(", ")}`, values: r.values, depths: w.g, family: raw.family, style: { ...d, track, color: "#111827" } }]);
    q.set({ done: { well: s.activeWell, from: m, to, role: q.target, weak: r.rms > 0.7 * r.spread, text: `${r.replaced} samples replaced, learned from ${r.trained}. Error on intervals left out: ${sig(r.rms)} ${raw.unit}. The log itself varies by ${sig(r.spread)}.` } });
    s.setStatus(`Made ${to}`);
  });
  const others = s.allWells().filter((x) => x.id !== s.activeWell && x.data.field);
  const ref = others.find((x) => x.id === q.ref)?.data;
  const refCurves = ref?.field?.curves ?? [];
  const zone = s.zones.find((z) => z.id === q.zone);
  const doBalance = () => attempt(() => {
    const own = s.field!.curves.find((c) => c.mnemonic === q.bal);
    if (!own || !ref) throw new Error("Choose a curve and a reference well.");
    const them = refCurves.find((c) => c.mnemonic === own.mnemonic) ?? refCurves.find((c) => c.family === own.family && own.family !== "other");
    if (!them) throw new Error(`${ref.name} has no curve like ${own.mnemonic}.`);
    if (them.unit.toUpperCase() !== own.unit.toUpperCase()) throw new Error(`Units differ: ${own.mnemonic} is in ${own.unit}, ${them.mnemonic} in ${them.unit}.`);
    const rz = zone && ref.zones.find((z) => z.name.toLowerCase() === zone.name.toLowerCase());
    if (zone && !rz) throw new Error(`${ref.name} has no zone called ${zone.name}.`);
    const within = (c: FieldCurve, z?: { top: number; base: number }) => Array.from(c.values).filter((v, i) => Number.isFinite(v) && (!z || (c.depths[i] >= z.top && c.depths[i] < z.base)));
    const log = own.family.startsWith("res");
    const a = within(own, zone), b = within(them, rz), k = balance(a, b, q.mode, log);
    const { track, ...d } = s.display[`f:${own.mnemonic}`];
    const to = `${own.mnemonic}_BAL`;
    s.addCurves("Quality", [{ mnemonic: to, unit: own.unit, description: `${own.description}, balanced to ${ref.name}`, values: applyBalance(own.values, k, log), depths: own.depths, family: own.family, style: { ...d, track, color: "#111827" } }]);
    q.set({ hist: { well: s.activeWell, name: own.mnemonic, before: a, after: Array.from(applyBalance(Float64Array.from(a), k, log)), ref: b, log } });
    s.setStatus(`Made ${to}: ${log ? "in log units, " : ""}gain ${sig(k.gain)}, offset ${sig(k.offset)}`);
  });
  return (
    <>
      <Section title="1. Flag bad hole">
        <Grid cols={2}>
          <NumField label="Over bit size by" unit="in" value={q.lim.over} min={0} onChange={(v) => lim({ over: v })} />
          <NumField label="Density correction over" unit="g/cc" value={q.lim.drho} min={0} onChange={(v) => lim({ drho: v })} />
          <NumField label="Caliper change over" unit="in" value={q.lim.rough} min={0} onChange={(v) => lim({ rough: v })} />
          <NumField label="within" unit="ft" value={q.lim.window} min={0.5} onChange={(v) => lim({ window: v })} />
          {!inp.bs && <NumField label="Bit size" unit="in" value={q.bit} min={3} onChange={(v) => q.set({ bit: v })} />}
        </Grid>
        <button className="primary full" disabled={!inp.cali && !inp.drho} onClick={flag}>Flag</button>
        {!inp.cali && !inp.drho && <Hint>Needs a caliper or a density correction curve.</Hint>}
        <Hint>Density and neutron pads lose contact in enlarged or rough hole. Density then reads too low, which looks like porosity.</Hint>
      </Section>
      <Section title="2. Replace bad readings" open={!!flagCurve}>
        <PickField label="Log to repair" value={q.target} options={targets.map((r) => ({ id: r, name: `${name(r)} (${s.interp.roles[r]})` }))} onChange={(v) => q.set({ target: v as InputRole })} />
        <div className="cols2">{preds.map((r) => <Check key={r} label={s.interp.roles[r]!} checked={q.from.includes(r)} onChange={(v) => q.set({ from: v ? [...q.from, r] : q.from.filter((x) => x !== r) })} />)}</div>
        <button className="primary full" disabled={!flagCurve || !inp[q.target]} onClick={repair}>Predict in bad hole</button>
        {!flagCurve && <Hint>Flag bad hole first.</Hint>}
        {q.done?.well === s.activeWell && q.done && (
          <>
            <p className={q.done.weak ? "err" : ""}>{q.done.text}{q.done.weak ? " The prediction is hardly better than the average, so do not use it." : ""}</p>
            {s.interp.roles[q.done.role] === q.done.to
              ? <button className="link" onClick={() => assignRole(q.done!.role, q.done!.from)}>Go back to {q.done.from}</button>
              : <button className="full" onClick={() => { assignRole(q.done!.role, q.done!.to); s.setStatus(`${q.done!.to} is now the ${name(q.done!.role).toLowerCase()} input`); }}>Use {q.done.to} in the interpretation</button>}
          </>
        )}
        <Hint>The other logs are fitted to this one where the hole is good. A pad log that is itself bad in the same place is a poor choice to predict from. Gas or a new rock type found only in the bad stretch cannot be predicted.</Hint>
      </Section>
      <Section title="3. Balance with another well" open={others.length > 0}>
        {others.length === 0 ? <Hint>Open a second well to compare readings.</Hint> : (
          <>
            <Grid>
              <PickField label="Curve" value={q.bal} options={s.field!.curves.filter((c) => c.set === "Input").map((c) => c.mnemonic)} onChange={(v) => q.set({ bal: v })} />
              <PickField label="Reference well" value={q.ref} options={others.map((x) => ({ id: x.id, name: x.data.name }))} onChange={(v) => q.set({ ref: v })} />
              <PickField label="Compare in" value={q.zone} empty="whole log" options={s.zones} onChange={(v) => q.set({ zone: v })} />
              <PickField label="Match" value={q.mode} options={[{ id: "two", name: "5 % and 95 % points" }, { id: "shift", name: "Median only" }]} onChange={(v) => q.set({ mode: v as BalanceMode })} />
            </Grid>
            <button className="primary full" disabled={!q.bal || !ref} onClick={doBalance}>Balance</button>
            <Hint>Compare the same rock in both wells, best a thick regional shale. Real changes in rock or fluid between wells would be erased, so do not balance over a pay zone.</Hint>
          </>
        )}
      </Section>
    </>
  );
}

const cdf = (v: number[], log: boolean) => {
  const a = v.filter((x) => !log || x > 0).sort((x, y) => x - y), k = Math.min(200, a.length);
  const id = Array.from({ length: k }, (_, i) => Math.round((i * (a.length - 1)) / Math.max(1, k - 1)));
  return { x: id.map((i) => a[i]), y: id.map((i) => (100 * i) / (a.length - 1)) };
};
export function QualityPlot() {
  const s = useStore();
  const q = useQuality();
  const w = s.field && workspace(s);
  if (!w) return <div className="empty">Open a log file to check its quality.</div>;
  const { inp, g } = w;
  const fl = w.cur("BADHOLE"), h = q.hist?.well === s.activeWell ? q.hist : null;
  const over = inp.cali && inp.cali.map((c, i) => c - (inp.bs?.[i] ?? q.bit));
  const vis = inInterval(s, "");
  const pick = (bad: boolean) => Array.from(g.keys()).filter((i) => vis(g[i]) && (fl?.[i] === 1) === bad);
  const show = over && (inp.drho ?? inp.rhob);
  const pts = (bad: boolean) => { const id = pick(bad); return { x: id.map((i) => over![i]), y: id.map((i) => show![i]), depth: id.map((i) => g[i]), color: bad ? "#ec4647" : "#257de0", name: bad ? "Flagged" : fl ? "Good" : "Samples" }; };
  if (!show && !h) return <div className="empty">Hole size against density correction appears here when the well has a caliper and a density log.</div>;
  const r = show && span(Array.from(show).filter(Number.isFinite)), o = over && span(Array.from(over).filter(Number.isFinite));
  const hr = h && span([...h.before, ...h.after, ...h.ref].filter((x) => !h.log || x > 0));
  return (
    <div className="stack">
      {show && r && o && <Plot select name="Hole condition" height={380} x={{ label: "Hole size over bit size (in)", min: Math.min(-1, o[0]), max: Math.max(3, o[1]) }} y={{ label: inp.drho ? "Density correction (g/cc)" : "Bulk density (g/cc)", min: r[0], max: r[1] }} points={[pts(false), ...(fl ? [pts(true)] : [])]}
        lines={[{ x: [q.lim.over, q.lim.over], y: r, dash: [4, 3], tag: "limit" }, ...(inp.drho ? [{ x: [Math.min(-1, o[0]), Math.max(3, o[1])], y: [q.lim.drho, q.lim.drho], dash: [4, 3] }] : [])]} />}
      {h && hr && <Plot name="Balance" height={320} x={{ label: h.name, min: h.log ? Math.max(1e-3, Math.min(...h.before, ...h.ref) * 0.9) : hr[0], max: hr[1], log: h.log }} y={{ label: "Samples below (%)", min: 0, max: 100 }}
        lines={[{ ...cdf(h.ref, h.log), color: "#111827", width: 2, name: "Reference well" }, { ...cdf(h.before, h.log), color: "#f47230", width: 2, name: "Before" }, { ...cdf(h.after, h.log), color: "#257de0", width: 2, dash: [6, 3], name: "After" }]} />}
      {fl && <p className="hint pad">{f((100 * pick(true).length) / g.length, 1)} % of the log is flagged.</p>}
    </div>
  );
}
