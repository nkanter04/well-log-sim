import { memo } from "react";
import { bedMedians } from "../../model/squares";
import { readDepths } from "../../model/imports";
import { useStore, uid } from "../../model/store";
import { bedSpan, type Bed } from "../../model/types";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV, maxCsh, thomasStieber, volumes, type RockClass, type ShaleStructure } from "../../petro/compose";
import { bedProps } from "../../physics/nuclear";
import { rwFromSalinity } from "../../petro/fluids";
import { MINERALS, normalize, type Mix } from "../../petro/materials";
import { SW_MODELS, type SwModel } from "../../petro/saturation";
import { Check, f, Field, Grid, Hint, Num, NumField, openFile, Pick, PickField, Section, sig, Slider } from "../kit";
import { Plot } from "../Plot";

const env = (s: ReturnType<typeof useStore.getState>) => s.model.env ?? DEFAULT_ENV;
const classes = (s: ReturnType<typeof useStore.getState>) => s.model.classes ?? DEFAULT_CLASSES;

export function ModelPanel() {
  const s = useStore();
  const m = s.model;
  const sel = s.selectedBed != null && s.selectedBed < m.beds.length ? s.selectedBed : null;
  const e = env(s);
  const cks = s.checkpoint;
  return (
    <>
      {s.field && <BuildSection />}
      {sel != null ? <BedSection i={sel} /> : <Hint>Click a bed on the Model track to change it. Double-click to split a bed, and drag a dashed line to move a boundary. Logs update as you go.</Hint>}
      <Section title="Beds" note={m.beds.length} open={m.beds.length <= 30}><BedTable /></Section>
      <Section title="Fluids and mud" open={!s.field}>
        <Grid>
          <NumField label="Temperature" unit="°F" value={e.tempF} onStart={cks} onChange={(v) => s.setEnv({ tempF: v }, false)} />
          <NumField label="Pressure" unit="psi" value={e.psi} min={15} onStart={cks} onChange={(v) => s.setEnv({ psi: v }, false)} />
          <NumField label="Water salinity" unit="ppm" value={e.salinity} min={100} max={260000} onStart={cks} onChange={(v) => s.setEnv({ salinity: v }, false)} />
          <NumField label="Hydrocarbon density" unit="g/cc" value={e.hcRho} min={0.02} max={1.05} onStart={cks} onChange={(v) => s.setEnv({ hcRho: v }, false)} />
          <PickField label="Mud" value={e.mud} options={[{ id: "WBM", name: "Water based" }, { id: "OBM", name: "Oil based" }]} onChange={(v) => s.setEnv({ mud: v as "WBM" })} />
          {e.mud === "WBM" ? <NumField label="Filtrate salinity" unit="ppm" value={e.mfSalinity} min={100} max={260000} onStart={cks} onChange={(v) => s.setEnv({ mfSalinity: v }, false)} />
            : <NumField label="Filtrate density" unit="g/cc" value={e.obmRho} min={0.5} max={1.1} onStart={cks} onChange={(v) => s.setEnv({ obmRho: v }, false)} />}
          <NumField label="Mud resistivity" unit="Ω·m" value={m.borehole.rm} min={0.005} onStart={cks} onChange={(v) => s.setBorehole({ rm: v }, false)} />
          <NumField label="Hole diameter" unit="in" value={m.borehole.diameter} min={3} max={30} onStart={cks} onChange={(v) => s.setBorehole({ diameter: v }, false)} />
          <NumField label="Well to bedding angle" unit="°" title="Angle between the well and the line perpendicular to bedding. Used by the exact induction and LWD simulations." value={m.dip ?? 0} min={0} max={85} onStart={cks} onChange={(v) => s.setModel({ ...m, dip: v }, false)} />
        </Grid>
        <Hint>At {e.tempF} °F: Rw {sig(rwFromSalinity(e.salinity, e.tempF))} Ω·m{e.mud === "WBM" ? `, Rmf ${sig(rwFromSalinity(e.mfSalinity, e.tempF))} Ω·m` : ""}.</Hint>
      </Section>
      <ClassSection />
    </>
  );
}

function BuildSection() {
  const s = useStore();
  const res = s.field!.curves.filter((c) => c.family.startsWith("res") || /OHM/i.test(c.unit)).map((c) => c.mnemonic);
  const fromFile = async () => {
    const [x] = await openFile(".csv,.txt,.tsv");
    if (!x) return;
    try {
      const d = readDepths(await x.text()).filter((z, i, a) => z > s.field!.top && z < s.field!.bottom && (i === 0 || z - a[i - 1] >= 0.25));
      const cur = (m: string | null) => s.field!.curves.find((c) => c.mnemonic === m) ?? null;
      if (!d.length) throw new Error("no depths inside the logged interval");
      const m = bedMedians(d, cur(s.auto.rtCurve)!, cur(s.auto.rxoCurve), s.model.borehole);
      s.setModel({ ...s.model, ...m });
      s.setStatus(`Built ${m.beds.length} beds from the boundaries in ${x.name}`);
    } catch (e) { s.setStatus(`Could not use ${x.name}: ${e instanceof Error ? e.message : e}`); }
  };
  return (
    <Section title="Build beds from logs" open={!s.selectedBed}>
      <Grid>
        <PickField label="Rt from" value={s.auto.rtCurve} options={res} onChange={(v) => s.setAuto({ rtCurve: v || null })} />
        <PickField label="Rxo from" value={s.auto.rxoCurve} empty="none (Rxo = Rt)" options={res} onChange={(v) => s.setAuto({ rxoCurve: v || null })} />
        <PickField label="Boundaries from" value={s.auto.edgeCurve} empty="the Rt curve" options={s.field!.curves.map((c) => c.mnemonic)} onChange={(v) => s.setAuto({ edgeCurve: v || null })} />
        <NumField label="Thinnest bed" unit="ft" value={s.auto.minThickness} min={0.5} onChange={(v) => s.setAuto({ minThickness: v })} />
        <NumField label="Smallest step" title="Decades for resistivity, share of the range for other curves" value={s.auto.minContrast} min={0.01} onChange={(v) => s.setAuto({ minContrast: v })} />
      </Grid>
      <div className="row">
        <button className="primary" disabled={!s.auto.rtCurve} onClick={s.buildModelFromField}>Build beds</button>
        <button onClick={s.composeFromLogs} title="Shale volume, porosity and saturation from the interpretation, one median per bed">Fill beds from interpretation</button>
      </div>
      <button className="link" disabled={!s.auto.rtCurve} onClick={fromFile} title="One depth on each line">Use boundaries from a file…</button>
      <Hint>Filling beds gives each one a rock and fluid makeup, so density, neutron, gamma ray and sonic can be simulated and compared with your logs.</Hint>
    </Section>
  );
}

function BedSection({ i }: { i: number }) {
  const s = useStore();
  const b = s.model.beds[i];
  const [a, z] = bedSpan(s.model, i);
  const c = b.comp;
  const p = bedProps(s.model)[i];
  const rb = s.model.borehole.diameter / 2;
  const start = s.checkpoint;
  const set = (x: Parameters<typeof s.setComp>[1]) => s.setComp(i, x, false);
  const pure = c && c.structure === "laminated" && c.csh > 0.99;
  return (
    <Section title={`Bed ${i + 1}`} note={`${Number.isFinite(a) ? a.toFixed(2) : "top"} to ${Number.isFinite(z) ? z.toFixed(2) : "bottom"} ft`}>
      <Grid>
        {i > 0 && <NumField label="Top" unit="ft" digits={7} value={a} onStart={start} onChange={(v) => s.moveBoundary(i - 1, v)} />}
        {i < s.model.boundaries.length && <NumField label="Base" unit="ft" digits={7} value={z} onStart={start} onChange={(v) => s.moveBoundary(i, v)} />}
      </Grid>
      <Check label="Calculate properties from rock and fluids" checked={!!c} onChange={(v) => s.setComp(i, v ? {} : null)} />
      {c ? (
        <>
          <Grid>
            <PickField label="Rock class" value={b.cls ?? classes(s)[0].id} options={classes(s)} onChange={(v) => s.updateBed(i, { cls: v }) ?? s.setModel(useStore.getState().model, false)} />
            <PickField label="Shale is" value={c.structure} options={[{ id: "laminated", name: "Laminated" }, { id: "dispersed", name: "Dispersed" }, { id: "structural", name: "Structural" }]} onChange={(v) => s.setComp(i, { structure: v as ShaleStructure, csh: Math.min(c.csh, maxCsh(v as ShaleStructure, c.phis)) })} />
          </Grid>
          <Slider label="Shale volume" min={0} max={maxCsh(c.structure, c.phis)} value={c.csh} onStart={start} onChange={(v) => set({ csh: Math.min(v, maxCsh(c.structure, c.phis)) })} />
          {!pure && <Slider label="Clean-rock porosity" min={0.005} max={0.45} value={c.phis} onStart={start} onChange={(v) => set({ phis: v })} />}
          {!pure && <Slider label="Water saturation" min={0.02} max={1} value={c.sw} onStart={start} onChange={(v) => set({ sw: Math.min(1, v) })} />}
          {!pure && <Slider label="Flushed-zone Sw" min={0.02} max={1} value={c.sxo} onStart={start} onChange={(v) => set({ sxo: Math.min(1, v) })} />}
          <Slider label="Shale porosity" min={0} max={0.4} value={c.phish} onStart={start} onChange={(v) => set({ phish: v })} />
          <Slider label="Invasion radius" unit="in" min={0} max={90} value={b.ri} onStart={start} onChange={(v) => s.updateBed(i, { ri: v }, false)} />
          <MixEdit title="Grains" mix={c.matrix} onChange={(x) => s.setComp(i, { matrix: x })} />
          <MixEdit title="Shale solids" mix={c.shale} onChange={(x) => s.setComp(i, { shale: x })} />
          {p && (
            <table className="tbl kv"><thead><tr><th>Property</th><th>Undisturbed</th><th>Flushed</th></tr></thead><tbody>
              {([["Horizontal R (Ω·m)", "rh"], ["Vertical R (Ω·m)", "rv"], ["Bulk density (g/cc)", "rhob"], ["Neutron, limestone", "nphi"], ["Photoelectric (b/e)", "pef"], ["Σ (c.u.)", "sigma"], ["Δt compressional (µs/ft)", "dtc"], ["Δt shear (µs/ft)", "dts"]] as const).map(([n, k]) => <tr key={k}><td>{n}</td><td>{sig(p.virgin[k])}</td><td>{sig(p.flushed[k])}</td></tr>)}
              <tr><td>Porosity, total / shale-free</td><td>{f(p.phit, 3)} / {f(p.phie, 3)}</td><td /></tr>
              <tr><td>Gamma ray (API)</td><td>{f(p.gr, 0)}</td><td /></tr>
            </tbody></table>
          )}
        </>
      ) : (
        <>
          <Slider label="Rt" unit="Ω·m" log min={0.1} max={2000} value={b.rt} onStart={start} onChange={(v) => s.updateBed(i, { rt: v }, false)} />
          <Slider label="Rv" unit="Ω·m" log min={0.1} max={2000} value={b.rv ?? b.rt} onStart={start} onChange={(v) => s.updateBed(i, { rv: v }, false)} />
          <Slider label="Rxo" unit="Ω·m" log min={0.1} max={2000} value={b.rxo} onStart={start} onChange={(v) => s.updateBed(i, { rxo: v }, false)} />
          <Slider label="Invasion radius" unit="in" min={0} max={90} value={b.ri} onStart={start} onChange={(v) => s.updateBed(i, { ri: v }, false)} />
        </>
      )}
      {b.ri <= rb && <Hint>No invasion: the radius is inside the {rb.toFixed(1)} in borehole radius.</Hint>}
      <div className="row">
        <button onClick={() => { start(); const beds = s.model.beds.map((x, j) => (j !== i && x.cls === b.cls ? { ...x, comp: c && { ...c }, rt: b.rt, rxo: b.rxo, rv: b.rv, ri: b.ri } : x)); s.setModel({ ...s.model, beds }, false); }}>Copy to beds of this class</button>
        <button className="link danger" onClick={() => s.removeBed(i)} disabled={s.model.beds.length < 2}>Delete bed</button>
      </div>
    </Section>
  );
}

function MixEdit({ title, mix, onChange }: { title: string; mix: Mix; onChange: (m: Mix) => void }) {
  const n = normalize(mix);
  return (
    <div className="mix">
      <h4>{title}</h4>
      {MINERALS.filter((m) => mix[m.id] !== undefined).map((m) => (
        <div className="row" key={m.id}>
          <i className="dot" style={{ background: m.color }} /><span className="grow">{m.name}</span>
          <Num value={mix[m.id]} min={0} label={`${m.name} parts`} onChange={(v) => onChange({ ...mix, [m.id]: v })} />
          <span className="dim w4">{((n[m.id] ?? 0) * 100).toFixed(0)} %</span>
          <button className="link" disabled={Object.keys(mix).length < 2} aria-label={`Remove ${m.name}`} onClick={() => { const { [m.id]: _, ...r } = mix; onChange(r); }}>×</button>
        </div>
      ))}
      <Pick value="" empty="Add mineral…" label="Add mineral" options={MINERALS.filter((m) => mix[m.id] === undefined)} onChange={(v) => v && onChange({ ...mix, [v]: 0.1 })} />
    </div>
  );
}

function BedTable() {
  const s = useStore();
  return (
    <div className="scroll">
      <table className="tbl"><thead><tr><th>#</th><th style={{ width: "34%" }}>Top (ft)</th><th>Rt</th><th>Rxo</th><th>ri (in)</th></tr></thead>
        <tbody>{s.model.beds.map((b, i) => <BedRow key={b.id} i={i} bed={b} top={i ? s.model.boundaries[i - 1] : null} on={i === s.selectedBed} />)}</tbody>
      </table>
    </div>
  );
}
const BedRow = memo(function BedRow({ i, bed: b, top, on }: { i: number; bed: Bed; top: number | null; on: boolean }) {
  const st = useStore.getState;
  const go = () => {
    st().selectBed(i);
    const [a, z] = bedSpan(st().model, i);
    const v = st().view, h = v.bottom - v.top;
    const mid = Number.isFinite(a) && Number.isFinite(z) ? (a + z) / 2 : Number.isFinite(a) ? a : z;
    if (Number.isFinite(mid) && (mid < v.top || mid > v.bottom)) st().setView({ top: mid - h / 2, bottom: mid + h / 2 });
  };
  const n = (k: "rt" | "rxo" | "ri") => <Num value={b[k]} min={k === "ri" ? 0 : 0.01} disabled={!!b.comp && k !== "ri"} label={k} digits={3} onStart={() => st().checkpoint()} onChange={(v) => st().updateBed(i, { [k]: v }, false)} />;
  return (
    <tr className={on ? "sel" : ""} onClick={go}>
      <td>{i + 1}</td>
      <td>{top == null ? <span className="dim">above</span> : <Num value={top} digits={7} label="Top" onStart={() => st().checkpoint()} onChange={(v) => st().moveBoundary(i - 1, v)} />}</td>
      <td>{n("rt")}</td><td>{n("rxo")}</td><td>{n("ri")}</td>
    </tr>
  );
});

function ClassSection() {
  const s = useStore();
  const cs = classes(s);
  const set = (i: number, p: Partial<RockClass>) => s.setClasses(cs.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <Section title="Rock classes" note={cs.length} open={false}>
      {cs.map((c, i) => (
        <details className="sub" key={c.id}>
          <summary><i className="dot" style={{ background: c.color }} /> {c.name}</summary>
          <Grid>
            <Field label="Name"><input className="num" value={c.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
            <Field label="Color"><input type="color" value={c.color} onChange={(e) => set(i, { color: e.target.value })} /></Field>
          </Grid>
          <PickField label="Resistivity model" value={c.model} options={SW_MODELS} onChange={(v) => set(i, { model: v as SwModel })} />
          <Hint>{SW_MODELS.find((m) => m.id === c.model)?.use}.</Hint>
          <Grid cols={3}>
            <NumField label="a" value={c.a} min={0.1} onChange={(v) => set(i, { a: v })} />
            <NumField label="m" value={c.m} min={1} onChange={(v) => set(i, { m: v })} />
            <NumField label="n" value={c.n} min={1} onChange={(v) => set(i, { n: v })} />
            {c.model !== "archie" && <NumField label="Shale Rh" unit="Ω·m" value={c.rsh} min={0.05} onChange={(v) => set(i, { rsh: v })} />}
            {c.model === "laminated" && <NumField label="Shale Rv" unit="Ω·m" value={c.rshv} min={0.05} onChange={(v) => set(i, { rshv: v })} />}
            {c.model === "dualWater" && <NumField label="Bound-water R" unit="Ω·m" value={c.rwb} min={0.005} onChange={(v) => set(i, { rwb: v })} />}
            {c.model === "waxmanSmits" && <NumField label="Shale Qv" unit="meq/cc" value={c.qvsh} min={0} onChange={(v) => set(i, { qvsh: v })} />}
          </Grid>
          {cs.length > 1 && <button className="link danger" onClick={() => s.setClasses(cs.filter((_, j) => j !== i))}>Remove class</button>}
        </details>
      ))}
      <button className="link" onClick={() => s.setClasses([...cs, { ...cs[0], id: uid("k"), name: `Class ${cs.length + 1}`, color: "#c08457" }])}>Add class</button>
    </Section>
  );
}

/** Beds on a Thomas-Stieber plot: total porosity against shale volume. */
export function ModelPlot() {
  const s = useStore();
  const b = s.model.beds.map((x, i) => ({ x, i })).filter((q) => q.x.comp);
  if (!b.length) return <div className="empty">Give beds a rock and fluid makeup to see them on the shale-distribution plot.</div>;
  const ref = (s.selectedBed != null && s.model.beds[s.selectedBed]?.comp) || b.find((q) => q.x.comp!.csh < 0.6)?.x.comp || DEFAULT_COMP;
  const t = thomasStieber(ref.phis, ref.phish);
  const ln = (k: string, tag: string, dash?: number[]) => ({ x: t[k].map((q) => q[0]), y: t[k].map((q) => q[1]), tag, dash });
  const v = b.map((q) => volumes(q.x.comp!));
  return (
    <Plot name="Shale distribution" x={{ label: "Shale volume (v/v)", min: 0, max: 1 }} y={{ label: "Total porosity (v/v)", min: 0, max: 0.5 }}
      lines={[ln("laminated", "Laminated"), ln("dispersed", "Dispersed", [5, 3]), ln("dispersedFull", "", [5, 3]), ln("structural", "Structural", [2, 3])]}
      points={[{ x: v.map((q) => q.csh), y: v.map((q) => q.phit), r: 5, name: "Beds", label: (k) => `Bed ${b[k].i + 1}: shale ${f(v[k].csh)}, total porosity ${f(v[k].phit, 3)}` }]}
      note={`Lines for clean porosity ${f(ref.phis)} and shale porosity ${f(ref.phish)}`} />
  );
}
