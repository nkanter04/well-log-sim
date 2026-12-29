// Joint inversion of several logs for shale volume, porosity and saturation,
// using the same composition → properties chain as the simulator.
import { rockProps, type Composition, type Environment, type RockClass } from "../petro/compose";
import { solveLM, sample, type Problem } from "./optim";

export type JointLog = "rhob" | "nphi" | "gr" | "pef" | "dt" | "rt" | "rv";
export const JOINT_LOGS: Array<{ id: JointLog; name: string; sigma: number; unit: string }> = [
  { id: "rhob", name: "Bulk density", sigma: 0.02, unit: "g/cc" },
  { id: "nphi", name: "Neutron (limestone)", sigma: 0.02, unit: "v/v" },
  { id: "rt", name: "Deep resistivity (Rh)", sigma: 0.05, unit: "decades" },
  { id: "rv", name: "Vertical resistivity (Rv)", sigma: 0.08, unit: "decades" },
  { id: "gr", name: "Gamma ray", sigma: 10, unit: "API" },
  { id: "pef", name: "Photoelectric factor", sigma: 0.2, unit: "b/e" },
  { id: "dt", name: "Compressional slowness", sigma: 3, unit: "µs/ft" },
];

/** Measured readings opposite pure shale. Replaces the calculated shale response. */
export type ShalePoint = Partial<Record<JointLog, number>>;

export interface JointSetup {
  base: Composition;
  cls: RockClass;
  env: Environment;
  logs: JointLog[];
  sigma: Partial<Record<JointLog, number>>;
  grClean: number;
  grShale: number;
  shale: ShalePoint;
  /** Flushed-zone saturation = Sw^exp for the shallow-reading logs; 1 = no invasion. */
  sxoExp: number;
  bounds: { phi: [number, number]; csh: [number, number]; sw: [number, number] };
}
/** Below this shale-free porosity the logs carry no information on saturation. */
export const MIN_PHIE = 0.02;

/** Predicted logs for porosity, shale and saturation. Resistivities are log10. */
export function predict(s: JointSetup, phis: number, csh: number, sw: number): Record<JointLog, number> {
  const c = { ...s.base, phis, csh, sw, sxo: Math.pow(sw, s.sxoExp) };
  const p = rockProps(c, s.cls, s.env);
  const cal = shaleCorrection(s);
  const z = s.sxoExp === 1 ? p.virgin : p.flushed;
  const v = p.csh;
  return {
    rhob: z.rhob + v * cal.rhob,
    nphi: z.nphi + v * cal.nphi,
    pef: z.pef + v * cal.pef,
    dt: z.dtc + v * cal.dt,
    gr: s.grClean + v * (s.grShale - s.grClean),
    rt: Math.log10(p.virgin.rh),
    rv: Math.log10(p.virgin.rv),
  };
}
const corr = new WeakMap<JointSetup, { rhob: number; nphi: number; pef: number; dt: number }>();
function shaleCorrection(s: JointSetup) {
  let k = corr.get(s);
  if (!k) {
    const p = rockProps({ ...s.base, structure: "laminated", csh: 1, sw: 1, sxo: 1 }, s.cls, s.env).virgin;
    const d = (m: number | undefined, c: number) => (m !== undefined && Number.isFinite(m) ? m - c : 0);
    k = { rhob: d(s.shale.rhob, p.rhob), nphi: d(s.shale.nphi, p.nphi), pef: d(s.shale.pef, p.pef), dt: d(s.shale.dt, p.dtc) };
    corr.set(s, k);
  }
  return k;
}

export function pointProblem(s: JointSetup, d: Partial<Record<JointLog, number>>): Problem {
  const { phi, csh, sw } = s.bounds;
  const disp = s.base.structure === "dispersed";
  const gI = d.gr !== undefined && s.logs.includes("gr") ? (d.gr - s.grClean) / (s.grShale - s.grClean) : 0.3;
  const c0 = Math.min(csh[1], Math.max(csh[0], gI));
  const pd = d.rhob !== undefined ? (2.65 - d.rhob) / 1.65 : 0.2;
  return {
    x0: [Math.min(phi[1], Math.max(phi[0] + 0.01, disp ? pd + c0 : pd / Math.max(0.3, 1 - 0.8 * c0))), c0, 0.5 * (sw[0] + sw[1])],
    lo: [phi[0], csh[0], sw[0]],
    hi: [phi[1], csh[1], sw[1]],
    residual: (x) => {
      const p = predict(s, x[0], x[1], x[2]);
      return Float64Array.from(s.logs, (l) => {
        const m = d[l];
        if (m === undefined || !Number.isFinite(m)) return NaN;
        const obs = l === "rt" || l === "rv" ? Math.log10(m) : m;
        return (p[l] - obs) / (s.sigma[l] ?? JOINT_LOGS.find((j) => j.id === l)!.sigma);
      });
    },
  };
}

export interface JointResult {
  csh: Float64Array; phie: Float64Array; phit: Float64Array; sw: Float64Array;
  cshSd: Float64Array; phieSd: Float64Array; swSd: Float64Array;
  misfit: Float64Array;
  fit: Partial<Record<JointLog, Float64Array>>;
}

export function blankJoint(logs: JointLog[], n: number): JointResult {
  const mk = () => new Float64Array(n).fill(NaN);
  const o: JointResult = { csh: mk(), phie: mk(), phit: mk(), sw: mk(), cshSd: mk(), phieSd: mk(), swSd: mk(), misfit: mk(), fit: {} };
  for (const l of logs) o.fit[l] = mk();
  return o;
}

/** Depth-by-depth inversion. Fewer measured logs than unknowns leaves a sample blank.
 * With holdCsh the shale volume is taken as known, and only porosity and saturation are solved. */
export function invertPoints(s: JointSetup, data: Partial<Record<JointLog, Float64Array>>, n: number, progress?: (f: number) => void, holdCsh?: Float64Array): JointResult {
  const o = blankJoint(s.logs, n);
  let prev: Float64Array | null = null;
  for (let i = 0; i < n; i++) {
    if (progress && i % 50 === 0) progress(i / n);
    const d: Partial<Record<JointLog, number>> = {};
    let m = 0;
    for (const l of s.logs) {
      const v = data[l]?.[i];
      if (v !== undefined && Number.isFinite(v) && (!(l === "rt" || l === "rv") || v > 0)) {
        d[l] = v;
        m++;
      }
    }
    const v0 = holdCsh?.[i];
    const held = v0 !== undefined && Number.isFinite(v0);
    if (m < (held ? 2 : 3)) {
      prev = null;
      continue;
    }
    const c0 = held ? Math.min(0.998, Math.max(0.002, v0)) : 0;
    const p = pointProblem(held ? { ...s, bounds: { ...s.bounds, csh: [c0 - 0.001, c0 + 0.001] } } : s, d);
    let f = solveLM(p, 20);
    // A second start from the neighbouring answer guards against local minima.
    if (prev && f.misfit > 0.5) {
      const g = solveLM({ ...p, x0: prev }, 20);
      if (g.misfit < f.misfit) f = g;
    }
    prev = f.x;
    const [phis, csh, sw] = f.x;
    const r = rockProps({ ...s.base, phis, csh, sw, sxo: sw }, s.cls, s.env);
    o.csh[i] = r.csh;
    o.phie[i] = r.phie;
    o.phit[i] = r.phit;
    o.sw[i] = r.phie < MIN_PHIE ? 1 : sw;
    o.cshSd[i] = f.sd[1];
    o.phieSd[i] = s.base.structure === "laminated" ? Math.hypot(f.sd[0] * (1 - csh), f.sd[1] * phis) : f.sd[0];
    o.swSd[i] = r.phie < MIN_PHIE ? NaN : f.sd[2];
    o.misfit[i] = f.misfit;
    const q = predict(s, phis, csh, sw);
    for (const l of s.logs) o.fit[l]![i] = l === "rt" || l === "rv" ? 10 ** q[l] : q[l];
  }
  return o;
}

/** Full posterior at one depth (for the uncertainty plot). */
export function samplePoint(s: JointSetup, d: Partial<Record<JointLog, number>>, steps = 6000) {
  const p = pointProblem(s, d);
  const f = solveLM(p, 25);
  return { fit: f, chain: sample({ ...p, owner: () => 0 }, f, [[[0, 1, 2]]], steps) };
}
