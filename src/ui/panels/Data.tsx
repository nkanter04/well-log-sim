import { useMemo, useState } from "react";
import { create } from "zustand";
import { useStore, useWork, uid, type CurveInput, type FieldCurve } from "../../model/store";
import { classify, robustRange } from "../../las/catalog";
import { ROLES, type InputRole, type Zone } from "../../model/well";
import { exportLas, readCore, readSurvey, readTops } from "../../model/imports";
import { LOG_FILES, readLogs } from "../../model/files";
import { bestShift, clipRange, despike, gaussianFilter, meanFilter, medianFilter, medianStep, resample, shiftDepths, type Tie } from "../../petro/curveops";
import { evaluate, FUNCTION_NAMES } from "../../petro/expr";
import { ROLE_FAMILY } from "../../las/alias";
import { forgetSaved, openSaved, useSaved, when } from "../../model/project";
import { curveLookup, gridOf, interpretNow, onGrid, openExample } from "../../model/interp";
import { deviationCurves, surveyFromCurves } from "../../model/attach";
import { pickFiles, openAny } from "../App";
import { Check, choose, download, f, Field, Grid, Hint, loadTable, Num, NumField, openFile, Pick, PickField, Section, sig, Tabs } from "../kit";
import { Plot, span, type Line } from "../Plot";
void openAny;

const useData = create<{ sel: string[]; ref: string; ties: Tie[]; set: (p: Partial<{ sel: string[]; ref: string; ties: Tie[] }>) => void }>((set) => ({ sel: [], ref: "", ties: [], set }));

export function DataPanel() {
  const s = useWork();
  if (!s.field)
    return (
      <>
        <Section title="Start">
          <Hint>Open a LAS 2.0, DLIS or Excel file, or a CSV table with a depth column. Curves are recognized by name and unit, and placed on standard tracks. Files stay in your browser and are not uploaded.</Hint>
          <button className="primary full" onClick={pickFiles}>Open log file…</button>
          <button className="full" onClick={openExample}>Load the synthetic example well</button>
          <Recent />
          <Hint>The example has calculated logs with noise, core plugs, formation pressures and a well survey, so every module can be tried without your own data.</Hint>
        </Section>
      </>
    );
  return (
    <>
      <MainCurves />
      <WellSection />
      <CurvesSection />
      <EditSection />
      <CalcSection />
      <ZonesSection />
      <CoreSurvey />
    </>
  );
}

/** Earlier work kept in this browser. */
function Recent() {
  const { list, id } = useSaved();
  const old = list.filter((x) => x.id !== id);
  if (!old.length) return null;
  return (
    <>
      <h4>Recent work in this browser</h4>
      {old.map((x) => (
        <div className="row" key={x.id}>
          <button className="link recent" onClick={() => void openSaved(x.id)}>{x.name}</button>
          <span className="dim nowrap">{when(x.when)}</span>
          <button className="link danger" aria-label={`Forget ${x.name}`} title="Remove from this browser" onClick={() => window.confirm(`Remove ${x.name} from this browser? Project files you saved are not affected.`) && void forgetSaved(x.id)}>×</button>
        </div>
      ))}
    </>
  );
}

const MAIN: InputRole[] = ["gr", "rhob", "nphi", "rt", "rxo", "dt"];
/** The match between curves and calculations, to check first after opening a file. */
function MainCurves() {
  const s = useWork();
  const r = s.interp.roles;
  const share = useMemo(() => new Map(s.field!.curves.map((c) => [c.mnemonic, c.values.reduce((n, v) => n + (Number.isFinite(v) ? 1 : 0), 0) / (c.values.length || 1)])), [s.field]);
  const input = s.field!.curves.filter((c) => (c.set ?? "Input") !== "Interpretation");
  const need = (id: InputRole) => (id === "rhob" || id === "nphi" ? !r.rhob && !r.nphi && !r.dt : id === "dt" || id === "rxo" ? false : !r[id]);
  const lacking = MAIN.filter(need).length;
  const row = (id: InputRole) => {
    const m = r[id], x = m ? share.get(m) : undefined, fam = ROLE_FAMILY[id];
    // Curves of the right kind come first in the list.
    const opts = [...input].sort((a, b) => +(b.family === fam) - +(a.family === fam));
    return (
      <tr key={id}>
        <td>{ROLES.find((q) => q.id === id)!.name}</td>
        <td><Pick label={ROLES.find((q) => q.id === id)!.name} value={m} empty="none" options={opts.map((c) => ({ id: c.mnemonic, name: `${c.mnemonic}${c.unit ? ` (${c.unit.toLowerCase()})` : ""}` }))} onChange={(v) => s.setRole(id, v)} /></td>
        <td className={need(id) || (x !== undefined && x < 0.5) ? "err nowrap" : "dim nowrap"} title="Share of the log with readings">{x === undefined ? (need(id) ? "not found" : "") : `${(100 * x).toFixed(0)} %`}</td>
      </tr>
    );
  };
  const ran = s.field!.curves.some((c) => c.mnemonic === "PHIE");
  return (
    <Section title="Curves used" note={lacking ? `${lacking} to choose` : "all found"}>
      <table className="tbl roles"><tbody>{MAIN.map(row)}</tbody></table>
      <details className="sub"><summary>Other inputs</summary><table className="tbl roles"><tbody>{ROLES.filter((q) => !MAIN.includes(q.id)).map((q) => row(q.id))}</tbody></table></details>
      {lacking > 0 && <Hint>Choose the missing curves. Their names are remembered in this browser for your next file.</Hint>}
      <button className="primary full" disabled={!(r.rhob || r.nphi || r.dt)} onClick={() => { if (ran || interpretNow()) s.setModule("interpret"); }}>{ran ? "Go to the interpretation" : "Interpret"}</button>
    </Section>
  );
}

function WellSection() {
  const s = useWork();
  const u = s.header.filter((h) => h.value);
  return (
    <Section title="Well" note={`${f(s.field!.top, 1)} to ${f(s.field!.bottom, 1)} ft`} open={false}>
      <Field label="Name"><input className="num" value={s.name} onChange={(e) => s.patch({ name: e.target.value })} /></Field>
      <div className="row">
        <button onClick={async () => {
          for (const x of await openFile(LOG_FILES, true)) {
            try {
              for (const p of await choose(`${x.name} holds several sets of logs`, await readLogs(x), true)) {
                const added = useStore.getState().mergeLas(p.value, x.name);
                s.setStatus(added.length ? `Added ${added.join(", ")} from ${x.name}` : `Nothing to add from ${x.name}`);
              }
            } catch (e) { s.setStatus(`Could not read ${x.name}: ${e instanceof Error ? e.message : e}`); }
          }
        }}>Add curves from a file…</button>
        <button className="link danger" onClick={() => window.confirm(`Close ${s.name}? Its curves and results leave this project.`) && s.closeWell(s.activeWell)}>Close well</button>
      </div>
      {u.length > 0 && <table className="tbl kv"><tbody>{u.map((h, i) => <tr key={i}><td title={h.description}>{h.mnemonic}</td><td>{h.value} {h.unit}</td></tr>)}</tbody></table>}
    </Section>
  );
}

function CurvesSection() {
  const s = useWork();
  const { sel, set } = useData();
  const sets = [...new Set(s.field!.curves.map((c) => c.set ?? "Input"))];
  const roleOf = (m: string) => ROLES.filter((r) => s.interp.roles[r.id] === m).map((r) => r.name).join(", ");
  return (
    <Section title="Curves" note={`${s.field!.curves.length}`}>
      <div className="scroll">
        <table className="tbl">
          <thead><tr><th /><th>Curve</th><th>Track</th><th title="Middle value and the range that holds 98 % of samples">Range</th></tr></thead>
          {sets.map((k) => (
            <tbody key={k}>
              <tr><th colSpan={4} className="grp">{k}</th></tr>
              {s.field!.curves.filter((c) => (c.set ?? "Input") === k).map((c) => {
                const d = s.display[`f:${c.mnemonic}`];
                return (
                  <tr key={c.mnemonic} className={sel.includes(c.mnemonic) ? "sel" : ""}>
                    <td><input type="checkbox" aria-label={`Select ${c.mnemonic}`} checked={sel.includes(c.mnemonic)} onChange={(e) => set({ sel: e.target.checked ? [...sel, c.mnemonic] : sel.filter((x) => x !== c.mnemonic) })} /></td>
                    <td className="nm" title={[c.description, roleOf(c.mnemonic)].filter(Boolean).join(". Used as ")}><i className="swatch" style={{ background: d?.color }} />{c.mnemonic} <span className="dim">{c.unit.toLowerCase()}</span></td>
                    <td><Pick label={`Track of ${c.mnemonic}`} value={d?.track} empty="hidden" options={[...s.tracks.filter((t) => !t.kind || t.kind === "curves").map((t) => ({ id: t.id, name: t.title })), { id: "+", name: "New track" }]}
                      onChange={(v) => s.setDisplay(`f:${c.mnemonic}`, { track: v === "+" ? s.addTrack(c.mnemonic) : v || null })} /></td>
                    <td><Range c={c} /></td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
      {sel.length > 0 && (
        <div className="row">
          <button onClick={() => download(`${s.name}.las`, exportLas(s, sel))}>Export {sel.length}</button>
          {sel.length === 1 && <button onClick={() => {
            const to = window.prompt("New curve name", sel[0]);
            if (to && !s.renameCurve(sel[0], to)) s.setStatus(`${to} is already used`);
            else if (to) set({ sel: [to.trim()] });
          }}>Rename</button>}
          <button className="link danger" onClick={() => window.confirm(`Delete ${sel.join(", ")}?`) && (s.removeCurves(sel), set({ sel: [] }))}>Delete</button>
        </div>
      )}
    </Section>
  );
}
function Range({ c }: { c: FieldCurve }) {
  const r = useMemo(() => robustRange(c.values), [c.values]);
  return <span className="dim nowrap">{r ? `${sig(r[0], 2)} to ${sig(r[1], 2)}` : "empty"}</span>;
}

type Op = "median" | "mean" | "gauss" | "despike" | "clip" | "scale" | "norm" | "splice" | "shift" | "resample";
function EditSection() {
  const s = useWork();
  const { sel, ref, ties, set } = useData();
  const [op, setOp] = useState<Op>("shift");
  const [a, setA] = useState(3);
  const [b, setB] = useState(1);
  const [z, setZ] = useState(0);
  const [inPlace, setIn] = useState(false);
  const cs = sel.map((m) => s.field!.curves.find((c) => c.mnemonic === m)).filter(Boolean) as FieldCurve[];
  const other = s.field!.curves.find((c) => c.mnemonic === ref);
  const store = (list: Array<{ c: FieldCurve; values: Float64Array; depths?: Float64Array; suffix: string; note: string }>) => {
    const out: CurveInput[] = list.map(({ c, values, depths, suffix, note }) => {
      const { track, ...d } = s.display[`f:${c.mnemonic}`];
      return { mnemonic: inPlace ? c.mnemonic : `${c.mnemonic}_${suffix}`, unit: c.unit, description: `${c.description} (${note})`, values, depths: depths ?? c.depths, family: c.family, style: { ...d, track: track, width: d.width } };
    });
    s.addCurves(inPlace ? cs[0].set ?? "Input" : "Edited", out);
    s.setStatus(`${inPlace ? "Replaced" : "Made"} ${out.map((o) => o.mnemonic).join(", ")}`);
  };
  const run = () => {
    if (!cs.length) return;
    const half = (c: FieldCurve) => Math.max(1, Math.round(a / 2 / medianStep(c.depths)));
    if (op === "median") store(cs.map((c) => ({ c, values: medianFilter(c.values, half(c)), suffix: "MED", note: `median filter ${a} ft` })));
    if (op === "mean") store(cs.map((c) => ({ c, values: meanFilter(c.values, half(c)), suffix: "AVG", note: `average ${a} ft` })));
    if (op === "gauss") store(cs.map((c) => ({ c, values: gaussianFilter(c.values, a / 2.3548 / medianStep(c.depths)), suffix: "SM", note: `Gaussian ${a} ft` })));
    if (op === "despike") store(cs.map((c) => ({ c, values: despike(c.values, half(c), b), suffix: "DSP", note: `spikes beyond ${b} deviations removed` })));
    if (op === "clip") store(cs.map((c) => ({ c, values: clipRange(c.values, a, b), suffix: "CLP", note: `kept ${a} to ${b}` })));
    if (op === "scale") store(cs.map((c) => ({ c, values: c.values.map((v) => v * a + b), suffix: "SCL", note: `× ${a} + ${b}` })));
    if (op === "resample") store(cs.map((c) => {
      const n = Math.floor((s.field!.bottom - s.field!.top) / a) + 1;
      const d = Float64Array.from({ length: n }, (_, i) => s.field!.top + i * a);
      return { c, depths: d, values: resample(c.depths, c.values, d, 5), suffix: "RS", note: `every ${a} ft` };
    }));
    if (op === "norm" && other) store(cs.map((c) => {
      const p = robustRange(c.values, 0.05, 0.95)!, q = robustRange(other.values, 0.05, 0.95)!;
      const k = (q[1] - q[0]) / (p[1] - p[0]);
      return { c, values: c.values.map((v) => q[0] + (v - p[0]) * k), suffix: "NRM", note: `5 % and 95 % points matched to ${other.mnemonic}` };
    }));
    if (op === "splice" && other) store(cs.slice(0, 1).map((c) => {
      const o = onGrid(other, c.depths);
      return { c, values: c.values.map((v, i) => (c.depths[i] < z ? v : o[i])), suffix: "SPL", note: `${other.mnemonic} below ${z} ft` };
    }));
    if (op === "shift" && ties.length) {
      store(cs.map((c) => ({ c, depths: shiftDepths(c.depths, ties), values: c.values, suffix: "SH", note: ties.length === 1 ? `shifted ${f(ties[0].to - ties[0].from)} ft` : `${ties.length} tie points` })));
      set({ ties: [] });
    }
  };
  const names = s.field!.curves.map((c) => c.mnemonic);
  const size = ["median", "mean", "gauss", "despike"].includes(op);
  const pickTie = () => s.patch({ pick: { label: "Click the feature on the reference curve", done: (to) => setTimeout(() => useStore.getState().patch({ pick: { label: `Now click the same feature on ${sel[0] ?? "the curve to move"}`, done: (from) => set({ ties: [...useData.getState().ties, { from, to }] }) } })) } });
  return (
    <Section title="Edit curves" note={cs.length ? sel.join(", ") : "tick curves above"} open={false}>
      <PickField label="Operation" value={op} onChange={(v) => { setOp(v as Op); if (v === "scale") { setA(1); setB(0); } if (v === "despike") setB(3); }} options={[
        { id: "shift", name: "Depth shift, stretch and squeeze" }, { id: "despike", name: "Remove spikes" }, { id: "median", name: "Median filter" }, { id: "mean", name: "Moving average" }, { id: "gauss", name: "Gaussian filter" },
        { id: "clip", name: "Remove values outside limits" }, { id: "scale", name: "Multiply and add" }, { id: "norm", name: "Normalize to another curve" }, { id: "splice", name: "Splice two curves" }, { id: "resample", name: "Change sample spacing" }]} />
      <Grid>
        {size && <NumField label="Window" unit="ft" value={a} min={0.1} onChange={setA} />}
        {op === "despike" && <NumField label="Threshold" unit="deviations" value={b} min={1} onChange={setB} />}
        {op === "clip" && <><NumField label="Lowest" value={a} onChange={setA} /><NumField label="Highest" value={b} onChange={setB} /></>}
        {op === "scale" && <><NumField label="Multiply by" value={a} onChange={setA} /><NumField label="Then add" value={b} onChange={setB} /></>}
        {op === "resample" && <NumField label="Spacing" unit="ft" value={a} min={0.05} onChange={setA} />}
        {["norm", "splice", "shift"].includes(op) && <PickField label={op === "splice" ? "Lower curve" : "Reference curve"} value={ref} options={names} onChange={(v) => set({ ref: v })} />}
        {op === "splice" && <Field label="Change at" unit="ft"><Num value={z} onChange={setZ} label="Splice depth" /></Field>}
      </Grid>
      {op === "shift" && (
        <>
          <div className="row">
            <button onClick={pickTie} disabled={!cs.length}>Add tie by clicking</button>
            <button disabled={!cs.length || !other || other === cs[0]} onClick={() => {
              const g = gridOf(s)!;
              const r = bestShift(g, onGrid(other!, g), cs[0].depths, cs[0].values);
              if (!Number.isFinite(r.r)) return s.setStatus("The two curves do not overlap enough to compare");
              set({ ties: [{ from: 0, to: r.shift }] });
              s.setStatus(`Best match: shift ${r.shift.toFixed(2)} ft, correlation ${r.r.toFixed(2)}`);
            }}>Find best shift</button>
          </div>
          {ties.map((t, i) => (
            <div className="row" key={i}>
              <Num value={t.from} digits={7} label="From depth" onChange={(v) => set({ ties: ties.map((x, j) => (j === i ? { ...x, from: v } : x)) })} /> to
              <Num value={t.to} digits={7} label="To depth" onChange={(v) => set({ ties: ties.map((x, j) => (j === i ? { ...x, to: v } : x)) })} />
              <button className="link" onClick={() => set({ ties: ties.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <Hint>One tie moves the whole curve. Several ties stretch and squeeze between them.</Hint>
        </>
      )}
      <Check label="Replace the original curve" checked={inPlace} onChange={setIn} />
      <button className="primary full" disabled={!cs.length || (op === "shift" && !ties.length) || (["norm", "splice"].includes(op) && !other)} onClick={run}>Apply</button>
    </Section>
  );
}

function CalcSection() {
  const s = useWork();
  const [name, setName] = useState("NEW");
  const [unit, setUnit] = useState("");
  const [src, setSrc] = useState("");
  const [err, setErr] = useState("");
  const run = () => {
    const g = gridOf(s)!;
    try {
      const v = evaluate(src, g.length, curveLookup(s, g));
      const m = name.trim() || "NEW";
      if (s.field!.curves.some((c) => c.mnemonic === m && (c.set ?? "Input") === "Input")) throw new Error(`${m} is an original curve. Choose another name.`);
      s.addCurves("Calculated", [{ mnemonic: m, unit, description: src, values: v, depths: g, style: { track: s.display[`f:${m}`]?.track ?? s.addTrack(m) } }]);
      setErr("");
      s.setStatus(`Calculated ${m}`);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <Section title="Calculate a curve" open={false}>
      <Grid><Field label="Name"><input className="num" value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Unit"><input className="num" value={unit} onChange={(e) => setUnit(e.target.value)} /></Field></Grid>
      <Field label="Formula"><textarea rows={2} value={src} placeholder="(2.65 - RHOB) / 1.65" onChange={(e) => setSrc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && run()} /></Field>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="primary full" disabled={!src.trim()} onClick={run}>Calculate</button>
      <Hint>Use curve names, + - * / ^, comparisons, DEPTH, and {FUNCTION_NAMES.join(", ")}. Put unusual names in double quotes. Example: if(GR &gt; 75, 1, 0).</Hint>
    </Section>
  );
}

function ZonesSection() {
  const s = useWork();
  const edit = (id: string, p: Partial<Zone>) => s.setZones(s.zones.map((z) => (z.id === id ? { ...z, ...p } : z)));
  const add = () => s.patch({ pick: { label: "Click the top of the zone", done: (top) => setTimeout(() => useStore.getState().patch({ pick: { label: "Click the base of the zone", done: (b) => {
    const st = useStore.getState();
    st.setZones([...st.zones, { id: uid("z"), name: `Zone ${st.zones.length + 1}`, top: Math.min(top, b), base: Math.max(top, b) }]);
  } } })) } });
  const load = async () => {
    const t = await loadTable("formation tops", (x) => readTops(x, s.field!.bottom), (x) => x.length);
    if (!t) return;
    s.setZones([...s.zones, ...t.value.map((z) => ({ ...z, id: uid("z") }))]);
    s.setStatus(`Added ${t.value.length} zones from ${t.from}`);
  };
  return (
    <Section title="Zones" note={s.zones.length || "none"} open={s.zones.length > 0}>
      {s.zones.length > 0 && (
        <table className="tbl"><thead><tr><th>Name</th><th>Top (ft)</th><th>Base (ft)</th><th /></tr></thead><tbody>
          {s.zones.map((z) => (
            <tr key={z.id}>
              <td><input className="num" value={z.name} aria-label="Zone name" onChange={(e) => edit(z.id, { name: e.target.value })} /></td>
              <td><Num value={z.top} digits={7} label="Top" max={z.base} onChange={(v) => edit(z.id, { top: v })} /></td>
              <td><Num value={z.base} digits={7} label="Base" min={z.top} onChange={(v) => edit(z.id, { base: v })} /></td>
              <td><button className="link" title="Go to" onClick={() => { const p = Math.max(5, (z.base - z.top) * 0.1); s.setView({ top: z.top - p, bottom: z.base + p }); }}>View</button><button className="link" title="Remove" onClick={() => s.setZones(s.zones.filter((x) => x.id !== z.id))}>×</button></td>
            </tr>
          ))}
        </tbody></table>
      )}
      <div className="row wrap">
        <button onClick={add}>Add by clicking</button>
        <button title="Name, top and optionally base on each line" onClick={load}>Load tops…</button>
        <button onClick={() => s.setZones([...s.zones, { id: uid("z"), name: `Zone ${s.zones.length + 1}`, top: +s.view.top.toFixed(1), base: +s.view.bottom.toFixed(1) }])}>Add visible</button>
      </div>
    </Section>
  );
}

function CoreSurvey() {
  const s = useWork();
  const load = async (what: "core" | "survey") => {
    if (what === "core") {
      const c = await loadTable("core data", readCore, (x) => x.length);
      if (c) s.patch({ core: c.value, status: `Loaded ${c.value.length} core samples from ${c.from}` });
    } else {
      const v = await loadTable("well survey", readSurvey, (x) => x.length);
      if (!v) return;
      s.setSurvey(v.value);
      s.setStatus(`Loaded ${v.value.length} survey stations from ${v.from}`);
    }
  };
  const [sh, setSh] = useState(0);
  const dv = !s.survey && s.field ? deviationCurves(s.field.curves) : null;
  return (
    <Section title="Core and well path" note={`${s.core.length} plugs, ${s.survey?.stations.length ?? 0} stations`} open={false}>
      <div className="row">
        <button onClick={() => load("core")}>Load core table…</button>
        <button onClick={() => load("survey")}>Load survey…</button>
      </div>
      {s.core.length > 0 && <div className="row">Move core by <Num value={sh} label="Core shift" onChange={setSh} /> ft
        <button onClick={() => { s.patch({ core: s.core.map((c) => ({ ...c, depth: c.depth + sh })) }); s.setStatus(`Moved core ${sh} ft`); }}>Move</button>
        <button className="link danger" onClick={() => s.patch({ core: [] })}>Remove</button></div>}
      {dv && <button className="full" title="True vertical depth will count from the first logged depth" onClick={() => {
        const st = surveyFromCurves(dv.dev, dv.azi);
        s.setSurvey(st);
        s.setStatus(`Well path from ${dv.dev.mnemonic}: ${st.length} stations. True vertical depth counts from ${f(st[0]?.md, 1)} ft`);
      }}>Use deviation curve {dv.dev.mnemonic}</button>}
      {s.survey && <button className="link danger" onClick={() => s.setSurvey([])}>Remove survey</button>}
      <Hint>Tables need a header line. Core: depth, porosity, permeability, and optionally Sw and grain density. Survey: measured depth, inclination, azimuth. Write (m) in the depth header for metres. True vertical depth uses minimum curvature.</Hint>
    </Section>
  );
}

/** Quick look at the selected curves, with the reference overlaid for depth matching. */
export function DataPlot() {
  const s = useWork();
  const { sel, ref, ties } = useData();
  const [mode, setMode] = useState<"hist" | "corr">("hist");
  const c = s.field?.curves.find((x) => x.mnemonic === sel[0]);
  const r = s.field?.curves.find((x) => x.mnemonic === ref);
  if (!c) return <div className="empty">{s.field ? "Tick a curve to see its distribution, or two curves to compare them." : "Open a log file or load the example well to begin."}</div>;
  return (
    <>
      <Tabs value={mode} onChange={setMode} options={[["hist", "Histogram"], ["corr", "Depth match"]]} />
      {mode === "hist" ? <Histogram curves={sel.map((m) => s.field!.curves.find((x) => x.mnemonic === m)!).filter(Boolean).slice(0, 3)} /> : r ? <Match a={r} b={c} ties={ties} /> : <div className="empty">Choose a reference curve under Edit curves, Depth shift.</div>}
    </>
  );
}
export function Histogram({ curves }: { curves: FieldCurve[] }) {
  const s = useWork();
  return (
    <div className="stack">
      {curves.map((c) => {
        const log = classify(c.mnemonic, c.unit).startsWith("res") || s.display[`f:${c.mnemonic}`]?.log;
        const v = Array.from(c.values).filter((x, i) => Number.isFinite(x) && (!log || x > 0) && (!s.zones.length || s.zones.some((z) => c.depths[i] >= z.top && c.depths[i] < z.base)));
        if (v.length < 2) return <div key={c.mnemonic} className="empty">{c.mnemonic} has no data here.</div>;
        const t = log ? v.map(Math.log10) : v;
        const [a, b] = robustRange(t, 0.001, 0.999)!;
        const n = 40;
        const h = new Array(n).fill(0);
        for (const x of t) h[Math.min(n - 1, Math.max(0, Math.floor(((x - a) / (b - a)) * n)))]++;
        const un = (x: number) => (log ? 10 ** x : x);
        const st = v.slice().sort((x, y) => x - y);
        const q = (p: number) => st[Math.floor(p * (st.length - 1))];
        const top = Math.max(...h) * 1.1;
        const ln = (x: number, tag: string): Line => ({ x: [x, x], y: [0, top * 0.97], dash: [4, 3], tag });
        return <Plot key={c.mnemonic} height={curves.length > 1 ? 280 : 380} name={`${c.mnemonic} histogram`} x={{ label: `${c.mnemonic} (${c.unit})`, min: un(a), max: un(b), log }} y={{ label: "Samples", min: 0, max: top }}
          bars={h.map((y, i) => ({ x0: un(a + ((b - a) * i) / n), x1: un(a + ((b - a) * (i + 1)) / n), y }))}
          lines={[ln(q(0.05), `5 %: ${sig(q(0.05))}`), ln(q(0.5), `median: ${sig(q(0.5))}`), ln(q(0.95), `95 %: ${sig(q(0.95))}`)]} note={s.zones.length ? `${v.length} samples inside zones` : `${v.length} samples`} />;
      })}
    </div>
  );
}
function Match({ a, b, ties }: { a: FieldCurve; b: FieldCurve; ties: Tie[] }) {
  const view = useStore((s) => s.view);
  const nrm = (c: FieldCurve, d: Float64Array) => {
    const [lo, hi] = robustRange(c.values)!;
    const x: number[] = [], y: number[] = [];
    d.forEach((z, i) => { if (z >= view.top && z <= view.bottom) { x.push((c.values[i] - lo) / (hi - lo)); y.push(z); } });
    return { x, y };
  };
  const sh = ties.length ? shiftDepths(b.depths, ties) : b.depths;
  return <Plot name="Depth match" x={{ label: "Normalized reading", min: -0.1, max: 1.1 }} y={{ label: "Depth (ft)", min: view.bottom, max: view.top }}
    lines={[{ ...nrm(a, a.depths), name: a.mnemonic }, { ...nrm(b, sh), name: `${b.mnemonic}${ties.length ? " after shift" : ""}` }].map((l, i) => ({ ...l, color: i ? "#f47230" : "#257de0" }))} />;
}
export { span };
/** A curve is ticked, so there is something to plot. */
export const useDataPlotReady = () => { const { sel } = useData(); return useStore((s) => !!s.field?.curves.some((c) => sel.includes(c.mnemonic))); };
