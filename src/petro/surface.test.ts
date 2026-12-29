import { describe, expect, it } from "vitest";
import { contour, krige, layerVolume, sample, standardGas, stockTankOil, utm, type GridSpec, type Pt } from "./surface";

const spec: GridSpec = { x0: 0, y0: 0, dx: 100, dy: 100, nx: 41, ny: 31 };
const at = [[300, 400], [3500, 500], [2000, 1500], [700, 2600], [3300, 2700]];
const K = { model: "spherical", range: 3000, trend: true } as const;

describe("surfaces", () => {
  it("passes through every well, with no deviation there", () => {
    const p: Pt[] = at.map(([x, y], i) => ({ x, y, v: 8000 + [0, 40, -55, 20, 63][i] }));
    const s = krige(p, spec, K);
    for (const q of p) {
      expect(sample(s, q.x, q.y)).toBeCloseTo(q.v, 6);
      expect(sample({ spec, v: s.sd }, q.x, q.y)).toBeLessThan(1e-3);
    }
    expect(Math.max(...s.sd)).toBeGreaterThan(5);
  });
  it("returns a dipping plane exactly, anywhere on the map", () => {
    const s = krige(at.map(([x, y]) => ({ x, y, v: 8000 + 0.03 * x - 0.02 * y })), spec, K);
    expect(s.trend).toBe(true);
    for (const [x, y] of [[0, 0], [4000, 3000], [1234, 2210]]) expect(sample(s, x, y)).toBeCloseTo(8000 + 0.03 * x - 0.02 * y, 6);
  });
  it("copes with one well, wells on a line and repeated positions", () => {
    expect(krige([{ x: 5, y: 5, v: 7 }], spec, K).v[100]).toBe(7);
    const line = krige([0, 1000, 2000, 3000].map((x) => ({ x, y: x, v: x })), spec, K);
    expect(line.trend).toBe(false);
    expect(line.v.every(Number.isFinite)).toBe(true);
    expect(sample(krige([{ x: 500, y: 500, v: 1 }, { x: 500, y: 500, v: 3 }, { x: 2500, y: 900, v: 5 }], spec, K), 500, 500)).toBeCloseTo(2, 6);
  });
  it("contours a cone as a circle", () => {
    const v = Float64Array.from({ length: spec.nx * spec.ny }, (_, k) => Math.hypot((k % spec.nx) * 100 - 2000, Math.floor(k / spec.nx) * 100 - 1500));
    const c = contour({ spec, v }, 1000);
    const len = c.reduce((s, [a, b, x, y]) => s + Math.hypot(a - x, b - y), 0);
    expect(len / (2 * Math.PI * 1000)).toBeCloseTo(1, 1);
    for (const [x, y] of c) expect(Math.abs(Math.hypot(x - 2000, y - 1500) - 1000)).toBeLessThan(5);
  });
  it("volume of a spherical cap above a contact", () => {
    // Dome with radius of curvature R: V = πh²(3R − h)/3.
    const g: GridSpec = { x0: -3000, y0: -3000, dx: 25, dy: 25, nx: 241, ny: 241 }, R = 40000, h = 80;
    const N = g.nx * g.ny, one = new Float64Array(N).fill(1);
    const top = Float64Array.from({ length: N }, (_, k) => 8000 + R - Math.sqrt(R * R - (g.x0 + (k % g.nx) * 25) ** 2 - (g.y0 + Math.floor(k / g.nx) * 25) ** 2));
    const r = layerVolume(g, top, one.map(() => 500), 8000 + h, one, one.map(() => 0.25), one.map(() => 0.2), () => true);
    const V = (Math.PI * h * h * (3 * R - h)) / 3;
    expect(r.bulk / V).toBeCloseTo(1, 2);
    expect(r.hcpv / (V * 0.2)).toBeCloseTo(1, 2);
  });
  it("matches the oilfield constant 7758 per acre-foot", () => {
    expect(stockTankOil(43560, 1)).toBeCloseTo(7758.4, 1);
    expect(standardGas(43560, 0.004)).toBeCloseTo(43560 / 0.004, 6);
  });
  it("UTM coordinates of a known point", () => {
    // CN Tower: zone 17, 630084 m E, 4833438 m N.
    const u = utm(43.642567, -79.387139);
    expect(u.zone).toBe(17);
    expect(u.e).toBeCloseTo(630084, -1);
    expect(u.n).toBeCloseTo(4833438, -1);
  });
});
