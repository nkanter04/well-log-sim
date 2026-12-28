// NMR: T2 distributions from pore sizes and fluids, echo trains, inversion,
// and permeability.
import { rng } from "../petro/logcalc";

export const T2_BINS = 48;
export const T2_AXIS = Float64Array.from({ length: T2_BINS }, (_, i) => 0.3 * Math.pow(1e4, i / (T2_BINS - 1))); // ms, 0.3-3000

export interface NmrRock {
  clayWater: number;
  /** Capillary-bound and free water volumes (v/v). */
  bvi: number;
  ffiWater: number;
  hc: number;
  hcRho: number;
  /** Log-mean T2 of free water in the largest pores (ms). */
  t2Large: number;
  tempF: number;
}

/** Bulk/diffusion T2 of the hydrocarbon (ms): heavier oil relaxes faster, gas is set by diffusion. */
export function hcT2(rho: number, tempF: number): number {
  if (rho < 0.4) return 40;
  const visc = Math.pow(10, 4.4 * (rho - 0.65)) * Math.exp(-(tempF - 180) / 250); // cp, rough correlation
  return Math.min(2500, 1200 / visc);
}

/** Porosity per T2 bin (v/v); sums to total NMR porosity. */
export function t2Distribution(r: NmrRock): Float64Array {
  const out = new Float64Array(T2_BINS);
  const add = (vol: number, t2: number, width: number) => {
    if (!(vol > 0)) return;
    const w = T2_AXIS.map((t) => Math.exp(-0.5 * (Math.log10(t / t2) / width) ** 2));
    const s = w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < T2_BINS; i++) out[i] += (vol * w[i]) / s;
  };
  add(r.clayWater, 1.2, 0.18);
  add(r.bvi, 11, 0.2);
  add(r.ffiWater, r.t2Large, 0.25);
  add(r.hc, hcT2(r.hcRho, r.tempF), 0.15);
  return out;
}

export interface Echoes { t: Float64Array; y: Float64Array }
/** CPMG echo train for a distribution, with Gaussian noise (v/v). */
export function echoTrain(dist: ArrayLike<number>, te = 0.6, n = 1000, noise = 0, seed = 1): Echoes {
  const r = rng(seed);
  const t = Float64Array.from({ length: n }, (_, i) => (i + 1) * te);
  const y = t.map((x) => {
    let s = 0;
    for (let i = 0; i < T2_BINS; i++) s += dist[i] * Math.exp(-x / T2_AXIS[i]);
    return s + noise * r.normal();
  });
  return { t, y };
}

/**
 * Non-negative, curvature-penalized inversion of an echo train. Echoes are first
 * compressed into log-spaced windows; the penalized least squares is then solved
 * by coordinate descent, which keeps every bin at or above zero.
 */
export function invertEchoes(e: Echoes, alpha = 1): Float64Array {
  const nw = 40;
  const n = e.t.length;
  const rows: Array<{ k: Float64Array; y: number; w: number }> = [];
  let a = 0;
  for (let q = 0; q < nw && a < n; q++) {
    const b = Math.min(n, Math.max(a + 1, Math.round(Math.pow(n, (q + 1) / nw))));
    let y = 0;
    const k = new Float64Array(T2_BINS);
    for (let i = a; i < b; i++) {
      y += e.y[i];
      for (let j = 0; j < T2_BINS; j++) k[j] += Math.exp(-e.t[i] / T2_AXIS[j]);
    }
    const m = b - a;
    rows.push({ k: k.map((x) => x / m), y: y / m, w: Math.sqrt(m) });
    a = b;
  }
  const N = T2_BINS;
  const H = new Float64Array(N * N);
  const g = new Float64Array(N);
  for (const r of rows) for (let i = 0; i < N; i++) {
    g[i] += r.w * r.w * r.k[i] * r.y;
    for (let j = 0; j < N; j++) H[i * N + j] += r.w * r.w * r.k[i] * r.k[j];
  }
  // Second-difference smoothing with zero amplitude beyond both ends.
  for (let c = 0; c < N; c++) {
    const st: Array<[number, number]> = [[c - 1, 1], [c, -2], [c + 1, 1]];
    for (const [i, vi] of st) for (const [j, vj] of st) if (i >= 0 && j >= 0 && i < N && j < N) H[i * N + j] += alpha * vi * vj;
  }
  const x = new Float64Array(N);
  for (let it = 0; it < 4000; it++) {
    let ch = 0;
    for (let i = 0; i < N; i++) {
      let s = g[i];
      for (let j = 0; j < N; j++) if (j !== i) s -= H[i * N + j] * x[j];
      const v = Math.max(0, s / H[i * N + i]);
      ch = Math.max(ch, Math.abs(v - x[i]));
      x[i] = v;
    }
    if (ch < 1e-7) break;
  }
  return x;
}

export interface NmrLogs { phi: number; cbw: number; bvi: number; ffi: number; t2lm: number; kSdr: number; kCoates: number }
/** Standard answers from one distribution. Clay cutoff 3 ms, free-fluid cutoff in ms. */
export function nmrLogs(d: ArrayLike<number>, cutoff = 33, cSdr = 4, cCoates = 10): NmrLogs {
  let phi = 0, cbw = 0, bvi = 0, ffi = 0, l = 0;
  for (let i = 0; i < T2_BINS; i++) {
    phi += d[i];
    if (T2_AXIS[i] < 3) cbw += d[i];
    else if (T2_AXIS[i] < cutoff) bvi += d[i];
    else ffi += d[i];
    l += d[i] * Math.log(T2_AXIS[i]);
  }
  const t2lm = phi > 0 ? Math.exp(l / phi) : NaN;
  const eff = bvi + ffi;
  return {
    phi, cbw, bvi, ffi, t2lm,
    kSdr: cSdr * phi ** 4 * t2lm ** 2,
    kCoates: bvi > 1e-5 ? Math.pow((100 * eff) / cCoates, 4) * (ffi / bvi) ** 2 : NaN,
  };
}
