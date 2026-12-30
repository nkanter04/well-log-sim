// Importing awkward files, undo, and what the user is told.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ascending, curveVisible, trackVisible, useStore, viewNow, wellFromLas } from "./store";
import { applyInterp, inputGaps, inputs, interpretNow, openExample, saturationGaps, startLiveInterp } from "./interp";
import { readCurves } from "./imports";
import { DEFAULT_TOOLS } from "./types";
import { classify, neutronMatrix, styleFor } from "../las/catalog";
import { forgetNames } from "../las/alias";
import { firstAt, thin } from "../render/lineRenderer";

const S = () => useStore.getState();
const las = (curves: string[], row: (i: number) => number[], n = 200, extra = "") =>
  readCurves("t.las", `~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n NULL. -999.25 :\n${extra} WELL. T : name\n~C\n${curves.join("\n")}\n~A\n${Array.from({ length: n }, (_, i) => row(i).join(" ")).join("\n")}\n`);
const load = (...a: Parameters<typeof las>) => S().loadField("t.las", las(...a));
beforeEach(() => {
  forgetNames();
  for (const w of S().allWells()) S().closeWell(w.id);
  useStore.setState({ past: [], future: [], trackView: "auto", module: "data", problem: null });
});

describe("curve recognition", () => {
  it.each([
    ["RHOZ_1", "G/CC", "density"], ["DTCO:2", "us/ft", "sonic"], ["AHT90", "OHMM", "resDeep"], ["AF20", "", "resShallow"], ["RT_HRLT", "OHM.M", "resDeep"], ["P40H", "OHMM", "resDeep"],
    ["GRGC", "API", "gr"], ["ILD", "", "resDeep"], ["RT", "", "resDeep"], ["TNPH", "PU", "neutron"], ["DT", "", "sonic"], ["RHOMAA", "G/CC", "other"], ["RHOB", "KG/M3", "density"], ["RTBR", "OHMM", "resOther"], ["BIT", "IN", "caliper"],
  ])("%s (%s) is %s", (m, u, f) => expect(classify(m, u)).toBe(f));
  it("never takes density for resistivity", () => {
    const w = wellFromLas("t.las", las(["DEPT.F :", "GR.GAPI :", "RHOB.G/C3 :", "MYSTERY.OHMM :"], (i) => [1000 + i, 50, 2.3, 10]), DEFAULT_TOOLS)!;
    expect(w.interp.roles.rt).toBeUndefined();
  });
  it("prefers a caliper over the bit size", () => {
    const w = wellFromLas("t.las", las(["DEPT.F :", "BS.IN :", "HCAL.IN :"], (i) => [1000 + i, 8.5, 9]), DEFAULT_TOOLS)!;
    expect(w.interp.roles.cali).toBe("HCAL");
  });
  it("tells the quality and mineral inputs from the main ones in one file", () => {
    const f = ["DEPT.F :", "GR.GAPI :", "RHOB.K/M3 :", "HDRA.K/M3 :", "NPHI.PU :", "AT10.OHMM :", "AT90.OHMM :", "RXOZ.OHMM :", "BS.IN :", "HCAL.IN :", "SP.MV :", "HTHO.PPM :", "HFK.% :"];
    const w = wellFromLas("t.las", las(f, (i) => [1000 + i, 50, 2300, 20, 25, 5, 20, 4, 8.5, 9, -40, 6, 2]), DEFAULT_TOOLS)!;
    expect(w.interp.roles).toMatchObject({ gr: "GR", rhob: "RHOB", drho: "HDRA", nphi: "NPHI", rt: "AT90", rxo: "RXOZ", bs: "BS", cali: "HCAL", sp: "SP", th: "HTHO", k: "HFK" });
    S().loadField("t.las", las(f, (i) => [1000 + i, 50, 2300, 20, 25, 5, 20, 4, 8.5, 9, -40, 6, 2]));
    const x = inputs(S())!;
    expect([x.rhob![5], x.drho![5], x.nphi![5], x.k![5]].map((v) => +v.toFixed(3))).toEqual([2.3, 0.02, 0.25, 2]);
  });
  it("scales by the readings when units are missing", () => {
    expect(styleFor("NPHI", "", "", [20, 25, 30]).min).toBe(45);
    expect(styleFor("RHOB", "", "", [2300, 2400, 2500]).max).toBe(2950);
  });
  it("reads the neutron matrix from the name or description", () => {
    expect(neutronMatrix("NPSS")).toBe("sandstone");
    expect(neutronMatrix("NPOR", "Neutron porosity, limestone")).toBe("limestone");
    expect(neutronMatrix("NPHI")).toBeNull();
  });
  it("remembers a curve matched by hand for the next file", () => {
    const f = ["DEPT.F :", "GR.GAPI :", "RHOB.G/C3 :", "MYRES.OHMM :"], row = (i: number) => [1000 + i, i % 50 < 25 ? 20 : 120, 2.3, i % 50 < 25 ? 20 : 2];
    load(f, row);
    expect(S().interp.roles.rt).toBeUndefined();
    S().setRole("rt", "MYRES");
    expect(S().auto.rtCurve).toBe("MYRES");
    expect(S().model.beds.length).toBeGreaterThan(3);
    load(f, row);
    expect(S().interp.roles.rt).toBe("MYRES");
    expect(S().display["f:MYRES"].track).toBe("ind");
  });
});

describe("depth columns", () => {
  it("turns around a file logged upward", () => {
    load(["DEPT.F :", "GR.GAPI :"], (i) => [1199 - i, i]);
    const c = S().field!.curves[0];
    expect([c.depths[0], c.values[0], c.depths[199], c.values[199]]).toEqual([1000, 199, 1199, 0]);
  });
  it("leaves ordered files alone", () => { const l = las(["DEPT.F :", "GR.GAPI :"], (i) => [i, i]); expect(ascending(l)).toBe(l); });
  it("takes a missing depth unit from the start depth", () => {
    load(["DEPT. :", "GR.GAPI :"], (i) => [1000 + i, i], 200, " STRT.M 1000 :\n");
    expect(S().field!.top).toBeCloseTo(3280.84, 1);
  });
});

describe("undo", () => {
  it("covers zones, parameters, deleted curves and closed wells", () => {
    openExample();
    const gr = S().interp.base.grClean, zones = S().zones;
    S().checkpoint(); S().setZones([]);
    S().checkpoint(); S().setParams(null, { grClean: 33 });
    S().checkpoint(); S().removeCurves(["GR"]);
    S().checkpoint(); S().closeWell(S().activeWell);
    expect(S().field).toBeNull();
    S().undo(); expect(S().field!.curves.some((c) => c.mnemonic === "GR")).toBe(false);
    S().undo(); expect(S().field!.curves.some((c) => c.mnemonic === "GR")).toBe(true);
    S().undo(); expect(S().interp.base.grClean).toBe(gr);
    S().undo(); expect(S().zones).toEqual(zones);
    for (let i = 0; i < 4; i++) S().redo();
    expect(S().field).toBeNull();
  });
  it("makes no step for looking around, and joins one gesture into one step", () => {
    openExample();
    useStore.setState({ past: [], future: [] });
    S().setView({ top: 8700, bottom: 8800 }); S().setModule("model"); S().checkpoint();
    expect(S().past).toHaveLength(0);
    S().moveBoundary(0, 8620); S().moveBoundary(0, 8621); S().moveBoundary(0, 8622);
    expect(S().past).toHaveLength(1);
    S().undo();
    expect(S().past).toHaveLength(0);
    expect(S().view).toEqual({ top: 8700, bottom: 8800 });
  });
  it("switching wells is not a step, and undo returns to the well that was changed", () => {
    openExample();
    const a = S().activeWell;
    load(["DEPT.F :", "GR.GAPI :"], (i) => [1000 + i, i]);
    const b = S().activeWell;
    S().switchWell(a);
    S().checkpoint(); S().setZones([]);
    const n = S().past.length;
    S().switchWell(b);
    expect(S().past).toHaveLength(n);
    S().undo();
    expect([S().activeWell, S().zones.length]).toEqual([a, 3]);
  });
  it("keeps redo when results are recalculated after an undo", () => {
    vi.useFakeTimers();
    startLiveInterp();
    openExample();
    S().checkpoint(); S().setParams(null, { grShale: 111 });
    vi.advanceTimersByTime(100);
    S().undo();
    vi.advanceTimersByTime(100);
    expect(S().future).toHaveLength(1);
    vi.useRealTimers();
  });
});

describe("what the user is told", () => {
  it("names a missing or partly empty input", () => {
    load(["DEPT.F :", "GR.GAPI :", "RHOB.G/C3 :", "RT.OHMM :"], (i) => [1000 + i, i % 50 < 25 ? 20 : 120, 2.3, i < 40 ? 10 : -999.25]);
    const g = inputGaps(S(), S().interp.base);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ role: "rt", missing: false });
    expect(g[0].text).toContain("20 %");
    applyInterp();
    expect(saturationGaps(S()).noRt).toBeGreaterThan(0.3);
    S().setRole("rt", "");
    expect(inputGaps(S(), S().interp.base)[0]).toMatchObject({ role: "rt", missing: true });
  });
  it("starts from methods the curves allow", () => {
    load(["DEPT.F :", "GR.GAPI :", "DT.US/F :", "RT.OHMM :"], (i) => [1000 + i, i % 50 < 25 ? 20 : 120, 80, 10]);
    expect(S().interp.base.porosity).toBe("sonic");
    expect(interpretNow()).toBe(true);
  });
  it("shows failures and clears them after a success", () => {
    S().setStatus("Could not read x.las: no curve data found");
    expect(S().problem).toContain("x.las");
    S().setStatus("Loaded y.las");
    expect(S().problem).toBeNull();
  });
});

it("shows the tracks that suit the step", () => {
  openExample();
  expect(viewNow(S())).toBe("logs");
  expect([trackVisible(S(), "sw"), trackVisible(S(), "por"), curveVisible(S(), "s:a90")]).toEqual([false, true, false]);
  S().setModule("interpret");
  expect([trackVisible(S(), "sw"), trackVisible(S(), "model"), trackVisible(S(), "my-own")]).toEqual([true, false, true]);
  S().setDisplay("s:a90", { track: "ind" });
  expect(S().trackView).toBe("all");
});

it("thinned curves keep every extreme and find the visible part", () => {
  const p = new Float32Array(4000);
  for (let i = 0; i < 2000; i++) { p[2 * i] = i === 777 ? 1 : 0.5; p[2 * i + 1] = i; }
  const t = thin(p, 16);
  expect(t.length).toBe(4 * 125);
  expect(Array.from(t).filter((_, i) => i % 2 === 0).includes(1)).toBe(true);
  for (let i = 3; i < t.length; i += 2) expect(t[i]).toBeGreaterThanOrEqual(t[i - 2]);
  expect(firstAt(p, 100.5)).toBe(101);
});
