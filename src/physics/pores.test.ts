import { describe, expect, it } from "vitest";
import { analyzePores, conductivity, connected, distance2, drainage, imageFromRaw, makePack, pcOf, permeability, type Image3 } from "./pores";

const make = (n: number, periodic: boolean, f: (x: number, y: number, z: number) => boolean): Image3 => {
  const pore = new Uint8Array(n ** 3);
  for (let z = 0, i = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) pore[i] = f(x, y, z) ? 1 : 0;
  return { n, pore, periodic };
};
const lattice = (n: number, R: number) => make(n, true, (x, y, z) => Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2, z + 0.5 - n / 2) > R);

describe("pore-scale simulation", () => {
  it("slit: permeability h²/12 and formation factor 1/φ", () => {
    for (const periodic of [true, false]) {
      const n = periodic ? 20 : 32, m = make(n, periodic, (x) => x >= 6 && x < 13), phi = 7 / n, c = connected(m), k = permeability(m, c);
      expect(k.converged).toBe(true);
      if (periodic) expect(k.k / ((49 / 12) * phi)).toBeCloseTo(1 + 1 / (2 * 49), 2.5); // midpoint sum of a parabola
      // An open image has sealed sides, so this is flow in a 7 by 32 duct.
      else expect(k.k / ((49 / 12) * phi * (1 - (0.63 * 7) / 32))).toBeCloseTo(1, 1.5);
      expect(conductivity(m, c)).toBeCloseTo(phi, 8);
    }
  });
  it("simple cubic spheres: drag published by Zick and Homsy", () => {
    // k = 2R² / (9 c K) with K = 42.1 for touching spheres.
    const n = 32, R = 16, k = permeability(lattice(n, R), lattice(n, R).pore).k;
    expect(k / ((2 * R * R) / (9 * (Math.PI / 6) * 42.1))).toBeGreaterThan(0.93);
    expect(k / ((2 * R * R) / (9 * (Math.PI / 6) * 42.1))).toBeLessThan(1.07);
  }, 30000);
  it("dilute insulating spheres follow Maxwell", () => {
    const m = lattice(40, 10), c = 1 - m.pore.reduce((s, v) => s + v, 0) / m.pore.length;
    expect(conductivity(m, m.pore) / ((2 * (1 - c)) / (2 + c))).toBeCloseTo(1, 1.7);
  });
  it("distance transform matches brute force with wrapped and mirrored edges", () => {
    const n = 12, set = new Uint8Array(n ** 3);
    for (const [x, y, z] of [[0, 1, 2], [9, 9, 9], [5, 0, 11]]) set[(z * n + y) * n + x] = 1;
    const w = distance2(n, set, true);
    for (const [x, y, z] of [[11, 11, 0], [3, 7, 5], [6, 6, 6]]) {
      const g = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, n - d) ** 2; };
      expect(w[(z * n + y) * n + x]).toBe(Math.min(...[[0, 1, 2], [9, 9, 9], [5, 0, 11]].map(([a, b, c]) => g(a, x) + g(b, y) + g(c, z))));
    }
    expect(distance2(n, set, false)[(9 * n + 9) * n + 11]).toBe(4);
  });
  it("round tubes drain at their own radius, large before small", () => {
    const n = 40, tube = (x: number, y: number, a: number, b: number, r: number) => Math.hypot(x - a, y - b) < r;
    const m = make(n, false, (x, y) => tube(x, y, 11, 11, 9) || tube(x, y, 29, 29, 5)), d = drainage(m, connected(m), 30);
    const share = 81 / (81 + 25), first = d.curve.find((c) => c.sw < 0.9)!, second = d.curve.find((c) => c.sw < (1 - share) * 0.6)!;
    expect(first.r).toBeGreaterThan(7.5);
    expect(first.r).toBeLessThan(9.5);
    expect(second.r).toBeGreaterThan(3.8);
    expect(second.r).toBeLessThan(5.5);
  });
  it("a dead-end pore neither conducts nor flows", () => {
    const m = make(16, false, (x, _y, z) => (x < 4) || (x > 9 && z < 10)), c = connected(m);
    expect(c.reduce((s, v) => s + v, 0)).toBe(4 * 16 * 16);
    expect(conductivity(m, c)).toBeCloseTo(0.25, 8);
  });
  it("a generated sandstone has the porosity asked for and plausible properties", () => {
    const im = makePack({ n: 40, across: 4, sorting: 0.2, phi: 0.22, seed: 2 });
    const r = analyzePores(im, 200 / 10);
    expect(r.phi).toBeCloseTo(0.22, 3);
    // 200 µm grains at 22 % porosity.
    expect(r.perm).toBeGreaterThan(300);
    expect(r.perm).toBeLessThan(30000);
    expect(r.m).toBeGreaterThan(1.3);
    expect(r.m).toBeLessThan(2.4);
    expect(r.pc.every((c, i, a) => !i || c.sw <= a[i - 1].sw + 1e-12)).toBe(true);
    expect(r.ri.length).toBeGreaterThan(2);
    expect(r.n).toBeGreaterThan(1);
    // Films keep brine connected, so resistivity rises less.
    const wet = analyzePores(im, 20, undefined, 1);
    expect(wet.n).toBeLessThan(r.n);
    expect(wet.n).toBeGreaterThan(1);
    // Same seed, same rock.
    expect(makePack({ n: 40, across: 4, sorting: 0.2, phi: 0.22, seed: 2 }).pore).toEqual(im.pore);
  }, 30000);
  it("parallel tubes: resistivity index is 1/Sw, so n is 1", () => {
    const m = make(40, false, (x, y) => Math.hypot(x - 11, y - 11) < 9 || Math.hypot(x - 29, y - 29) < 5), r = analyzePores(m, 1);
    const p = r.ri.filter((q) => q.sw < 0.3);
    expect(p.length).toBeGreaterThan(0);
    for (const q of p) expect(q.ri * q.sw).toBeCloseTo(1, 1);
  }, 30000);
  it("n of a generated sandstone settles near 2 once steps are resolved", () => {
    // Refining the same rock from 96 to 128 voxels gave 1.9 to 2.25 at low saturation in both.
    const o = { across: 4, sorting: 0.25, phi: 0.22, seed: 1 }, r = analyzePores(makePack({ ...o, n: 24 }), 30, undefined, 0, makePack({ ...o, n: 96 }));
    expect(r.nOk).toBe(true);
    expect(r.n).toBeGreaterThan(1.85);
    expect(r.n).toBeLessThan(2.4);
    expect(r.ri.some((q) => !q.ok)).toBe(true);
    expect(r.filled.length).toBe(96 ** 3);
    expect(r.speed.length).toBe(24 ** 3);
  }, 60000);
  it("mercury entry pressure and raw images", () => {
    // Washburn: 107 psi·µm at 480 mN/m and 140 degrees.
    expect(pcOf(1, 480, 140)).toBeCloseTo(106.7, 0);
    const b = new Uint8Array(20 ** 3).fill(255);
    b[0] = 3;
    const m = imageFromRaw(b.buffer, 128);
    expect([m.n, m.pore[0], m.pore[1]]).toEqual([20, 1, 0]);
    expect(() => imageFromRaw(new ArrayBuffer(1000001), 1)).toThrow(/cube/);
  });
});
