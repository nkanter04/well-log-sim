// Live-tier simulation: fast approximate responses, recomputed on every edit.
//
// Induction: Doll geometric-factor (Born) response of a two-coil sonde over a
//   layered model with borehole, flushed zone and virgin zone, with first-order
//   skin-effect attenuation from a background skin depth (then boosted).
// Laterolog: radial pseudo-geometric factor J(ri) in series + Gaussian vertical
//   averaging of resistivity. Borehole effect ignored.

import { bedSpan, type EarthModel, type ToolSpec } from "../model/types";
import { getColumn, getTable, lookupColumn, skinDepthIn, type Column } from "./dollKernel";
import { BASIS_SPACINGS, designWeights, N_TAPS_HALF, TAP_STEP_FT } from "./arrayInduction";

const FT_TO_IN = 12;
export const INDUCTION_FREQ_HZ = 20000;

/** Background skin depth (in): geometric mean of bed Rt at the tool frequency. */
export function backgroundSkinDepth(model: EarthModel, freqHz = INDUCTION_FREQ_HZ): number {
  let s = 0;
  for (const b of model.beds) s += Math.log(b.rt);
  return skinDepthIn(Math.exp(s / model.beds.length), freqHz);
}

/** Apparent conductivity (S/m) of a two-coil induction sonde at each depth. */
export function simulateInduction(
  model: EarthModel,
  spacingIn: number,
  depths: Float64Array,
  /** Remove the mud signal (as array-tool processing does with known caliper and Rm). */
  boreholeCorrected = false,
  /** Background skin depth (in); Infinity disables skin effect. */
  skinDepth = Infinity,
  /**
   * Only beds overlapping z0 ± windowFt contribute. Beds entirely outside are
   * skipped: their contribution is the far-field ∝ L tail that focused array
   * weights cancel (Σ w·L = 0), so arrays lose nothing measurable.
   */
  windowFt = Infinity,
): Float64Array {
  const t = getTable(spacingIn / skinDepth);
  const L = spacingIn;
  const rb = model.borehole.diameter / 2;
  const sm = 1 / model.borehole.rm;
  const out = new Float64Array(depths.length);
  const nb = model.beds.length;
  // Per-bed zones as (radial column, conductivity), innermost first. Using the
  // identity Σ_zones σ_z (CC_out − CC_in) = Σ_zones (σ_z − σ_{z+1}) CC_out(z) + σ_last·CC_∞
  // we store per-bed coefficient/column pairs.
  const rhoOf = (r: number) => (Number.isFinite(r) ? r / L : Infinity);
  const beds = model.beds.map((b, j) => {
    const invaded = b.ri > rb;
    // With borehole correction the mud column is replaced by the adjacent formation.
    const sb = boreholeCorrected ? 1 / (invaded ? b.rxo : b.rt) : sm;
    const radii = [rb];
    const sig = [sb];
    if (invaded) {
      radii.push(b.ri);
      sig.push(1 / b.rxo);
    }
    radii.push(Infinity);
    sig.push(1 / b.rt);
    const cols: Column[] = [];
    const coef: number[] = [];
    for (let z = 0; z < radii.length; z++) {
      const c = sig[z] - (z + 1 < sig.length ? sig[z + 1] : 0);
      if (c === 0) continue;
      cols.push(getColumn(t, rhoOf(radii[z])));
      coef.push(c);
    }
    const [top, bot] = bedSpan(model, j);
    return { cols, coef, top, bot };
  });

  const bnd = model.boundaries;
  for (let i = 0; i < depths.length; i++) {
    const z0 = depths[i];
    let sa = 0;
    const jLo = Number.isFinite(windowFt) ? bedIndexAt(bnd, z0 - windowFt) : 0;
    const jHi = Number.isFinite(windowFt) ? bedIndexAt(bnd, z0 + windowFt) : nb - 1;
    for (let j = jLo; j <= jHi; j++) {
      const bd = beds[j];
      const uTop = bd.top === -Infinity ? -Infinity : ((bd.top - z0) * FT_TO_IN) / L;
      const uBot = bd.bot === Infinity ? Infinity : ((bd.bot - z0) * FT_TO_IN) / L;
      for (let z = 0; z < bd.cols.length; z++) {
        const c = bd.cols[z];
        sa += bd.coef[z] * (lookupColumn(c, uBot) - lookupColumn(c, uTop));
      }
    }
    out[i] = sa;
  }
  return out;
}

/** Index of the bed containing depth z (boundaries sorted ascending). */
export function bedIndexAt(boundaries: number[], z: number): number {
  let lo = 0;
  let hi = boundaries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boundaries[mid] <= z) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Radial pseudo-geometric factor for a laterolog: fraction of response from r < ri. */
export function laterologJ(ri: number, rb: number, scale: number): number {
  if (ri <= rb) return 0;
  return 1 - Math.exp(-(ri - rb) / scale);
}

export function simulateLaterolog(
  model: EarthModel,
  radialScale: number,
  verticalResFt: number,
  depths: Float64Array,
): Float64Array {
  const rb = model.borehole.diameter / 2;
  const nb = model.beds.length;
  const bedRa = model.beds.map((b) => {
    const J = laterologJ(b.ri, rb, radialScale);
    return J * b.rxo + (1 - J) * b.rt;
  });
  const sigma = verticalResFt / 2.3548;
  const out = new Float64Array(depths.length);
  // Gaussian-weighted series average: each bed contributes Ra × fraction of the
  // Gaussian lying in that bed (difference of erf).
  const win = 6 * sigma; // Gaussian mass beyond ±6σ is ~1e-9
  for (let i = 0; i < depths.length; i++) {
    const z0 = depths[i];
    let acc = 0;
    let wsum = 0;
    const jLo = bedIndexAt(model.boundaries, z0 - win);
    const jHi = Math.min(nb - 1, bedIndexAt(model.boundaries, z0 + win));
    for (let j = jLo; j <= jHi; j++) {
      const [top, bot] = bedSpan(model, j);
      const w = normCdf((bot - z0) / sigma) - normCdf((top - z0) / sigma);
      if (w > 1e-12) {
        acc += w * bedRa[j];
        wsum += w;
      }
    }
    out[i] = wsum > 0 ? acc / wsum : NaN;
  }
  return out;
}

function normCdf(x: number): number {
  if (x === Infinity) return 1;
  if (x === -Infinity) return 0;
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

// Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7).
function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-a * a);
  return s * y;
}

export interface SimCurve {
  toolId: string;
  /** Apparent resistivity (ohm·m). */
  values: Float64Array;
}

export interface SimOptions {
  /** First-order skin effect for unfocused two-coil tools. */
  skinEffect: boolean;
}

export function simulateAll(
  model: EarthModel,
  tools: ToolSpec[],
  depths: Float64Array,
  opts: SimOptions = { skinEffect: true },
): SimCurve[] {
  const out: SimCurve[] = [];
  const delta = opts.skinEffect ? backgroundSkinDepth(model) : Infinity;
  // Basis two-coil responses on an internal grid (step = half a filter tap),
  // shared by every array-induction curve.
  let basis: { grid: Float64Array; curves: Float64Array[] } | null = null;
  const sub = 2; // internal samples per tap
  const h = TAP_STEP_FT / sub;
  for (const tool of tools) {
    if (!tool.enabled) continue;
    if (tool.kind === "arrayInduction") {
      if (!basis) {
        const pad = (N_TAPS_HALF + 1) * TAP_STEP_FT;
        const g0 = Math.floor((depths[0] - pad) / h) * h;
        const n = Math.ceil((depths[depths.length - 1] + pad - g0) / h) + 1;
        const grid = new Float64Array(n);
        for (let i = 0; i < n; i++) grid[i] = g0 + i * h;
        // Array curves use the Doll (Born) kernel their weights were designed on;
        // tail cancellation already removes the distant-shoulder bias that skin
        // effect would otherwise suppress.
        // One shared window for every spacing, so all basis curves see the same
        // beds; the omitted far field is then the ∝L tail the weights cancel.
        const W = (12 * BASIS_SPACINGS[BASIS_SPACINGS.length - 1]) / 12 + 5;
        basis = {
          grid,
          curves: BASIS_SPACINGS.map((L) => simulateInduction(model, L, grid, true, Infinity, W)),
        };
      }
      const { w, nTaps } = designWeights(tool.doi);
      const { grid, curves } = basis;
      const n = grid.length;
      const comb = new Float64Array(n).fill(NaN);
      const reach = N_TAPS_HALF * sub;
      for (let i = reach; i < n - reach; i++) {
        let s = 0;
        for (let k = 0; k < curves.length; k++) {
          const ck = curves[k];
          const base = k * nTaps;
          for (let j = 0; j < nTaps; j++) s += w[base + j] * ck[i + (j - N_TAPS_HALF) * sub];
        }
        comb[i] = s;
      }
      const r = new Float64Array(depths.length);
      for (let i = 0; i < depths.length; i++) {
        const f = (depths[i] - grid[0]) / h;
        const i0 = Math.max(0, Math.min(n - 2, Math.floor(f)));
        const t = f - i0;
        const s = comb[i0] * (1 - t) + comb[i0 + 1] * t;
        r[i] = s > 0 ? 1 / s : NaN;
      }
      out.push({ toolId: tool.id, values: r });
    } else if (tool.kind === "induction") {
      const s = simulateInduction(model, tool.spacing, depths, false, delta);
      const r = new Float64Array(s.length);
      for (let i = 0; i < s.length; i++) r[i] = s[i] > 0 ? 1 / s[i] : NaN;
      out.push({ toolId: tool.id, values: r });
    } else {
      out.push({ toolId: tool.id, values: simulateLaterolog(model, tool.radialScale, tool.verticalRes, depths) });
    }
  }
  return out;
}
