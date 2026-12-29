// Log quality: hole-condition flags, replacement of bad readings from the other
// logs, and balancing a curve against the same interval in another well.
import { cholesky, cholSolve } from "../inversion/optim";
import { quantile } from "./logcalc";
type A = Float64Array;

export interface HoleLimits {
  /** Largest enlargement over bit size (in). */
  over: number;
  /** Largest density correction, either sign (g/cc). */
  drho: number;
  /** Largest caliper spread inside the window (in). */
  rough: number;
  /** Window for the spread (ft). */
  window: number;
  /** Good stretches shorter than this between bad ones are flagged too (ft). */
  join: number;
}
export const DEFAULT_HOLE: HoleLimits = { over: 1.5, drho: 0.1, rough: 0.5, window: 2, join: 1 };

/** 1 where hole condition makes pad logs doubtful, 0 where fine, NaN where nothing was measured. */
export function badHole(depth: A, c: { cali?: A; bs?: A | number; drho?: A }, l: HoleLimits): { flag: A; why: Record<"over" | "drho" | "rough", number> } {
  const n = depth.length;
  const flag = new Float64Array(n).fill(NaN);
  const why = { over: 0, drho: 0, rough: 0 };
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const cal = c.cali?.[i] ?? NaN, dr = c.drho?.[i] ?? NaN;
    const bs = typeof c.bs === "number" ? c.bs : c.bs?.[i] ?? NaN;
    if (!Number.isFinite(cal) && !Number.isFinite(dr)) continue;
    while (depth[i] - depth[a] > l.window / 2) a++;
    while (b < n - 1 && depth[b + 1] - depth[i] <= l.window / 2) b++;
    let lo = Infinity, hi = -Infinity;
    if (c.cali) for (let k = a; k <= b; k++) if (Number.isFinite(c.cali[k])) {
      lo = Math.min(lo, c.cali[k]);
      hi = Math.max(hi, c.cali[k]);
    }
    const o = cal - bs > l.over, d = Math.abs(dr) > l.drho, r = hi - lo > l.rough;
    if (o) why.over++;
    if (d) why.drho++;
    if (r) why.rough++;
    flag[i] = o || d || r ? 1 : 0;
  }
  let last = -1;
  for (let i = 0; i < n; i++) if (flag[i] === 1) {
    if (last >= 0 && i - last > 1 && depth[i] - depth[last] <= l.join) for (let k = last + 1; k < i; k++) if (flag[k] === 0) flag[k] = 1;
    last = i;
  }
  return { flag, why };
}

export interface Regression { coef: number[]; mean: number[]; sd: number[]; y0: number }
/** Least squares on standardized predictors with their squares and a slight ridge. */
export function fitRegression(X: number[][], y: number[]): Regression {
  const n = X.length, m = X[0].length;
  const mean = Array.from({ length: m }, (_, j) => X.reduce((s, r) => s + r[j], 0) / n);
  const sd = mean.map((u, j) => Math.sqrt(X.reduce((s, r) => s + (r[j] - u) ** 2, 0) / n) || 1);
  const y0 = y.reduce((s, v) => s + v, 0) / n;
  const p = 2 * m + 1, H = new Float64Array(p * p), g = new Float64Array(p);
  X.forEach((r, i) => {
    const f = features(r, mean, sd);
    for (let a = 0; a < p; a++) {
      g[a] += f[a] * (y[i] - y0);
      for (let b = 0; b < p; b++) H[a * p + b] += f[a] * f[b];
    }
  });
  for (let a = 1; a < p; a++) H[a * p + a] += 1e-3 * n;
  const L = cholesky(H, p);
  if (!L) throw new Error("The chosen logs do not vary enough to predict from.");
  return { coef: Array.from(cholSolve(L, g, p)), mean, sd, y0 };
}
const features = (r: number[], mean: number[], sd: number[]) => {
  // Held near the range seen in good hole, so the squares cannot run away.
  const z = r.map((v, j) => Math.max(-3.5, Math.min(3.5, (v - mean[j]) / sd[j])));
  return [1, ...z, ...z.map((v) => v * v)];
};
export const predictRegression = (m: Regression, r: number[]) => m.y0 + features(r, m.mean, m.sd).reduce((s, v, i) => s + v * m.coef[i], 0);

export interface Repair { values: A; replaced: number; trained: number; rms: number; spread: number }
/**
 * Replace flagged or missing readings of one log with a prediction from others.
 * rms is the error on whole depth blocks left out of the fit; spread is the standard
 * deviation of the log itself, so rms close to spread means the prediction is useless.
 */
export function repairCurve(target: A, preds: A[], flag: A, blocks = 6): Repair {
  const X: number[][] = [], y: number[] = [];
  const row = (i: number) => preds.map((p) => p[i]);
  for (let i = 0; i < target.length; i++) if (flag[i] !== 1 && Number.isFinite(target[i])) {
    const r = row(i);
    if (r.every(Number.isFinite)) { X.push(r); y.push(target[i]); }
  }
  if (X.length < 60) throw new Error(`Only ${X.length} good samples have every chosen log. At least 60 are needed.`);
  let se = 0;
  for (let b = 0; b < blocks; b++) {
    const a = Math.floor((b * X.length) / blocks), z = Math.floor(((b + 1) * X.length) / blocks);
    const m = fitRegression([...X.slice(0, a), ...X.slice(z)], [...y.slice(0, a), ...y.slice(z)]);
    for (let i = a; i < z; i++) se += (predictRegression(m, X[i]) - y[i]) ** 2;
  }
  const mean = y.reduce((s, v) => s + v, 0) / y.length;
  const model = fitRegression(X, y);
  const values = Float64Array.from(target);
  let replaced = 0;
  for (let i = 0; i < values.length; i++) if (flag[i] === 1 || !Number.isFinite(values[i])) {
    const r = row(i);
    if (r.every(Number.isFinite)) { values[i] = predictRegression(model, r); replaced++; }
    else if (flag[i] === 1) values[i] = NaN;
  }
  return { values, replaced, trained: X.length, rms: Math.sqrt(se / X.length), spread: Math.sqrt(y.reduce((s, v) => s + (v - mean) ** 2, 0) / y.length) };
}

export type BalanceMode = "two" | "shift";
/** Gain and offset that bring a curve's distribution onto a reference one. */
export function balance(own: ArrayLike<number>, ref: ArrayLike<number>, mode: BalanceMode, log = false): { gain: number; offset: number; own: [number, number, number]; ref: [number, number, number] } {
  const q = (v: ArrayLike<number>) => {
    const s = Array.from(v).filter((x) => Number.isFinite(x) && (!log || x > 0)).map((x) => (log ? Math.log10(x) : x)).sort((a, b) => a - b);
    if (s.length < 20) throw new Error("Fewer than 20 samples to compare. Choose a longer interval.");
    return [quantile(s, 0.05), quantile(s, 0.5), quantile(s, 0.95)] as [number, number, number];
  };
  const a = q(own), b = q(ref);
  const gain = mode === "shift" || a[2] === a[0] ? 1 : (b[2] - b[0]) / (a[2] - a[0]);
  const offset = mode === "shift" ? b[1] - a[1] : b[0] - gain * a[0];
  return { gain, offset, own: a, ref: b };
}
export const applyBalance = (v: A, g: { gain: number; offset: number }, log = false): A => v.map((x) => (log ? (x > 0 ? 10 ** (g.gain * Math.log10(x) + g.offset) : NaN) : g.gain * x + g.offset));
