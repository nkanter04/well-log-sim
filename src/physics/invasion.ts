// Mud-filtrate invasion: 1D radial, immiscible, incompressible two-phase flow
// with capillary pressure and salt mixing. Volume injected is set by the filtrate
// rate, because mudcake controls it in permeable rock.

export interface KrParams { swir: number; sor: number; krw0: number; krh0: number; nw: number; nh: number; pe: number; lambda: number }
export const DEFAULT_KR: KrParams = { swir: 0.15, sor: 0.2, krw0: 0.3, krh0: 0.9, nw: 3, nh: 2, pe: 2, lambda: 2 };

export const swNorm = (sw: number, k: KrParams) => Math.min(1, Math.max(0, (sw - k.swir) / (1 - k.swir - k.sor)));
export const krw = (sw: number, k: KrParams) => k.krw0 * Math.pow(swNorm(sw, k), k.nw);
export const krh = (sw: number, k: KrParams) => k.krh0 * Math.pow(1 - swNorm(sw, k), k.nh);
/** Brooks-Corey capillary pressure (psi). */
export const pcBC = (sw: number, k: KrParams) => k.pe * Math.pow(Math.max(0.01, (sw - k.swir) / (1 - k.swir)), -1 / k.lambda);
export const fracFlow = (sw: number, k: KrParams, muW: number, muH: number) => {
  const a = krw(sw, k) / muW;
  const b = krh(sw, k) / muH;
  return a + b > 0 ? a / (a + b) : 0;
};

export interface InvasionInput {
  rbIn: number;
  phi: number;
  /** mD */
  k: number;
  swInit: number;
  /** Filtrate loss per foot of hole over the whole period (ft³/ft), or a rate. */
  rateFt3PerDayFt: number;
  days: number;
  muW: number;
  muH: number;
  kr: KrParams;
  /** Oil-base filtrate enters as hydrocarbon. */
  obm: boolean;
  salF: number;
  salMf: number;
}
export interface InvasionProfile {
  /** Cell-centre radius (in). */
  r: Float64Array;
  sw: Float64Array;
  /** Water salinity (ppm). */
  sal: Float64Array;
  /** Radius of the equivalent sharp front holding the same filtrate volume (in). */
  rPiston: number;
}

export function simulateInvasion(q: InvasionInput, cells = 90): InvasionProfile {
  const rw = q.rbIn / 12;
  const vol = q.rateFt3PerDayFt * q.days;
  const rMax = Math.max(rw * 3, 2.5 * Math.sqrt(rw * rw + vol / (Math.PI * q.phi * 0.35)));
  const e = Float64Array.from({ length: cells + 1 }, (_, i) => rw * Math.pow(rMax / rw, i / cells));
  const r = Float64Array.from({ length: cells }, (_, i) => Math.sqrt(e[i] * e[i + 1]));
  const pv = Float64Array.from({ length: cells }, (_, i) => Math.PI * (e[i + 1] ** 2 - e[i] ** 2) * q.phi);
  const sw = new Float64Array(cells).fill(q.swInit);
  const salt = Float64Array.from(sw, (s) => s * q.salF); // salt per pore volume
  const F = new Float64Array(cells + 1);
  const S = new Float64Array(cells + 1);
  const Q = q.rateFt3PerDayFt;
  const T = 2 * Math.PI * 0.00633 * q.k; // ft³/day/ft per psi (times mobility)
  let t = 0;
  let steps = 0;
  while (t < q.days - 1e-12 && steps++ < 200000) {
    let dt = q.days - t;
    for (let i = 0; i <= cells; i++) {
      if (i === 0) F[0] = q.obm ? 0 : Q;
      else {
        const u = i - 1;
        const fw = fracFlow(sw[u], q.kr, q.muW, q.muH);
        F[i] = Q * fw;
        if (i < cells) {
          // Capillary flux, upstream-weighted mobility product.
          const lw = krw(Math.max(sw[u], sw[i]), q.kr) / q.muW;
          const lh = krh(Math.min(sw[u], sw[i]), q.kr) / q.muH;
          const M = lw + lh > 0 ? (lw * lh) / (lw + lh) : 0;
          const dpc = pcBC(sw[i], q.kr) - pcBC(sw[u], q.kr);
          let c = (T * M * dpc) / Math.log(r[i] / r[u]);
          const lim = 0.5 * Q; // keeps the explicit step stable where Pc is steep
          c = Math.max(-lim, Math.min(lim, c));
          F[i] += c;
        }
      }
      const up = F[i] >= 0 ? i - 1 : i;
      const cs = up < 0 ? q.salMf : up >= cells ? q.salF : sw[up] > 1e-9 ? salt[up] / sw[up] : 0;
      S[i] = F[i] * cs;
    }
    for (let i = 0; i < cells; i++) dt = Math.min(dt, (0.12 * pv[i]) / Math.max(1e-12, Q));
    for (let i = 0; i < cells; i++) {
      sw[i] = Math.min(1 - (q.obm ? 0 : 0), Math.max(0, sw[i] + (dt * (F[i] - F[i + 1])) / pv[i]));
      salt[i] = Math.max(0, salt[i] + (dt * (S[i] - S[i + 1])) / pv[i]);
    }
    t += dt;
  }
  const sal = sw.map((s, i) => (s > 1e-6 ? salt[i] / s : q.salF));
  // Equivalent sharp front: same excess (or deficit) of flushing as at the wall.
  const mark = q.swInit > 0.999 && !q.obm ? sal.map((x) => (x - q.salF) / (q.salMf - q.salF || 1)) : sw.map((s) => (s - q.swInit) / (sw[0] - q.swInit || 1));
  let area = 0;
  for (let i = 0; i < cells; i++) area += Math.min(1, Math.max(0, mark[i])) * (e[i + 1] ** 2 - e[i] ** 2);
  return { r: r.map((x) => x * 12), sw, sal, rPiston: Math.sqrt(rw * rw + area) * 12 };
}
