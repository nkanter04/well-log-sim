// The parts between the engine and the screens: importing, the example well, results and project files.
import { beforeEach, describe, expect, it } from "vitest";
import { useStore, wellFromLas, freshWell } from "./store";
import { applyInterp, inputs, openExample, payTable, tvdOf } from "./interp";
import { attached, surveyFromCurves } from "./attach";
import { readCore, readCurves, readDepths, readTops } from "./imports";
import { deserialize, restore, serialize } from "./project";
import { EXAMPLE_FWL, exampleWell } from "./example";
import { edgesFromCurve } from "./squares";
import { execute } from "../script/run";
import { bedSpan, DEFAULT_TOOLS } from "./types";
import { volumes } from "../petro/compose";
import { tvdAt, tvdSurvey } from "../petro/curveops";

const S = () => useStore.getState();
const cur = (m: string) => S().field!.curves.find((c) => c.mnemonic === m)!;
const closeAll = () => { for (const w of S().allWells()) S().closeWell(w.id); };
beforeEach(closeAll);

const las = (rows: string[], curves: string[]) => `~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n NULL. -999.25 :\n WELL. Test 1 : name\n~C\n${curves.join("\n")}\n~A\n${rows.join("\n")}\n`;

describe("example well", () => {
  it("is recovered by the default interpretation at bed centres", () => {
    openExample();
    const { truth } = exampleWell();
    const phie = cur("PHIE"), csh = cur("CSH"), sw = cur("SW");
    let n = 0;
    truth.beds.forEach((b, i) => {
      const [a, z] = bedSpan(truth, i);
      if (!Number.isFinite(a) || !Number.isFinite(z) || z - a < 9 || b.comp!.csh > 0.9 || b.cls === "ls") return;
      const k = phie.depths.findIndex((d) => d >= (a + z) / 2);
      const med = (v: Float64Array) => Array.from(v.slice(k - 4, k + 5)).sort((x, y) => x - y)[4];
      const t = volumes(b.comp!);
      n++;
      expect(Math.abs(med(csh.values) - t.csh)).toBeLessThan(0.06);
      expect(Math.abs(med(phie.values) - t.phie)).toBeLessThan(0.03);
      expect(Math.abs(med(sw.values) - b.comp!.sw)).toBeLessThan(0.12);
    });
    expect(n).toBeGreaterThan(6);
  });
  it("has pay above the contact, and pressures on both sides of it", () => {
    openExample();
    const pay = payTable(S());
    expect(pay.find((r) => r.zone.name === "Upper")!.pay).toBeGreaterThan(40);
    expect(pay.find((r) => r.zone.name === "Limestone")!.pay).toBe(0);
    for (const p of S().pressures) expect(tvdOf(S().survey, p.depth) < EXAMPLE_FWL).toBe(p.fluid === "hc");
    expect(S().pressures.filter((p) => p.fluid === "water").length).toBeGreaterThan(2);
    const sw = cur("SW");
    const low = sw.depths.findIndex((d) => d >= 8905);
    expect(sw.values[low]).toBeGreaterThan(0.85);
  });
  it("gives beds the makeup of their own zone", () => {
    openExample();
    const i = S().model.boundaries.findIndex((b) => b > 8770);
    expect(S().model.beds[i].comp!.matrix).toEqual({ calcite: 1 });
    expect(S().model.beds.every((b) => b.comp)).toBe(true);
  });
});

describe("LAS import", () => {
  const n = 101;
  const rows = Array.from({ length: n }, (_, i) => {
    const d = 5000 + i * 0.5, plug = i % 10 === 5;
    const x = -999.25;
    return [d, 60 + (i % 7), plug ? 24.5 : x, plug ? 120 : x, plug ? 2.31 : x, 2.3 + 0.001 * i, 2.31, d, 40, i % 20 === 3 ? 2300 + 0.4 * i : x, 2 + 0.01 * i].join(" ");
  });
  const text = las(rows, ["DEPT.F :", "GR.GAPI :", "COREPOR.% :", "COREPERM.MD :", "CORERHOB.G/C3 :", "RHO8.G/C3 :", "RHOZ.G/C3 :", "DEPTH.F :", "SDEV.DEG :", "FPRESS.PSI :", "AT90.OHMM :"]);
  const w = wellFromLas("t.las", readCurves("t.las", text), DEFAULT_TOOLS)!;
  it("drops a repeated depth column and never uses core as a log", () => {
    expect(w.field!.curves.some((c) => /^DEPTH/.test(c.mnemonic))).toBe(false);
    expect(w.interp.roles.rhob).toBe("RHOZ");
    expect(w.interp.roles.rt).toBe("AT90");
  });
  it("takes core and pressure points from sparse curves", () => {
    expect(w.core).toHaveLength(10);
    expect(w.core[0]).toMatchObject({ depth: 5002.5, phi: 0.245, k: 120, sw: null });
    expect(w.pressures).toHaveLength(5);
    expect(w.display["f:COREPOR"].track).toBeNull();
  });
  it("leaves calculated, continuous curves alone", () => {
    const full = w.field!.curves.map((c) => (c.mnemonic === "FPRESS" ? { ...c, values: c.depths.slice() } : c));
    expect(attached(full).pressures).toHaveLength(0);
  });
  it("builds a well path from the deviation curve", () => {
    const dev = w.field!.curves.find((c) => c.mnemonic === "SDEV")!;
    const p = tvdSurvey(surveyFromCurves(dev, undefined, 10));
    expect(tvdAt(p, 5050) - 5000).toBeCloseTo(50 * Math.cos((40 * Math.PI) / 180), 3);
  });
});

describe("tables", () => {
  it("reads core with percent porosity and metres", () => {
    const c = readCore("Depth (m),Porosity,Perm (mD)\n1000,21.5,130\n1001,18,40\n");
    expect(c[0].depth).toBeCloseTo(3280.84, 2);
    expect(c[0].phi).toBeCloseTo(0.215);
    expect(c[1].k).toBe(40);
  });
  it("reads tops with and without a header or bases", () => {
    expect(readTops("Name,Top\nB,5100\nA,5000\n", 5200)).toEqual([{ name: "A", top: 5000, base: 5100 }, { name: "B", top: 5100, base: 5200 }]);
    expect(readTops("Upper,5000,5040\nLower,5060,5090", 5200)[1]).toEqual({ name: "Lower", top: 5060, base: 5090 });
    expect(() => readTops("a,b\nc,d", 1)).toThrow();
  });
  it("reads boundary depths", () => expect(readDepths("5010\n5005.5\n5010\n")).toEqual([5005.5, 5010]));
});

it("a project file restores wells, results, zones and settings", () => {
  openExample();
  S().setParams(null, { grShale: 140 });
  applyInterp();
  const sw = cur("SW").values.slice(), zones = S().zones, beds = S().model.beds.length;
  const text = serialize();
  closeAll();
  expect(S().field).toBeNull();
  restore(deserialize(text));
  expect(Array.from(cur("SW").values)).toEqual(Array.from(sw));
  expect(S().zones).toEqual(zones);
  expect(S().model.beds).toHaveLength(beds);
  expect(S().interp.base.grShale).toBe(140);
  expect(S().core.length).toBeGreaterThan(30);
  expect(tvdOf(S().survey, 8841)).toBeCloseTo(8664.48, 1);
});

it("wells keep their own data when switching", () => {
  openExample();
  const a = S().activeWell;
  S().newWell({ ...freshWell(), name: "Second" });
  expect(S().field).toBeNull();
  S().switchWell(a);
  expect(inputs(S())!.gr!.length).toBe(801);
});

it("boundaries land on the steps of a non-resistivity curve", () => {
  const d = Float64Array.from({ length: 200 }, (_, i) => 100 + i * 0.5);
  const v = d.map((z) => (z < 130 ? 30 : z < 160 ? 120 : 60));
  const e = edgesFromCurve(d, v, false, { minThickness: 2, minContrast: 0.1 });
  expect(e).toHaveLength(2);
  expect(Math.abs(e[0] - 130)).toBeLessThan(1);
  expect(Math.abs(e[1] - 160)).toBeLessThan(1);
});

describe("scripts", () => {
  const inp = { depth: Float64Array.of(1, 2, 3), curves: { GR: Float64Array.of(10, 20, 30) }, params: {}, zones: [] };
  it("add curves without touching the originals", () => {
    const r = execute(`const g = curve("gr"); g[0] = 99; add("double", map(i => 2 * g[i])); print("ok")`, inp);
    expect(r.ok).toBe(true);
    expect(Array.from(r.curves[0].values)).toEqual([198, 40, 60]);
    expect(inp.curves.GR[0]).toBe(10);
  });
  it("report errors", () => expect(execute(`curve("nope")`, inp)).toMatchObject({ ok: false }));
});
