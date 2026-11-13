// Geometric-factor tables for a centered two-coil induction sonde.
//
// Doll point geometric factor (spacing L, sonde centre at z=0):
//   g(r, z) = (L/2) r^3 / (ρT^3 ρR^3),  ρT² = r² + (z - L/2)²,  ρR² = r² + (z + L/2)²
// normalised so ∫∫ g dr dz = 1.
//
// First-order skin effect: each element is attenuated by exp(-(ρT+ρR)/(2δ)) using
// a background skin depth δ, then the kernel is renormalised to unit total
// (the "skin-effect boost" applied by tool processing, so a homogeneous medium
// still reads true). With δ = ∞ this is the classical Doll kernel.
//
// Tabulated in units where L = 1 (so attenuation enters as k = L/δ):
//   CC(ρ, u) = ∫_{-∞}^{u} ∫_0^{ρ} g dr dz
// so the contribution of any annulus × depth interval is four table lookups.

export interface DollTable {
  lnRhoMin: number;
  dLnRho: number;
  nRho: number;
  rhoMax: number;
  uMin: number;
  du: number;
  nU: number;
  /** k = L/δ (0 = no skin effect). */
  k: number;
  /** CC[iu * nRho + irho] for finite ρ. */
  cc: Float32Array;
  /** CC(∞, u) on the u grid. */
  ccInf: Float64Array;
}

const N_RHO = 260;
const RHO_MIN = 1e-3;
const RHO_MAX = 1e3;
const U_MAX = 40;
const DU = 0.04;

/** Integrated vertical factor ∫_0^∞ g dr for L = 1, no skin effect. */
export function gz(u: number): number {
  const a = Math.abs(u);
  return a <= 0.5 ? 0.5 : 1 / (8 * a * a);
}

/** ∫_{-∞}^{u} gz for the unattenuated kernel. */
export function ccInfinite(u: number): number {
  if (u === -Infinity) return 0;
  if (u === Infinity) return 1;
  if (u < -0.5) return 1 / (8 * -u);
  if (u <= 0.5) return 0.25 + 0.5 * (u + 0.5);
  return 1 - 1 / (8 * u);
}

export function buildDollTable(k = 0): DollTable {
  const lnRhoMin = Math.log(RHO_MIN);
  const dLnRho = (Math.log(RHO_MAX) - lnRhoMin) / (N_RHO - 1);
  const nU = Math.round((2 * U_MAX) / DU) + 1;
  const uMin = -U_MAX;
  const rho = new Float64Array(N_RHO);
  for (let i = 0; i < N_RHO; i++) rho[i] = Math.exp(lnRhoMin + i * dLnRho);

  // Radial cumulative C(ρ, u) per row, trapezoid in ln ρ (dρ = ρ dlnρ).
  const C = new Float64Array(nU * N_RHO);
  const rowTotal = new Float64Array(nU);
  for (let iu = 0; iu < nU; iu++) {
    const u = uMin + iu * DU;
    const a2 = (u - 0.5) * (u - 0.5);
    const b2 = (u + 0.5) * (u + 0.5);
    let prev = 0;
    let acc = 0;
    for (let i = 0; i < N_RHO; i++) {
      const r = rho[i];
      const r2 = r * r;
      const dt = Math.sqrt(r2 + a2);
      const dr = Math.sqrt(r2 + b2);
      let f = (0.5 * r2 * r2) / (dt * dt * dt * dr * dr * dr); // g·ρ
      if (k > 0) f *= Math.exp(-0.5 * k * (dt + dr));
      if (i > 0) acc += 0.5 * (f + prev) * dLnRho;
      prev = f;
      C[iu * N_RHO + i] = acc;
    }
    if (k === 0) {
      // Pin each row to the analytic total; the sliver beyond ρmax is negligible.
      const total = gz(u);
      if (acc > 0) {
        const s = total / acc;
        for (let i = 0; i < N_RHO; i++) C[iu * N_RHO + i] *= s;
      }
      rowTotal[iu] = total;
    } else {
      rowTotal[iu] = acc;
    }
  }

  // Cumulative in u.
  const cc = new Float32Array(nU * N_RHO);
  const ccInf = new Float64Array(nU);
  // Mass below uMin: analytic for k=0 (lumped at ρ=∞), negligible when attenuated.
  const tailLo = k === 0 ? ccInfinite(uMin) : 0;
  let accInf = tailLo;
  ccInf[0] = accInf;
  for (let iu = 1; iu < nU; iu++) {
    accInf += 0.5 * (rowTotal[iu] + rowTotal[iu - 1]) * DU;
    ccInf[iu] = accInf;
  }
  for (let i = 0; i < N_RHO; i++) {
    let acc = 0;
    let prev = C[i];
    for (let iu = 1; iu < nU; iu++) {
      const cur = C[iu * N_RHO + i];
      acc += 0.5 * (cur + prev) * DU;
      prev = cur;
      cc[iu * N_RHO + i] = acc;
    }
  }
  const tailHi = k === 0 ? 1 - ccInfinite(uMin + (nU - 1) * DU) : 0;
  const total = accInf + tailHi;
  // Renormalise to unit total (skin-effect boost). For k = 0 total ≈ 1 already.
  const s = 1 / total;
  for (let j = 0; j < cc.length; j++) cc[j] *= s;
  for (let iu = 0; iu < nU; iu++) ccInf[iu] *= s;
  return { lnRhoMin, dLnRho, nRho: N_RHO, rhoMax: RHO_MAX, uMin, du: DU, nU, k, cc, ccInf };
}

function lookupInf(t: DollTable, u: number): number {
  if (t.k === 0) return ccInfinite(u);
  if (u === -Infinity || u <= t.uMin) return 0;
  const f = (u - t.uMin) / t.du;
  if (f >= t.nU - 1) return 1;
  const i0 = Math.floor(f);
  const w = f - i0;
  return t.ccInf[i0] * (1 - w) + t.ccInf[i0 + 1] * w;
}

/** CC(ρ, u) for L = 1. ρ may be Infinity; u may be ±Infinity. */
export function lookupCC(t: DollTable, rho: number, u: number): number {
  if (rho <= 0) return 0;
  if (!(rho < t.rhoMax)) return lookupInf(t, u);
  if (u === -Infinity || u <= t.uMin) return 0;
  const uMax = t.uMin + (t.nU - 1) * t.du;
  const fu = u >= uMax ? t.nU - 1 : (u - t.uMin) / t.du;
  const lr = Math.log(rho);
  if (lr <= t.lnRhoMin) return 0;
  const fr = (lr - t.lnRhoMin) / t.dLnRho;
  const i0 = Math.min(Math.floor(fu), t.nU - 2);
  const k0 = Math.min(Math.floor(fr), t.nRho - 2);
  const wu = Math.min(1, fu - i0);
  const wr = fr - k0;
  const n = t.nRho;
  const c = t.cc;
  const a = c[i0 * n + k0] * (1 - wr) + c[i0 * n + k0 + 1] * wr;
  const b = c[(i0 + 1) * n + k0] * (1 - wr) + c[(i0 + 1) * n + k0 + 1] * wr;
  return a * (1 - wu) + b * wu;
}

// ---- Radial columns: CC(ρ, ·) pre-interpolated in ρ for a fixed radius ----
// During a drag the zone radii don't change, so each lookup becomes a 1D
// interpolation in u (no log, no 2D blend).

export interface Column {
  t: DollTable;
  /** null → ρ = ∞ (use lookupInf). */
  v: Float32Array | null;
}

const colCache = new Map<string, Column>();

export function getColumn(t: DollTable, rho: number): Column {
  if (!(rho < t.rhoMax)) return { t, v: null };
  const key = `${t.k}|${rho}`;
  let c = colCache.get(key);
  if (c) return c;
  const v = new Float32Array(t.nU);
  const lr = Math.log(rho);
  if (lr > t.lnRhoMin) {
    const fr = (lr - t.lnRhoMin) / t.dLnRho;
    const k0 = Math.min(Math.floor(fr), t.nRho - 2);
    const wr = fr - k0;
    const n = t.nRho;
    for (let iu = 0; iu < t.nU; iu++) v[iu] = t.cc[iu * n + k0] * (1 - wr) + t.cc[iu * n + k0 + 1] * wr;
  }
  c = { t, v };
  colCache.set(key, c);
  if (colCache.size > 4000) colCache.delete(colCache.keys().next().value as string);
  return c;
}

export function lookupColumn(c: Column, u: number): number {
  const t = c.t;
  if (!c.v) return lookupInf(t, u);
  if (u === -Infinity || u <= t.uMin) return 0;
  const f = (u - t.uMin) / t.du;
  if (f >= t.nU - 1) return c.v[t.nU - 1];
  const i0 = f | 0;
  const w = f - i0;
  return c.v[i0] + (c.v[i0 + 1] - c.v[i0]) * w;
}

// ---- Table cache keyed by (k quantised) ----

const cache = new Map<number, DollTable>();
const CACHE_MAX = 40;

/** Quantise k = L/δ to ~8% steps so tables are reused while editing. */
export function quantiseK(k: number): number {
  if (!(k > 1e-4)) return 0;
  const step = Math.log(1.08);
  return Math.exp(Math.round(Math.log(k) / step) * step);
}

export function getTable(k: number): DollTable {
  const kq = quantiseK(k);
  let t = cache.get(kq);
  if (t) {
    cache.delete(kq);
    cache.set(kq, t);
    return t;
  }
  t = buildDollTable(kq);
  cache.set(kq, t);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as number);
  return t;
}

/** Skin depth (inches) for resistivity ρ (ohm·m) at frequency f (Hz). */
export function skinDepthIn(rhoOhmM: number, freqHz: number): number {
  const deltaM = 503.3 * Math.sqrt(rhoOhmM / freqHz);
  return deltaM * 39.37;
}
