// Glue between a loaded well and the added calculations: quality, minerals,
// flushed zone and mechanics. Kept out of the panels so it can be tested.
import { curveLookup, gridOf, inputs, paramsAt, tvdOf, zoneAt } from "./interp";
import { useStore, type CurveInput, type State } from "./store";
import type { InputRole } from "./well";
import { arps, brine, formationTemp, hydrocarbon, rwFromSalinity } from "../petro/fluids";
import { convertNeutron } from "../petro/materials";
import { DEFAULT_ENV } from "../petro/compose";
import { flushedZone, hydrocarbonDensity, type FlushedOutput } from "../petro/flushed";
import { mineralComponent, uFromPe, type Component, type VolLog } from "../petro/lithology";
import { brittleness, collapsePressure, eaton, frictionAngle, GPA_PSI, horizontalStress, overburden, shearFromP, ucs, type ShearRock } from "../petro/mechanics";
import { dynamicModuli, hill } from "../petro/elastic";
import { quantile } from "../petro/logcalc";

type A = Float64Array;
export const blank = (n: number) => new Float64Array(n).fill(NaN);

/** Everything a panel needs on one depth grid. */
export function workspace(s: State) {
  const g = gridOf(s), inp = g && inputs(s);
  if (!g || !inp) return null;
  const look = curveLookup(s, g);
  return { g, inp, cur: (m: string) => (s.field!.curves.some((c) => c.mnemonic === m) ? look(m) : undefined) };
}
/** Limits of a chosen interval: "" is the whole log, "view" the visible part, "ioo" the interval of operation, otherwise a zone id. */
export function limitsOf(s: Pick<State, "view" | "ioo" | "zones">, id: string): { top: number; base: number } | undefined {
  if (id === "view") return { top: s.view.top, base: s.view.bottom };
  if (id === "ioo") return s.ioo ? { top: s.ioo[0], base: s.ioo[1] } : undefined;
  return s.zones.find((x) => x.id === id);
}
/** Whether a depth lies in the chosen interval: "" is the whole log, "view" the visible part, otherwise a zone id. */
export function inInterval(s: State, id: string): (d: number) => boolean {
  const z = limitsOf(s, id);
  return (d) => !z || (d >= z.top && d < z.base);
}
/** Middle value of a log within half a window of a depth. */
export function medianNear(g: A, v: A | undefined, d: number, half = 2): number {
  if (!v) return NaN;
  const a: number[] = [];
  g.forEach((z, i) => { if (Math.abs(z - d) <= half && Number.isFinite(v[i])) a.push(v[i]); });
  a.sort((x, y) => x - y);
  return a.length ? quantile(a, 0.5) : NaN;
}
export const neutronLs = (s: State, v: A) => { const u = s.interp.base.neutronUnits; return u === "limestone" ? v : v.map((x) => convertNeutron(x, u, "limestone")); };

/** Filtrate resistivity at tF: from the header when it is there, else from the filtrate salinity of the model. */
export function filtrate(s: State, tF: number): { rmf: number; from: string } {
  const num = (re: RegExp) => { const h = s.header.find((x) => re.test(x.mnemonic) && parseFloat(x.value) > 0); return h ? { v: parseFloat(h.value), u: h.unit.toUpperCase() } : null; };
  const r = num(/^RMF$/i), t = num(/^(MFST|RMFT|TMF|MFT)$/i);
  // A resistivity without its temperature cannot be corrected.
  if (r && t) return { rmf: arps(r.v, /C/.test(t.u) ? t.v * 1.8 + 32 : t.v, tF), from: "the log header" };
  return { rmf: rwFromSalinity((s.model.env ?? DEFAULT_ENV).mfSalinity, tF), from: "the filtrate salinity under Earth Model, Fluids and mud" };
}

export type FlushedRun = FlushedOutput & { rhoh: A };
/** Flushed zone and hydrocarbon density, with each zone's own parameters. rmf is at the temperature Rw is given for. */
export function runFlushed(s: State, rmf: number): (FlushedRun & { depth: A }) | null {
  const w = workspace(s);
  const phie = w?.cur("PHIE"), csh = w?.cur("CSH"), sw = w?.cur("SW");
  if (!w || !phie || !csh || !sw || !w.inp.rxo || !w.inp.rt) return null;
  const n = w.g.length, env = s.model.env ?? DEFAULT_ENV;
  const o: FlushedRun = { sxo: blank(n), movable: blank(n), residual: blank(n), mhi: blank(n), swRatio: blank(n), rhoh: blank(n) };
  const nls = w.inp.nphi && neutronLs(s, w.inp.nphi);
  for (let i = 0; i < n; i++) {
    const p = paramsAt(s, zoneAt(s.zones, w.g[i]));
    const T = p.tempCorrect ? formationTemp(w.g[i], p.surfF, p.gradF) : p.rwTempF;
    const mf = arps(rmf, s.interp.base.rwTempF, T), rw = arps(p.sw.rw, p.rwTempF, T);
    const at = (a: A) => a.subarray(i, i + 1);
    const r = flushedZone({ phie: at(phie), csh: at(csh), sw: at(sw), rxo: at(w.inp.rxo), rt: at(w.inp.rt) }, p.model, { ...p.sw, rw }, mf, rw);
    for (const k of Object.keys(r) as Array<keyof FlushedOutput>) o[k][i] = r[k][0];
    if (nls && w.inp.rhob && csh[i] < 0.3) o.rhoh[i] = hydrocarbonDensity(w.inp.rhob[i], nls[i], csh[i], o.sxo[i], { matrix: p.matrix, rhoma: p.rhoma, rhomf: brine(env.mfSalinity, T, env.psi).rho, mfPpm: env.mfSalinity, rhobSh: p.rhobSh, nphiSh: p.nphiSh }).rhoh;
  }
  return { ...o, depth: w.g };
}
export function quartiles(v: ArrayLike<number>): { low: number; mid: number; high: number; n: number } {
  const a = Array.from(v).filter(Number.isFinite).sort((x, y) => x - y);
  return a.length ? { low: quantile(a, 0.25), mid: quantile(a, 0.5), high: quantile(a, 0.75), n: a.length } : { low: NaN, mid: NaN, high: NaN, n: 0 };
}

/** Logs the mineral solution can use, in its own units. */
export function volumeLogs(s: State): Partial<Record<VolLog, A>> {
  const w = workspace(s);
  if (!w) return {};
  const { rhob, nphi, pef, dt, gr } = w.inp;
  const o: Partial<Record<VolLog, A>> = {};
  if (rhob) o.rhob = rhob;
  if (nphi) o.nphi = neutronLs(s, nphi);
  if (pef && rhob) o.u = pef.map((p, i) => uFromPe(p, rhob[i]));
  if (dt) o.dt = dt;
  if (gr) o.gr = gr;
  return o;
}
/** Minerals with shale and pore fluid read from the interpretation and the shale beds of this well. */
export function components(s: State, minerals: string[], shale: boolean): Component[] {
  const p = s.interp.base, w = workspace(s), logs = volumeLogs(s);
  const out = minerals.map(mineralComponent);
  if (shale) {
    let u = 9;
    const g = w?.inp.gr;
    if (logs.u && g) {
      const cut = p.grClean + 0.9 * (p.grShale - p.grClean);
      const q = quartiles(logs.u.filter((_, i) => g[i] >= cut));
      if (q.n > 5) u = +q.mid.toPrecision(3);
    }
    out.push({ id: "shale", name: "Shale", color: "#7d8a55", ends: { rhob: p.rhobSh, nphi: p.nphiSh, u, dt: p.dtSh, gr: p.grShale } });
  }
  out.push({ id: "fluid", name: "Pores", color: "#5aa9e6", ends: { rhob: p.rhow, nphi: 1, u: 0.4, dt: p.dtf, gr: 0 } });
  return out;
}

const rockAt = (s: State, d: number, csh: number): ShearRock => (csh > 0.5 ? "shale" : paramsAt(s, zoneAt(s.zones, d)).matrix);
/** Shear slowness estimated from the compressional log, mineral makeup and fluids. */
export function estimateShear(s: State): { depth: A; dts: A; check: { rms: number; bias: number; n: number } | null } | null {
  const w = workspace(s);
  const v = w?.cur("CSH"), ph = w?.cur("PHIE"), sw = w?.cur("SW");
  if (!w || !w.inp.dt || !w.inp.rhob || !v || !ph) return null;
  const env = s.model.env ?? DEFAULT_ENV, p = s.interp.base;
  const br = brine(env.salinity, p.rwTempF, env.psi), hc = hydrocarbon(p.rhoh, p.rwTempF, env.psi);
  const dts = blank(w.g.length);
  let se = 0, sb = 0, n = 0;
  for (let i = 0; i < dts.length; i++) {
    if (!(w.inp.dt[i] > 30) || !Number.isFinite(v[i])) continue;
    const m = paramsAt(s, zoneAt(s.zones, w.g[i])).matrix;
    const ks = hill({ [m === "limestone" ? "calcite" : m === "dolomite" ? "dolomite" : "quartz"]: 1 - v[i] + 1e-9, illite: v[i] }).k;
    dts[i] = shearFromP({ dtc: w.inp.dt[i], rho: w.inp.rhob[i], phi: v[i] < 0.5 ? ph[i] : 0, sw: sw && Number.isFinite(sw[i]) ? sw[i] : 1, ks, mix: { [m]: 1 - v[i], shale: v[i] }, brine: br, hc });
    const real = w.inp.dts?.[i];
    if (real !== undefined && Number.isFinite(real) && Number.isFinite(dts[i]) && s.interp.roles.dts !== "DTS_EST") { se += (dts[i] - real) ** 2; sb += dts[i] - real; n++; }
  }
  return { depth: w.g, dts, check: n ? { rms: Math.sqrt(se / n), bias: sb / n, n } : null };
}

export interface StressSetup {
  rhoAbove: number; waterDepth: number; airGap: number;
  pore: "gradient" | "sonic" | "resistivity";
  /** psi/ft below sea level or ground, for normal pressure and for the gradient option. */
  normal: number; grad: number;
  trend: { a: number; b: number } | null; exponent: number;
  biot: number; strainMin: number; strainMax: number; staticRatio: number;
}
export const DEFAULT_STRESS: StressSetup = { rhoAbove: 2.2, waterDepth: 0, airGap: 0, pore: "gradient", normal: 0.45, grad: 0.45, trend: null, exponent: 3, biot: 1, strainMin: 0, strainMax: 0, staticRatio: 0.6 };
export interface StressOutput { depth: A; tvd: A; sv: A; pp: A; sMin: A; sMax: A; ucs: A; angle: A; collapse: A; brit: A }
export function runStress(s: State, q: StressSetup): StressOutput | null {
  const w = workspace(s);
  if (!w || !w.inp.rhob || !w.inp.dt || !w.inp.dts) return null;
  const n = w.g.length, tvd = w.g.map((d) => tvdOf(s.survey, d));
  const csh = w.cur("CSH"), phie = w.cur("PHIE");
  const o: StressOutput = { depth: w.g, tvd, sv: overburden(tvd, w.inp.rhob, { rho: q.rhoAbove, waterDepth: q.waterDepth, airGap: q.airGap }), pp: blank(n), sMin: blank(n), sMax: blank(n), ucs: blank(n), angle: blank(n), collapse: blank(n), brit: blank(n) };
  let lastShale = NaN;
  for (let i = 0; i < n; i++) {
    const z = tvd[i] - q.airGap, c = csh?.[i] ?? NaN, hydro = q.normal * z;
    if (q.pore === "gradient") o.pp[i] = q.grad * z;
    else if (q.trend) {
      // The trend describes shale; rock between shale beds takes the last shale value.
      const line = 10 ** (q.trend.a + q.trend.b * tvd[i]);
      const x = q.pore === "sonic" ? line / w.inp.dt[i] : (w.inp.rt?.[i] ?? NaN) / line;
      if (c > 0.6 && Number.isFinite(x)) lastShale = Math.max(0, eaton(o.sv[i], hydro, x, q.exponent)) / z;
      o.pp[i] = lastShale * z;
    }
    const m = dynamicModuli(w.inp.dt[i], w.inp.dts[i], w.inp.rhob[i]);
    if (!(m.nu > 0 && m.nu < 0.5) || !Number.isFinite(o.pp[i])) continue;
    const rock = rockAt(s, w.g[i], c), h = horizontalStress(o.sv[i], o.pp[i], m.nu, q.biot, q.staticRatio * m.e * GPA_PSI, q.strainMin * 1e-6, q.strainMax * 1e-6);
    o.sMin[i] = Math.min(h.min, h.max);
    o.sMax[i] = Math.max(h.min, h.max);
    o.ucs[i] = ucs(w.inp.dt[i], rock);
    o.angle[i] = frictionAngle(w.inp.dt[i], phie?.[i] ?? 0.2, rock);
    o.collapse[i] = Math.max(0, collapsePressure(o.sMin[i], o.sMax[i], o.pp[i], o.ucs[i], o.angle[i]));
    o.brit[i] = brittleness(q.staticRatio * m.e, m.nu);
  }
  return o;
}

/** Point an interpretation input at a curve; live results follow. */
export function assignRole(role: InputRole, mnemonic: string) {
  const s = useStore.getState();
  s.setInterp({ roles: { ...s.interp.roles, [role]: mnemonic } });
}
export type { CurveInput };
