import { describe, expect, it } from "vitest";
import { mineralNuclear, logDensity, neutronFromPhi, phiFromNeutron, MINERALS } from "./materials";
import { arps, brine, gas, rwFromSalinity, salinityFromRw } from "./fluids";
import { conductivity, conductivityV, DEFAULT_SW, laminatedFromRhRv, solveSw, SW_MODELS } from "./saturation";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV, rockProps, volumes } from "./compose";
import { DEFAULT_INTERPRET, interpret, kTimur, monteCarlo, paySummary, DEFAULT_UNC, vshFromIndex } from "./logcalc";
import { gassmann, gassmannDry } from "./elastic";

describe("minerals", () => {
  it("published photoelectric factors and log densities", () => {
    // Pe: quartz 1.81, calcite 5.08, dolomite 3.14, pyrite 17.0, halite 4.65, anhydrite 5.05
    const pe: Record<string, number> = { quartz: 1.81, calcite: 5.08, dolomite: 3.14, pyrite: 16.97, halite: 4.65, anhydrite: 5.05, orthoclase: 2.86 };
    for (const [k, v] of Object.entries(pe)) expect(Math.abs(mineralNuclear(k).pe - v) / v).toBeLessThan(0.03);
    expect(logDensity(mineralNuclear("quartz").rhoe)).toBeCloseTo(2.65, 2);
    expect(logDensity(mineralNuclear("calcite").rhoe)).toBeCloseTo(2.71, 2);
    expect(logDensity(mineralNuclear("halite").rhoe)).toBeCloseTo(2.03, 1);
  });
  it("neutron matrix conversion is reversible and shifts the right way", () => {
    for (const m of ["sandstone", "dolomite"] as const) for (const p of [0, 0.03, 0.12, 0.27, 0.38, 0.6]) expect(phiFromNeutron(neutronFromPhi(p, m), m)).toBeCloseTo(p, 9);
    expect(phiFromNeutron(0.2, "sandstone")).toBeGreaterThan(0.2);
    expect(phiFromNeutron(0.2, "dolomite")).toBeLessThan(0.2);
  });
  it("mineral table is self-consistent", () => MINERALS.forEach((m) => expect(mineralNuclear(m.id).rhoe / m.rho).toBeGreaterThan(0.94)));
});

describe("fluids", () => {
  it("brine resistivity: 100,000 ppm at 75 °F is about 0.07 Ω·m", () => {
    expect(rwFromSalinity(1e5, 75)).toBeCloseTo(0.0734, 3);
    expect(salinityFromRw(rwFromSalinity(35000, 200), 200)).toBeCloseTo(35000, 0);
    expect(arps(1, 75, 157)).toBeCloseTo(81.77 / 163.77, 6);
  });
  it("Batzle-Wang: fresh water near surface and gas at reservoir conditions", () => {
    const w = brine(0, 77, 14.7);
    expect(w.rho).toBeCloseTo(0.997, 2);
    expect(Math.sqrt(w.k / w.rho)).toBeCloseTo(1.497, 2);
    const g = gas(0.65, 180, 4000);
    expect(g.rho).toBeGreaterThan(0.15);
    expect(g.rho).toBeLessThan(0.25);
    expect(g.k).toBeGreaterThan(0.03);
    expect(g.k).toBeLessThan(0.12);
  });
});

describe("saturation models", () => {
  const p = { ...DEFAULT_SW, rw: 0.05 };
  it("textbook Archie: φ 0.2, Rw 0.05, Rt 20 gives Sw 0.25", () => expect(solveSw("archie", { phie: 0.2, csh: 0 }, 20, p)).toBeCloseTo(0.25, 6));
  it("every model reduces to Archie without shale", () => {
    for (const m of SW_MODELS) expect(solveSw(m.id, { phie: 0.2, csh: 0 }, 20, p)).toBeCloseTo(0.25, 5);
  });
  it("every model inverts its own conductivity, and shale lowers resistivity", () => {
    for (const m of SW_MODELS) for (const csh of [0.05, 0.2, 0.4]) for (const sw of [0.15, 0.5, 1]) {
      const r = { phie: 0.15, csh };
      expect(solveSw(m.id, r, 1 / conductivity(m.id, r, sw, p), p)).toBeCloseTo(sw, 5);
      if (m.id !== "archie") expect(conductivity(m.id, r, sw, p)).toBeGreaterThan(conductivity("archie", { phie: 0.15, csh: 0 }, sw, p));
    }
  });
  it("matches the class formula Rs = (1-Csh) Rt Rsh / (Rsh - Csh Rt)", () => {
    const csh = 0.3, rt = 4, rsh = 1.8, phis = 0.25;
    const rs = ((1 - csh) * rt * rsh) / (rsh - csh * rt);
    const sw = Math.sqrt(0.05 / (rs * phis * phis));
    expect(solveSw("laminated", { phie: phis * (1 - csh), csh }, rt, { ...p, rsh })).toBeCloseTo(sw, 6);
  });
  it("reports no solution where Rsh ≤ Csh·Rt", () => expect(solveSw("laminated", { phie: 0.1, csh: 0.6 }, 5, { ...p, rsh: 2 })).toBeNaN());
  it("Rh and Rv give back sandstone resistivity and shale volume", () => {
    const r = { phie: 0.25 * 0.6, csh: 0.4 };
    const rh = 1 / conductivity("laminated", r, 0.2, p), rv = 1 / conductivityV("laminated", r, 0.2, p);
    const g = laminatedFromRhRv(rh, rv, p.rsh);
    expect(g.csh).toBeCloseTo(0.4, 6);
    expect(g.rss).toBeCloseTo(0.05 / 0.0625 / 0.04, 5);
  });
});

describe("composition", () => {
  const clean = { ...DEFAULT_COMP, csh: 0, phis: 0.2, sw: 1, sxo: 1 };
  const env = { ...DEFAULT_ENV, salinity: 0, mfSalinity: 0, tempF: 75, psi: 15 };
  it("clean water sandstone plots on the sandstone line", () => {
    const z = rockProps(clean, DEFAULT_CLASSES[0], env).virgin;
    expect(z.rhob).toBeCloseTo(2.65 * 0.8 + 0.2, 2);
    expect(phiFromNeutron(z.nphi, "sandstone")).toBeCloseTo(0.2, 2);
  });
  it("gas makes density and neutron cross over and slows P but not S", () => {
    const w = rockProps(clean, DEFAULT_CLASSES[0], env).virgin;
    const g = rockProps({ ...clean, sw: 0.2 }, DEFAULT_CLASSES[0], { ...env, hcRho: 0.15 }).virgin;
    expect(g.rhob).toBeLessThan(w.rhob - 0.1);
    expect(g.nphi).toBeLessThan(w.nphi - 0.05);
    expect(g.dtc).toBeGreaterThan(w.dtc);
    expect(g.dts).toBeLessThan(w.dts);
  });
  it("quartz sandstone velocity is realistic at 20 % porosity", () => {
    const z = rockProps(clean, DEFAULT_CLASSES[0], env).virgin;
    expect(z.dtc).toBeGreaterThan(65);
    expect(z.dtc).toBeLessThan(85);
  });
  it("volumes follow Thomas-Stieber geometry", () => {
    const v = (structure: "laminated" | "dispersed" | "structural", csh: number) => volumes({ structure, phis: 0.3, csh, phish: 0.1 }).phit;
    expect(v("laminated", 0.5)).toBeCloseTo(0.2);
    expect(v("dispersed", 0.3)).toBeCloseTo(0.03);
    expect(v("structural", 0.2)).toBeCloseTo(0.32);
  });
});

describe("interpretation workflow", () => {
  it("Gassmann round trip", () => expect(gassmannDry(gassmann(15, 37, 2.5, 0.2), 37, 2.5, 0.2)).toBeCloseTo(15, 9));
  it("shale index transforms run from 0 to 1 and stay below linear", () => {
    for (const m of ["larionovTertiary", "larionovOlder", "clavier", "stieber"] as const) {
      expect(vshFromIndex(0, m)).toBeCloseTo(0, 2);
      expect(vshFromIndex(1, m)).toBeCloseTo(1, 1);
      expect(vshFromIndex(0.5, m)).toBeLessThan(0.5);
    }
  });
  it("Timur: 20 % porosity at 25 % Swi is about 115 mD", () => expect(kTimur(0.2, 0.25)).toBeCloseTo(115, 0));
  it("recovers a synthetic laminated oil sandstone and its pore thickness", () => {
    const n = 101;
    const depth = Float64Array.from({ length: n }, (_, i) => 5000 + i * 0.5);
    const fill = (v: number) => new Float64Array(n).fill(v);
    const csh = 0.2, phis = 0.28, sw = 0.25, phish = 0.1;
    const p = { ...DEFAULT_INTERPRET, porosity: "density" as const, rhow: 1, rhobSh: 2.5, sw: { ...DEFAULT_SW, phish } };
    const phie = phis * (1 - csh);
    const rhob = csh * 2.5 + (1 - csh) * (2.65 * (1 - phis) + phis);
    const rt = 1 / conductivity("laminated", { phie, csh }, sw, p.sw);
    const inp = { depth, gr: fill(20 + 0.2 * 100), rhob: fill(rhob), nphi: fill(0.2), rt: fill(rt) };
    const o = interpret(inp, p);
    expect(o.phie[50]).toBeCloseTo(phie, 6);
    expect(o.sw[50]).toBeCloseTo(sw, 5);
    const s = paySummary(depth, o, 5010, 5030, { csh: 0.5, phi: 0.08, sw: 0.6 });
    expect(s.gross).toBeCloseTo(20, 9);
    expect(s.hpt).toBeCloseTo(20 * phie * (1 - sw), 6); // feet, not metres: no 3.28 factor
    const mc = monteCarlo(inp, p, DEFAULT_UNC, { top: 5010, base: 5030 }, { csh: 0.5, phi: 0.08, sw: 0.6 }, 200);
    expect(mc.hpt.low).toBeLessThan(s.hpt);
    expect(mc.hpt.high).toBeGreaterThan(s.hpt);
  });
});
