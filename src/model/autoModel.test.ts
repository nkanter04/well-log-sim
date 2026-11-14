import { describe, expect, it } from "vitest";
import { buildModelFromLogs, segment } from "./autoModel";

describe("segment", () => {
  it("finds step changes and respects minimum length", () => {
    const y = Float64Array.from([...Array(20).fill(0), ...Array(10).fill(1), ...Array(20).fill(0.5)]);
    expect(segment(y, 4, 0.1, 50)).toEqual([20, 30]);
    // A 3-sample spike is below a 4-sample minimum.
    const z = Float64Array.from([...Array(20).fill(0), 2, 2, 2, ...Array(20).fill(0)]);
    expect(segment(z, 4, 0.1, 50).length).toBeLessThanOrEqual(2);
  });
});

describe("buildModelFromLogs", () => {
  // 3 beds: shale 2 Ω·m, invaded sand Rt 20 / Rxo 5, shale 3 Ω·m, sampled at 0.5 ft.
  const depths: number[] = [];
  const deep: number[] = [];
  const shallow: number[] = [];
  for (let d = 1000; d <= 1060; d += 0.5) {
    depths.push(d);
    const inSand = d >= 1020 && d < 1035;
    const below = d >= 1035;
    deep.push(inSand ? 20 : below ? 3 : 2);
    shallow.push(inSand ? 5 : below ? 3 : 2);
  }
  const m = buildModelFromLogs(depths, deep, shallow, { rm: 0.5, diameter: 8.5 });

  it("recovers boundaries and bed values", () => {
    expect(m.boundaries.length).toBe(2);
    expect(m.boundaries[0]).toBeCloseTo(1019.75, 1);
    expect(m.boundaries[1]).toBeCloseTo(1034.75, 1);
    expect(m.beds[1].rt).toBeCloseTo(20, 5);
    expect(m.beds[1].rxo).toBeCloseTo(5, 5);
    expect(m.beds[1].ri).toBeGreaterThan(4.25);
    expect(m.beds[0].ri).toBe(0);
    expect(m.beds[2].rt).toBeCloseTo(3, 5);
  });

  it("ignores null samples", () => {
    const d2 = deep.slice();
    d2[5] = NaN;
    d2[6] = -999;
    expect(() => buildModelFromLogs(depths, d2, shallow, { rm: 0.5, diameter: 8.5 })).not.toThrow();
  });
});
