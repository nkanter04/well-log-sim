// Elastic logs, shear estimate, overburden, pore pressure, horizontal stress,
// rock strength and the safe mud range for a vertical well.
import { substituteFluid, velocity, wood } from "./elastic";
import type { Fluid } from "./fluids";
type A = Float64Array;

/** Impedances (km/s·g/cc), Vp/Vs, λρ and μρ (GPa·g/cc). */
export function impedance(dtc: number, dts: number, rho: number) {
  const vp = velocity(dtc), vs = velocity(dts), ai = vp * rho, si = vs * rho;
  return { ai, si, vpvs: vp / vs, lr: ai * ai - 2 * si * si, mr: si * si };
}

export type ShearRock = "sandstone" | "limestone" | "dolomite" | "shale";
/** Greenberg and Castagna (1992) for brine-filled rock, km/s. */
export function vsBrine(vp: number, r: ShearRock): number {
  switch (r) {
    case "sandstone": return 0.80416 * vp - 0.85588;
    case "limestone": return -0.05508 * vp * vp + 1.01677 * vp - 1.03049;
    case "dolomite": return 0.58321 * vp - 0.07775;
    case "shale": return 0.76969 * vp - 0.86735;
  }
}
export function vsMix(vp: number, mix: Partial<Record<ShearRock, number>>): number {
  let a = 0, h = 0, t = 0;
  for (const [r, f] of Object.entries(mix) as Array<[ShearRock, number]>) if (f > 0) {
    const v = vsBrine(vp, r);
    if (!(v > 0.05)) return NaN;
    a += f * v; h += f / v; t += f;
  }
  return t > 0 ? 0.5 * (a / t + t / h) : NaN;
}
/**
 * Shear slowness from compressional. With hydrocarbon, the brine-filled velocity is
 * found first by Gassmann, because the relation holds for brine only.
 */
export function shearFromP(o: { dtc: number; rho: number; phi: number; sw: number; ks: number; mix: Partial<Record<ShearRock, number>>; brine: Fluid; hc: Fluid }): number {
  let vpB = velocity(o.dtc), dts = 304.8 / vsMix(vpB, o.mix);
  if (!(o.phi > 0.03) || !(o.sw < 0.98)) return dts;
  const kf = wood(o.brine, o.sw, o.hc), rf = o.sw * o.brine.rho + (1 - o.sw) * o.hc.rho;
  for (let i = 0; i < 40; i++) {
    const r = substituteFluid({ dtc: o.dtc, dts, rho: o.rho, phi: o.phi, ks: o.ks }, kf, rf, o.brine.k, o.brine.rho);
    const v = velocity(r.dtc), vs = vsMix(v, o.mix);
    if (!Number.isFinite(vs)) return NaN;
    // Shear modulus does not change with fluid; only density does.
    const next = 304.8 / (vs * Math.sqrt(r.rho / o.rho));
    const done = Math.abs(next - dts) < 0.01;
    dts = 0.5 * (dts + next);
    vpB = v;
    if (done) break;
  }
  return dts;
}

export const PSI_FT = 0.4335; // psi/ft per g/cc
/** Vertical stress (psi): density summed over true vertical depth, with a mean density above the log. */
export function overburden(tvd: A, rho: A, above: { rho: number; waterDepth: number; airGap: number }): A {
  const n = tvd.length, o = new Float64Array(n).fill(NaN);
  const first = rho.findIndex(Number.isFinite);
  if (first < 0) return o;
  const water = Math.max(0, above.waterDepth);
  let s = PSI_FT * (1.03 * water + above.rho * Math.max(0, tvd[first] - above.airGap - water));
  let last = rho[first];
  for (let i = first; i < n; i++) {
    const r = Number.isFinite(rho[i]) ? rho[i] : last;
    if (i > first) s += PSI_FT * 0.5 * (r + last) * Math.max(0, tvd[i] - tvd[i - 1]);
    last = r;
    o[i] = s;
  }
  return o;
}

/** Straight line of log10 value against depth through shale samples: the normal compaction trend. */
export function compactionTrend(z: number[], v: number[]): { a: number; b: number; n: number } {
  const k = z.map((_, i) => i).filter((i) => v[i] > 0 && Number.isFinite(z[i]));
  if (k.length < 10) throw new Error("Fewer than 10 shale samples in the chosen interval.");
  const mz = k.reduce((s, i) => s + z[i], 0) / k.length, my = k.reduce((s, i) => s + Math.log10(v[i]), 0) / k.length;
  const b = k.reduce((s, i) => s + (z[i] - mz) * (Math.log10(v[i]) - my), 0) / k.reduce((s, i) => s + (z[i] - mz) ** 2, 0);
  return { a: my - b * mz, b, n: k.length };
}
/** Eaton (1975) pore pressure in shale (psi). Ratio is normal/observed slowness or observed/normal resistivity. */
export const eaton = (sv: number, hydro: number, ratio: number, exponent: number) => sv - (sv - hydro) * Math.pow(ratio, exponent);

/** Horizontal stress of a laterally confined elastic layer, plus tectonic strains (psi, modulus in psi). */
export function horizontalStress(sv: number, pp: number, nu: number, biot = 1, e = 0, strainMin = 0, strainMax = 0): { min: number; max: number } {
  const base = (nu / (1 - nu)) * (sv - biot * pp) + biot * pp, k = e / (1 - nu * nu);
  return { min: base + k * (strainMin + nu * strainMax), max: base + k * (strainMax + nu * strainMin) };
}
export const GPA_PSI = 145037.7;
/** Unconfined compressive strength (psi) from compressional slowness, by rock. */
export function ucs(dtc: number, r: ShearRock): number {
  const mpa = r === "shale" ? 0.77 * velocity(dtc) ** 2.93 // Horsrud (2001)
    : r === "sandstone" ? 1200 * Math.exp(-0.036 * dtc) // McNally (1987)
    : (7682 / dtc) ** 1.82 / 145; // Militzer and Stoll (1973)
  return mpa * 145.0377;
}
/** Friction angle (degrees): Lal (1999) in shale, Weingarten and Perkins (1995) in porous rock. */
export function frictionAngle(dtc: number, phi: number, r: ShearRock): number {
  if (r !== "shale") return Math.min(50, Math.max(15, 57.8 - 105 * phi));
  const v = velocity(dtc);
  return (Math.asin((v - 1) / (v + 1)) * 180) / Math.PI;
}
/** Lowest well pressure (psi) without shear failure at the wall of a vertical well: elastic wall stress, Mohr-Coulomb. */
export function collapsePressure(sMin: number, sMax: number, pp: number, co: number, angle: number): number {
  const s = Math.sin((angle * Math.PI) / 180), q = (1 + s) / (1 - s);
  return (3 * sMax - sMin - co + (q - 1) * pp) / (1 + q);
}
export const toPpg = (psi: number, tvd: number) => psi / (0.052 * tvd);
/** Rickman et al. (2008) brittleness (0 to 1) from Young's modulus (GPa) and Poisson's ratio. */
export const brittleness = (e: number, nu: number) => Math.min(1, Math.max(0, 0.5 * (((e * GPA_PSI) / 1e6 - 1) / 7 + (0.4 - nu) / 0.25)));
