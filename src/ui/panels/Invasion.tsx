import { useMemo } from "react";
import { create } from "zustand";
import { useStore } from "../../model/store";
import { DEFAULT_CLASSES, DEFAULT_ENV, rockProps } from "../../petro/compose";
import { DEFAULT_KR, krh, krw, fracFlow, pcBC, simulateInvasion, type KrParams } from "../../physics/invasion";
import { f, Grid, Hint, NumField, Section, sig } from "../kit";
import { Plot } from "../Plot";

interface VS { k: number; days: number; rate: number; muW: number; muH: number; kr: KrParams; set: (p: Partial<VS>) => void }
const useInvas = create<VS>((set) => ({ k: 200, days: 2, rate: 0.12, muW: 0.5, muH: 1.5, kr: { ...DEFAULT_KR }, set: (p) => set(p) }));

function useProfile() {
  const s = useStore();
  const q = useInvas();
  const i = s.selectedBed ?? s.model.beds.findIndex((b) => b.comp && b.comp.csh < 0.5);
  const b = i >= 0 ? s.model.beds[i] : undefined;
  const c = b?.comp;
  const e = s.model.env ?? DEFAULT_ENV;
  const r = useMemo(() => {
    if (!c || c.csh > 0.95 || c.phis < 0.02) return null;
    return simulateInvasion({ rbIn: s.model.borehole.diameter / 2, phi: c.phis, k: q.k, swInit: c.sw, rateFt3PerDayFt: q.rate, days: q.days, muW: q.muW, muH: q.muH, kr: q.kr, obm: e.mud === "OBM", salF: e.salinity, salMf: e.mfSalinity });
  }, [c, q.k, q.days, q.rate, q.muW, q.muH, q.kr, e, s.model.borehole.diameter]);
  return { s, q, i, b, c, e, r };
}
export function InvasionPanel() {
  const { s, q, i, c, r, e } = useProfile();
  const kr = (p: Partial<KrParams>) => q.set({ kr: { ...q.kr, ...p } });
  return (
    <>
      <Section title="Mud-filtrate invasion" note={c ? `bed ${i + 1}` : undefined}>
        {!c && <><p className="err">Select a bed with a rock makeup on the Model track.</p><button className="full" onClick={s.composeFromLogs}>Fill beds from interpretation</button></>}
        <Grid>
          <NumField label="Permeability" unit="mD" value={q.k} min={0.01} onChange={(v) => q.set({ k: v })} />
          <NumField label="Time" unit="days" value={q.days} min={0.01} max={60} onChange={(v) => q.set({ days: v })} />
          <NumField label="Filtrate rate" unit="ft³/day per ft" title="Set by the mudcake in permeable rock" value={q.rate} min={0.001} max={5} onChange={(v) => q.set({ rate: v })} />
          <NumField label="Filtrate viscosity" unit="cp" value={q.muW} min={0.05} onChange={(v) => q.set({ muW: v })} />
          <NumField label="Hydrocarbon viscosity" unit="cp" value={q.muH} min={0.005} onChange={(v) => q.set({ muH: v })} />
        </Grid>
        {r && c && <Hint>Equivalent sharp front at {f(r.rPiston, 1)} in from the well axis. Water saturation at the wall is {f(r.sw[0])}.</Hint>}
        <button className="primary full" disabled={!r} onClick={() => { if (!r) return; s.checkpoint(); s.updateBed(i, { ri: +r.rPiston.toFixed(1) }, false); s.setComp(i, { sxo: +r.sw[0].toFixed(3) }, false); s.setStatus(`Bed ${i + 1}: invasion radius ${r.rPiston.toFixed(1)} in, flushed Sw ${r.sw[0].toFixed(2)}`); }}>Put this front in the bed</button>
      </Section>
      <Section title="Relative permeability and capillary pressure">
        <Grid cols={3}>
          <NumField label="Swirr" value={q.kr.swir} min={0} max={0.7} onChange={(v) => kr({ swir: v })} />
          <NumField label="Residual HC" value={q.kr.sor} min={0} max={0.6} onChange={(v) => kr({ sor: v })} />
          <NumField label="krw end point" value={q.kr.krw0} min={0.01} max={1} onChange={(v) => kr({ krw0: v })} />
          <NumField label="krh end point" value={q.kr.krh0} min={0.01} max={1} onChange={(v) => kr({ krh0: v })} />
          <NumField label="Water exponent" value={q.kr.nw} min={1} max={8} onChange={(v) => kr({ nw: v })} />
          <NumField label="HC exponent" value={q.kr.nh} min={1} max={8} onChange={(v) => kr({ nh: v })} />
          <NumField label="Entry pressure" unit="psi" value={q.kr.pe} min={0} onChange={(v) => kr({ pe: v })} />
          <NumField label="Pore-size index" value={q.kr.lambda} min={0.3} max={10} onChange={(v) => kr({ lambda: v })} />
        </Grid>
        <Hint>{e.mud === "OBM" ? "Oil-based filtrate is treated as hydrocarbon." : "Water-based filtrate displaces hydrocarbon and mixes with formation salt."} Radial flow only, with no gravity.</Hint>
      </Section>
    </>
  );
}
export function InvasionPlot() {
  const { s, q, c, b, e, r } = useProfile();
  if (!r || !c || !b) return <div className="empty">Select a permeable bed with a rock makeup.</div>;
  const cls = (s.model.classes ?? DEFAULT_CLASSES).find((x) => x.id === b.cls) ?? DEFAULT_CLASSES[0];
  const rt = Array.from(r.r, (_, i) => rockProps({ ...c, sw: Math.max(0.01, r.sw[i]) }, cls, { ...e, salinity: Math.max(100, r.sal[i]) }).virgin.rh);
  const max = Math.min(r.r[r.r.length - 1], Math.max(40, r.rPiston * 2.5));
  const sws = Array.from({ length: 101 }, (_, i) => i / 100).filter((x) => x >= q.kr.swir && x <= 1 - q.kr.sor);
  const x = { label: "Radius from well axis (in)", min: 0, max };
  const wall = s.model.borehole.diameter / 2;
  return (
    <div className="stack">
      <Plot height={250} name="Invasion saturation" x={x} y={{ label: "Fraction", min: 0, max: 1 }} lines={[{ x: r.r, y: r.sw, color: "#257de0", width: 2.2, name: "Water saturation" }, { x: r.r, y: Array.from(r.sal, (v) => v / Math.max(e.salinity, e.mfSalinity)), color: "#f47230", width: 2.2, name: `Salinity / ${sig(Math.max(e.salinity, e.mfSalinity))} ppm` }, { x: [r.rPiston, r.rPiston], y: [0, 1], dash: [4, 3], tag: "sharp front" }, { x: [wall, wall], y: [0, 1], tag: "hole wall" }]} />
      <Plot height={250} name="Invasion resistivity" x={x} y={{ label: "Horizontal resistivity (Ω·m)", min: 10 ** Math.floor(Math.log10(Math.min(...rt))), max: 10 ** Math.ceil(Math.log10(Math.max(...rt)) + 0.01), log: true }} lines={[{ x: r.r, y: rt, color: "#257de0", width: 2.2 }]} note="A dip between the zones is a low-resistivity annulus" />
      <Plot height={250} name="Relative permeability" x={{ label: "Water saturation (v/v)", min: 0, max: 1 }} y={{ label: "Fraction", min: 0, max: 1 }} lines={[{ x: sws, y: sws.map((v) => krw(v, q.kr)), color: "#257de0", width: 2, name: "Water" }, { x: sws, y: sws.map((v) => krh(v, q.kr)), color: "#f47230", width: 2, name: "Hydrocarbon" }, { x: sws, y: sws.map((v) => fracFlow(v, q.kr, q.muW, q.muH)), color: "#00b894", width: 2, name: "Water cut (flowing fraction)" }]} />
      <Plot height={220} name="Capillary pressure" x={{ label: "Water saturation (v/v)", min: 0, max: 1 }} y={{ label: "Capillary pressure (psi)", min: 0, max: Math.max(5, q.kr.pe * 8) }} lines={[{ x: sws, y: sws.map((v) => pcBC(v, q.kr)), color: "#257de0", width: 2 }]} />
    </div>
  );
}
