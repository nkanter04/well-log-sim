import { describe, expect, it } from "vitest";
import { buildDollTable, ccInfinite, lookupCC } from "./dollKernel";
import { simulateAll, simulateInduction, simulateLaterolog } from "./live";
import { designWeights } from "./arrayInduction";
import { DEFAULT_TOOLS, type EarthModel } from "../model/types";

const homogeneous = (r: number, rm = r): EarthModel => ({
  beds: [{ id: "a", rt: r, rxo: r, ri: 0 }],
  boundaries: [],
  borehole: { rm, diameter: 8 },
});

describe("Doll kernel", () => {
  const t = buildDollTable();
  it("total geometric factor is 1", () => {
    expect(ccInfinite(Infinity) - ccInfinite(-Infinity)).toBe(1);
  });
  it("radial cumulative approaches the vertical total far out", () => {
    // Within ρ < 100 L almost all of the near-sonde (|u|<2) mass is captured.
    const inner = lookupCC(t, 100, 2) - lookupCC(t, 100, -2);
    const total = ccInfinite(2) - ccInfinite(-2);
    expect(inner / total).toBeGreaterThan(0.98);
  });
  it("is monotone in ρ", () => {
    let prev = 0;
    for (const rho of [0.01, 0.1, 0.3, 1, 3, 10, 100]) {
      const v = lookupCC(t, rho, 0) - lookupCC(t, rho, -1);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-7);
      prev = v;
    }
  });
});

describe("live induction", () => {
  const depths = Float64Array.from([1000, 1010, 1020]);
  it("homogeneous medium returns its resistivity", () => {
    for (const L of [10, 40, 90]) {
      const s = simulateInduction(homogeneous(10), L, depths);
      for (const v of s) expect(1 / v).toBeCloseTo(10, 1);
    }
  });
  it("salty mud pulls a short unfocused spacing lower than a long one", () => {
    const m = homogeneous(20, 0.05);
    const short = 1 / simulateInduction(m, 10, depths)[1];
    const long = 1 / simulateInduction(m, 90, depths)[1];
    expect(short).toBeLessThan(long);
  });
  it("conductive shoulders pull an unfocused 2-coil sonde below Rt (known 2-coil behaviour)", () => {
    const m: EarthModel = {
      beds: [
        { id: "s1", rt: 1, rxo: 1, ri: 0 },
        { id: "sd", rt: 20, rxo: 20, ri: 0 },
        { id: "s2", rt: 1, rxo: 1, ri: 0 },
      ],
      boundaries: [900, 1100],
      borehole: { rm: 20, diameter: 8 },
    };
    const ra = 1 / simulateInduction(m, 40, Float64Array.from([1000]))[0];
    // Tail weight beyond ±100 ft is 2·L/(8z) = 1/120 at 1 S/m vs 0.05 S/m in-bed.
    const expected = 1 / (0.05 * (1 - 1 / 120) + 1 / 120);
    expect(ra).toBeCloseTo(expected, 0);
  });
});

describe("array induction (software focused)", () => {
  const d = Float64Array.from([1000]);
  const curves = (m: EarthModel) =>
    Object.fromEntries(
      simulateAll(
        m,
        DEFAULT_TOOLS.filter((t) => t.kind === "arrayInduction").map((t) => ({ ...t, enabled: true })),
        d,
      ).map((c) => [c.toolId, c.values[0]]),
    );
  it("weights sum to 1", () => {
    for (const doi of [10, 20, 30, 60, 90]) {
      const s = designWeights(doi).w.reduce((a, b) => a + b, 0);
      expect(s).toBeCloseTo(1, 2);
    }
  });
  it("10 ft bed: shallow and medium curves stay near Rt (vertical focusing)", () => {
    const m: EarthModel = {
      beds: [
        { id: "s1", rt: 1, rxo: 1, ri: 0 },
        { id: "sd", rt: 20, rxo: 20, ri: 0 },
        { id: "s2", rt: 1, rxo: 1, ri: 0 },
      ],
      boundaries: [995, 1005],
      borehole: { rm: 0.1, diameter: 8 },
    };
    const c = curves(m);
    for (const id of ["a10", "a20", "a30"]) expect(Math.abs(c[id] - 20) / 20).toBeLessThan(0.05);
    expect(Math.abs(c.a60 - 20) / 20).toBeLessThan(0.1);
  });
  it("homogeneous medium reads true on every curve", () => {
    for (const v of Object.values(curves(homogeneous(10)))) expect(v).toBeCloseTo(10, 1);
  });
  it("thick bed with salty mud reads close to Rt on deep curves", () => {
    const m: EarthModel = {
      beds: [
        { id: "s1", rt: 1, rxo: 1, ri: 0 },
        { id: "sd", rt: 20, rxo: 20, ri: 0 },
        { id: "s2", rt: 1, rxo: 1, ri: 0 },
      ],
      boundaries: [900, 1100],
      borehole: { rm: 0.1, diameter: 8 },
    };
    const c = curves(m);
    for (const v of Object.values(c)) expect(Math.abs(v - 20) / 20).toBeLessThan(0.02);
  });
  it("invaded bed separates curves: shallow → Rxo, deep → Rt", () => {
    const m: EarthModel = {
      beds: [{ id: "a", rt: 20, rxo: 4, ri: 25 }],
      boundaries: [],
      borehole: { rm: 1, diameter: 8 },
    };
    const c = curves(m);
    expect(c.a10).toBeLessThan(c.a30);
    expect(c.a30).toBeLessThan(c.a90);
    expect(c.a10).toBeLessThan(8);
    expect(c.a90).toBeGreaterThan(14);
  });
  it("radial response follows the design target J(r)", () => {
    for (const [doi, ri] of [[30, 25], [60, 25], [60, 45]] as const) {
      const m: EarthModel = { beds: [{ id: "a", rt: 20, rxo: 4, ri }], boundaries: [], borehole: { rm: 1, diameter: 8 } };
      const a = ri ** 2.5;
      const J = a / (a + doi ** 2.5);
      const target = 1 / (J / 4 + (1 - J) / 20);
      const got = curves(m)[`a${doi}`];
      expect(Math.abs(got - target) / target).toBeLessThan(0.05);
    }
  });
});

describe("unfocused thick bed", () => {
  it("thick bed centre reads close to Rt with a long bed and matched mud", () => {
    const m: EarthModel = {
      beds: [
        { id: "s1", rt: 1, rxo: 1, ri: 0 },
        { id: "sd", rt: 20, rxo: 20, ri: 0 },
        { id: "s2", rt: 1, rxo: 1, ri: 0 },
      ],
      boundaries: [500, 1500],
      borehole: { rm: 20, diameter: 8 },
    };
    const ra = 1 / simulateInduction(m, 40, Float64Array.from([1000]))[0];
    expect(Math.abs(ra - 20) / 20).toBeLessThan(0.05);
  });
});

describe("live laterolog", () => {
  it("uninvaded thick bed reads Rt; deep invasion reads toward Rxo", () => {
    const thick: EarthModel = {
      beds: [{ id: "a", rt: 30, rxo: 5, ri: 4 }],
      boundaries: [],
      borehole: { rm: 0.5, diameter: 8 },
    };
    const d = Float64Array.from([1000]);
    expect(simulateLaterolog(thick, 60, 2, d)[0]).toBeCloseTo(30, 6);
    thick.beds[0].ri = 200;
    const deep = simulateLaterolog(thick, 14, 2, d)[0];
    expect(deep).toBeLessThan(6);
  });
});
