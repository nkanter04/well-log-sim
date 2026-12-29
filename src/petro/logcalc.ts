// Conventional log calculations on arrays. NaN marks missing data throughout.
import { arps, formationTemp, hiHydrocarbon } from "./fluids";
import { neutronExcavation, phiFromNeutron, convertNeutron, type Matrix } from "./materials";
import { DEFAULT_SW, laminatedFromRhRv, solveSw, swTotal, type SwModel, type SwParams } from "./saturation";

export type Arr = Float64Array;
const clip = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

export type VshMethod = "linear" | "larionovTertiary" | "larionovOlder" | "clavier" | "stieber";
export const VSH_METHODS: Array<{ id: VshMethod; name: string }> = [
  { id: "linear", name: "Linear (laminated shale)" },
  { id: "larionovTertiary", name: "Larionov, Tertiary rocks" },
  { id: "larionovOlder", name: "Larionov, older rocks" },
  { id: "clavier", name: "Clavier" },
  { id: "stieber", name: "Stieber" },
];
export function vshFromIndex(i: number, m: VshMethod): number {
  const x = clip(i, 0, 1);
  switch (m) {
    case "linear": return x;
    case "larionovTertiary": return 0.083 * (Math.pow(2, 3.7 * x) - 1);
    case "larionovOlder": return 0.33 * (Math.pow(2, 2 * x) - 1);
    case "clavier": return 1.7 - Math.sqrt(3.38 - (x + 0.7) ** 2);
    case "stieber": return x / (3 - 2 * x);
  }
}
export const phiDensity = (rhob: number, rhoma: number, rhof: number) => (rhoma - rhob) / (rhoma - rhof);
export const phiWyllie = (dt: number, dtma: number, dtf: number, bcp = 1) => (dt - dtma) / (dtf - dtma) / bcp;
/** Raymer-Hunt-Gardner, simplified form with 0.625 constant. */
export const phiRHG = (dt: number, dtma: number) => 0.625 * (1 - dtma / dt);
/** Gaymard-Poupon root-mean-square neutron-density porosity. */
export const phiRms = (n: number, d: number) => Math.sqrt((n * Math.abs(n) + d * Math.abs(d)) / 2 > 0 ? (n * Math.abs(n) + d * Math.abs(d)) / 2 : 0);

// Permeability at irreducible water saturation (mD, fractions).
export const kTimur = (phi: number, swi: number) => (0.136 * Math.pow(100 * phi, 4.4)) / (100 * swi) ** 2;
export const kTixier = (phi: number, swi: number) => ((250 * phi ** 3) / swi) ** 2;
export const kCoates = (phi: number, swi: number) => ((100 * phi * phi * (1 - swi)) / swi) ** 2;
export type PermMethod = "timur" | "tixier" | "coates" | "transform";

export interface InterpretInput {
  depth: Arr;
  gr?: Arr;
  rhob?: Arr;
  nphi?: Arr;
  dt?: Arr;
  rt?: Arr;
  rv?: Arr;
  cali?: Arr;
  /** Independent shale volume to use instead of a calculated one. */
  cshIn?: Arr;
}

export interface InterpretParams {
  shaleFrom: "gr" | "nd" | "min" | "input" | "rhrv";
  vsh: VshMethod;
  grClean: number;
  grShale: number;
  porosity: "nd" | "density" | "neutron" | "sonic";
  matrix: Matrix;
  /** Units of the neutron curve as recorded. */
  neutronUnits: Matrix;
  rhoma: number;
  rhow: number;
  rhoh: number;
  /** Shale readings: bulk density and neutron (limestone units). */
  rhobSh: number;
  nphiSh: number;
  dtma: number;
  dtf: number;
  dtSh: number;
  /** Iterate porosity and saturation through fluid density. */
  iterate: boolean;
  /** Flushed-zone water saturation as Sw to this power when iterating (1 = no flushing). */
  sxoExp: number;
  model: SwModel;
  /** Where laminated shale alone conducts more than the log: leave Sw blank, or use Archie on the log resistivity. */
  noAnswer?: "blank" | "archie";
  sw: SwParams;
  /** Temperature for which sw.rw is given (°F), and gradient for correcting it. */
  rwTempF: number;
  surfF: number;
  gradF: number;
  tempCorrect: boolean;
  perm: PermMethod;
  /** log10 k = ka + kb·φ. */
  ka: number;
  kb: number;
}

export const DEFAULT_INTERPRET: InterpretParams = {
  shaleFrom: "gr", vsh: "linear", grClean: 20, grShale: 120,
  porosity: "nd", matrix: "sandstone", neutronUnits: "limestone",
  rhoma: 2.65, rhow: 1.0, rhoh: 0.75, rhobSh: 2.5, nphiSh: 0.33, dtma: 55.5, dtf: 189, dtSh: 95,
  iterate: false, sxoExp: 0.2, model: "laminated", sw: { ...DEFAULT_SW },
  rwTempF: 180, surfF: 70, gradF: 1.5, tempCorrect: false, perm: "timur", ka: -3, kb: 20,
};

export interface InterpretOutput {
  csh: Arr;
  phie: Arr;
  phit: Arr;
  sw: Arr;
  swt: Arr;
  bvw: Arr;
  perm: Arr;
  rwa: Arr;
  hpv: Arr;
  /** 1 where the laminated model has no solution, 0 elsewhere. */
  swLimit: Arr;
}

/** Residual hydrocarbon in the zone the porosity tools read, from the previous pass. */
interface Flushed { sxo: number; phie: number }

/** Porosity of the shale-free part from one sample. Exported for the crossplots. */
function porosityAt(p: InterpretParams, rhob: number, nls: number, dt: number, csh: number, z?: Flushed): number {
  const rhof = z ? z.sxo * p.rhow + (1 - z.sxo) * p.rhoh : p.rhow;
  const pd = phiDensity(rhob, p.rhoma, rhof);
  const pdSh = phiDensity(p.rhobSh, p.rhoma, rhof);
  const pn = phiFromNeutron(nls, p.matrix);
  const pnSh = phiFromNeutron(p.nphiSh, p.matrix);
  const d = pd - csh * pdSh; // bulk-volume effective porosity
  let n = pn - csh * pnSh;
  if (z) {
    // Hydrocarbon holds less hydrogen than water and leaves fewer grains to slow neutrons.
    const h = z.sxo + (1 - z.sxo) * hiHydrocarbon(p.rhoh);
    const phit = z.phie + csh * p.sw.phish;
    if (phit > 0) n = (n + neutronExcavation(phit, (z.phie * h + csh * p.sw.phish) / phit, p.rhoma)) / h;
  }
  switch (p.porosity) {
    case "density": return d;
    case "neutron": return n;
    case "sonic": return phiWyllie(dt, p.dtma, p.dtf) - csh * phiWyllie(p.dtSh, p.dtma, p.dtf);
    default:
      if (!Number.isFinite(n)) return d;
      if (!Number.isFinite(d)) return n;
      return phiRms(n, d);
  }
}

/** The shale layers alone would conduct at least as much as the log reads. */
const noLaminatedAnswer = (p: InterpretParams, phie: number, csh: number, rt: number) => p.model === "laminated" && phie >= 0.01 && csh <= 0.9 && csh * rt >= p.sw.rsh;
/** Saturation, with the chosen fallback where the laminated model has no solution. */
function satAt(p: InterpretParams, phie: number, csh: number, rt: number, sp: SwParams): number {
  // Rsh ≤ Csh·Rt means the sandstone is more resistive than the log, so this Sw is an upper limit.
  if (p.noAnswer === "archie" && noLaminatedAnswer(p, phie, csh, rt)) return solveSw("archie", { phie: phie / (1 - csh), csh: 0 }, rt, sp);
  return solveSw(p.model, { phie, csh }, rt, sp);
}

export function interpret(inp: InterpretInput, p: InterpretParams): InterpretOutput {
  const n = inp.depth.length;
  const mk = () => new Float64Array(n).fill(NaN);
  const o: InterpretOutput = { csh: mk(), phie: mk(), phit: mk(), sw: mk(), swt: mk(), bvw: mk(), perm: mk(), rwa: mk(), hpv: mk(), swLimit: mk() };
  const at = (a: Arr | undefined, i: number) => (a ? a[i] : NaN);
  const pdSh1 = phiDensity(p.rhobSh, p.rhoma, 1);
  const pnSh = phiFromNeutron(p.nphiSh, p.matrix);
  for (let i = 0; i < n; i++) {
    const rhob = at(inp.rhob, i);
    const nraw = at(inp.nphi, i);
    const nls = p.neutronUnits === "limestone" ? nraw : convertNeutron(nraw, p.neutronUnits, "limestone");
    const rt = at(inp.rt, i);
    const dt = at(inp.dt, i);
    // Shale volume.
    const cGr = vshFromIndex((at(inp.gr, i) - p.grClean) / (p.grShale - p.grClean), p.vsh);
    const cNd = clip((phiFromNeutron(nls, p.matrix) - phiDensity(rhob, p.rhoma, 1)) / (pnSh - pdSh1), 0, 1);
    let csh: number;
    switch (p.shaleFrom) {
      case "nd": csh = cNd; break;
      case "min": csh = Number.isFinite(cNd) && Number.isFinite(cGr) ? Math.min(cNd, cGr) : Number.isFinite(cGr) ? cGr : cNd; break;
      case "input": csh = clip(at(inp.cshIn, i), 0, 1); break;
      case "rhrv": csh = clip(laminatedFromRhRv(rt, at(inp.rv, i), p.sw.rsh, p.sw.rshv, Number.isFinite(cGr) ? cGr : cNd).csh, 0, 1); break;
      default: csh = cGr;
    }
    if (!Number.isFinite(csh)) continue;
    o.csh[i] = csh;
    const rw = p.tempCorrect ? arps(p.sw.rw, p.rwTempF, formationTemp(inp.depth[i], p.surfF, p.gradF)) : p.sw.rw;
    const sp: SwParams = { ...p.sw, rw };
    const pMax = 0.5 * (1 - csh);
    let phie = clip(porosityAt(p, rhob, nls, dt, csh), 0, pMax);
    let sw = satAt(p, phie, csh, rt, sp);
    if (p.iterate) {
      for (let it = 0; it < 8 && Number.isFinite(sw); it++) {
        const sxo = Math.pow(clip(sw, 0.01, 1), p.sxoExp);
        const next = clip(porosityAt(p, rhob, nls, dt, csh, { sxo, phie }), 0, pMax);
        const done = Math.abs(next - phie) < 1e-5;
        phie = next;
        sw = satAt(p, phie, csh, rt, sp);
        if (done) break;
      }
    }
    if (!Number.isFinite(phie)) continue;
    o.phie[i] = phie;
    o.phit[i] = phie + csh * p.sw.phish;
    o.swLimit[i] = noLaminatedAnswer(p, phie, csh, rt) ? 1 : 0;
    // Without shale-free pore space the logs say nothing about saturation.
    if (phie < 0.01 || csh > 0.9) sw = 1;
    if (Number.isFinite(sw)) {
      o.sw[i] = clip(sw, 0, 1);
      o.swt[i] = swTotal(o.sw[i], { phie, csh }, p.sw.phish);
      o.bvw[i] = phie * o.sw[i];
      o.hpv[i] = phie * (1 - o.sw[i]);
      const s = Math.max(0.02, o.sw[i]);
      const phis = csh < 0.99 ? phie / (1 - csh) : 0;
      if (phie >= 0.01 && csh <= 0.9) o.perm[i] = p.perm === "timur" ? kTimur(phis, s) : p.perm === "tixier" ? kTixier(phis, s) : p.perm === "coates" ? kCoates(phis, s) : Math.pow(10, p.ka + p.kb * phis);
    }
    o.rwa[i] = (rt * Math.pow(Math.max(1e-3, o.phit[i]), p.sw.m)) / p.sw.a;
  }
  return o;
}

export interface Cutoffs { csh: number; phi: number; sw: number }
export interface PaySummary {
  gross: number;
  /** Rock passing the shale and porosity cutoffs. */
  net: number;
  /** Net rock that also passes the saturation cutoff. */
  pay: number;
  ntg: number;
  phi: number;
  sw: number;
  csh: number;
  /** Hydrocarbon pore thickness over the pay (ft). */
  hpt: number;
  /** Hydrocarbon pore thickness over the whole interval, no cutoffs (ft). */
  hptAll: number;
  /** Net rock with no saturation. It adds nothing to pay or hydrocarbon thickness (ft). */
  unknown: number;
}

/** Net and pay sums. `cosDev` converts measured to vertical thickness. */
export function paySummary(depth: Arr, o: Pick<InterpretOutput, "csh" | "phie" | "sw">, top: number, base: number, c: Cutoffs, cosDev = 1): PaySummary {
  let gross = 0, net = 0, pay = 0, sp = 0, sw = 0, sc = 0, hpt = 0, hptAll = 0, unknown = 0;
  const n = depth.length;
  for (let i = 0; i < n; i++) {
    // Each sample owns the interval halfway to its neighbours, cut at the zone limits.
    const a = Math.max(top, i > 0 ? 0.5 * (depth[i] + depth[i - 1]) : depth[i]);
    const b = Math.min(base, i < n - 1 ? 0.5 * (depth[i] + depth[i + 1]) : depth[i]);
    const dz = (b - a) * cosDev;
    if (!(dz > 0)) continue;
    gross += dz;
    const phi = o.phie[i];
    if (!Number.isFinite(phi) || !Number.isFinite(o.csh[i])) continue;
    const s = o.sw[i];
    if (Number.isFinite(s)) hptAll += phi * (1 - s) * dz;
    if (o.csh[i] > c.csh || phi < c.phi) continue;
    net += dz;
    if (!Number.isFinite(s)) unknown += dz;
    if (!(s <= c.sw)) continue;
    pay += dz;
    sp += phi * dz;
    sw += phi * s * dz;
    sc += o.csh[i] * dz;
    hpt += phi * (1 - s) * dz;
  }
  return { gross, net, pay, ntg: gross > 0 ? net / gross : 0, phi: pay > 0 ? sp / pay : NaN, sw: sp > 0 ? sw / sp : NaN, csh: pay > 0 ? sc / pay : NaN, hpt, hptAll, unknown };
}

export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const x = q * (n - 1);
  const i = Math.floor(x);
  return i + 1 < n ? sorted[i] + (x - i) * (sorted[i + 1] - sorted[i]) : sorted[i];
}

/** Small seeded generator so every random result can be reproduced. */
export function rng(seed: number) {
  let s = seed >>> 0;
  const u = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return { u, normal };
}

export interface Uncertainty { grClean: number; grShale: number; rhoma: number; rw: number; m: number; n: number; rsh: number; rhoh: number; rhobSh: number; nphiSh: number }
export const DEFAULT_UNC: Uncertainty = { grClean: 5, grShale: 8, rhoma: 0.01, rw: 0.1, m: 0.05, n: 0.1, rsh: 0.1, rhoh: 0.05, rhobSh: 0.02, nphiSh: 0.02 };

/** Monte Carlo over the parameters (standard deviations; Rw and Rsh are fractional). */
export function monteCarlo(inp: InterpretInput, p: InterpretParams, u: Uncertainty, zone: { top: number; base: number }, cut: Cutoffs, runs: number, cosDev = 1, seed = 1) {
  const r = rng(seed);
  const n = inp.depth.length;
  const sws = Array.from({ length: n }, () => [] as number[]);
  const phis = Array.from({ length: n }, () => [] as number[]);
  const hpt: number[] = [];
  const pay: number[] = [];
  for (let k = 0; k < runs; k++) {
    const q: InterpretParams = {
      ...p,
      grClean: p.grClean + u.grClean * r.normal(),
      grShale: p.grShale + u.grShale * r.normal(),
      rhoma: p.rhoma + u.rhoma * r.normal(),
      rhoh: Math.max(0.05, p.rhoh + u.rhoh * r.normal()),
      rhobSh: p.rhobSh + u.rhobSh * r.normal(),
      nphiSh: p.nphiSh + u.nphiSh * r.normal(),
      sw: { ...p.sw, rw: p.sw.rw * Math.exp(u.rw * r.normal()), rsh: p.sw.rsh * Math.exp(u.rsh * r.normal()), m: p.sw.m + u.m * r.normal(), n: p.sw.n + u.n * r.normal() },
    };
    const o = interpret(inp, q);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(o.sw[i])) sws[i].push(o.sw[i]);
      if (Number.isFinite(o.phie[i])) phis[i].push(o.phie[i]);
    }
    const s = paySummary(inp.depth, o, zone.top, zone.base, cut, cosDev);
    hpt.push(s.hpt);
    pay.push(s.pay);
  }
  const band = (a: number[][], f: number) => Float64Array.from(a.map((v) => quantile(v.sort((x, y) => x - y), f)));
  hpt.sort((a, b) => a - b);
  pay.sort((a, b) => a - b);
  const q3 = (v: number[]) => ({ low: quantile(v, 0.1), mid: quantile(v, 0.5), high: quantile(v, 0.9) });
  return { swLow: band(sws, 0.1), swHigh: band(sws, 0.9), phiLow: band(phis, 0.1), phiHigh: band(phis, 0.9), hpt: q3(hpt), pay: q3(pay), hptAll: hpt };
}
