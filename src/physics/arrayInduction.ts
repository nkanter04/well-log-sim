// Software-focused array induction (radial + vertical focusing).
//
// Output curve: σ_out(z0) = Σ_k Σ_j w_kj · σ_k(z0 + j·Δ)
//   σ_k  = borehole-corrected two-coil apparent conductivity at basis spacing L_k
//   j·Δ  = depth-filter taps (vertical focusing, like array-tool processing)
//
// Weights are designed once per (DOI, vertical resolution) by regularised least
// squares so that the combined cumulative 2D geometric factor matches a
// separable target  CC_t(r, z) = J(r) · Φ(z / σv):
//   J(r) = r^p / (r^p + D^p)   (median radial depth of investigation D)
//   Φ    = Gaussian CDF with FWHM = vertical resolution
// with Σ w = 1 so a homogeneous medium reads true. Weights are fixed (designed
// on the Doll kernel), as on real tools; skin effect is handled in the kernel.

import { getTable, lookupCC } from "./dollKernel";
import precomputed from "./weights.json";

export const BASIS_SPACINGS = [6, 9, 12, 15, 21, 27, 39, 54, 72, 96, 120, 150]; // inches
export const TAP_STEP_FT = 0.5;
export const N_TAPS_HALF = 10; // taps at -5..+5 ft

export interface ArrayWeights {
  /** w[k * nTaps + j] for basis k and tap offset (j - N_TAPS_HALF) * TAP_STEP_FT. */
  w: Float64Array;
  nTaps: number;
}

/** Radial cumulative geometric factor of a two-coil sonde (thick bed). */
export function radialG(L: number, r: number, skinDepthIn = Infinity): number {
  return lookupCC(getTable(L / skinDepthIn), r / L, Infinity);
}

export function targetJ(r: number, doi: number, p = 2.5): number {
  const a = Math.pow(r, p);
  return a / (a + Math.pow(doi, p));
}

const cache = new Map<string, ArrayWeights>();
export const DEFAULT_RIDGE = 1e-4;

export function weightKey(doi: number, vresFt = 2, ridge = DEFAULT_RIDGE, radialWeight = 1): string {
  return `${doi}|${vresFt}|${ridge}|${radialWeight}|${BASIS_SPACINGS.join(",")}|${N_TAPS_HALF}|${TAP_STEP_FT}`;
}

// Weights for the default curves, precomputed by `npm run gen:weights` so the
// app starts instantly (designing them takes a few seconds).
for (const [key, w] of Object.entries(precomputed as Record<string, number[]>)) {
  cache.set(key, { w: Float64Array.from(w), nTaps: 2 * N_TAPS_HALF + 1 });
}

export function designWeights(doi: number, vresFt = 2, ridge = DEFAULT_RIDGE, radialWeight = 1, useCache = true): ArrayWeights {
  const key = weightKey(doi, vresFt, ridge, radialWeight);
  const hit = useCache ? cache.get(key) : undefined;
  if (hit) return hit;
  const K = BASIS_SPACINGS.length;
  const nTaps = 2 * N_TAPS_HALF + 1;
  const n = K * nTaps;
  const sigma = vresFt / 2.3548;
  const tables = BASIS_SPACINGS.map(() => getTable(0));

  const rGrid: number[] = [];
  for (let i = 0; i < 24; i++) rGrid.push(Math.exp((i / 23) * Math.log(400))); // 1..400 in
  rGrid.push(Infinity);
  const zGrid: number[] = [];
  for (let z = -12; z <= 12 + 1e-9; z += 0.25) zGrid.push(z);

  const AtA = new Float64Array(n * n);
  const Atb = new Float64Array(n);
  const row = new Float64Array(n);
  const addRow = (weight: number, target: number) => {
    for (let a = 0; a < n; a++) {
      const ra = row[a] * weight;
      if (ra === 0) continue;
      Atb[a] += ra * target * weight;
      for (let b = 0; b < n; b++) AtA[a * n + b] += ra * row[b] * weight;
    }
  };

  for (const r of rGrid) {
    const Jr = Number.isFinite(r) ? targetJ(r, doi) : 1;
    // Radially-unbounded rows constrain the vertical response more strongly.
    const wRow = Number.isFinite(r) ? radialWeight : 3;
    for (const z of zGrid) {
      for (let k = 0; k < K; k++) {
        const L = BASIS_SPACINGS[k];
        const rho = Number.isFinite(r) ? r / L : Infinity;
        for (let j = 0; j < nTaps; j++) {
          // Tap at offset t samples σ_k at z0 + t; contributes CC_k(r, z - t).
          const t = (j - N_TAPS_HALF) * TAP_STEP_FT;
          row[k * nTaps + j] = lookupCC(tables[k], rho, ((z - t) * 12) / L);
        }
      }
      addRow(wRow, Jr * normCdf(z / sigma));
    }
  }
  // Σ w = 1, heavily weighted.
  row.fill(1);
  addRow(300, 1);
  // Far-field cancellation: every two-coil kernel decays as L/(8z²) vertically
  // and ~L/r radially, so Σ w_k L_k = 0 removes distant shoulder-bed and deep
  // radial tails (the target J(r) decays faster than 1/r anyway).
  const Lmax = BASIS_SPACINGS[K - 1];
  for (let k = 0; k < K; k++) for (let j = 0; j < nTaps; j++) row[k * nTaps + j] = BASIS_SPACINGS[k] / Lmax;
  addRow(300, 0);
  for (let a = 0; a < n; a++) AtA[a * n + a] += ridge;

  const w = solveDense(AtA, Atb, n);
  const out = { w, nTaps };
  cache.set(key, out);
  return out;
}

function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}
function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** Gaussian elimination with partial pivoting. */
export function solveDense(Ain: Float64Array, bin: Float64Array, n: number): Float64Array {
  const A = Float64Array.from(Ain);
  const b = Float64Array.from(bin);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = A[c * n + k];
        A[c * n + k] = A[p * n + k];
        A[p * n + k] = t;
      }
      const t = b[c];
      b[c] = b[p];
      b[p] = t;
    }
    const piv = A[c * n + c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / piv;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r * n + k] * x[k];
    x[r] = s / A[r * n + r];
  }
  return x;
}
