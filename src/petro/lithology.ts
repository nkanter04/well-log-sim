// Mineral volumes from several logs, porosity-independent lithology indices,
// spectral gamma ray and organic carbon.
import { MINERAL, mineralNuclear, neutronFromPhi } from "./materials";
type A = Float64Array;

export type VolLog = "rhob" | "nphi" | "u" | "dt" | "gr";
export const VOL_LOGS: Array<{ id: VolLog; name: string; unit: string; sigma: number }> = [
  { id: "rhob", name: "Density", unit: "g/cc", sigma: 0.02 },
  { id: "nphi", name: "Neutron", unit: "v/v", sigma: 0.02 },
  { id: "u", name: "U (Pe × electron density)", unit: "b/cc", sigma: 0.4 },
  { id: "dt", name: "Sonic", unit: "µs/ft", sigma: 3 },
  { id: "gr", name: "Gamma ray", unit: "API", sigma: 8 },
];
export interface Component { id: string; name: string; color: string; ends: Record<VolLog, number> }

/** Matrix slowness (µs/ft); others follow from the moduli in the mineral table. */
const DT: Record<string, number> = { quartz: 55.5, calcite: 47.5, dolomite: 43.5, anhydrite: 50, halite: 67 };
export function mineralComponent(id: string): Component {
  const m = MINERAL[id], n = mineralNuclear(id);
  return { id, name: m.name, color: m.color, ends: { rhob: m.rho, nphi: m.nphi, u: n.u, gr: m.gr, dt: DT[id] ?? 304.8 / Math.sqrt((m.k + (4 / 3) * m.g) / m.rho) } };
}
export const SOLVE_MINERALS = ["quartz", "calcite", "dolomite", "orthoclase", "anhydrite", "halite", "pyrite", "siderite", "kerogen"];

/** Volumetric photoelectric factor from Pe and logged density. */
export const uFromPe = (pe: number, rhob: number) => (pe * (rhob + 0.1883)) / 1.0704;

/** Gaussian elimination with pivoting; null when singular. */
function solve(M: number[][], b: number[]): number[] | null {
  const n = b.length, a = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
    }
  }
  return a.map((r, i) => r[n] / r[i]);
}

/** Least squares with x ≥ 0 (Lawson and Hanson, 1974). G is a list of rows. */
export function nnls(G: number[][], y: number[]): number[] {
  const n = G[0].length;
  const H = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => G.reduce((s, r) => s + r[i] * r[j], 0)));
  const g = Array.from({ length: n }, (_, i) => G.reduce((s, r, k) => s + r[i] * y[k], 0));
  const x = new Array<number>(n).fill(0), on = new Array<boolean>(n).fill(false);
  const eps = 1e-9 * Math.max(1, ...g.map(Math.abs));
  for (let it = 0; it < 6 * n; it++) {
    let best = -1, w = eps;
    for (let i = 0; i < n; i++) if (!on[i]) {
      const r = g[i] - H[i].reduce((s, h, j) => s + h * x[j], 0);
      if (r > w) { w = r; best = i; }
    }
    if (best < 0) break;
    on[best] = true;
    for (let k = 0; k < 3 * n; k++) {
      const id = on.flatMap((v, i) => (v ? [i] : []));
      const z = solve(id.map((i) => id.map((j) => H[i][j])), id.map((i) => g[i]));
      if (!z) { on[best] = false; break; }
      if (z.every((v) => v > 0)) {
        x.fill(0);
        id.forEach((i, q) => (x[i] = z[q]));
        break;
      }
      let t = 1;
      id.forEach((i, q) => { if (z[q] <= 0) t = Math.min(t, x[i] / (x[i] - z[q] || 1e-30)); });
      id.forEach((i, q) => { x[i] += t * (z[q] - x[i]); if (x[i] <= 1e-12) { x[i] = 0; on[i] = false; } });
    }
  }
  return x;
}

const SUM_SIGMA = 0.002;
/** Neutron departure from straight-line mixing: the matrix effect depends on how much water there is. */
function neutronBend(comp: Component[], x: number[]): number {
  let vQ = 0, vD = 0, other = 0, h = 0, line = 0;
  comp.forEach((c, i) => {
    if (c.id === "shale" || c.id === "kerogen") return;
    if (c.id === "fluid") { h += x[i] * c.ends.nphi; return; }
    if (c.id === "quartz") vQ += x[i];
    else if (c.id === "dolomite") vD += x[i];
    else { other += x[i]; return; }
    line += x[i] * c.ends.nphi;
  });
  const s = vQ + vD + other;
  if (s < 1e-6) return 0;
  // The tabulated curves already contain the dry-rock reading, so only the excess counts.
  const h1 = Math.min(1, Math.max(0, h));
  return (vQ * neutronFromPhi(h1, "sandstone") + vD * neutronFromPhi(h1, "dolomite") + other * h1) / s - h1 - line;
}

export interface VolumeResult { vol: Record<string, A>; rhoma: A; misfit: A; fit: Partial<Record<VolLog, A>> }
/** Mineral, shale and fluid volumes at each depth. All are at least 0 and add to 1. */
export function solveVolumes(comp: Component[], logs: Partial<Record<VolLog, A>>, sigma: Partial<Record<VolLog, number>>, n: number): VolumeResult {
  const use = (Object.keys(logs) as VolLog[]).filter((l) => logs[l]);
  const need = checkSetup(comp, use);
  if (need) throw new Error(need);
  const s = (l: VolLog) => sigma[l] ?? VOL_LOGS.find((v) => v.id === l)!.sigma;
  const G = [...use.map((l) => comp.map((c) => c.ends[l] / s(l))), comp.map(() => 1 / SUM_SIGMA)];
  const mk = () => new Float64Array(n).fill(NaN);
  const o: VolumeResult = { vol: Object.fromEntries(comp.map((c) => [c.id, mk()])), rhoma: mk(), misfit: mk(), fit: Object.fromEntries(use.map((l) => [l, mk()])) };
  for (let i = 0; i < n; i++) {
    const d = use.map((l) => logs[l]![i]);
    if (!d.every(Number.isFinite)) continue;
    let bend = 0, x: number[] = [];
    for (let it = 0; it < 12; it++) {
      x = nnls(G, [...use.map((l, k) => (d[k] - (l === "nphi" ? bend : 0)) / s(l)), 1 / SUM_SIGMA]);
      const next = use.includes("nphi") ? neutronBend(comp, x) : 0;
      if (Math.abs(next - bend) < 1e-5) break;
      bend = it < 2 ? next : 0.5 * (bend + next);
    }
    const t = x.reduce((a, b) => a + b, 0);
    if (!(t > 0)) continue;
    let sum = 0, rs = 0, vs = 0;
    comp.forEach((c, k) => {
      const v = x[k] / t;
      o.vol[c.id][i] = v;
      if (c.id !== "fluid" && c.id !== "shale") { rs += v * c.ends.rhob; vs += v; }
    });
    use.forEach((l, k) => {
      const p = comp.reduce((a, c, j) => a + x[j] * c.ends[l], 0) + (l === "nphi" ? bend : 0);
      o.fit[l]![i] = p;
      sum += ((p - d[k]) / s(l)) ** 2;
    });
    if (vs > 0.02) o.rhoma[i] = rs / vs;
    o.misfit[i] = Math.sqrt(sum / use.length);
  }
  return o;
}
/** Reason a set of components cannot be solved from the logs, or "". */
export function checkSetup(comp: Component[], logs: VolLog[]): string {
  if (comp.length < 2) return "Choose at least one mineral.";
  if (comp.length > logs.length + 1) return `${comp.length} volumes need at least ${comp.length - 1} logs. ${logs.length} are chosen.`;
  return "";
}
/** Standard error of each volume from log noise alone. Large values mean two components look alike to these logs. */
export function volumeErrors(comp: Component[], logs: VolLog[], sigma: Partial<Record<VolLog, number>>): number[] {
  const s = (l: VolLog) => sigma[l] ?? VOL_LOGS.find((v) => v.id === l)!.sigma;
  const G = [...logs.map((l) => comp.map((c) => c.ends[l] / s(l))), comp.map(() => 1 / SUM_SIGMA)];
  const H = comp.map((_, i) => comp.map((_, j) => G.reduce((a, r) => a + r[i] * r[j], 0)));
  return comp.map((_, i) => { const e = solve(H, comp.map((_, j) => (i === j ? 1 : 0))); return e && e[i] > 0 ? Math.sqrt(e[i]) : Infinity; });
}

// ---- Porosity-independent indices (Burke et al., 1969; Clavier and Rust, 1976) ----
export interface MudFluid { rho: number; dt: number; nphi: number; u: number }
export const WATER_FLUID: MudFluid = { rho: 1, dt: 189, nphi: 1, u: 0.398 };
export const litho = {
  m: (dt: number, rhob: number, w: MudFluid) => (0.01 * (w.dt - dt)) / (rhob - w.rho),
  n: (nls: number, rhob: number, w: MudFluid) => (w.nphi - nls) / (rhob - w.rho),
  /** Apparent matrix density and U once porosity is taken out. */
  rhomaa: (rhob: number, phi: number, w: MudFluid) => (phi < 0.6 ? (rhob - phi * w.rho) / (1 - phi) : NaN),
  umaa: (u: number, phi: number, w: MudFluid) => (phi < 0.6 ? (u - phi * w.u) / (1 - phi) : NaN),
};
/** Neutron-density porosity that does not need the lithology: midpoint in limestone units. */
export const crossPhi = (rhob: number, nls: number, rhof = 1) => Math.max(0, 0.5 * ((2.71 - rhob) / (2.71 - rhof) + nls));

// ---- Spectral gamma ray ----
/** API contribution of 1 ppm thorium, 1 ppm uranium and 1 % potassium. */
export const GR_API = { th: 3.93, u: 8.09, k: 16.32 };
export const grFromSpectral = (th: number, u: number, k: number) => GR_API.th * th + GR_API.u * u + GR_API.k * k;
/** Usual thorium-potassium ratio bands (ppm per %). They overlap in real rock. */
export const TH_K: Array<{ max: number; name: string; color: string }> = [
  { max: 0.6, name: "Feldspar or potassium salt", color: "#ec4647" },
  { max: 2, name: "Glauconite or mica", color: "#00b894" },
  { max: 3.5, name: "Illite", color: "#257de0" },
  { max: 12, name: "Mixed layer or smectite", color: "#f2a600" },
  { max: 25, name: "Kaolinite or chlorite", color: "#6a4ce2" },
  { max: Infinity, name: "Thorium-bearing heavy minerals", color: "#78716c" },
];
export const thKClass = (th: number, k: number) => (th >= 0 && k > 0 ? TH_K.findIndex((c) => th / k < c.max) : -1);

// ---- Organic carbon ----
export type OrganicWith = "dt" | "rhob" | "nphi";
/** Separation of resistivity from a porosity log scaled to lie on it in lean shale (Passey et al., 1990). */
export function deltaLogR(rt: number, x: number, rBase: number, xBase: number, w: OrganicWith): number {
  const k = w === "dt" ? 0.02 : w === "rhob" ? -2.5 : 4;
  return Math.log10(rt / rBase) + k * (x - xBase);
}
/** Weight percent carbon from that separation, for a level of organic metamorphism of about 6 to 10.5. */
export const tocPasseyWt = (dlr: number, lom: number, background = 0) => Math.max(0, dlr * 10 ** (2.297 - 0.1688 * lom)) + background;
/** Schmoker and Hester (1983), Bakken shale: density alone. */
export const tocSchmokerWt = (rhob: number) => Math.max(0, 154.497 / rhob - 57.261);
/** Kerogen volume from carbon weight percent; carbon is about 80 % of kerogen by weight. */
export const kerogenVolume = (tocWt: number, rhob: number, rhok = 1.3, carbon = 0.8) => ((tocWt / 100 / carbon) * rhob) / rhok;
