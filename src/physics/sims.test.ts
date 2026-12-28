import { describe, expect, it } from "vitest";
import { laterolog2d } from "./laterolog2d";
import { applyComposition, simulateNuclear, staticSp } from "./nuclear";
import { echoTrain, invertEchoes, nmrLogs, T2_AXIS, t2Distribution } from "./nmr";
import { DEFAULT_KR, simulateInvasion } from "./invasion";
import { contact, e1, gradientDensity, horner, lineFit, pressure, sphericalBuildup } from "../petro/welltest";
import { DEFAULT_COMP } from "../petro/compose";
import type { Bed, EarthModel } from "../model/types";

const bed = (rt: number, rxo = rt, ri = 0, x: Partial<Bed> = {}): Bed => ({ id: `${rt}-${ri}`, rt, rxo, ri, ...x });
const model = (beds: Bed[], boundaries: number[], rm = 0.1, diameter = 8): EarthModel => ({ beds, boundaries, borehole: { rm, diameter } });

describe("2D laterolog", () => {
  const one = (m: EarthModel, z = 0) => {
    const r = laterolog2d(m, [z]);
    return { deep: r.deep[0], shallow: r.shallow[0] };
  };
  it("reads a uniform medium", () => {
    const r = one(model([bed(7)], [], 7));
    expect(r.deep).toBeCloseTo(7, 6);
    expect(r.shallow).toBeCloseTo(7, 6);
  });
  it("stays within 25 % of Rt in salty mud over a wide range", () => {
    for (const rt of [5, 50, 500]) expect(Math.abs(one(model([bed(rt)], [], 0.1)).deep / rt - 1)).toBeLessThan(0.25);
  });
  it("deep and shallow separate the right way under invasion", () => {
    const r = one(model([bed(50, 5, 20)], []));
    expect(r.deep).toBeGreaterThan(r.shallow);
    expect(r.shallow).toBeGreaterThan(4);
    expect(r.deep).toBeLessThan(55);
  });
  it("responds symmetrically to a symmetric bed", () => {
    const m = model([bed(2), bed(50), bed(2)], [-5, 5]);
    expect(one(m, 3).deep).toBeCloseTo(one(m, -3).deep, 6);
  });
});

describe("nuclear and SP logs", () => {
  const comp = { ...DEFAULT_COMP, csh: 0, phis: 0.2 };
  const sh = { ...DEFAULT_COMP, csh: 1 };
  const m = applyComposition(model([bed(1, 1, 0, { comp: sh }), bed(1, 1, 0, { comp }), bed(1, 1, 0, { comp: sh })], [100, 120]));
  const s = simulateNuclear(m, ["gr", "rhob", "nphi", "pef", "dtc", "sp"], [80, 100, 110]);
  it("thick beds read their own values and boundaries the midpoint", () => {
    expect(s.gr![2]).toBeCloseTo(5, 1);
    expect(s.gr![0]).toBeGreaterThan(100);
    expect(s.gr![1]).toBeCloseTo((s.gr![0] + s.gr![2]) / 2, 3);
    expect(s.pef![2]).toBeGreaterThan(1.6);
    expect(s.pef![2]).toBeLessThan(1.95);
  });
  it("composition sets resistivity", () => expect(m.beds[1].rt).toBeGreaterThan(0.5));
  it("SSP is negative when formation water is saltier than filtrate", () => {
    expect(staticSp(1, 0.1, 75)).toBeCloseTo(-71, 0);
    expect(s.sp![2]).toBeLessThan(-30);
  });
});

describe("NMR", () => {
  const d = t2Distribution({ clayWater: 0.02, bvi: 0.05, ffiWater: 0.13, hc: 0, hcRho: 0.8, t2Large: 200, tempF: 180 });
  it("bins add up and split at the cutoffs", () => {
    const l = nmrLogs(d);
    expect(l.phi).toBeCloseTo(0.2, 9);
    expect(l.bvi).toBeCloseTo(0.05, 2);
    expect(l.ffi).toBeCloseTo(0.13, 1.5);
  });
  it("inversion recovers porosity and mean T2 from noisy echoes", () => {
    const x = invertEchoes(echoTrain(d, 0.6, 1500, 0.002));
    const a = nmrLogs(d), b = nmrLogs(x);
    expect(Math.abs(b.phi - a.phi)).toBeLessThan(0.02);
    expect(Math.abs(Math.log(b.t2lm / a.t2lm))).toBeLessThan(0.35);
    expect(Math.min(...x)).toBeGreaterThanOrEqual(0);
    expect(T2_AXIS[T2_AXIS.length - 1]).toBeCloseTo(3000, 6);
  });
});

describe("invasion", () => {
  const q = { rbIn: 4.25, phi: 0.25, k: 200, swInit: 0.2, rateFt3PerDayFt: 0.15, days: 2, muW: 0.5, muH: 1, kr: DEFAULT_KR, obm: false, salF: 100000, salMf: 5000 };
  it("conserves injected water", () => {
    const p = simulateInvasion(q);
    let v = 0;
    const n = p.r.length;
    const g = p.r[1] / p.r[0];
    for (let i = 0; i < n; i++) v += (p.sw[i] - 0.2) * q.phi * Math.PI * ((p.r[i] * Math.sqrt(g)) ** 2 - (p.r[i] / Math.sqrt(g)) ** 2) / 144;
    expect(v / 0.3).toBeCloseTo(1, 2);
    expect(p.sw[0]).toBeGreaterThan(0.6);
    expect(p.sw[n - 1]).toBeCloseTo(0.2, 3);
    expect(p.sal[0]).toBeLessThan(20000);
  });
  it("in an aquifer the salt front matches piston displacement", () => {
    const p = simulateInvasion({ ...q, swInit: 1 });
    const r = Math.sqrt((4.25 / 12) ** 2 + 0.3 / (Math.PI * 0.25)) * 12;
    expect(p.rPiston / r).toBeCloseTo(1, 1);
  });
  it("lower porosity invades deeper", () => expect(simulateInvasion({ ...q, phi: 0.1 }).rPiston).toBeGreaterThan(simulateInvasion(q).rPiston));
});

describe("formation testing", () => {
  const r = { k: 50, kv: 50, phi: 0.2, mu: 0.8, ct: 1e-5, h: 20, rw: 0.35, skin: 0, pi: 4000 };
  it("exponential integral", () => {
    expect(e1(0.1)).toBeCloseTo(1.8229239585, 8);
    expect(e1(2)).toBeCloseTo(0.0489005107, 8);
  });
  const steps = [{ t: 0, q: 100 }, { t: 5, q: 0 }];
  const dt = [0.5, 1, 2, 4, 8, 16];
  it("Horner recovers permeability and initial pressure", () => {
    const h = horner(5, dt, dt.map((d) => pressure(5 + d, steps, r, "radial")), 100, r);
    expect(h.k / 50).toBeCloseTo(1, 2);
    expect(h.pStar).toBeCloseTo(4000, 0);
  });
  it("spherical buildup recovers permeability", () => {
    const s = [{ t: 0, q: 1 }, { t: 0.05, q: 0 }];
    const d2 = [0.02, 0.05, 0.1, 0.2];
    const h = sphericalBuildup(0.05, d2, d2.map((d) => pressure(0.05 + d, s, r, "spherical")), 1, r);
    expect(h.k / 50).toBeCloseTo(1, 1);
    expect(h.pStar).toBeCloseTo(4000, 0);
  });
  it("gradients give density and contact", () => {
    const z = [8000, 8050, 8100];
    const oil = lineFit(z, z.map((x) => 3500 + 0.3 * (x - 8000)));
    const wat = lineFit([8300, 8400], [3500 + 0.3 * 200 + 0.45 * 100, 3500 + 0.3 * 200 + 0.45 * 200]);
    expect(gradientDensity(oil.slope)).toBeCloseTo(0.693, 3);
    expect(contact(oil, wat).depth).toBeCloseTo(8200, 4);
  });
});
