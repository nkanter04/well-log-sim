// 2D (axisymmetric) finite-volume DC solver for a focused dual laterolog in a
// borehole with invasion and horizontal, transversely isotropic beds.
//
// Generic nine-electrode sonde, symmetric about A0. Three unit-current solutions
// are superposed so the monitor electrodes sit at equal potential:
//   deep:    A1 and A2 share a potential; current returns at infinity
//   shallow: A2 is the return for A0 and A1
import { bedSpan, type EarthModel } from "../model/types";

const TOOL_R = 1.8; // in
const E = {
  a0: [0, 6],
  m1: 11,
  m2: 17,
  a1: [23, 41],
  a2: [60, 170],
};

/** Cell edges: fine near the sonde, growing outward. */
function zEdges(): Float64Array {
  const half: number[] = [0];
  let h = 2;
  while (half[half.length - 1] < 40) half.push(half[half.length - 1] + h);
  while (half[half.length - 1] < 4000) half.push(half[half.length - 1] + (h *= 1.18));
  return Float64Array.from([...half.slice(1).reverse().map((x) => -x), ...half]);
}
function rEdges(): Float64Array {
  const e = [TOOL_R];
  let h = 0.55;
  while (e[e.length - 1] < 4000) e.push(e[e.length - 1] + (h *= e[e.length - 1] < 8 ? 1.05 : 1.22));
  return Float64Array.from(e);
}
const ZE = zEdges();
const RE = rEdges();
const NZ = ZE.length - 1;
const NR = RE.length - 1;
const ZC = Float64Array.from({ length: NZ }, (_, k) => 0.5 * (ZE[k] + ZE[k + 1]));
const RC = Float64Array.from({ length: NR }, (_, i) => Math.sqrt(RE[i] * RE[i + 1]));

export interface Zones { top: number; bot: number; r: number[]; sh: number[]; sv: number[] }

/** Radial zones per bed (inches), innermost first; depths stay in ft. */
export function bedZones(m: EarthModel): Zones[] {
  const rb = m.borehole.diameter / 2;
  return m.beds.map((b, i) => {
    const [top, bot] = bedSpan(m, i);
    const inv = b.ri > rb;
    const lam = (b.rv ?? b.rt) / b.rt;
    const sh = [1 / m.borehole.rm, ...(inv ? [1 / b.rxo] : []), 1 / b.rt];
    const sv = [1 / m.borehole.rm, ...(inv ? [1 / b.rxo / lam] : []), 1 / b.rt / lam];
    return { top, bot, r: [rb, ...(inv ? [b.ri] : []), Infinity], sh, sv };
  });
}

/** Banded Cholesky (lower, row-major band). */
function factor(A: Float64Array, n: number, bw: number) {
  const w = bw + 1;
  for (let i = 0; i < n; i++) {
    const j0 = Math.max(0, i - bw);
    for (let j = j0; j <= i; j++) {
      let s = A[i * w + (j - i + bw)];
      const k0 = Math.max(j0, j - bw);
      for (let k = k0; k < j; k++) s -= A[i * w + (k - i + bw)] * A[j * w + (k - j + bw)];
      A[i * w + (j - i + bw)] = i === j ? Math.sqrt(s) : s / A[j * w + bw];
    }
  }
}
function solve(A: Float64Array, b: Float64Array, n: number, bw: number) {
  const w = bw + 1;
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = Math.max(0, i - bw); k < i; k++) s -= A[i * w + (k - i + bw)] * b[k];
    b[i] = s / A[i * w + bw];
  }
  for (let i = n - 1; i >= 0; i--) {
    b[i] /= A[i * w + bw];
    for (let k = Math.max(0, i - bw); k < i; k++) b[k] -= A[i * w + (k - i + bw)] * b[i];
  }
}

/** Raw focused resistances Vm/I0 for deep and shallow at tool position z0 (ft). */
function raw(zones: Zones[], z0: number): { deep: number; shallow: number } {
  const n = NR * NZ;
  const bw = NR;
  // Average the layered medium into each cell: arithmetic over depth for radial
  // flow, harmonic over depth for vertical flow; radial zones by log-radius share.
  const sr = new Float64Array(n);
  const sz = new Float64Array(n);
  let j0 = 0;
  for (let k = 0; k < NZ; k++) {
    const a = z0 + ZE[k] / 12;
    const b = z0 + ZE[k + 1] / 12;
    while (j0 < zones.length - 1 && zones[j0].bot <= a) j0++;
    for (let j = j0; j < zones.length && zones[j].top < b; j++) {
      const f = (Math.min(b, zones[j].bot) - Math.max(a, zones[j].top)) / (b - a);
      if (f <= 0) continue;
      const zn = zones[j];
      for (let i = 0; i < NR; i++) {
        let ra = 0; // series in radius
        let va = 0; // parallel in radius
        let r0 = RE[i];
        for (let q = 0; q < zn.r.length && r0 < RE[i + 1]; q++) {
          const r1 = Math.min(RE[i + 1], zn.r[q]);
          if (r1 <= r0) continue;
          ra += Math.log(r1 / r0) / zn.sh[q];
          va += (r1 * r1 - r0 * r0) * zn.sv[q];
          r0 = r1;
        }
        sr[k * NR + i] += (f * Math.log(RE[i + 1] / RE[i])) / ra;
        sz[k * NR + i] += (f * (RE[i + 1] ** 2 - RE[i] ** 2)) / va;
      }
    }
  }
  const w = bw + 1;
  const A = new Float64Array(n * w);
  const link = (p: number, q: number, g: number) => {
    A[p * w + bw] += g;
    A[q * w + bw] += g;
    A[q * w + (p - q + bw)] -= g;
  };
  for (let k = 0; k < NZ; k++) {
    const dz = ZE[k + 1] - ZE[k];
    for (let i = 0; i < NR; i++) {
      const p = k * NR + i;
      const area = Math.PI * (RE[i + 1] ** 2 - RE[i] ** 2);
      if (i < NR - 1) {
        const g = (2 * Math.PI * dz) / (Math.log(RE[i + 1] / RC[i]) / sr[p] + Math.log(RC[i + 1] / RE[i + 1]) / sr[p + 1]);
        link(p, p + 1, g);
      } else A[p * w + bw] += (2 * Math.PI * dz * sr[p]) / Math.log(RE[NR] / RC[i]);
      if (k < NZ - 1) {
        const g = area / ((0.5 * dz) * sz[p] + 0.5 * (ZE[k + 2] - ZE[k + 1]) * sz[p + NR]);
        link(p, p + NR, g);
      }
      if (k === 0 || k === NZ - 1) A[p * w + bw] += area / (0.5 * dz * sz[p]);
    }
  }
  // Metal electrodes: neighbouring cells on one electrode share a potential.
  const metal = (a: number, b: number) => [E.a1, E.a2].some(([lo, hi]) => a >= lo && b <= hi);
  const gMetal = 1e5 * sr[(NZ >> 1) * NR];
  for (let k = 0; k < NZ - 1; k++) {
    const p = ZC[k];
    const q = ZC[k + 1];
    if (metal(p, q) || metal(-q, -p) || (p >= -E.a0[1] && q <= E.a0[1])) link(k * NR, (k + 1) * NR, gMetal);
  }
  factor(A, n, bw);
  const src = (lo: number, hi: number, both: boolean) => {
    const b = new Float64Array(n);
    let len = 0;
    for (let k = 0; k < NZ; k++) {
      const add = (a: number, c: number) => {
        const f = Math.max(0, Math.min(ZE[k + 1], c) - Math.max(ZE[k], a));
        b[k * NR] += f;
        len += f;
      };
      add(lo, hi);
      if (both) add(-hi, -lo);
    }
    for (let k = 0; k < NZ; k++) b[k * NR] /= len;
    solve(A, b, n, bw);
    return b;
  };
  const u0 = src(-E.a0[1], E.a0[1], false);
  const u1 = src(E.a1[0], E.a1[1], true);
  const u2 = src(E.a2[0], E.a2[1], true);
  const v = (u: Float64Array, z: number) => {
    const one = (x: number) => {
      let k = 0;
      while (k < NZ - 2 && ZC[k + 1] < x) k++;
      const t = (x - ZC[k]) / (ZC[k + 1] - ZC[k]);
      return u[k * NR] * (1 - t) + u[(k + 1) * NR] * t;
    };
    return 0.5 * (one(z) + one(-z));
  };
  const zA1 = 0.5 * (E.a1[0] + E.a1[1]);
  const zA2 = 0.5 * (E.a2[0] + E.a2[1]);
  const d = (u: Float64Array) => v(u, E.m1) - v(u, E.m2);
  // Deep: d0 + a d1 + b d2 = 0 and V(A1) = V(A2).
  const e = (u: Float64Array) => v(u, zA1) - v(u, zA2);
  const det = d(u1) * e(u2) - d(u2) * e(u1);
  const a = (-d(u0) * e(u2) + d(u2) * e(u0)) / det;
  const b = (-d(u1) * e(u0) + d(u0) * e(u1)) / det;
  const deep = v(u0, E.m1) + a * v(u1, E.m1) + b * v(u2, E.m1);
  // Shallow: I2 = -(1 + I1).
  const as = -(d(u0) - d(u2)) / (d(u1) - d(u2));
  const shallow = v(u0, E.m1) + as * v(u1, E.m1) - (1 + as) * v(u2, E.m1);
  return { deep, shallow };
}

let kFactors: { deep: number; shallow: number } | null = null;
/** Tool constants: a uniform medium (mud = formation = 1 Ω·m) must read 1. */
function toolK() {
  if (!kFactors) {
    const u = raw([{ top: -Infinity, bot: Infinity, r: [Infinity], sh: [1], sv: [1] }], 0);
    kFactors = { deep: 1 / u.deep, shallow: 1 / u.shallow };
  }
  return kFactors;
}

export function laterolog2d(m: EarthModel, depths: ArrayLike<number>, progress?: (f: number) => void): { deep: Float64Array; shallow: Float64Array } {
  const zones = bedZones(m);
  const k = toolK();
  const deep = new Float64Array(depths.length);
  const shallow = new Float64Array(depths.length);
  for (let i = 0; i < depths.length; i++) {
    const r = raw(zones, depths[i]);
    deep[i] = r.deep * k.deep;
    shallow[i] = r.shallow * k.shallow;
    if (progress && i % 20 === 0) progress(i / depths.length);
  }
  return { deep, shallow };
}
