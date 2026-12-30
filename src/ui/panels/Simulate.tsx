import { useState } from "react";
import { useStore } from "../../model/store";
import { NUC_CURVES } from "../../physics/nuclear";
import { tryJob } from "../../jobs/client";
import { Check, Grid, Hint, Num, NumField, PickField, Section, f } from "../kit";
import { resample } from "../../petro/curveops";

const SPAN_LIMIT = 4000;
export function SimulatePanel() {
  const s = useStore();
  const [from, setFrom] = useState(+(s.ioo?.[0] ?? s.view.top).toFixed(1));
  const [to, setTo] = useState(+(s.ioo?.[1] ?? s.view.bottom).toFixed(1));
  const [step, setStep] = useState(0.5);
  const [freq, setFreq] = useState("2000000");
  const composed = s.model.beds.some((b) => b.comp);
  const track = (id: string, title: string) => ({ id, title });
  const grid = () => {
    const n = Math.floor((to - from) / step) + 1;
    if (!(to > from) || n < 2) return void s.setStatus("The lower depth must be below the upper one.");
    if (n > SPAN_LIMIT) return void s.setStatus(`That is ${n} depths. Shorten the interval or use a larger step (limit ${SPAN_LIMIT}).`);
    return Float64Array.from({ length: n }, (_, i) => from + i * step);
  };
  const colors = ["#e8a33d", "#d1603d", "#1f8fc9", "#5b5bd6", "#2f9e6e", "#b03a8c"];
  const save = (r: Record<string, Float64Array> | null, depths: Float64Array, t: { id: string; title: string }, desc: string) => {
    if (!r) return;
    const m = s.display["m:rt"];
    useStore.getState().addCurves("Exact simulation", Object.entries(r).map(([k, v], i) => ({
      mnemonic: k, unit: "OHMM", description: desc, values: v, depths, family: "resOther" as const, style: { track: t.id, color: colors[i % 6], min: m.min, max: m.max, log: true, width: 1.5 },
    })), { track: t });
  };
  const mis = misfit(s);
  return (
    <>
      <Section title="Live tools" note="update as you edit">
        <div className="cols2">
          {s.tools.map((t) => <Check key={t.id} checked={t.enabled} onChange={() => s.toggleTool(t.id)} label={<><i className="swatch" style={{ background: s.display[`s:${t.id}`]?.color }} />{t.label}</>} />)}
          {NUC_CURVES.map((c) => <Check key={c.id} checked={s.nuc.includes(c.id)} onChange={() => {
            s.toggleNuc(c.id);
            const d = s.display[`n:${c.id}`];
            const home = { gr: "corr", sp: "corr", rhob: "por", nphi: "por", pef: "por", dtc: "sonic", dts: "sonic", sigma: "por" }[c.id];
            if (!s.nuc.includes(c.id) && !d?.track) {
              s.ensureTrack({ id: home, title: { corr: "Gamma ray · SP", por: "Density · neutron", sonic: "Sonic" }[home]! });
              s.setDisplay(`n:${c.id}`, { track: home });
            }
          }} label={<><i className="swatch" style={{ background: s.display[`n:${c.id}`]?.color }} />{c.name}</>} />)}
        </div>
        {!composed && <Hint>Density, neutron, gamma ray and sonic need beds with a rock makeup. Use Fill layers from the interpretation in the Earth Model menu.</Hint>}
        {s.field && composed && <button className="full" onClick={() => {
          const HOME: Record<string, string> = { gr: "corr", sp: "corr", rhob: "por", nphi: "por", pef: "por", dtc: "sonic", dts: "sonic" };
          for (const c of s.nuc) { s.ensureTrack({ id: HOME[c], title: c }); s.setDisplay(`n:${c}`, { track: HOME[c] }); }
        }}>Overlay simulated curves on the field logs</button>}
        <Check checked={s.skinEffect} onChange={s.setSkinEffect} label="Skin effect on the two-coil tool (20 kHz)" />
      </Section>
      {mis.length > 0 && (
        <Section title="Fit to field logs" note="visible interval">
          <table className="tbl kv"><thead><tr><th>Curve</th><th>Average difference</th><th>Typical difference (RMS)</th></tr></thead><tbody>
            {mis.map((m) => <tr key={m.name}><td>{m.name}</td><td>{f(m.bias, 3)}</td><td>{f(m.rms, 3)}</td></tr>)}
          </tbody></table>
          <Hint>Simulated minus measured. Resistivity in decades (0.1 is about 26 %).</Hint>
        </Section>
      )}
      <Section title="Exact simulations">
        <Grid cols={3}>
          <NumField label="From" unit="ft" digits={7} value={from} onChange={setFrom} />
          <NumField label="To" unit="ft" digits={7} value={to} onChange={setTo} />
          <NumField label="Step" unit="ft" value={step} min={0.05} onChange={setStep} />
        </Grid>
        <button className="link" onClick={() => { setFrom(+s.view.top.toFixed(1)); setTo(+s.view.bottom.toFixed(1)); }}>Use visible interval</button>
        {s.ioo && <button className="link" onClick={() => { setFrom(s.ioo![0]); setTo(s.ioo![1]); }}>Use interval of operation</button>}
        <h4>Wireline induction, 20 kHz</h4>
        <Hint>Full skin effect, shoulder beds, anisotropy and a {s.model.dip ?? 0}° well-to-bedding angle. No borehole or invasion.</Hint>
        <div className="row">
          <button onClick={async () => { const d = grid(); if (d) save(await tryJob("Induction", "induction", { model: s.model, depths: d, spacings: [21, 39, 72], freq: 20000 }), d, track("exind", "Exact induction"), "Two-coil induction, exact 1D"); }}>Run 21, 39 and 72 in</button>
          <button onClick={async () => { const d = grid(); if (d) save(await tryJob("Rh and Rv", "triaxial", { model: s.model, depths: d, spacing: 39, freq: 20000 }), d, track("rhrv", "Rh and Rv"), "Triaxial induction, vertical well"); }}>Rh and Rv</button>
        </div>
        <h4>LWD propagation</h4>
        <div className="row">
          <PickField label="Frequency" value={freq} options={[{ id: "2000000", name: "2 MHz" }, { id: "400000", name: "400 kHz" }]} onChange={setFreq} />
          <button onClick={async () => { const d = grid(); if (d) save(await tryJob("LWD propagation", "propagation", { model: s.model, depths: d, spacings: [16, 28, 40], freq: +freq }), d, track("lwd", "LWD phase and attenuation"), "Propagation resistivity"); }}>Run 16, 28 and 40 in</button>
        </div>
        <Hint>P curves come from phase shift, A curves from attenuation. Horns at boundaries are expected at high angles.</Hint>
        <h4>Dual laterolog, 2D</h4>
        <button onClick={async () => { const d = grid(); if (d) save(await tryJob("Laterolog", "laterolog", { model: s.model, depths: d }), d, track("ll2d", "Exact laterolog"), "Focused dual laterolog, 2D finite volume"); }}>Run deep and shallow</button>
        <Hint>Includes the borehole, invasion and shoulder beds, for a vertical well. The shallow curve is not reliable where Rt is more than about 1,000 times Rm.</Hint>
      </Section>
    </>
  );
}

/** Difference between simulated and field curves over the visible interval. */
export function misfit(s: ReturnType<typeof useStore.getState>) {
  if (!s.field || !s.sim) return [];
  const out: Array<{ name: string; bias: number; rms: number }> = [];
  const r = s.interp.roles;
  const pairs: Array<[string, string | undefined, boolean]> = [["a90", r.rt, true], ["a10", r.rxo, true], ["n:gr", r.gr, false], ["n:rhob", r.rhob, false], ["n:nphi", r.nphi, false], ["n:dtc", r.dt, false]];
  for (const [k, m, log] of pairs) {
    const c = s.field.curves.find((x) => x.mnemonic === m), v = s.sim.curves[k];
    if (!c || !v) continue;
    const y = resample(s.sim.depths, v, c.depths);
    let n = 0, b = 0, q = 0;
    for (let i = 0; i < y.length; i++) {
      if (c.depths[i] < s.view.top || c.depths[i] > s.view.bottom) continue;
      const e = log ? Math.log10(y[i]) - Math.log10(c.values[i]) : y[i] - c.values[i];
      if (!Number.isFinite(e)) continue;
      n++; b += e; q += e * e;
    }
    if (n > 5) out.push({ name: `${c.mnemonic}`, bias: b / n, rms: Math.sqrt(q / n) });
  }
  return out;
}
export { Num };
