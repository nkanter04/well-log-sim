// The added calculations run on the synthetic well, against what went into it.
import { beforeAll, describe, expect, it } from "vitest";
import { useStore } from "./store";
import { openExample } from "./interp";
import { assignRole, components, DEFAULT_STRESS, estimateShear, filtrate, inInterval, medianNear, quartiles, runFlushed, runStress, volumeLogs, workspace } from "./additions";
import { exampleWell } from "./example";
import { bedSpan } from "./types";
import { badHole, DEFAULT_HOLE, repairCurve } from "../petro/quality";
import { solveVolumes } from "../petro/lithology";
import { rwFromSp } from "../petro/flushed";
import { rwFromSalinity } from "../petro/fluids";

const S = () => useStore.getState();
beforeAll(openExample);
/** Middle depths of beds thick enough to read, with their makeup. */
const thick = () => { const { truth } = exampleWell(); return truth.beds.flatMap((b, i) => { const [a, z] = bedSpan(truth, i); return Number.isFinite(a) && Number.isFinite(z) && z - a >= 9 ? [{ b, mid: (a + z) / 2 }] : []; }); };

describe("added calculations on the example well", () => {
  it("finds the extra input curves", () => expect(S().interp.roles).toMatchObject({ sp: "SP", bs: "BS", drho: "DRHO", rxo: "RXO", cali: "CALI", th: "THOR", u: "URAN", k: "POTA" }));
  it("flags the washout only, and restores its density", () => {
    const w = workspace(S())!;
    const { flag } = badHole(w.g, { cali: w.inp.cali, bs: w.inp.bs, drho: w.inp.drho }, DEFAULT_HOLE);
    w.g.forEach((d, i) => { if (flag[i] === 1) expect(d > 8950 && d < 8962).toBe(true); });
    expect(flag[w.g.findIndex((d) => d >= 8956)]).toBe(1);
    const r = repairCurve(w.inp.rhob!, [w.inp.gr!, w.inp.nphi!, w.inp.dt!], flag);
    const shale = medianNear(w.g, w.inp.rhob, 8940), before = medianNear(w.g, w.inp.rhob, 8956, 1), after = medianNear(w.g, r.values, 8956, 1);
    expect(shale - before).toBeGreaterThan(0.3);
    expect(Math.abs(after - shale)).toBeLessThan(0.03);
  });
  it("solves the limestone as calcite and the clean sandstones as quartz", () => {
    const s = S(), w = workspace(s)!, L = volumeLogs(s);
    const r = solveVolumes(components(s, ["quartz", "calcite"], true), { rhob: L.rhob, nphi: L.nphi, u: L.u, gr: L.gr }, {}, w.g.length);
    let n = 0;
    for (const { b, mid } of thick()) {
      const at = (id: string) => medianNear(w.g, r.vol[id], mid, 1.5), c = b.comp!;
      if (b.cls === "ls") { expect(at("calcite")).toBeGreaterThan(0.8); expect(at("quartz")).toBeLessThan(0.1); n++; }
      else if (c.csh < 0.2 && c.sw > 0.9) { expect(at("quartz")).toBeGreaterThan(0.55); expect(at("calcite")).toBeLessThan(0.12); expect(Math.abs(at("fluid") - c.phis * (1 - c.csh))).toBeLessThan(0.05); n++; }
      else if (c.csh > 0.95) { expect(at("shale")).toBeGreaterThan(0.85); n++; }
    }
    expect(n).toBeGreaterThan(5);
  });
  it("reads Rw from SP in the thick water sandstone", () => {
    const w = workspace(S())!, T = S().interp.base.rwTempF, { rmf, from } = filtrate(S(), T);
    expect(from).toMatch(/salinity/);
    const wet = thick().filter((x) => x.b.comp!.sw > 0.95 && x.b.comp!.csh < 0.15).pop()!;
    // Simulated SP uses resistivity directly and shrinks with the 12 % shale in this bed.
    const ssp = (medianNear(w.g, w.inp.sp, wet.mid) - medianNear(w.g, w.inp.sp, 8940)) / (1 - wet.b.comp!.csh);
    expect(rwFromSp(ssp, rmf, T, false) / rwFromSalinity(90000, T)).toBeCloseTo(1, 1);
  });
  it("flushed zone: right saturation, movable oil above the contact only, sensible oil density", () => {
    const { rmf } = filtrate(S(), S().interp.base.rwTempF);
    const r = runFlushed(S(), rmf)!;
    let n = 0;
    for (const { b, mid } of thick()) {
      const c = b.comp!;
      if (c.csh > 0.2 || b.cls === "ls") continue;
      expect(Math.abs(medianNear(r.depth, r.sxo, mid) - c.sxo)).toBeLessThan(0.1);
      const mov = medianNear(r.depth, r.movable, mid);
      if (c.sw < 0.5) expect(mov).toBeGreaterThan(0.06);
      if (c.sw > 0.95) expect(mov).toBeLessThan(0.04);
      n++;
    }
    expect(n).toBeGreaterThan(4);
    const zone = S().zones.find((z) => z.name === "Upper")!, inside = inInterval(S(), zone.id);
    const q = quartiles(r.rhoh.filter((_, i) => inside(r.depth[i])));
    expect(q.n).toBeGreaterThan(20);
    expect(Math.abs(q.mid - 0.72)).toBeLessThan(0.15);
  });
  it("shear estimate runs everywhere and reports its own error", () => {
    const r = estimateShear(S())!;
    expect(r.check!.n).toBeGreaterThan(500);
    expect(r.check!.rms).toBeLessThan(40);
  });
  it("stresses keep their order, and missing shear gives nothing", () => {
    const o = runStress(S(), DEFAULT_STRESS)!;
    let n = 0;
    o.sv.forEach((sv, i) => { if (Number.isFinite(o.sMin[i])) { n++; expect(o.sMin[i]).toBeLessThan(sv); expect(o.sMin[i]).toBeGreaterThan(o.pp[i]); } });
    expect(n).toBeGreaterThan(500);
    const dts = S().interp.roles.dts!;
    assignRole("dts", "");
    expect(runStress(S(), DEFAULT_STRESS)).toBeNull();
    assignRole("dts", dts);
  });
});
