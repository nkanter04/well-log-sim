import { create } from "zustand";
import { useWork, type State } from "../../model/store";
import { readPressures } from "../../model/imports";
import { tvdOf } from "../../model/interp";
import { assumedLine, contact, derivative, gradientDensity, horner, lineFit, pressure, sphericalBuildup, type LineFit, type TestRock } from "../../petro/welltest";
import type { PressurePoint } from "../../model/well";
import { download, f, Grid, Hint, Num, NumField, loadTable, Pick, PickField, Section, sig, Tabs, toCsv } from "../kit";
import { Plot, span } from "../Plot";

interface TS { tab: "grad" | "trans"; mode: "radial" | "spherical"; rock: TestRock; rp: number; q: number; tp: number; tb: number; from: number; to: number; set: (p: Partial<TS>) => void }
export const useTest = create<TS>((set) => ({ tab: "grad", mode: "radial", rock: { k: 50, kv: 10, phi: 0.2, mu: 1, ct: 1.2e-5, h: 30, rw: 0.354, skin: 2, pi: 4500 }, rp: 0.03, q: 200, tp: 12, tb: 24, from: 1, to: 24, set: (p) => set(p) }));

function fits(s: State) {
  const pts = (k: PressurePoint["fluid"]) => s.pressures.filter((p) => p.fluid === k && Number.isFinite(p.p)).map((p) => ({ z: tvdOf(s.survey, p.depth), p: p.p }));
  const go = (k: PressurePoint["fluid"]): LineFit | null => {
    const q = pts(k);
    return new Set(q.map((x) => x.z)).size > 1 ? lineFit(q.map((x) => x.z), q.map((x) => x.p)) : null;
  };
  const gas = go("gas"), hc = go("hc"), w = pts("water");
  // One water depth fixes a line only together with a density, so the one set in Interpret is used.
  const assumed = w.length > 0 && !go("water");
  const water = assumed ? assumedLine(w.map((x) => x.z), w.map((x) => x.p), s.interp.base.rhow) : go("water");
  const meet = (a: LineFit | null, b: LineFit | null) => (a && b && Math.abs(a.slope - b.slope) > 1e-4 ? contact(a, b) : null);
  return { gas, hc, water, assumed, goc: meet(gas, hc), c: meet(hc ?? gas, water) };
}

export function TestingPanel() {
  const s = useWork();
  const q = useTest();
  return (
    <>
      <Tabs value={q.tab} onChange={(tab) => q.set({ tab })} options={[["grad", "Gradients and contacts"], ["trans", "Drawdown and buildup"]]} />
      {q.tab === "grad" ? <Gradients s={s} /> : <Transient />}
    </>
  );
}
function Gradients({ s }: { s: State }) {
  const { gas, hc, water, assumed, goc, c } = fits(s);
  const up = (i: number, p: Partial<PressurePoint>) => s.patch({ pressures: s.pressures.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const load = async () => {
    const v = await loadTable("formation pressures", readPressures, (x) => x.length);
    if (v) s.patch({ pressures: v.value, status: `Loaded ${v.value.length} pressures from ${v.from}` });
  };
  const row = (n: string, l: LineFit | null) => l && <tr><td>{n}</td><td>{f(l.slope, 4)}</td><td>{f(gradientDensity(l.slope), 3)}</td><td>{f(l.r2, 4)}</td><td>{l.n}</td></tr>;
  return (
    <>
      <Section title="Formation pressures" note={`${s.pressures.length} points`}>
        <div className="row"><button onClick={load}>Load table…</button><button onClick={() => s.patch({ pressures: [...s.pressures, { depth: s.pressures[s.pressures.length - 1]?.depth ?? s.view.top, p: s.pressures[s.pressures.length - 1]?.p ?? 4000, fluid: "hc" }] })}>Add a point</button></div>
        {s.pressures.length > 0 && <div className="scroll"><table className="tbl"><thead><tr><th>Depth (ft)</th><th>Pressure (psi)</th><th>Fluid</th><th /></tr></thead><tbody>
          {s.pressures.map((p, i) => <tr key={i} className={p.fluid === "skip" ? "off" : ""}>
            <td><Num value={p.depth} digits={8} label="Depth" onChange={(v) => up(i, { depth: v })} /></td><td><Num value={p.p} digits={8} label="Pressure" onChange={(v) => up(i, { p: v })} /></td>
            <td><Pick label="Fluid" value={p.fluid} options={[{ id: "gas", name: "Gas cap" }, { id: "hc", name: "Hydrocarbon" }, { id: "water", name: "Water" }, { id: "skip", name: "Leave out" }]} onChange={(v) => up(i, { fluid: v as "hc" })} /></td>
            <td><button className="link" title="Remove" onClick={() => s.patch({ pressures: s.pressures.filter((_, j) => j !== i) })}>×</button></td></tr>)}
        </tbody></table></div>}
        <Hint>Mark each point as hydrocarbon or water. Use Gas cap only where gas lies on oil, and mark the oil as hydrocarbon. Leave out supercharged or tight tests, which read too high.</Hint>
      </Section>
      {(gas || hc || water) && (
        <Section title="Results">
          <table className="tbl"><thead><tr><th>Line</th><th>psi/ft</th><th>g/cc</th><th>R²</th><th>Points</th></tr></thead><tbody>{row("Gas cap", gas)}{row("Hydrocarbon", hc)}{row(assumed ? "Water (assumed density)" : "Water", water)}</tbody></table>
          {goc && <p>Gas-oil contact at <b>{f(goc.depth, 1)} ft {s.survey ? "TVD" : ""}</b>, {f(goc.pressure, 1)} psi.</p>}
          {assumed && <Hint>Water was measured at one depth only, so its line uses the water density in the Petrophysical calculator, {f(s.interp.base.rhow, 3)} g/cc. Set that density first: the contact depends on it.</Hint>}
          {c && <p>Free-water level at <b>{f(c.depth, 1)} ft {s.survey ? "TVD" : ""}</b>, {f(c.pressure, 1)} psi.</p>}
          {hc && hc.slope > 0 && <button className="full" onClick={() => { const r = +gradientDensity(hc.slope).toFixed(3); s.setParams(null, { rhoh: r }); s.setStatus(`Hydrocarbon density ${r} g/cc is now used in the interpretation`); }}>Use hydrocarbon density in the interpretation</button>}
          <Hint>{s.survey ? "Gradients use true vertical depth from the survey." : "With no survey, the well is taken as vertical. In a deviated well that makes every density too low."} The free-water level is where the lines meet, which can be below the lowest hydrocarbon seen on logs.</Hint>
        </Section>
      )}
    </>
  );
}
const buildup = (q: TS) => {
  const r = q.mode === "radial" ? q.rock : q.rock;
  const steps = [{ t: 0, q: q.q }, { t: q.tp, q: 0 }];
  const P = (t: number) => pressure(t, steps, r, q.mode, q.rp);
  const dt = Array.from({ length: 70 }, (_, i) => q.tb * 10 ** (-4 + (4 * i) / 69));
  const p = dt.map((d) => P(q.tp + d));
  const pwf = P(q.tp);
  return { P, dt, p, pwf };
};
function Transient() {
  const q = useTest();
  const rock = (p: Partial<TestRock>) => q.set({ rock: { ...q.rock, ...p } });
  return (
    <>
      <Section title="Test">
        <PickField label="Flow" value={q.mode} options={[{ id: "radial", name: "Radial (packer or full interval)" }, { id: "spherical", name: "Spherical (probe)" }]} onChange={(v) => q.set(v === "radial" ? { mode: "radial", q: 200, tp: 12, tb: 24, from: 1, to: 24 } : { mode: "spherical", q: 0.5, tp: 0.02, tb: 0.1, from: 0.002, to: 0.1 })} />
        <Grid cols={3}>
          <NumField label="Rate" unit="rb/d" value={q.q} min={1e-4} onChange={(v) => q.set({ q: v })} />
          <NumField label="Flow time" unit="h" value={q.tp} min={1e-4} onChange={(v) => q.set({ tp: v })} />
          <NumField label="Buildup time" unit="h" value={q.tb} min={1e-4} onChange={(v) => q.set({ tb: v })} />
          <NumField label="kh" unit="mD" value={q.rock.k} min={1e-3} onChange={(v) => rock({ k: v })} />
          <NumField label="kv" unit="mD" value={q.rock.kv} min={1e-4} onChange={(v) => rock({ kv: v })} />
          <NumField label="Porosity" value={q.rock.phi} min={0.01} max={0.5} onChange={(v) => rock({ phi: v })} />
          <NumField label="Viscosity" unit="cp" value={q.rock.mu} min={0.005} onChange={(v) => rock({ mu: v })} />
          <NumField label="Compressibility" unit="1/psi" value={q.rock.ct} min={1e-7} onChange={(v) => rock({ ct: v })} />
          <NumField label="Skin" value={q.rock.skin} onChange={(v) => rock({ skin: v })} />
          <NumField label="Initial pressure" unit="psi" value={q.rock.pi} onChange={(v) => rock({ pi: v })} />
          {q.mode === "radial" ? <><NumField label="Thickness" unit="ft" value={q.rock.h} min={0.1} onChange={(v) => rock({ h: v })} /><NumField label="Well radius" unit="ft" value={q.rock.rw} min={0.05} onChange={(v) => rock({ rw: v })} /></> : <NumField label="Probe radius" unit="ft" title="Effective radius" value={q.rp} min={0.001} onChange={(v) => q.set({ rp: v })} />}
        </Grid>
      </Section>
      <Section title="Straight-line fit">
        <Grid><NumField label="From" unit="h after shut-in" value={q.from} min={0} onChange={(v) => q.set({ from: v })} /><NumField label="To" unit="h after shut-in" value={q.to} min={0} onChange={(v) => q.set({ to: v })} /></Grid>
        <Hint>Pick the time range where the derivative on the log-log plot is {q.mode === "radial" ? "flat (radial flow)" : "falling with slope −1/2 (spherical flow)"}. The answers are then compared with the values put into the simulation. Wellbore storage is not modeled.</Hint>
      </Section>
    </>
  );
}
export function TestingPlot() {
  const s = useWork();
  const q = useTest();
  if (q.tab === "grad") {
    if (!s.pressures.length) return <div className="empty">Load or type formation pressures to find fluid densities and the free-water level.</div>;
    const { gas, hc, water, goc, c } = fits(s);
    const z = s.pressures.map((p) => tvdOf(s.survey, p.depth)), all = [...z, ...(c && Math.abs(c.depth - z[0]) < 3000 ? [c.depth] : [])];
    const [a, b] = span(all), [p0, p1] = span([...s.pressures.map((p) => p.p), ...(c && all.length > z.length ? [c.pressure] : [])]);
    const g = (k: string, color: string, name: string) => { const d = s.pressures.map((p, i) => ({ p, z: z[i] })).filter((x) => x.p.fluid === k); return { x: d.map((x) => x.p.p), y: d.map((x) => x.z), depth: d.map((x) => x.p.depth), color, name, r: 4 }; };
    const line = (l: LineFit | null, color: string) => (l ? [{ x: [l.intercept + l.slope * a, l.intercept + l.slope * b], y: [a, b], color, width: 2 }] : []);
    return <Plot name="Pressure-depth" x={{ label: "Pressure (psi)", min: p0, max: p1 }} y={{ label: s.survey ? "True vertical depth (ft)" : "Depth (ft)", min: b, max: a }}
      points={[g("gas", "#dc2626", `Gas cap${gas ? `, ${f(gradientDensity(gas.slope), 2)} g/cc` : ""}`), g("hc", "#f47230", `Hydrocarbon${hc ? `, ${f(gradientDensity(hc.slope), 2)} g/cc` : ""}`), g("water", "#257de0", `Water${water ? `, ${f(gradientDensity(water.slope), 2)} g/cc` : ""}`), g("skip", "#9ca3af", "Left out")].filter((x) => x.x.length)}
      lines={[...line(gas, "#dc2626"), ...(goc ? [{ x: [p0, p1], y: [goc.depth, goc.depth], dash: [4, 3], tag: `Gas-oil ${f(goc.depth, 1)} ft` }] : []), ...line(hc, "#f47230"), ...line(water, "#257de0"), ...(c ? [{ x: [p0, p1], y: [c.depth, c.depth], dash: [4, 3], tag: `Free water ${f(c.depth, 1)} ft` }] : [])]} />;
  }
  const r = buildup(q);
  const X = r.dt.map((d) => (q.mode === "radial" ? Math.log10((q.tp + d) / d) : 1 / Math.sqrt(d) - 1 / Math.sqrt(q.tp + d)));
  const use = r.dt.map((d) => d >= q.from && d <= q.to);
  const dts = r.dt.filter((_, i) => use[i]), ps = r.p.filter((_, i) => use[i]);
  const ok = dts.length > 2;
  const h = ok ? (q.mode === "radial" ? horner(q.tp, dts, ps, q.q, q.rock) : sphericalBuildup(q.tp, dts, ps, q.q, q.rock)) : null;
  const true_ = q.mode === "radial" ? q.rock.k : Math.cbrt(q.rock.k ** 2 * q.rock.kv);
  const dp = r.p.map((p) => p - r.pwf), dv = derivative(r.dt.map((d) => (q.tp * d) / (q.tp + d)), dp);
  const t = Array.from({ length: 200 }, (_, i) => ((q.tp + q.tb) * i) / 199);
  const pt = t.map(r.P);
  const [p0, p1] = span([...pt, q.rock.pi]);
  const pos = [...dp, ...dv].filter((x) => x > 0);
  const skin = q.mode === "radial" && h ? (() => {
    const m = -h.fit.slope, p1h = h.fit.intercept + h.fit.slope * Math.log10(q.tp + 1);
    return 1.151 * ((p1h - r.pwf) / m - Math.log10(h.k / (q.rock.phi * q.rock.mu * q.rock.ct * q.rock.rw ** 2)) + 3.23);
  })() : null;
  const hx = X.filter((_, i) => r.dt[i] >= q.tb / 2000), hp = r.p.filter((_, i) => r.dt[i] >= q.tb / 2000);
  const [b0, b1] = span([...hp, ...(h ? [h.pStar] : [])]);
  const xm = Math.max(...hx) * 1.05;
  return (
    <div className="stack">
      <Plot height={230} name="Test pressure" x={{ label: "Time (h)", min: 0, max: q.tp + q.tb }} y={{ label: "Pressure (psi)", min: p0, max: p1 }} lines={[{ x: t, y: pt, color: "#257de0", width: 2.2 }]} />
      <Plot height={270} name={q.mode === "radial" ? "Horner" : "Spherical time"} x={{ label: q.mode === "radial" ? "log₁₀ (tp + Δt) / Δt" : "1/√Δt − 1/√(tp + Δt), h^-½", min: 0, max: xm }} y={{ label: "Pressure (psi)", min: b0, max: b1 }}
        points={[{ x: hx, y: hp, color: "#257de0", r: 3, name: "Buildup" }]} lines={h ? [{ x: [0, xm], y: [h.fit.intercept, h.fit.intercept + h.fit.slope * xm], color: "#f47230", width: 2, name: "Fit" }] : []} />
      <Plot height={270} name="Log-log" x={{ label: "Δt (h)", min: r.dt[0], max: q.tb, log: true }} y={{ label: "Pressure change (psi)", min: 10 ** Math.floor(Math.log10(Math.min(...pos))), max: 10 ** Math.ceil(Math.log10(Math.max(...pos))), log: true }}
        lines={[{ x: r.dt, y: dp, color: "#257de0", width: 2, name: "Change" }, { x: r.dt, y: dv, color: "#f47230", width: 2, name: "Derivative" }]} />
      <div className="pad">{h ? <table className="tbl"><thead><tr><th /><th>From the fit</th><th>Put in</th></tr></thead><tbody>
        <tr><td>{q.mode === "radial" ? "Permeability (mD)" : "Spherical permeability (mD)"}</td><td>{sig(h.k)}</td><td>{sig(true_)}</td></tr>
        <tr><td>Extrapolated pressure (psi)</td><td>{f(h.pStar, 1)}</td><td>{f(q.rock.pi, 1)}</td></tr>
        {skin != null && <tr><td>Skin</td><td>{f(skin, 2)}</td><td>{f(q.rock.skin, 2)}</td></tr>}
      </tbody></table> : <p className="err">Fewer than three points fall in the chosen time range.</p>}
        <button className="link" onClick={() => download("buildup.csv", toCsv([["Shut-in time (h)", "Pressure (psi)", "Derivative (psi)"], ...r.dt.map((d, i) => [d, r.p[i], Number.isFinite(dv[i]) ? dv[i] : null])]), "text/csv")}>Save buildup table</button></div>
    </div>
  );
}
