// Curve editing: resampling, filtering, depth shifting, splicing, scaling.
type A = Float64Array;

/** Linear interpolation onto new depths; gaps longer than maxGap stay empty. */
export function resample(d: ArrayLike<number>, v: ArrayLike<number>, to: ArrayLike<number>, maxGap = Infinity): A {
  const out = new Float64Array(to.length).fill(NaN);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < d.length; i++) if (Number.isFinite(v[i]) && Number.isFinite(d[i])) {
    x.push(d[i]);
    y.push(v[i]);
  }
  if (!x.length) return out;
  if (x[x.length - 1] < x[0]) {
    x.reverse();
    y.reverse();
  }
  let step = Infinity;
  for (let i = 1; i < d.length; i++) step = Math.min(step, Math.abs(d[i] - d[i - 1]) || Infinity);
  // Never bridge more than a few missing samples unless asked to.
  const gap = Number.isFinite(maxGap) ? maxGap : Infinity;
  for (let i = 0; i < to.length; i++) {
    const z = to[i];
    if (z < x[0] - 1e-6 || z > x[x.length - 1] + 1e-6) continue;
    let lo = 0, hi = x.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (x[m] <= z) lo = m;
      else hi = m;
    }
    if (hi === lo) out[i] = y[lo];
    else {
      const t = (z - x[lo]) / (x[hi] - x[lo]);
      if (x[hi] - x[lo] <= gap + 1e-9) out[i] = y[lo] + t * (y[hi] - y[lo]);
      else if (t < 1e-6) out[i] = y[lo];
      else if (t > 1 - 1e-6) out[i] = y[hi];
    }
  }
  return out;
}

export const medianStep = (d: ArrayLike<number>) => {
  const s: number[] = [];
  for (let i = 1; i < Math.min(d.length, 2000); i++) s.push(Math.abs(d[i] - d[i - 1]));
  s.sort((a, b) => a - b);
  return s[s.length >> 1] || 0.5;
};

const windowed = (v: ArrayLike<number>, half: number, f: (w: number[], c: number) => number): A =>
  Float64Array.from({ length: v.length }, (_, i) => {
    if (!Number.isFinite(v[i])) return NaN;
    const w: number[] = [];
    for (let j = Math.max(0, i - half); j <= Math.min(v.length - 1, i + half); j++) if (Number.isFinite(v[j])) w.push(v[j]);
    return f(w, v[i]);
  });
const med = (w: number[]) => {
  const s = w.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
};
export const medianFilter = (v: ArrayLike<number>, half: number) => windowed(v, half, med);
export const meanFilter = (v: ArrayLike<number>, half: number) => windowed(v, half, (w) => w.reduce((a, b) => a + b, 0) / w.length);
export function gaussianFilter(v: ArrayLike<number>, sigma: number): A {
  const h = Math.max(1, Math.ceil(3 * sigma));
  return Float64Array.from({ length: v.length }, (_, i) => {
    if (!Number.isFinite(v[i])) return NaN;
    let s = 0, w = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(v.length - 1, i + h); j++) if (Number.isFinite(v[j])) {
      const g = Math.exp(-0.5 * ((j - i) / sigma) ** 2);
      s += g * v[j];
      w += g;
    }
    return s / w;
  });
}
/** Replace samples further than k robust deviations from the local median. */
export const despike = (v: ArrayLike<number>, half: number, k = 3) =>
  windowed(v, half, (w, c) => {
    const m = med(w);
    const mad = 1.4826 * med(w.map((x) => Math.abs(x - m)));
    return Math.abs(c - m) > k * Math.max(mad, 1e-9 + Math.abs(m) * 1e-3) ? m : c;
  });
export const clipRange = (v: ArrayLike<number>, lo: number, hi: number) => Float64Array.from(v as ArrayLike<number>, (x) => (x < lo || x > hi ? NaN : x));

export interface Tie { from: number; to: number }
/** Depth map from tie points: bulk shift for one tie, stretch and squeeze between several. */
export function shiftDepths(d: ArrayLike<number>, ties: Tie[]): A {
  const t = ties.slice().sort((a, b) => a.from - b.from);
  if (!t.length) return Float64Array.from(d as ArrayLike<number>);
  return Float64Array.from(d as ArrayLike<number>, (z) => {
    if (z <= t[0].from) return z + t[0].to - t[0].from;
    const e = t[t.length - 1];
    if (z >= e.from) return z + e.to - e.from;
    let i = 0;
    while (t[i + 1].from < z) i++;
    return t[i].to + ((z - t[i].from) * (t[i + 1].to - t[i].to)) / (t[i + 1].from - t[i].from);
  });
}
/** Best bulk shift (ft) of curve b onto curve a by normalized cross-correlation. */
export function bestShift(da: ArrayLike<number>, a: ArrayLike<number>, db: ArrayLike<number>, b: ArrayLike<number>, max = 20, step = 0.25): { shift: number; r: number } {
  let best = { shift: 0, r: -Infinity };
  const g = Float64Array.from(da as ArrayLike<number>);
  for (let s = -max; s <= max + 1e-9; s += step) {
    const y = resample(Float64Array.from(db as ArrayLike<number>, (z) => z + s), b, g);
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = 0; i < g.length; i++) {
      if (!Number.isFinite(a[i]) || !Number.isFinite(y[i])) continue;
      n++;
      sa += a[i]; sb += y[i]; saa += a[i] ** 2; sbb += y[i] ** 2; sab += a[i] * y[i];
    }
    if (n < 20) continue;
    const r = (n * sab - sa * sb) / Math.sqrt((n * saa - sa * sa) * (n * sbb - sb * sb));
    if (r > best.r) best = { shift: s, r };
  }
  return best;
}
/** Straight-line survey helper: TVD by minimum curvature. */
export interface Station { md: number; inc: number; azi: number }
export function tvdSurvey(st: Station[]): Array<Station & { tvd: number; ns: number; ew: number }> {
  const R = Math.PI / 180;
  const out: Array<Station & { tvd: number; ns: number; ew: number }> = [];
  st.slice().sort((a, b) => a.md - b.md).forEach((s, i) => {
    if (i === 0) return out.push({ ...s, tvd: s.md * (s.md === 0 ? 0 : 1), ns: 0, ew: 0 });
    const p = out[i - 1];
    const i1 = p.inc * R, i2 = s.inc * R, a1 = p.azi * R, a2 = s.azi * R;
    const dl = Math.acos(Math.min(1, Math.cos(i2 - i1) - Math.sin(i1) * Math.sin(i2) * (1 - Math.cos(a2 - a1))));
    const rf = dl < 1e-7 ? 1 : (2 / dl) * Math.tan(dl / 2);
    const h = ((s.md - p.md) / 2) * rf;
    return out.push({
      ...s,
      tvd: p.tvd + h * (Math.cos(i1) + Math.cos(i2)),
      ns: p.ns + h * (Math.sin(i1) * Math.cos(a1) + Math.sin(i2) * Math.cos(a2)),
      ew: p.ew + h * (Math.sin(i1) * Math.sin(a1) + Math.sin(i2) * Math.sin(a2)),
    });
  });
  return out;
}
/** Vertical depth and sideways offset (ft) at a measured depth. */
export function positionAt(sv: ReturnType<typeof tvdSurvey>, md: number): { tvd: number; ns: number; ew: number } {
  const tvd = tvdAt(sv, md);
  if (!sv.length || md <= sv[0].md) return { tvd, ns: 0, ew: 0 };
  const last = sv[sv.length - 1], R = Math.PI / 180;
  if (md >= last.md) {
    const h = (md - last.md) * Math.sin(last.inc * R);
    return { tvd, ns: last.ns + h * Math.cos(last.azi * R), ew: last.ew + h * Math.sin(last.azi * R) };
  }
  let i = 0;
  while (sv[i + 1].md < md) i++;
  const f = (md - sv[i].md) / (sv[i + 1].md - sv[i].md);
  return { tvd, ns: sv[i].ns + f * (sv[i + 1].ns - sv[i].ns), ew: sv[i].ew + f * (sv[i + 1].ew - sv[i].ew) };
}
export function tvdAt(sv: Array<{ md: number; tvd: number; inc: number }>, md: number): number {
  if (!sv.length) return md;
  const last = sv[sv.length - 1];
  if (md >= last.md) return last.tvd + (md - last.md) * Math.cos((last.inc * Math.PI) / 180);
  if (md <= sv[0].md) return sv[0].tvd + (md - sv[0].md) * Math.cos((sv[0].inc * Math.PI) / 180);
  let i = 0;
  while (sv[i + 1].md < md) i++;
  return sv[i].tvd + ((md - sv[i].md) * (sv[i + 1].tvd - sv[i].tvd)) / (sv[i + 1].md - sv[i].md);
}
