// Checks of the interpretation against answers known in advance. All rock here is made up.
import { describe, expect, it } from "vitest";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV, rockProps } from "./compose";
import { DEFAULT_INTERPRET, interpret, paySummary, type InterpretParams } from "./logcalc";
import { conductivity, conductivityV, DEFAULT_SW, laminatedFromRhRv } from "./saturation";
import { assumedLine, contact, lineFit } from "./welltest";

const one = (v: number) => Float64Array.from([v]);
const P = (o: Partial<InterpretParams>): InterpretParams => ({ ...DEFAULT_INTERPRET, ...o, sw: { ...DEFAULT_SW, ...o.sw } });

describe("shale volume from Rh and Rv", () => {
  const p = { ...DEFAULT_SW, rw: 0.03, rsh: 0.8, rshv: 2.6 };
  it("recovers mixtures of sandstone and anisotropic shale", () => {
    for (const csh of [0, 0.1, 0.35, 0.6, 0.85]) for (const sw of [0.15, 0.4, 1]) {
      const r = { phie: 0.28 * (1 - csh), csh };
      const g = laminatedFromRhRv(1 / conductivity("laminated", r, sw, p), 1 / conductivityV("laminated", r, sw, p), p.rsh, p.rshv, csh);
      expect(g.csh).toBeCloseTo(csh, 6);
    }
  });
  it("reads pure shale as shale", () => expect(laminatedFromRhRv(0.8, 2.6, 0.8, 2.6, 1).csh).toBeCloseTo(1, 6));
  it("stays between 0 and 1 for readings no mixture can make", () => {
    for (const [rh, rv] of [[0.5, 0.4], [2, 1.5], [0.9, 40], [30, 31]]) {
      const c = laminatedFromRhRv(rh, rv, 0.8, 2.6).csh;
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
  });
  it("is used with the vertical shale resistivity by the interpretation", () => {
    const r = { phie: 0.28 * 0.6, csh: 0.4 };
    const o = interpret({ depth: one(5000), gr: one(60), rhob: one(2.2), nphi: one(0.25), rt: one(1 / conductivity("laminated", r, 0.3, p)), rv: one(1 / conductivityV("laminated", r, 0.3, p)) }, P({ shaleFrom: "rhrv", sw: p }));
    expect(o.csh[0]).toBeCloseTo(0.4, 6);
  });
});

describe("hydrocarbon correction of neutron-density porosity", () => {
  const phis = 0.25, sw = 0.3, sxo = Math.pow(sw, 0.5);
  const run = (hcRho: number, csh: number, iterate: boolean) => {
    // Fresh-water rock from the simulator, so the interpretation meets an independent forward model.
    const env = { ...DEFAULT_ENV, salinity: 0, mfSalinity: 0, tempF: 75, psi: 15, hcRho };
    const comp = { ...DEFAULT_COMP, phis, csh, phish: 0.1, sw, sxo };
    const z = rockProps(comp, DEFAULT_CLASSES[0], env).flushed;
    const sh = rockProps({ ...comp, csh: 1, sw: 1, sxo: 1 }, DEFAULT_CLASSES[0], env).flushed;
    const prm = P({ shaleFrom: "input", iterate, sxoExp: 0.5, rhoh: hcRho, rhobSh: sh.rhob, nphiSh: sh.nphi, sw: { ...DEFAULT_SW, phish: 0.1 } });
    const rt = 1 / conductivity("laminated", { phie: phis * (1 - csh), csh }, sw, prm.sw);
    return interpret({ depth: one(5000), rhob: one(z.rhob), nphi: one(z.nphi), rt: one(rt), cshIn: one(csh) }, prm).phie[0] / (1 - csh);
  };
  it("recovers porosity in light gas, where neutron reads far too low", () => {
    expect(Math.abs(run(0.2, 0, true) - phis)).toBeLessThan(0.01);
    expect(Math.abs(run(0.2, 0.15, true) - phis)).toBeLessThan(0.015);
  });
  it("recovers porosity in oil", () => expect(Math.abs(run(0.75, 0, true) - phis)).toBeLessThan(0.01));
});

describe("rock the laminated model cannot answer", () => {
  const sw = { ...DEFAULT_SW, rw: 0.03, rsh: 1 };
  const depth = Float64Array.from([5000, 5001, 5002, 5003]);
  // Csh 0.5 allows at most 2 ohm-m, so 6 ohm-m has no laminated answer.
  const inp = { depth, rhob: depth.map(() => 2.3), nphi: depth.map(() => 0.25), rt: Float64Array.from([1.2, 6, 6, 1.2]), cshIn: depth.map(() => 0.5) };
  const cut = { csh: 0.6, phi: 0.05, sw: 0.6 };
  it("is left blank, marked, and counted in the pay table", () => {
    const o = interpret(inp, P({ shaleFrom: "input", sw }));
    expect(o.sw[1]).toBeNaN();
    expect([...o.swLimit]).toEqual([0, 1, 1, 0]);
    const s = paySummary(depth, o, 5000, 5003, cut);
    expect(s.net).toBeCloseTo(3, 9);
    expect(s.unknown).toBeCloseTo(2, 9);
  });
  it("uses Archie on the log resistivity when asked, and changes nothing else", () => {
    const a = interpret(inp, P({ shaleFrom: "input", sw })), b = interpret(inp, P({ shaleFrom: "input", sw, noAnswer: "archie" }));
    const phis = b.phie[1] / 0.5;
    expect(b.sw[1]).toBeCloseTo(Math.sqrt(0.03 / (phis * phis * 6)), 6);
    expect(b.sw[0]).toBe(a.sw[0]);
    expect(paySummary(depth, b, 5000, 5003, cut).unknown).toBe(0);
  });
});

describe("contacts", () => {
  it("one water point and a known density give the same free-water level as two", () => {
    const hc = lineFit([8000, 8100], [3600, 3628]);
    const w = (z: number) => 3650 + 0.45 * (z - 8200);
    const full = contact(hc, lineFit([8200, 8300], [w(8200), w(8300)])).depth;
    expect(contact(hc, assumedLine([8300], [w(8300)], 0.45 / 0.433)).depth).toBeCloseTo(full, 6);
  });
});
