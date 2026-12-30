// Formation-water resistivity from SP, flushed-zone saturation, movable
// hydrocarbon, hydrocarbon density and running totals.
import { arps, hiBrine, hiHydrocarbon } from "./fluids";
import { neutronFromPhi, type Matrix } from "./materials";
import { solveSw, type SwModel, type SwParams } from "./saturation";
type A = Float64Array;

/** SP coefficient (mV per decade) at a temperature in °F. */
export const spK = (tF: number) => 61 + 0.133 * tF;
/**
 * Equivalent resistivity of sodium chloride water for the SP equation, at tF. Both parts and the
 * switch at 0.1 Ω·m (75 °F) as listed in Kansas Geological Survey Open-File Report 95-1a, appendix A.
 */
export function rmfe(rmf: number, tF: number): number {
  const r = arps(rmf, tF, 75);
  return r > 0.1 ? 0.85 * rmf : arps((146 * r - 5) / (337 * r + 77), 75, tF);
}
/** The same relation backwards, so that no SP deflection gives water equal to the filtrate. The parts meet within 2 %. */
export function rwFromRwe(rwe: number, tF: number): number {
  const r = arps(rwe, tF, 75);
  return r > 0.085 ? rwe / 0.85 : arps((77 * r + 5) / (146 - 337 * r), 75, tF);
}
/**
 * Rw at tF from the full SP deflection opposite clean, thick, water-bearing rock.
 * Without the activity step, resistivity stands in for ion activity directly.
 */
export function rwFromSp(ssp: number, rmfAtT: number, tF: number, activity = true): number {
  if (!activity) return rmfAtT * 10 ** (ssp / spK(tF));
  const e = rmfe(rmfAtT, tF);
  if (!(e > 0)) return NaN;
  return rwFromRwe(e * 10 ** (ssp / spK(tF)), tF);
}
/** Shale volume from SP between a clean line and a shale line. */
export const cshFromSp = (sp: number, clean: number, shale: number) => Math.min(1, Math.max(0, (sp - clean) / (shale - clean)));

export interface FlushedOutput { sxo: A; movable: A; residual: A; mhi: A; swRatio: A }
/** Flushed zone from shallow resistivity with the same saturation model as the virgin zone. */
export function flushedZone(d: { phie: A; csh: A; sw: A; rxo: A; rt: A; rw?: A }, model: SwModel, p: SwParams, rmf: number, rw = p.rw): FlushedOutput {
  const n = d.phie.length, mk = () => new Float64Array(n).fill(NaN);
  const o: FlushedOutput = { sxo: mk(), movable: mk(), residual: mk(), mhi: mk(), swRatio: mk() };
  const par = { ...p, rw: rmf };
  for (let i = 0; i < n; i++) {
    const phie = d.phie[i], csh = d.csh[i], sw = d.sw[i];
    if (!(phie >= 0.03) || !(csh <= 0.6) || !(d.rxo[i] > 0)) continue;
    const s = solveSw(model, { phie, csh }, d.rxo[i], par);
    if (!Number.isFinite(s)) continue;
    const sxo = Math.min(1, Math.max(0, s));
    o.sxo[i] = sxo;
    if (!Number.isFinite(sw)) continue;
    o.movable[i] = phie * Math.max(0, sxo - sw);
    o.residual[i] = phie * (1 - Math.max(sxo, sw));
    o.mhi[i] = Math.min(1.5, sw / Math.max(0.01, sxo));
    // Porosity-free check: Sxo = Sw^0.2 with Archie in both zones.
    if (d.rt[i] > 0) o.swRatio[i] = Math.min(1, (d.rxo[i] / d.rt[i] / (rmf / rw)) ** 0.625);
  }
  return o;
}

export interface HcSetup { matrix: Matrix; rhoma: number; rhomf: number; mfPpm: number; rhobSh: number; nphiSh: number }
/** Neutron (limestone units) of rock holding filtrate and hydrocarbon, with the excavation effect. */
function neutronOf(phi: number, csh: number, sxo: number, rhoh: number, s: HcSetup): number {
  const h = phi * (sxo * hiBrine(s.mfPpm, s.rhomf) + (1 - sxo) * hiHydrocarbon(rhoh));
  const w = Math.min(1, h / phi);
  return neutronFromPhi(h, s.matrix) + csh * s.nphiSh - (s.rhoma / 2.65) ** 2 * (2 * phi * phi * w + 0.04 * phi) * (1 - w);
}
/**
 * Hydrocarbon density and porosity that satisfy density and neutron together, given
 * flushed-zone water saturation. NaN where too little hydrocarbon is left near the well.
 */
export function hydrocarbonDensity(rhob: number, nls: number, csh: number, sxo: number, s: HcSetup): { rhoh: number; phi: number } {
  const none = { rhoh: NaN, phi: NaN };
  if (![rhob, nls, csh, sxo].every(Number.isFinite)) return none;
  const phiAt = (r: number) => ((1 - csh) * s.rhoma + csh * s.rhobSh - rhob) / (s.rhoma - (sxo * s.rhomf + (1 - sxo) * r));
  const e = (r: number) => { const p = phiAt(r); return p > 0.01 && p < 0.6 ? neutronOf(p, csh, sxo, r, s) - nls : NaN; };
  if (!((1 - sxo) * phiAt(0.7) > 0.03)) return none;
  // Neutron error rises steadily with density, so one sign change is the answer.
  let lo = 0.05, hi = 1.05;
  const a = e(lo), b = e(hi);
  if (!(a * b < 0)) return none;
  for (let i = 0; i < 40; i++) {
    const m = 0.5 * (lo + hi);
    if (e(m) * a > 0) lo = m;
    else hi = m;
  }
  const rhoh = 0.5 * (lo + hi);
  return { rhoh, phi: phiAt(rhoh) };
}
export const fluidName = (rho: number) => (rho < 0.4 ? "gas" : rho < 0.6 ? "condensate or light oil" : rho < 0.95 ? "oil" : "heavy oil or water");

/** Running sum of value × thickness from the base up, skipping gaps and rock outside the mask. */
export function cumulative(tvd: ArrayLike<number>, v: ArrayLike<number>, keep: (i: number) => boolean, top = -Infinity, base = Infinity): A {
  const n = tvd.length, o = new Float64Array(n).fill(NaN);
  let s = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (tvd[i] < top || tvd[i] > base) continue;
    const a = i > 0 ? Math.max(top, 0.5 * (tvd[i - 1] + tvd[i])) : tvd[i], b = i < n - 1 ? Math.min(base, 0.5 * (tvd[i] + tvd[i + 1])) : tvd[i];
    if (keep(i) && Number.isFinite(v[i])) s += v[i] * Math.max(0, b - a);
    o[i] = s;
  }
  return o;
}
