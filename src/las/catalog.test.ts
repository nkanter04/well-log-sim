import { describe, expect, it } from "vitest";
import { classify, styleFor } from "./catalog";

describe("classify", () => {
  const cases: Array<[string, string, string, string]> = [
    ["RIPD", "OHMM", "Deep Resistivity", "resDeep"],
    ["RIPM", "OHMM", "Medium Resistivity", "resMedium"],
    ["RSFL", "OHMM", "Logarithmic Spherically Focused Resistivity", "resShallow"],
    ["RWAD", "OHMM", "RWA from PORD", "resOther"],
    ["CIPD", "MMHO", "Deep Conductivity", "conductivity"],
    ["GR", "API", "Gamma ray counts", "gr"],
    ["SP", "MV", "Spontaneous Potential", "sp"],
    ["CAL", "IN", "Caliper", "caliper"],
    ["ZDEN", "G/C3", "ZDL Bulk Density", "density"],
    ["ZCOR", "G/C3", "ZDL Correction", "densityCorr"],
    ["CNCF", "PU", "CNC corrected", "neutron"],
    ["PE", "BARN", "Photo Electric", "pe"],
    ["KTH", "API", "Potassium Plus Thorium", "spectral"],
    ["TEN", "LBF", "Differential Tension", "other"],
    ["NPHI", "V/V", "", "neutron"],
    ["DT", "US/F", "", "sonic"],
    ["ILD", "OHMM", "", "resDeep"],
    ["MSFL", "OHMM", "", "resShallow"],
    ["RTBR", "OHMM", "Logarithmic Resistivity from CTBR", "resOther"],
    ["DT24", "----", "Differential TEMP.", "other"],
    ["DTCO", "US/F", "Compressional slowness", "sonic"],
  ];
  for (const [m, u, d, fam] of cases) it(`${m} (${u}) → ${fam}`, () => expect(classify(m, u, d)).toBe(fam));
});

describe("styleFor", () => {
  it("neutron in PU gets a 45 → -15 scale", () => {
    const s = styleFor("CNCF", "PU", "", [10, 20]);
    expect([s.min, s.max]).toEqual([45, -15]);
  });
  it("SP gets a data-driven linear range", () => {
    const s = styleFor("SP", "MV", "", Array.from({ length: 100 }, (_, i) => -60 + i * 0.5));
    expect(s.log).toBe(false);
    expect(s.min).toBeLessThanOrEqual(-60);
    expect(s.max).toBeGreaterThanOrEqual(-10.5);
  });
});
