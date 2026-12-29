import { describe, expect, it } from "vitest";
import { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV } from "../petro/compose";
import { rng } from "../petro/logcalc";
import { DEFAULT_TOOLS, type Bed, type EarthModel } from "../model/types";
import { simulateAll } from "../physics/live";
import { applyComposition, simulateNuclear } from "../physics/nuclear";
import { invertPoints, JOINT_LOGS, predict, samplePoint, type JointLog, type JointSetup } from "./joint";
import { invertLayers } from "./layers";
import { solveLM } from "./optim";

const setup = (over: Partial<JointSetup> = {}): JointSetup => ({
  base: DEFAULT_COMP, cls: DEFAULT_CLASSES[0], env: DEFAULT_ENV, logs: ["rhob", "nphi", "rt", "gr"], sigma: {}, grClean: 20, grShale: 120, shale: {}, sxoExp: 0.2,
  bounds: { phi: [0.01, 0.4], csh: [0, 1], sw: [0.03, 1] }, ...over,
});
const obs = (s: JointSetup, a: number, b: number, c: number) => {
  const p = predict(s, a, b, c);
  return { ...p, rt: 10 ** p.rt, rv: 10 ** p.rv } as Record<JointLog, number>;
};

describe("bounded least squares", () => {
  it("solves Rosenbrock and respects bounds", () => {
    const residual = (x: Float64Array) => Float64Array.from([10 * (x[1] - x[0] ** 2), 1 - x[0]]);
    const f = solveLM({ x0: [-1.2, 1], lo: [-5, -5], hi: [5, 5], residual }, 100);
    expect(f.x[0]).toBeCloseTo(1, 4);
    expect(solveLM({ x0: [-1.2, 1], lo: [-5, -5], hi: [0.5, 5], residual }, 100).x[0]).toBeCloseTo(0.5, 6);
  });
});

describe("point-by-point joint inversion", () => {
  const truth = [[0.28, 0.1, 0.2], [0.22, 0.35, 0.5], [0.3, 0.05, 1], [0.15, 0.6, 0.8]];
  it("recovers synthetic rock exactly from noise-free logs", () => {
    for (const st of ["laminated", "dispersed"] as const) {
      const s = setup({ base: { ...DEFAULT_COMP, structure: st }, cls: { ...DEFAULT_CLASSES[0], model: st === "laminated" ? "laminated" : "juhasz" } });
      const T = st === "laminated" ? truth : [[0.28, 0.1, 0.2], [0.3, 0.05, 0.6]];
      const d = T.map((t) => obs(s, t[0], t[1], t[2]));
      const col = (k: JointLog) => Float64Array.from(d, (x) => x[k]);
      const r = invertPoints(s, { rhob: col("rhob"), nphi: col("nphi"), rt: col("rt"), gr: col("gr") }, T.length);
      T.forEach((t, i) => {
        expect(r.csh[i]).toBeCloseTo(t[1], 2);
        expect(r.sw[i]).toBeCloseTo(t[2], 1.5);
        expect(r.misfit[i]).toBeLessThan(0.05);
      });
    }
  });
  it("honours measured shale readings at 100 % shale", () => {
    const s = setup({ shale: { rhob: 2.51, nphi: 0.31 } });
    const p = predict(s, 0.25, 1, 1);
    expect(p.rhob).toBeCloseTo(2.51, 9);
    expect(p.nphi).toBeCloseTo(0.31, 9);
  });
  it("stated uncertainty covers the truth about as often as it claims", () => {
    const s = setup();
    const r = rng(5);
    const N = 150;
    const t = obs(s, 0.25, 0.2, 0.35);
    const sig = (k: JointLog) => JOINT_LOGS.find((l) => l.id === k)!.sigma;
    const noisy = (k: JointLog) => Float64Array.from({ length: N }, () => (k === "rt" ? t.rt * 10 ** (sig(k) * r.normal()) : t[k] + sig(k) * r.normal()));
    const o = invertPoints(s, { rhob: noisy("rhob"), nphi: noisy("nphi"), rt: noisy("rt"), gr: noisy("gr") }, N);
    const inside = o.sw.filter((v, i) => Math.abs(v - 0.35) < 1.28 * o.swSd[i]).length / N; // 80 % band
    expect(inside).toBeGreaterThan(0.68);
    expect(inside).toBeLessThan(0.93);
  });
  it("sampling agrees with the linearized error", () => {
    const s = setup();
    const q = samplePoint(s, obs(s, 0.25, 0.2, 0.35), 4000);
    expect((q.chain.high[2] - q.chain.low[2]) / (2 * 1.28 * q.fit.sd[2])).toBeGreaterThan(0.6);
    expect((q.chain.high[2] - q.chain.low[2]) / (2 * 1.28 * q.fit.sd[2])).toBeLessThan(1.6);
    expect(q.chain.accept).toBeGreaterThan(0.1);
  });
});

describe("layer-by-layer inversion", () => {
  const depths = Float64Array.from({ length: 161 }, (_, i) => 990 + i * 0.5);
  const mk = (rs: number[][]): EarthModel => ({
    beds: rs.map(([rt, rxo, ri], i): Bed => ({ id: `b${i}`, rt, rxo, ri })), boundaries: [1005, 1015, 1021, 1040], borehole: { rm: 1, diameter: 8.5 },
  });
  it("recovers Rt, Rxo and invasion radius from array induction", () => {
    const truth = mk([[2, 2, 0], [30, 6, 25], [3, 3, 0], [15, 4, 30], [2, 2, 0]].map((b) => (b[2] ? b : [b[0], b[1], 12])));
    const tools = DEFAULT_TOOLS.map((t) => ({ ...t, enabled: t.kind === "arrayInduction" }));
    const sim = simulateAll(truth, tools, depths);
    const start = mk([[3, 3, 12], [10, 10, 14], [5, 5, 12], [10, 10, 14], [3, 3, 12]]);
    const r = invertLayers({
      mode: "resistivity", model: start, tools, depths, data: sim.map((c) => ({ id: c.toolId, kind: "res", values: c.values, sigma: 0.02 })),
      first: 0, last: 4, invertRi: true, noInvasion: false, iterations: 40, mcmc: 0,
    });
    expect(r.misfit).toBeLessThan(0.3);
    expect(Math.abs(Math.log10(r.model.beds[1].rt / 30))).toBeLessThan(0.05);
    expect(Math.abs(Math.log10(r.model.beds[3].rt / 15))).toBeLessThan(0.05);
    expect(r.model.beds[1].ri).toBeGreaterThan(19);
    expect(r.model.beds[1].ri).toBeLessThan(31);
  });
  it("recovers composition of a thin bed that no log reads correctly", () => {
    const comp = (phis: number, csh: number, sw: number) => ({ ...DEFAULT_COMP, phis, csh, sw, sxo: sw });
    const base = mk([[1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0]]);
    base.boundaries = [1010, 1013, 1025, 1040];
    const put = (c: ReturnType<typeof comp>[]) => applyComposition({ ...base, beds: base.beds.map((b, i) => ({ ...b, comp: c[i], cls: "ss" })), env: { ...DEFAULT_ENV }, classes: DEFAULT_CLASSES });
    const truth = put([comp(0.25, 0.9, 1), comp(0.28, 0.1, 0.25), comp(0.25, 0.8, 1), comp(0.25, 0.15, 0.4), comp(0.25, 0.9, 1)]);
    const tools = DEFAULT_TOOLS.map((t) => ({ ...t, enabled: t.id === "a90" || t.id === "a30" }));
    const res = simulateAll(truth, tools, depths);
    const nuc = simulateNuclear(truth, ["rhob", "nphi", "gr"], depths);
    const r = invertLayers({
      mode: "composition", model: put([0, 1, 2, 3, 4].map(() => comp(0.2, 0.5, 0.7))), tools, depths,
      data: [...res.map((c) => ({ id: c.toolId, kind: "res" as const, values: c.values, sigma: 0.03 })),
        { id: "rhob", kind: "nuc", values: nuc.rhob!, sigma: 0.02 }, { id: "nphi", kind: "nuc", values: nuc.nphi!, sigma: 0.02 }, { id: "gr", kind: "nuc", values: nuc.gr!, sigma: 5 }],
      first: 0, last: 4, invertRi: false, noInvasion: true, iterations: 40, mcmc: 60,
    });
    expect(r.misfit).toBeLessThan(0.3);
    expect(r.value[1][2]).toBeCloseTo(0.25, 1.3);
    expect(r.value[1][0]).toBeCloseTo(0.28, 1.5);
    expect(r.chain!.low[1][2]).toBeLessThan(r.chain!.high[1][2]);
  });
});

describe("joint inversion with a held shale volume", () => {
  it("recovers porosity and saturation from two logs and reports no saturation in shale", async () => {
    const { invertPoints, predict } = await import("./joint");
    const { DEFAULT_CLASSES, DEFAULT_COMP, DEFAULT_ENV } = await import("../petro/compose");
    const s = {
      base: { ...DEFAULT_COMP, structure: "laminated" as const, phish: 0.1 }, cls: DEFAULT_CLASSES[0], env: DEFAULT_ENV, logs: ["rhob", "rt"] as Array<"rhob" | "rt">, sigma: {},
      grClean: 20, grShale: 120, shale: {}, sxoExp: 1, bounds: { phi: [0.005, 0.42] as [number, number], csh: [0, 1] as [number, number], sw: [0.02, 1] as [number, number] },
    };
    const p = predict(s, 0.26, 0.2, 0.35), q = predict(s, 0.2, 0.99, 1);
    const r = invertPoints(s, { rhob: Float64Array.of(p.rhob, q.rhob), rt: Float64Array.of(10 ** p.rt, 10 ** q.rt) }, 2, undefined, Float64Array.of(0.2, 0.99));
    expect(r.csh[0]).toBeCloseTo(0.2, 2);
    expect(r.phie[0]).toBeCloseTo(0.26 * 0.8, 2);
    expect(r.sw[0]).toBeCloseTo(0.35, 1);
    expect(r.sw[1]).toBe(1);
    expect(r.swSd[1]).toBeNaN();
  });
});
