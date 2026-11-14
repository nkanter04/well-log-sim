// Build an initial layered earth model from field logs ("log squaring").
//
// 1. Median-filter log10(Rdeep) to suppress noise and thin spikes.
// 2. Recursive binary segmentation: split an interval at the depth that most
//    reduces the within-segment variance, while the split is worth more than
//    `minContrast` decades and both sides are at least `minThickness` thick.
// 3. Each bed gets Rt = median deep reading, Rxo = median shallow reading in its
//    interior (edges trimmed), and an invasion radius when Rxo differs from Rt.

import { newBedId, type Bed, type EarthModel } from "./types";

export interface AutoModelOptions {
  /** Minimum bed thickness (ft). */
  minThickness: number;
  /** Minimum mean change in log10(R) between adjacent beds (decades). */
  minContrast: number;
  /** Invasion radius assigned to beds where Rxo and Rt differ (in). */
  defaultRi: number;
  /** Rxo/Rt ratio (either way) above which a bed is treated as invaded. */
  invasionRatio: number;
  /** Hard cap on number of beds. */
  maxBeds: number;
  /** Interval to model (ft); defaults to the logged range. */
  top?: number;
  bottom?: number;
}

export const DEFAULT_AUTO: AutoModelOptions = {
  minThickness: 2,
  minContrast: 0.08,
  defaultRi: 20,
  invasionRatio: 1.25,
  maxBeds: 400,
};

function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

export function medianFilter(x: Float64Array, half: number): Float64Array {
  const out = new Float64Array(x.length);
  const buf: number[] = [];
  for (let i = 0; i < x.length; i++) {
    buf.length = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(x.length - 1, i + half); j++) if (Number.isFinite(x[j])) buf.push(x[j]);
    out[i] = buf.length ? median(buf) : NaN;
  }
  return out;
}

/** Fill NaN gaps by holding the nearest valid value (for segmentation only). */
function fillGaps(x: Float64Array): Float64Array {
  const y = Float64Array.from(x);
  let last = NaN;
  for (let i = 0; i < y.length; i++) {
    if (Number.isFinite(y[i])) last = y[i];
    else y[i] = last;
  }
  last = NaN;
  for (let i = y.length - 1; i >= 0; i--) {
    if (Number.isFinite(y[i])) last = y[i];
    else y[i] = last;
  }
  return y;
}

/** Return sorted split indices (boundary lies between i-1 and i). */
export function segment(y: Float64Array, minLen: number, minContrast: number, maxSegs: number): number[] {
  const n = y.length;
  const S = new Float64Array(n + 1);
  const S2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    S[i + 1] = S[i] + y[i];
    S2[i + 1] = S2[i] + y[i] * y[i];
  }
  const sse = (a: number, b: number) => {
    const m = b - a;
    if (m <= 0) return 0;
    const s = S[b] - S[a];
    return S2[b] - S2[a] - (s * s) / m;
  };
  const mean = (a: number, b: number) => (S[b] - S[a]) / (b - a);

  // Best split of [a, b): returns [gain, index] or null.
  const best = (a: number, b: number): [number, number] | null => {
    if (b - a < 2 * minLen) return null;
    const base = sse(a, b);
    let g = 0;
    let k = -1;
    for (let i = a + minLen; i <= b - minLen; i++) {
      const gi = base - sse(a, i) - sse(i, b);
      if (gi > g) {
        g = gi;
        k = i;
      }
    }
    if (k < 0 || Math.abs(mean(a, k) - mean(k, b)) < minContrast) return null;
    return [g, k];
  };

  // Greedy: always split the segment with the largest gain next.
  const splits: number[] = [];
  const heap: Array<{ a: number; b: number; g: number; k: number }> = [];
  const push = (a: number, b: number) => {
    const r = best(a, b);
    if (r) heap.push({ a, b, g: r[0], k: r[1] });
  };
  push(0, n);
  while (heap.length && splits.length + 1 < maxSegs) {
    let bi = 0;
    for (let i = 1; i < heap.length; i++) if (heap[i].g > heap[bi].g) bi = i;
    const { a, b, k } = heap.splice(bi, 1)[0];
    splits.push(k);
    push(a, k);
    push(k, b);
  }
  return splits.sort((p, q) => p - q);
}

export function buildModelFromLogs(
  depths: ArrayLike<number>,
  deep: ArrayLike<number>,
  shallow: ArrayLike<number> | null,
  borehole: EarthModel["borehole"],
  opts: Partial<AutoModelOptions> = {},
): EarthModel {
  const o = { ...DEFAULT_AUTO, ...opts };
  // Select the interval with valid deep readings.
  const idx: number[] = [];
  for (let i = 0; i < depths.length; i++) {
    const d = depths[i];
    if (!Number.isFinite(d) || !(deep[i] > 0)) continue;
    if (o.top != null && d < o.top) continue;
    if (o.bottom != null && d > o.bottom) continue;
    idx.push(i);
  }
  if (idx.length < 4) throw new Error("Not enough valid deep-resistivity samples to build a model.");
  const z = Float64Array.from(idx, (i) => depths[i]);
  const step = Math.abs(z[z.length - 1] - z[0]) / (z.length - 1) || 0.5;
  const lr = Float64Array.from(idx, (i) => Math.log10(deep[i]));
  const ls = Float64Array.from(idx, (i) => (shallow && shallow[i] > 0 ? Math.log10(shallow[i]) : NaN));

  const half = Math.max(1, Math.round(0.75 / step));
  const smooth = fillGaps(medianFilter(lr, half));
  const minLen = Math.max(2, Math.round(o.minThickness / step));
  const splits = segment(smooth, minLen, o.minContrast, o.maxBeds);

  const bounds = [0, ...splits, z.length];
  const trim = Math.max(0, Math.min(Math.round(0.5 / step), Math.floor(minLen / 4)));
  const beds: Bed[] = [];
  const boundaries: number[] = [];
  const rb = borehole.diameter / 2;
  for (let s = 0; s + 1 < bounds.length; s++) {
    const a = bounds[s] + (s > 0 ? trim : 0);
    const b = bounds[s + 1] - (s + 2 < bounds.length ? trim : 0);
    const dv: number[] = [];
    const sv: number[] = [];
    for (let i = a; i < Math.max(a + 1, b); i++) {
      if (Number.isFinite(lr[i])) dv.push(lr[i]);
      if (Number.isFinite(ls[i])) sv.push(ls[i]);
    }
    const rt = Math.pow(10, median(dv));
    const rxoRaw = sv.length ? Math.pow(10, median(sv)) : rt;
    const ratio = Math.max(rxoRaw / rt, rt / rxoRaw);
    const invaded = ratio > o.invasionRatio;
    beds.push({
      id: newBedId(),
      rt: +rt.toPrecision(3),
      rxo: +(invaded ? rxoRaw : rt).toPrecision(3),
      ri: invaded ? Math.max(o.defaultRi, rb + 1) : 0,
    });
    if (s > 0) {
      const k = bounds[s];
      boundaries.push(Math.round(0.5 * (z[k - 1] + z[k]) * 100) / 100);
    }
  }
  return { beds, boundaries, borehole: { ...borehole } };
}
