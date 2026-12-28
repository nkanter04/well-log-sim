// Pore-fluid properties. Densities in g/cc, moduli in GPa, temperature in °F and
// pressure in psi at the interface; equations work in °C and MPa.
import { nuclear } from "./materials";

export const fToC = (f: number) => ((f - 32) * 5) / 9;
export const psiToMPa = (p: number) => p * 0.00689476;

/** NaCl brine resistivity (Ω·m) at 75 °F from salinity, then Arps to tF. */
export function rwFromSalinity(ppm: number, tF: number): number {
  const r75 = 0.0123 + 3647.5 / Math.pow(Math.max(ppm, 1), 0.955);
  return arps(r75, 75, tF);
}
/** Arps (1953) temperature correction of a brine resistivity (°F). */
export const arps = (r: number, t1: number, t2: number) => (r * (t1 + 6.77)) / (t2 + 6.77);
/** Salinity (ppm NaCl) of a brine of resistivity r at tF. */
export function salinityFromRw(r: number, tF: number): number {
  const r75 = arps(r, tF, 75) - 0.0123;
  return r75 <= 0 ? 260000 : Math.min(260000, Math.pow(3647.5 / r75, 1 / 0.955));
}
export const formationTemp = (depthFt: number, surfF: number, gradPer100ft: number) => surfF + (gradPer100ft * depthFt) / 100;

export interface Fluid {
  rho: number;
  /** Bulk modulus (GPa). */
  k: number;
}

const W = [
  [1402.85, 1.524, 3.437e-3, -1.197e-5],
  [4.871, -1.11e-2, 1.739e-4, -1.628e-6],
  [-4.783e-2, 2.747e-4, -2.135e-6, 1.237e-8],
  [1.487e-4, -6.503e-7, -1.455e-8, 1.327e-10],
  [-2.197e-7, 7.987e-10, 5.23e-11, -4.614e-13],
];

/** Batzle and Wang (1992) brine. */
export function brine(ppm: number, tF: number, psi: number): Fluid {
  const T = fToC(tF);
  const P = psiToMPa(psi);
  const S = ppm / 1e6;
  const rw =
    1 +
    1e-6 *
      (-80 * T - 3.3 * T * T + 0.00175 * T ** 3 + 489 * P - 2 * T * P + 0.016 * T * T * P - 1.3e-5 * T ** 3 * P - 0.333 * P * P - 0.002 * T * P * P);
  const rho = rw + S * (0.668 + 0.44 * S + 1e-6 * (300 * P - 2400 * P * S + T * (80 + 3 * T - 3300 * S - 13 * P + 47 * P * S)));
  let v = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) v += W[i][j] * T ** i * P ** j;
  v += S * (1170 - 9.6 * T + 0.055 * T * T - 8.5e-5 * T ** 3 + 2.6 * P - 0.0029 * T * P - 0.0476 * P * P);
  v += S ** 1.5 * (780 - 10 * P + 0.16 * P * P) - 820 * S * S;
  return { rho, k: rho * v * v * 1e-6 };
}

/** Batzle and Wang (1992) hydrocarbon gas of specific gravity G (air = 1). */
export function gas(G: number, tF: number, psi: number): Fluid {
  const Ta = fToC(tF) + 273.15;
  const P = psiToMPa(psi);
  const pr = P / (4.892 - 0.4048 * G);
  const tr = Ta / (94.72 + 170.75 * G);
  const a = 0.03 + 0.00527 * (3.5 - tr) ** 3;
  const c = 0.45 + 8 * (0.56 - 1 / tr) ** 2;
  const E = 0.109 * (3.85 - tr) ** 2 * Math.exp((-c * pr ** 1.2) / tr);
  const Z = a * pr + (0.642 * tr - 0.007 * tr ** 4 - 0.52) + E;
  const rho = (28.8 * G * P) / (Z * 8.3145 * Ta);
  const dZ = a + E * ((-c * 1.2 * pr ** 0.2) / tr);
  const g0 = 0.85 + 5.6 / (pr + 2) + 27.1 / (pr + 3.5) ** 2 - 8.7 * Math.exp(-0.65 * (pr + 1));
  return { rho, k: ((P / (1 - (pr * dZ) / Z)) * g0) / 1000 };
}

/** Oil modulus from its in-situ density (Batzle and Wang dead-oil velocity). */
export function oilFromDensity(rho: number, tF: number, psi: number): Fluid {
  const T = fToC(tF);
  const P = psiToMPa(psi);
  const v =
    2096 * Math.sqrt(rho / (2.6 - rho)) - 3.7 * T + 4.64 * P + 0.0115 * (4.12 * Math.sqrt(Math.max(0, 1.08 / rho - 1)) - 1) * T * P;
  return { rho, k: rho * v * v * 1e-6 };
}

/** Hydrocarbon described only by its in-situ density: gas below 0.4 g/cc. */
export function hydrocarbon(rho: number, tF: number, psi: number): Fluid {
  if (rho >= 0.4) return oilFromDensity(rho, tF, psi);
  const g = gas(0.65, tF, psi);
  return { rho, k: g.k * (rho / g.rho) };
}

/** Hydrogen index of a hydrocarbon from density (light gas to oil). */
export function hiHydrocarbon(rho: number): number {
  return rho < 0.4 ? 9 * ((4 - 2.5 * rho) / (16 - 2.5 * rho)) * rho : Math.min(1.05, rho + 0.3);
}
export const hiBrine = (ppm: number, rho: number) => rho * (1 - ppm / 1e6);

/** Electron density index, U and Σ of brine and hydrocarbon. */
export function brineNuclear(ppm: number, rho: number) {
  const w = ppm / 1e6;
  const nH2O = (1 - w) / 18.015;
  const nNaCl = w / 58.44;
  return nuclear({ H: 2 * nH2O, O: nH2O, Na: nNaCl, Cl: nNaCl }, rho);
}
export function hcNuclear(rho: number) {
  const hc = rho < 0.4 ? 4 - 2.5 * rho : Math.max(1.8, 2.6 - 0.8 * rho);
  return nuclear({ C: 1, H: hc }, rho);
}
