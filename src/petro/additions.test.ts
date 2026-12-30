import { describe, expect, it } from "vitest";
import { applyBalance, badHole, balance, DEFAULT_HOLE, repairCurve } from "./quality";
import { deltaLogR, grFromSpectral, kerogenVolume, litho, mineralComponent, nnls, solveVolumes, thKClass, TH_K, tocPasseyWt, uFromPe, volumeErrors, WATER_FLUID, type Component } from "./lithology";
import { cumulative, flushedZone, hydrocarbonDensity, rmfe, rwFromRwe, rwFromSp, spK } from "./flushed";
import { brittleness, collapsePressure, compactionTrend, eaton, frictionAngle, horizontalStress, impedance, overburden, PSI_FT, shearFromP, ucs, vsMix } from "./mechanics";
import { rng } from "./logcalc";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV, rockProps } from "./compose";
import { brine, hydrocarbon, rwFromSalinity } from "./fluids";
import { gassmann, hill, slowness, wood } from "./elastic";
import { staticSp } from "../physics/nuclear";
import { conductivity, DEFAULT_SW } from "./saturation";

const F = (n: number, f: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => f(i));

describe("log quality", () => {
  const d = F(400, (i) => 1000 + i * 0.5);
  it("flags washouts, density correction and rough hole, and joins short gaps", () => {
    const cali = F(400, (i) => (i >= 100 && i < 120 ? 11 : 8.5));
    const drho = F(400, (i) => (i === 200 || i === 202 ? 0.2 : 0.01));
    const { flag } = badHole(d, { cali, bs: 8.5, drho }, DEFAULT_HOLE);
    expect([flag[110], flag[50], flag[200], flag[201], flag[210]]).toEqual([1, 0, 1, 1, 0]);
    // The step into the washout is itself rough.
    expect(flag[99]).toBe(1);
    expect(badHole(d, {}, DEFAULT_HOLE).flag[5]).toBeNaN();
  });
  it("restores density in bad hole from the other logs, with an honest error", () => {
    const r = rng(5);
    const phi = F(400, (i) => 0.2 + 0.08 * Math.sin(i / 9) + 0.03 * Math.sin(i / 2.3)), sh = F(400, (i) => 0.4 + 0.3 * Math.sin(i / 17));
    const rho = F(400, (i) => 2.65 - 1.65 * phi[i] - 0.1 * sh[i]);
    const dt = F(400, (i) => 55 + 130 * phi[i] + 30 * sh[i] + 0.5 * r.normal()), gr = F(400, (i) => 20 + 100 * sh[i] + 2 * r.normal());
    const flag = F(400, (i) => (i >= 150 && i < 180 ? 1 : 0));
    const o = repairCurve(rho.map((v, i) => (flag[i] ? v - 0.4 : v)), [dt, gr], flag);
    expect(o.replaced).toBe(30);
    for (let i = 150; i < 180; i++) expect(Math.abs(o.values[i] - rho[i])).toBeLessThan(0.04);
    expect(o.values[10]).toBe(rho[10]);
    expect(o.rms).toBeLessThan(0.02);
    // Logs unrelated to the target are reported as no help.
    const junk = repairCurve(rho, [F(400, () => r.normal())], flag);
    expect(junk.rms).toBeGreaterThan(0.9 * junk.spread);
  });
  it("balancing undoes a known gain and offset", () => {
    const ref = F(400, (i) => 70 + 40 * Math.sin(i / 11));
    const own = ref.map((v) => 1.2 * v - 9);
    applyBalance(own, balance(own, ref, "two")).forEach((v, i) => expect(v).toBeCloseTo(ref[i], 6));
    const res = ref.map((v) => 10 ** (v / 60)), scaled = res.map((v) => 1.5 * v);
    applyBalance(scaled, balance(scaled, res, "shift", true), true).forEach((v, i) => expect(v / res[i]).toBeCloseTo(1, 6));
  });
});

describe("mineral volumes", () => {
  const fluid: Component = { id: "fluid", name: "Fluid", color: "", ends: { rhob: 1, nphi: 1, u: 0.398, dt: 189, gr: 0 } };
  it("non-negative least squares: matches the free answer, or stops at zero", () => {
    expect(nnls([[1, 0], [0, 2]], [3, 4]).map((v) => +v.toFixed(9))).toEqual([3, 2]);
    // Unconstrained answer is (2, -1); the best with x2 = 0 is the average of the first column fit.
    const x = nnls([[1, 1], [1, 0]], [1, 2]);
    expect(x[1]).toBe(0);
    expect(x[0]).toBeCloseTo(1.5, 9);
  });
  it("recovers a quartz-calcite-dolomite rock made by the forward model", () => {
    const env = { ...DEFAULT_ENV, salinity: 1, mfSalinity: 1, tempF: 75, psi: 15 };
    const comp = ["quartz", "calcite", "dolomite"].map(mineralComponent);
    const mixes = [[1, 0, 0, 0.25], [0, 1, 0, 0.1], [0, 0, 1, 0.15], [0.5, 0.3, 0.2, 0.12], [0.2, 0.7, 0.1, 0.05]];
    const p = mixes.map(([q, c, d, phi]) => rockProps({ ...DEFAULT_COMP, csh: 0, phis: phi, matrix: { quartz: q, calcite: c, dolomite: d }, sw: 1, sxo: 1 }, DEFAULT_CLASSES[0], env).flushed);
    const w = p[0];
    expect(w.rhob).toBeGreaterThan(2);
    const o = solveVolumes([...comp, fluid], { rhob: Float64Array.from(p, (x) => x.rhob), nphi: Float64Array.from(p, (x) => x.nphi), u: Float64Array.from(p, (x) => uFromPe(x.pef, x.rhob)) }, {}, p.length);
    mixes.forEach(([q, c, d, phi], i) => {
      expect(Math.abs(o.vol.fluid[i] - phi)).toBeLessThan(0.012);
      expect(Math.abs(o.vol.quartz[i] - q * (1 - phi))).toBeLessThan(0.07);
      expect(Math.abs(o.vol.calcite[i] - c * (1 - phi))).toBeLessThan(0.07);
      expect(Math.abs(o.vol.dolomite[i] - d * (1 - phi))).toBeLessThan(0.07);
      expect(o.misfit[i]).toBeLessThan(0.2);
      expect(Object.values(o.vol).reduce((s, v) => s + v[i], 0)).toBeCloseTo(1, 9);
    });
    expect(o.rhoma[1]).toBeCloseTo(2.71, 2);
  });
  it("refuses too few logs and shows when components look alike", () => {
    const c = [...["quartz", "calcite", "dolomite"].map(mineralComponent), fluid];
    expect(() => solveVolumes(c, { rhob: F(1, () => 2.4) }, {}, 1)).toThrow(/at least 3 logs/);
    expect(Math.max(...volumeErrors(c, ["rhob", "nphi", "dt"], {}))).toBeGreaterThan(Math.max(...volumeErrors(c, ["rhob", "nphi", "u"], {})));
  });
  it("M and N do not depend on porosity, and match chart values for calcite", () => {
    for (const phi of [0, 0.1, 0.3]) {
      const rho = 2.71 - 1.71 * phi;
      expect(litho.m(47.5 + 141.5 * phi, rho, WATER_FLUID)).toBeCloseTo(0.827, 3);
      expect(litho.n(phi, rho, WATER_FLUID)).toBeCloseTo(0.585, 3);
      expect(litho.rhomaa(rho, phi, WATER_FLUID)).toBeCloseTo(2.71, 9);
    }
  });
});

describe("spectral gamma ray and organic carbon", () => {
  it("adds up to API and sorts clay types by Th/K", () => {
    expect(grFromSpectral(12, 3, 2)).toBeCloseTo(104.07, 2);
    expect(TH_K[thKClass(12, 4)].name).toBe("Illite");
    expect(TH_K[thKClass(15, 1)].name).toMatch(/Kaolinite/);
    expect(thKClass(5, 0)).toBe(-1);
  });
  it("Passey: one decade of separation at LOM 10 is 4.06 %", () => {
    expect(tocPasseyWt(deltaLogR(20, 90, 2, 90, "dt"), 10)).toBeCloseTo(4.064, 2);
    expect(deltaLogR(2, 140, 2, 90, "dt")).toBeCloseTo(1, 9);
    expect(deltaLogR(2, 2.3, 2, 2.7, "rhob")).toBeCloseTo(1, 9);
    expect(kerogenVolume(4, 2.4)).toBeCloseTo(0.0923, 3);
  });
});

describe("water resistivity from SP", () => {
  it("K at 200 °F and no deflection for equal waters", () => {
    expect(spK(200)).toBeCloseTo(87.6, 9);
    expect(rwFromSp(0, 0.5, 150, false)).toBe(0.5);
  });
  it("undoes the simulated SP", () => {
    const rmf = rwFromSalinity(12000, 185), rw = rwFromSalinity(90000, 185);
    expect(rwFromSp(staticSp(rmf, rw, 185), rmf, 185, false)).toBeCloseTo(rw, 9);
  });
  it("activity step: chart-type case, Rmf 0.7 at 100 °F and Rwe 0.03 at 75 °F", () => {
    expect(rmfe(0.7, 100)).toBeCloseTo(0.595, 6);
    expect(rwFromRwe(0.03, 75)).toBeCloseTo((77 * 0.03 + 5) / (146 - 337 * 0.03), 9);
  });
  it("activity step runs backwards and has no real jump, from salt to fresh water", () => {
    for (const rmf of [0.05, 0.08, 0.099, 0.11, 0.3, 0.7, 3]) for (const t of [75, 180]) {
      const r = rmf * (81.77 / (t + 6.77));
      expect(rwFromSp(0, r, t) / r).toBeGreaterThan(0.97);
      expect(rwFromSp(0, r, t) / r).toBeLessThan(1.03);
    }
    expect(rwFromRwe(0.0851, 75) / rwFromRwe(0.0849, 75)).toBeLessThan(1.03);
    expect(rwFromRwe(0.0851, 75)).toBeGreaterThan(rwFromRwe(0.0849, 75));
  });
});

describe("flushed zone", () => {
  it("recovers saturations and movable hydrocarbon for a shaly model", () => {
    const p = { ...DEFAULT_SW, rw: 0.03 }, rmf = 0.2, rock = { phie: 0.24, csh: 0.15 };
    const one = (v: number) => Float64Array.of(v);
    const o = flushedZone({ phie: one(rock.phie), csh: one(rock.csh), sw: one(0.25), rt: one(1 / conductivity("laminated", rock, 0.25, p)), rxo: one(1 / conductivity("laminated", rock, 0.7, { ...p, rw: rmf })) }, "laminated", p, rmf);
    expect(o.sxo[0]).toBeCloseTo(0.7, 4);
    expect(o.movable[0]).toBeCloseTo(0.24 * 0.45, 4);
    expect(o.residual[0]).toBeCloseTo(0.24 * 0.3, 4);
    expect(o.mhi[0]).toBeCloseTo(0.25 / 0.7, 4);
  });
  it("ratio method equals Archie when Sxo = Sw^0.2", () => {
    const p = { ...DEFAULT_SW, rw: 0.03 }, rmf = 0.3, r = { phie: 0.2, csh: 0 }, sw = 0.3, one = (v: number) => Float64Array.of(v);
    const o = flushedZone({ phie: one(0.2), csh: one(0), sw: one(sw), rt: one(1 / conductivity("archie", r, sw, p)), rxo: one(1 / conductivity("archie", r, sw ** 0.2, { ...p, rw: rmf })) }, "archie", p, rmf);
    expect(o.swRatio[0]).toBeCloseTo(sw, 6);
  });
  it("finds hydrocarbon density from logs made by the forward model", () => {
    for (const hcRho of [0.2, 0.55, 0.75]) {
      const env = { ...DEFAULT_ENV, hcRho };
      const x = rockProps({ ...DEFAULT_COMP, csh: 0, phis: 0.28, sw: 0.2, sxo: 0.6 }, DEFAULT_CLASSES[0], env).flushed;
      const rhomf = brine(env.mfSalinity, env.tempF, env.psi).rho;
      const o = hydrocarbonDensity(x.rhob, x.nphi, 0, 0.6, { matrix: "sandstone", rhoma: 2.65, rhomf, mfPpm: env.mfSalinity, rhobSh: 2.5, nphiSh: 0.3 });
      expect(Math.abs(o.rhoh - hcRho)).toBeLessThan(0.08);
      expect(Math.abs(o.phi - 0.28)).toBeLessThan(0.015);
    }
    expect(hydrocarbonDensity(2.2, 0.25, 0, 0.99, { matrix: "sandstone", rhoma: 2.65, rhomf: 1, mfPpm: 1e4, rhobSh: 2.5, nphiSh: 0.3 }).rhoh).toBeNaN();
  });
  it("running totals start at the base and match the plain sum", () => {
    const z = F(101, (i) => i), o = cumulative(z, F(101, () => 0.2), (i) => i > 50);
    expect(o[0]).toBeCloseTo(0.2 * 49.5, 9);
    expect(o[50]).toBe(o[0]);
    expect(o[100]).toBeCloseTo(0.1, 9);
  });
});

describe("rock mechanics", () => {
  it("impedance and λρ-μρ identities", () => {
    const r = impedance(304.8 / 3, 304.8 / 1.5, 2.4);
    expect(r.ai).toBeCloseTo(7.2, 9);
    expect(r.vpvs).toBeCloseTo(2, 9);
    expect(r.lr).toBeCloseTo(7.2 ** 2 - 2 * 3.6 ** 2, 9);
  });
  it("shear estimate: brine sandstone, then the same rock holding gas", () => {
    const br = brine(80000, 180, 4000), g = hydrocarbon(0.2, 180, 4000), ks = hill({ quartz: 1 }).k, phi = 0.25;
    const vp = 3.3, vs = vsMix(vp, { sandstone: 1 });
    expect(vs).toBeCloseTo(0.80416 * 3.3 - 0.85588, 9);
    // Build the gas-filled rock from the brine-filled one by Gassmann, independently of the estimate.
    const rhoB = (1 - phi) * 2.65 + phi * br.rho, G = rhoB * vs * vs, kSat = rhoB * vp * vp - (4 / 3) * G;
    let lo = 0.1, hi = ks;
    for (let i = 0; i < 60; i++) { const m = 0.5 * (lo + hi); if (gassmann(m, ks, br.k, phi) < kSat) lo = m; else hi = m; }
    const sw = 0.3, rho = (1 - phi) * 2.65 + phi * (sw * br.rho + (1 - sw) * g.rho);
    const dtc = slowness(gassmann(lo, ks, wood(br, sw, g), phi) + (4 / 3) * G, rho);
    expect(shearFromP({ dtc, rho, phi, sw, ks, mix: { sandstone: 1 }, brine: br, hc: g })).toBeCloseTo(slowness(G, rho), 0);
  });
  it("overburden of a uniform column, on land and offshore", () => {
    const z = F(200, (i) => 5000 + i), rho = F(200, (i) => (i === 50 ? NaN : 2.3));
    expect(overburden(z, rho, { rho: 2.3, waterDepth: 0, airGap: 0 })[199]).toBeCloseTo(PSI_FT * 2.3 * 5199, 3);
    expect(overburden(z, rho, { rho: 2.3, waterDepth: 1000, airGap: 80 })[0]).toBeCloseTo(PSI_FT * (1030 + 2.3 * 3920), 3);
  });
  it("Eaton: normal shale is hydrostatic, slow shale is overpressured", () => {
    const z = Array.from({ length: 50 }, (_, i) => 3000 + 100 * i), t = compactionTrend(z, z.map((d) => 10 ** (2.25 - 3e-5 * d)));
    expect(t.b).toBeCloseTo(-3e-5, 9);
    expect(eaton(10000, 4650, 1, 3)).toBe(4650);
    expect(eaton(10000, 4650, 0.8, 3)).toBeCloseTo(10000 - 5350 * 0.512, 6);
  });
  it("stress: fluid-like rock carries the overburden, and collapse balances the wall", () => {
    expect(horizontalStress(9000, 4000, 0.5).min).toBeCloseTo(9000, 9);
    expect(horizontalStress(9000, 4000, 0.25).min).toBeCloseTo(4000 + 5000 / 3, 6);
    const co = 3000, ang = 30, pw = collapsePressure(6500, 7000, 4500, co, ang);
    // Hoop stress at the wall equals the Mohr-Coulomb limit for the radial stress (q = 3).
    expect(3 * 7000 - 6500 - pw - 4500).toBeCloseTo(co + 3 * (pw - 4500), 6);
  });
  it("strength and brittleness sit in published ranges", () => {
    expect(ucs(80, "sandstone") / 145.04).toBeCloseTo(67.4, 0);
    expect(ucs(100, "shale") / 145.04).toBeCloseTo(20.2, 0);
    expect(frictionAngle(80, 0.2, "sandstone")).toBeCloseTo(36.8, 6);
    expect(brittleness(8 * 6.894757, 0.15)).toBeCloseTo(1, 3);
    expect(brittleness(6.894757, 0.4)).toBeCloseTo(0, 3);
  });
});
