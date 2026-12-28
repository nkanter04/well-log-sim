// Bed boundaries from any log, then resistivities as bed medians.
import { DEFAULT_AUTO, medianFilter, segment } from "./autoModel";
import { newBedId, type Bed, type Borehole, type EarthModel } from "./types";

type Curve = { depths: ArrayLike<number>; values: ArrayLike<number> };

/** Boundaries where the curve steps. Contrast is in decades for resistivity, otherwise as a share of the curve's range (0.08 decades ≈ 8 %). */
export function edgesFromCurve(depths: ArrayLike<number>, values: ArrayLike<number>, log: boolean, o: { minThickness: number; minContrast: number }): number[] {
  const z: number[] = [], y: number[] = [];
  for (let i = 0; i < depths.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v) || (log && v <= 0)) continue;
    z.push(depths[i]);
    y.push(log ? Math.log10(v) : v);
  }
  if (z.length < 4) throw new Error("Not enough valid samples to place boundaries.");
  let scale = 1;
  if (!log) {
    const s = y.slice().sort((a, b) => a - b);
    scale = 1 / (s[Math.floor(0.95 * (s.length - 1))] - s[Math.floor(0.05 * (s.length - 1))] || 1);
  }
  const step = Math.abs(z[z.length - 1] - z[0]) / (z.length - 1) || 0.5;
  const sm = medianFilter(Float64Array.from(y, (v) => v * scale), Math.max(1, Math.round(0.75 / step)));
  return segment(sm, Math.max(2, Math.round(o.minThickness / step)), o.minContrast, DEFAULT_AUTO.maxBeds).map((k) => Math.round(50 * (z[k - 1] + z[k])) / 100);
}

export function bedMedians(boundaries: number[], rt: Curve, rxo: Curve | null, borehole: Borehole): EarthModel {
  const med = (c: Curve, a: number, b: number) => {
    const v: number[] = [];
    const trim = Math.min(0.5, (b - a) / 4);
    for (let i = 0; i < c.depths.length; i++) if (c.depths[i] > a + trim && c.depths[i] < b - trim && c.values[i] > 0) v.push(c.values[i]);
    v.sort((x, y) => x - y);
    return v.length ? v[v.length >> 1] : NaN;
  };
  let last = 1;
  const beds: Bed[] = Array.from({ length: boundaries.length + 1 }, (_, i) => {
    const a = i ? boundaries[i - 1] : -Infinity, b = i < boundaries.length ? boundaries[i] : Infinity;
    const t = med(rt, a, b);
    const r = +(Number.isFinite(t) ? t : last).toPrecision(3);
    last = r;
    const x = rxo ? med(rxo, a, b) : NaN;
    const inv = Number.isFinite(x) && Math.max(x / r, r / x) > DEFAULT_AUTO.invasionRatio;
    return { id: newBedId(), rt: r, rxo: inv ? +x.toPrecision(3) : r, ri: inv ? DEFAULT_AUTO.defaultRi : 0 };
  });
  return { beds, boundaries, borehole: { ...borehole } };
}
