// Synthetic examples. Everything here is calculated from an invented rock
// sequence, so it can be shared and used in tests.
import { DEFAULT_COMP, DEFAULT_ENV, rockProps, type Composition, type RockClass } from "../petro/compose";
import { rng } from "../petro/logcalc";
import { tvdAt, tvdSurvey, type Station } from "../petro/curveops";
import { swFromJ, leverettJ, pcHeight } from "../petro/rocktype";
import { simulateAll } from "../physics/live";
import { applyComposition, layerAverage, simulateNuclear } from "../physics/nuclear";
import { DEFAULT_TOOLS, newBedId, type Bed, type EarthModel } from "./types";
import type { CoreSample, PressurePoint, WellHead } from "./well";

export const EXAMPLE_CLASSES: RockClass[] = [
  { id: "ss", name: "Sandstone", color: "#e3b341", model: "laminated", a: 1, m: 2, n: 2, rsh: 1.6, rshv: 4, rwb: 0.08, qvsh: 1.5 },
  { id: "sh", name: "Shale", color: "#7d8a55", model: "laminated", a: 1, m: 2, n: 2, rsh: 1.6, rshv: 4, rwb: 0.08, qvsh: 1.5 },
  { id: "ls", name: "Limestone", color: "#6fa8c9", model: "archie", a: 1, m: 2, n: 2, rsh: 1.6, rshv: 4, rwb: 0.08, qvsh: 1.5 },
];
const ENV = { ...DEFAULT_ENV, tempF: 185, psi: 3900, salinity: 90000, mfSalinity: 12000, hcRho: 0.72 };

function bed(cls: string, ri: number, c: Partial<Composition>): Bed {
  const comp = { ...DEFAULT_COMP, phish: 0.12, ...c };
  if (c.sxo === undefined) comp.sxo = comp.csh > 0.95 ? comp.sw : Math.max(comp.sw, Math.pow(comp.sw, 0.2));
  return { id: newBedId(), rt: 1, rxo: 1, ri, comp, cls };
}
const shale = () => bed("sh", 0, { csh: 1, phis: 0.2, sw: 1 });

/** Small starting model: shale, oil sandstone, thin beds, water sandstone, limestone. */
export function exampleModel(): EarthModel {
  return applyComposition({
    beds: [
      shale(),
      bed("ss", 22, { csh: 0.08, phis: 0.27, sw: 0.22 }),
      shale(),
      bed("ss", 26, { csh: 0.35, phis: 0.25, sw: 0.32 }),
      bed("ss", 20, { csh: 0.12, phis: 0.29, sw: 1 }),
      shale(),
      bed("ls", 16, { csh: 0, phis: 0.06, sw: 0.6, matrix: { calcite: 1 } }),
      shale(),
    ],
    boundaries: [1018, 1040, 1046, 1062, 1078, 1088, 1096],
    borehole: { rm: 0.35, diameter: 8.5 },
    dip: 0,
    env: ENV,
    classes: EXAMPLE_CLASSES,
  });
}

/** Free-water level of the example well (ft TVD), inside the lower zone. */
export const EXAMPLE_FWL = 8664.5;
const J = { swir: 0.08, a: 0.32, b: -0.62 };
const kOf = (phi: number, q: number) => Math.min(8000, q * Math.pow(10, 26 * phi - 4.4));

export interface ExampleWell {
  truth: EarthModel;
  curves: Array<{ mnemonic: string; unit: string; description: string; data: Float64Array }>;
  core: CoreSample[];
  pressures: PressurePoint[];
  survey: Station[];
  head: WellHead;
  zones: Array<{ name: string; top: number; base: number }>;
}
/** Place of a synthetic well: head, vertical depth of the sequence top, thickness factor and porosity change. */
export interface ExampleSite { x: number; y: number; kb: number; topTvd: number; stretch: number; dphi: number }
/** Six invented wells on one gentle dome with a single free-water level. The first is deviated. */
export const EXAMPLE_FIELD: ExampleSite[] = ([[5200, 5600, 82, 0], [9300, 7900, 95, 1], [3600, 9100, 77, 2], [8700, 3300, 88, 3], [11800, 5200, 91, 4], [6900, 10900, 80, 5]] as const).map(([x, y, kb, i]) => {
  // Crest near (6900, 6900) ft; the surface drops with distance, faster to the east.
  const u = (x - 6900) / 1000, w = (y - 6900) / 1000;
  return { x, y, kb, topTvd: i === 0 ? NaN : 8344 + kb + 2.6 * u * u + 1.7 * w * w + 0.5 * u * w, stretch: i === 0 ? 1 : 1 + 0.025 * u - 0.015 * w, dphi: i === 0 ? 0 : -0.003 * u + 0.002 * w };
});

/** Full synthetic data set: logs with noise, core, formation pressures and a survey. */
export function exampleWell(seed = 3, site: ExampleSite = EXAMPLE_FIELD[0]): ExampleWell {
  const r = rng(seed);
  const vertical = Number.isFinite(site.topTvd);
  const survey: Station[] = vertical ? [{ md: 0, inc: 0, azi: 0 }, { md: 9500, inc: 0, azi: 0 }] : [
    { md: 0, inc: 0, azi: 0 }, { md: 5000, inc: 0, azi: 40 }, { md: 6500, inc: 18, azi: 42 }, { md: 8000, inc: 22, azi: 44 }, { md: 9000, inc: 22, azi: 44 },
  ];
  const sv = tvdSurvey(survey);
  // One free-water level below sea level for the whole field.
  const fwl = EXAMPLE_FWL - EXAMPLE_FIELD[0].kb + site.kb;
  const top = vertical ? Math.round(site.topTvd * 2) / 2 : 8600, k = site.stretch;
  /** Depth in this well of a depth in the first one. */
  const at = (x: number) => top + (x - 8600) * k;
  const base = Math.round(at(9000));
  const beds: Bed[] = [];
  const boundaries: number[] = [];
  const quality: number[] = [];
  let z = top;
  const cycle = [
    // thickness, shale volume, clean porosity, rock quality
    [26, 1, 0.2, 0], [18, 0.1, 0.28, 1], [6, 0.45, 0.25, 0.4], [10, 0.12, 0.3, 1.6], [9, 1, 0.2, 0],
    [14, 0.3, 0.24, 0.35], [8, 0.55, 0.23, 0.2], [22, 0.06, 0.29, 1.4], [5, 1, 0.2, 0], [16, 0.18, 0.27, 0.8],
    [30, 1, 0.2, 0], [12, -1, 0.05, 0.05], [18, 1, 0.2, 0], [24, 0.09, 0.28, 1.2], [7, 0.5, 0.24, 0.3],
    [10, 0.07, 0.3, 1.5], [6, 0.07, 0.3, 1.5], [12, 0.07, 0.3, 1.5], [16, 0.35, 0.25, 0.4], [22, 1, 0.2, 0], [30, 0.12, 0.27, 0.9], [79, 1, 0.2, 0],
  ];
  for (const [h0, c, p0, q] of cycle) {
    const h = h0 * k, p = c < 0.9 && c >= 0 ? p0 + site.dphi : p0;
    const mid = z + h / 2;
    const tvd = tvdAt(sv, mid);
    let sw = 1;
    if (c < 0.9) {
      const perm = kOf(p, Math.max(q, 0.05));
      const hgt = fwl - tvd;
      sw = hgt <= 0 ? 1 : swFromJ(leverettJ(pcHeight(hgt, 1.03 - ENV.hcRho), perm, p, 26, 0.9), J);
    }
    beds.push(c < 0 ? bed("ls", 14, { csh: 0, phis: p, sw, matrix: { calcite: 1 } }) : bed(c === 1 ? "sh" : "ss", c === 1 ? 0 : 18, { csh: c, phis: p, sw }));
    quality.push(q);
    z += h;
    boundaries.push(z);
  }
  boundaries.pop();
  const truth = applyComposition({ beds, boundaries, borehole: { rm: 0.35, diameter: 8.5 }, dip: 0, env: ENV, classes: EXAMPLE_CLASSES });
  const n = (base - top) * 2 + 1;
  const d = Float64Array.from({ length: n }, (_, i) => top + i * 0.5);
  const tools = DEFAULT_TOOLS.map((t) => ({ ...t, enabled: ["a10", "a30", "a60", "a90"].includes(t.id) }));
  const res = Object.fromEntries(simulateAll(truth, tools, d, { skinEffect: false }).map((c) => [c.toolId, c.values]));
  const nuc = simulateNuclear(truth, ["gr", "rhob", "nphi", "pef", "dtc", "dts", "sp"], d);
  const smooth = (a: Float64Array, s: number) => a.map((v) => v + s * r.normal());
  const mult = (a: Float64Array, s: number) => a.map((v) => v * Math.exp(s * r.normal()));
  const avg = (f: (i: number) => number) => layerAverage(truth, truth.beds.map((_, i) => Math.log10(f(i))), 2, d).map((x) => 10 ** x);
  const curves = [
    { mnemonic: "GR", unit: "GAPI", description: "Gamma ray (synthetic)", data: smooth(nuc.gr!, 2.5) },
    { mnemonic: "SP", unit: "MV", description: "Spontaneous potential (synthetic)", data: smooth(nuc.sp!, 0.6) },
    { mnemonic: "CALI", unit: "IN", description: "Caliper (synthetic)", data: d.map(() => 8.5 + 0.05 * r.normal()) },
    { mnemonic: "RHOB", unit: "G/C3", description: "Bulk density (synthetic)", data: smooth(nuc.rhob!, 0.008) },
    { mnemonic: "NPHI", unit: "V/V", description: "Neutron porosity, limestone units (synthetic)", data: smooth(nuc.nphi!, 0.006) },
    { mnemonic: "PEF", unit: "B/E", description: "Photoelectric factor (synthetic)", data: smooth(nuc.pef!, 0.04) },
    { mnemonic: "DTC", unit: "US/F", description: "Compressional slowness (synthetic)", data: smooth(nuc.dtc!, 0.6) },
    { mnemonic: "DTS", unit: "US/F", description: "Shear slowness (synthetic)", data: smooth(nuc.dts!, 1.2) },
    { mnemonic: "AT10", unit: "OHMM", description: "Array induction 10 in (synthetic)", data: mult(res.a10, 0.015) },
    { mnemonic: "AT30", unit: "OHMM", description: "Array induction 30 in (synthetic)", data: mult(res.a30, 0.015) },
    { mnemonic: "AT60", unit: "OHMM", description: "Array induction 60 in (synthetic)", data: mult(res.a60, 0.015) },
    { mnemonic: "AT90", unit: "OHMM", description: "Array induction 90 in (synthetic)", data: mult(res.a90, 0.015) },
    { mnemonic: "RH", unit: "OHMM", description: "Horizontal resistivity (synthetic)", data: mult(avg((i) => truth.beds[i].rt), 0.02) },
    { mnemonic: "RV", unit: "OHMM", description: "Vertical resistivity (synthetic)", data: mult(avg((i) => truth.beds[i].rv ?? truth.beds[i].rt), 0.03) },
  ];
  // Extra logs draw from their own noise so the ones above stay as they were.
  const q = rng(seed + 100);
  const gr = curves[0].data, w0 = at(8952), w1 = at(8960);
  // One washed-out stretch in the lowest shale, for trying the hole-condition tools.
  const wash = d.map((z) => (z >= w0 && z <= w1 ? Math.sin((Math.PI * (z - w0)) / (w1 - w0)) : 0));
  curves.find((c) => c.mnemonic === "CALI")!.data.forEach((v, i, a) => (a[i] = v + 5 * wash[i]));
  curves.find((c) => c.mnemonic === "RHOB")!.data.forEach((v, i, a) => (a[i] = v - 0.45 * wash[i]));
  curves.push(
    { mnemonic: "BS", unit: "IN", description: "Bit size", data: d.map(() => 8.5) },
    { mnemonic: "DRHO", unit: "G/C3", description: "Density correction (synthetic)", data: d.map((_, i) => 0.01 + 0.006 * q.normal() + 0.2 * wash[i]) },
    { mnemonic: "RXO", unit: "OHMM", description: "Flushed-zone resistivity, shallow pad (synthetic)", data: avg((i) => truth.beds[i].rxo).map((v) => v * Math.exp(0.02 * q.normal())) },
    { mnemonic: "THOR", unit: "PPM", description: "Thorium (synthetic)", data: gr.map((v) => (0.44 * v) / 3.93 + 0.2 * q.normal()) },
    { mnemonic: "URAN", unit: "PPM", description: "Uranium (synthetic)", data: gr.map((v) => (0.2 * v) / 8.09 + 0.1 * q.normal()) },
    { mnemonic: "POTA", unit: "%", description: "Potassium (synthetic)", data: gr.map((v) => (0.36 * v) / 16.32 + 0.04 * q.normal()) },
  );
  curves.unshift({ mnemonic: "DEPT", unit: "F", description: "Measured depth", data: d });
  const core: CoreSample[] = [];
  for (let x = at(8630); x < at(8740); x += 1.5) {
    let i = 0;
    while (i < boundaries.length && boundaries[i] < x) i++;
    const c = beds[i].comp!;
    if (c.csh > 0.6) continue;
    const phi = c.phis + 0.008 * r.normal();
    core.push({ depth: x, phi, k: kOf(phi, quality[i]) * Math.exp(0.18 * r.normal()), sw: Math.min(1, Math.max(0.05, c.sw + 0.02 * r.normal())), rhog: 2.65 + 0.005 * r.normal() });
  }
  // Pressures: hydrocarbon above free water, brine below.
  const wg = 0.433 * 1.03, hg = 0.433 * ENV.hcRho;
  const p0 = 3890;
  const pressures: PressurePoint[] = [8632, 8641, 8656, 8690, 8706, 8722, 8800, 8806, 8814, 8830, 8861, 8895, 8905, 8915].map((m) => {
    const md = +at(m).toFixed(1);
    const t = tvdAt(sv, md);
    return { depth: md, p: +(p0 + (t - fwl) * (t < fwl ? hg : wg) + 0.1 * r.normal()).toFixed(2), fluid: t < fwl ? "hc" : "water" };
  });
  const zones = [["Upper", 8626, 8744], ["Limestone", 8764, 8776], ["Lower", 8794, 8930]].map(([name, a, b]) => ({ name: name as string, top: +at(a as number).toFixed(1), base: +at(b as number).toFixed(1) }));
  return { truth, curves, core, pressures, survey, zones, head: { x: site.x, y: site.y, kb: site.kb } };
}
export { rockProps };
