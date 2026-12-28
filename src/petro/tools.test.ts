import { describe, expect, it } from "vitest";
import { bestShift, despike, medianFilter, resample, shiftDepths, tvdAt, tvdSurvey } from "./curveops";
import { evaluate } from "./expr";
import { blockedAccuracy, classify1d, fitJ, fzi, leverettJ, lorenz, predictForest, rqi, swFromJ, trainForest, winland } from "./rocktype";
import { rng } from "./logcalc";
import { bessel, simulateWaveforms, stc } from "../physics/sonicWave";

describe("formula calculator", () => {
  const c: Record<string, Float64Array> = { A: Float64Array.from([1, 4, 9]), "B 1": Float64Array.from([2, 2, NaN]) };
  const run = (s: string) => [...evaluate(s, 3, (n) => c[n])];
  it("follows precedence, functions, comparisons and quoted names", () => {
    expect(run("1 + 2*A^2 - 3")).toEqual([0, 30, 160]);
    expect(run("-A^2")).toEqual([-1, -16, -81]);
    expect(run("2^-1*A")).toEqual([0.5, 2, 4.5]);
    expect(run('if(A > 3 && A < 5, sqrt(A), "B 1")')).toEqual([2, 2, NaN]);
  });
  it("explains mistakes and never reaches object internals", () => {
    expect(() => run("A +")).toThrow(/ends too early/);
    expect(() => run("XYZ")).toThrow(/No curve/);
    expect(() => run("constructor(1)")).toThrow(/Unknown function/);
    expect(() => run("A toString 2")).toThrow();
  });
});

describe("curve editing", () => {
  const d = Float64Array.from({ length: 400 }, (_, i) => i * 0.5);
  const v = d.map((z) => Math.sin(z / 3) + 0.4 * Math.sin(z / 1.1));
  it("resamples, bridging only allowed gaps", () => {
    const r = resample([0, 1, 5], [0, 1, 5], [0.5, 3], 2);
    expect(r[0]).toBe(0.5);
    expect(r[1]).toBeNaN();
  });
  it("finds a known depth shift", () => expect(bestShift(d, v, d.map((z) => z - 3.5), v, 10).shift).toBeCloseTo(3.5, 6));
  it("removes spikes but keeps steps", () => {
    const s = Float64Array.from([1, 1, 1, 9, 1, 1, 5, 5, 5, 5]);
    expect(despike(s, 2)[3]).toBe(1);
    expect(medianFilter(s, 1)[7]).toBe(5);
  });
  it("stretches between tie points", () => expect([...shiftDepths([90, 100, 150, 200, 210], [{ from: 100, to: 102 }, { from: 200, to: 206 }])]).toEqual([92, 102, 154, 206, 216]));
  it("minimum curvature: build section", () => {
    const s = tvdSurvey([{ md: 0, inc: 0, azi: 0 }, { md: 1000, inc: 0, azi: 0 }, { md: 1900, inc: 90, azi: 0 }]);
    expect(s[2].tvd).toBeCloseTo(1000 + 900 / (Math.PI / 2), 6);
    expect(tvdAt(s, 2000)).toBeCloseTo(s[2].tvd, 6);
  });
});

describe("rock classes", () => {
  it("indices: k 100 mD, φ 0.2", () => {
    expect(rqi(100, 0.2)).toBeCloseTo(0.702, 3);
    expect(fzi(100, 0.2)).toBeCloseTo(2.809, 2);
    expect(winland(100, 0.2)).toBeCloseTo(6.1, 1);
  });
  it("splits groups at the gaps, best class first", () => {
    const r = classify1d([1, 1.1, 5, 5.2, 9, 9.1, 0.9], 3);
    expect(r.cls).toEqual([2, 2, 1, 1, 0, 0, 2]);
    expect(r.limits).toHaveLength(2);
  });
  it("J function fit comes back", () => {
    const j = [0.1, 0.2, 0.5, 1, 2, 5, 10];
    const f = fitJ(j, j.map((x) => 0.12 + 0.2 * x ** -0.7));
    expect(f.b).toBeCloseTo(-0.7, 1);
    expect(swFromJ(1, f)).toBeCloseTo(0.32, 2);
    expect(leverettJ(10, 100, 0.25, 480, 0.765)).toBeCloseTo((0.21645 * 200) / 367.2, 6);
  });
  it("Lorenz: uniform rock has zero coefficient", () => {
    expect(lorenz([1, 2, 3, 4], [0.2, 0.2, 0.2, 0.2], [10, 10, 10, 10]).coefficient).toBeCloseTo(0, 9);
    expect(lorenz([1, 2, 3, 4], [0.2, 0.2, 0.2, 0.2], [1000, 1, 1, 1]).coefficient).toBeGreaterThan(0.7);
  });
  it("forest learns separable classes", () => {
    const r = rng(3);
    const X = Array.from({ length: 200 }, () => [r.u(), r.u(), r.u()]);
    const y = X.map((x) => (x[0] > 0.5 ? (x[1] > 0.5 ? 2 : 1) : 0));
    expect(predictForest(trainForest(X, y, 3), [0.9, 0.9, 0.1]).cls).toBe(2);
    expect(blockedAccuracy(X.map((_, i) => i), X, y, 3).accuracy).toBeGreaterThan(0.85);
  });
});

describe("sonic waveforms", () => {
  it("complex Bessel functions satisfy the Wronskian on both branches", () => {
    // I0 K1 + I1 K0 = 1/z
    for (const z of [[0.5, 0], [2, 3], [6.9, 0.1], [7.1, 0.1], [0.3, 6.8], [0.3, 7.3], [0.2, -9], [20, 5]] as [number, number][]) {
      const b = bessel(z);
      const m = (a: number[], c: number[]) => [a[0] * c[0] - a[1] * c[1], a[0] * c[1] + a[1] * c[0]];
      const s = m(b.i0, b.k1).map((x, i) => x + m(b.i1, b.k0)[i]);
      const u = m(s, [Math.cos(z[1]), -Math.sin(z[1])]); // undo e^{z} / e^{-Re z}
      const r = m(u, z);
      expect(Math.abs(r[0] - 1)).toBeLessThan(2e-5);
      expect(Math.abs(r[1])).toBeLessThan(2e-5);
    }
  });
  it("coherence processing reads back formation P and S slowness", () => {
    const wf = simulateWaveforms({ vp: 4, vs: 2.3, rho: 2.35, vf: 1.5, rhof: 1.1, radius: 4.25, freqKHz: 9, offsets: [9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5], tMax: 4 });
    const r = stc(wf);
    const near = (dt: number, tol: number) => r.peaks.some((p) => Math.abs(p.dt - dt) < tol);
    expect(near(304.8 / 4, 5)).toBe(true);
    expect(near(304.8 / 2.3, 7)).toBe(true);
  });
});
