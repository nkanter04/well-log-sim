// Layer-by-layer inversion: finds bed properties whose simulated logs match the
// field logs, so shoulder-bed and invasion effects are removed.
import type { Bed, EarthModel, ToolSpec } from "../model/types";
import { bedSpan } from "../model/types";
import { bedIndexAt, simulateAll } from "../physics/live";
import { applyComposition, layerAverage, simulateNuclear, type NucCurve } from "../physics/nuclear";
import { sample, solveLM, type Chain, type Fit, type Problem } from "./optim";

export interface LayerDatum {
  /** Tool id of a live resistivity tool, or a nuclear curve id. */
  id: string;
  kind: "res" | "nuc";
  values: Float64Array;
  /** Noise: decades for resistivity, curve units otherwise. */
  sigma: number;
}
export type LayerMode = "resistivity" | "composition" | "property";
export interface LayerSetup {
  mode: LayerMode;
  model: EarthModel;
  tools: ToolSpec[];
  depths: Float64Array;
  data: LayerDatum[];
  /** Beds to solve for, inclusive. */
  first: number;
  last: number;
  invertRi: boolean;
  /** Keep rxo and ri fixed at the starting model. */
  noInvasion: boolean;
  /** Property mode: vertical resolution (ft) and limits. */
  vres?: number;
  range?: [number, number];
  iterations: number;
  mcmc: number;
}
export interface LayerResult {
  model: EarthModel;
  names: string[];
  /** [bed - first][param] */
  value: number[][];
  sd: number[][];
  chain: { low: number[][]; high: number[][]; accept: number } | null;
  misfit: number;
  history: number[];
  predicted: Record<string, Float64Array>;
}

interface Param { name: string; lo: number; hi: number; get: (b: Bed) => number; set: (b: Bed, v: number) => Bed; out: (v: number) => number }

function parameters(s: LayerSetup): Param[] {
  const rb = s.model.borehole.diameter / 2;
  const L = Math.log10;
  if (s.mode === "resistivity") {
    const ps: Param[] = [{ name: "Rt", lo: -1.3, hi: 3.5, get: (b) => L(b.rt), set: (b, v) => ({ ...b, comp: undefined, rt: 10 ** v }), out: (v) => 10 ** v }];
    if (!s.noInvasion) {
      ps.push({ name: "Rxo", lo: -1.3, hi: 3.5, get: (b) => L(b.rxo), set: (b, v) => ({ ...b, rxo: 10 ** v }), out: (v) => 10 ** v });
      if (s.invertRi) ps.push({ name: "ri", lo: rb + 0.5, hi: 90, get: (b) => (b.ri > rb ? b.ri : rb + 8), set: (b, v) => ({ ...b, ri: v }), out: (v) => v });
    }
    return ps;
  }
  const c = (k: "phis" | "csh" | "sw", name: string, lo: number, hi: number): Param => ({
    name, lo, hi,
    get: (b) => b.comp?.[k] ?? 0.5 * (lo + hi),
    set: (b, v) => ({ ...b, comp: { ...b.comp!, [k]: v, ...(k === "sw" ? { sxo: Math.max(v, b.comp!.sxo >= b.comp!.sw ? Math.pow(v, 0.2) : v) } : {}) } }),
    out: (v) => v,
  });
  return [c("phis", "Sandstone porosity", 0.01, 0.42), c("csh", "Shale volume", 0, 1), c("sw", "Water saturation", 0.03, 1)];
}

export function invertLayers(s: LayerSetup, progress?: (f: number, note: string) => void): LayerResult {
  if (s.mode === "property") return invertProperty(s, progress);
  const ps = parameters(s);
  const nb = s.last - s.first + 1;
  const np = ps.length;
  const n = nb * np;
  const nd = s.depths.length;
  const build = (x: ArrayLike<number>): EarthModel => {
    const beds = s.model.beds.slice();
    for (let j = 0; j < nb; j++) {
      let b = beds[s.first + j];
      ps.forEach((p, k) => (b = p.set(b, x[j * np + k])));
      beds[s.first + j] = b;
    }
    const m = { ...s.model, beds };
    return s.mode === "composition" ? applyComposition(m) : m;
  };
  const res = s.data.filter((d) => d.kind === "res");
  const nuc = s.data.filter((d) => d.kind === "nuc");
  const tools = s.tools.map((t) => ({ ...t, enabled: res.some((d) => d.id === t.id) }));
  const forward = (m: EarthModel): Record<string, Float64Array> => {
    const out: Record<string, Float64Array> = {};
    if (res.length) for (const c of simulateAll(m, tools, s.depths, { skinEffect: false })) out[c.toolId] = c.values;
    if (nuc.length) Object.assign(out, simulateNuclear(m, nuc.map((d) => d.id as NucCurve), s.depths));
    return out;
  };
  const residual = (x: Float64Array) => {
    const f = forward(build(x));
    const r = new Float64Array(nd * s.data.length);
    s.data.forEach((d, q) => {
      const y = f[d.id];
      for (let i = 0; i < nd; i++) {
        const o = d.values[i];
        r[q * nd + i] = !Number.isFinite(o) ? NaN : d.kind === "res" ? (o > 0 ? (y[i] > 0 ? (Math.log10(y[i]) - Math.log10(o)) / d.sigma : 40) : NaN) : (y[i] - o) / d.sigma;
      }
    });
    return r;
  };
  // Beds whose zones of influence do not overlap are perturbed in one simulation.
  const reach = res.length ? 14 : 5;
  const colors: number[][] = [];
  for (let j = 0; j < nb; j++) {
    const top = bedSpan(s.model, s.first + j)[0];
    let c = colors.findIndex((g) => bedSpan(s.model, s.first + g[g.length - 1])[1] + 2 * reach < top);
    if (c < 0) c = colors.push([]) - 1;
    colors[c].push(j);
  }
  const nearest = colors.map((g) =>
    Int32Array.from(s.depths, (z) => {
      for (const j of g) {
        const [a, b] = bedSpan(s.model, s.first + j);
        if (z >= a - reach && z <= b + reach) return j;
      }
      return -1;
    }),
  );
  const groups: number[][] = [];
  const meta: Array<[number, number]> = [];
  colors.forEach((g, c) => ps.forEach((_, k) => {
    groups.push(g.map((j) => j * np + k));
    meta.push([c, k]);
  }));
  const problem: Problem = {
    x0: Float64Array.from({ length: n }, (_, i) => Math.min(ps[i % np].hi, Math.max(ps[i % np].lo, ps[i % np].get(s.model.beds[s.first + Math.floor(i / np)])))),
    lo: Float64Array.from({ length: n }, (_, i) => ps[i % np].lo),
    hi: Float64Array.from({ length: n }, (_, i) => ps[i % np].hi),
    // Weak pull to the starting model, half the allowed range.
    prior: Float64Array.from({ length: n }, (_, i) => 0.5 * (ps[i % np].hi - ps[i % np].lo)),
    residual,
    groups,
    owner: (g, k) => {
      const [c, q] = g >= 0 ? meta[g] : [-1 - g, 0];
      const j = nearest[c][k % nd];
      return j < 0 ? -1 : j * np + q;
    },
  };
  const fit: Fit = solveLM(problem, s.iterations, (i, m) => progress?.((s.mcmc ? 0.4 : 0.95) * (i / s.iterations), `Iteration ${i}: misfit ${m.toFixed(2)}`));
  let chain: Chain | null = null;
  if (s.mcmc > 0) {
    const blocks = colors.map((g) => g.map((j) => ps.map((_, k) => j * np + k)));
    chain = sample(problem, fit, blocks, s.mcmc, (f) => progress?.(0.4 + 0.6 * f, `Sampling ${Math.round(f * 100)} %`));
  }
  const model = build(fit.x);
  const grid = (v: ArrayLike<number>, f: (k: number, x: number, i: number) => number) =>
    Array.from({ length: nb }, (_, j) => ps.map((_, k) => f(k, v[j * np + k], j * np + k)));
  return {
    model,
    names: ps.map((p) => p.name),
    value: grid(fit.x, (k, x) => ps[k].out(x)),
    // Resistivity errors are reported as a factor (10^sd).
    sd: grid(fit.sd, (k, x) => (s.mode === "resistivity" && k < 2 ? 10 ** x : x)),
    chain: chain && { low: grid(chain.low, (k, x) => ps[k].out(x)), high: grid(chain.high, (k, x) => ps[k].out(x)), accept: chain.accept },
    misfit: fit.misfit,
    history: fit.history,
    predicted: forward(model),
  };
}

/** Removes shoulder-bed smoothing from any one log: one value per bed. */
function invertProperty(s: LayerSetup, progress?: (f: number, note: string) => void): LayerResult {
  const d = s.data[0];
  const vres = s.vres ?? 2;
  const nb = s.last - s.first + 1;
  const [lo, hi] = s.range ?? [Math.min(...d.values.filter(Number.isFinite)), Math.max(...d.values.filter(Number.isFinite))];
  const pad = 0.5 * (hi - lo || 1);
  const start = new Float64Array(nb);
  for (let j = 0; j < nb; j++) {
    const [a, b] = bedSpan(s.model, s.first + j);
    let t = 0, c = 0;
    s.depths.forEach((z, i) => {
      if (z > a && z < b && Number.isFinite(d.values[i])) {
        t += d.values[i];
        c++;
      }
    });
    start[j] = c ? t / c : 0.5 * (lo + hi);
  }
  const forward = (x: ArrayLike<number>) => {
    const v = s.model.beds.map((_, i) => x[Math.min(nb - 1, Math.max(0, i - s.first))]);
    return layerAverage(s.model, v, vres, s.depths);
  };
  const p: Problem = {
    x0: start,
    lo: new Float64Array(nb).fill(lo - pad),
    hi: new Float64Array(nb).fill(hi + pad),
    prior: new Float64Array(nb).fill(hi - lo || 1),
    residual: (x) => forward(x).map((y, i) => (y - d.values[i]) / d.sigma),
  };
  const f = solveLM(p, s.iterations, (i) => progress?.(i / s.iterations, `Iteration ${i}`));
  return {
    model: s.model, names: [d.id], value: Array.from(f.x, (x) => [x]), sd: Array.from(f.sd, (x) => [x]),
    chain: null, misfit: f.misfit, history: f.history, predicted: { [d.id]: forward(f.x) },
  };
}
export { bedIndexAt };
