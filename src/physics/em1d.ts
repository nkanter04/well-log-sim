// Exact 1D electromagnetic response of a coil tool in a stack of transversely
// isotropic layers, at any relative dip. No borehole or invasion.
//
// The magnetic dipole field splits into a TE part (depends on σh only) and a TM
// part (depends on σh and σv). Each part is a scalar layered problem in the
// horizontal wavenumber κ, solved with recursive reflection coefficients and
// transformed back with Gauss-Legendre quadrature (time dependence e^{+iωt}):
//   Hzz = 1/2π ∫ κ³ G_te J0 dκ
//   Hxx = 1/2π ∫ κ [ (J0 - J1/κρ) ∂z∂z'G_te - (J1/κρ) γh'² G_tm ] dκ
//   Hxz = -1/2π ∫ κ² ∂z G_te J1 dκ,  Hzx = +1/2π ∫ κ² ∂z'G_te J1 dκ
// Lengths in metres, conductivity in S/m, unit moment.

const MU0 = 4e-7 * Math.PI;

export interface Cx { re: number; im: number }
const C = (re: number, im = 0): Cx => ({ re, im });
const add = (a: Cx, b: Cx) => C(a.re + b.re, a.im + b.im);
const sub = (a: Cx, b: Cx) => C(a.re - b.re, a.im - b.im);
const mul = (a: Cx, b: Cx) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const scl = (a: Cx, s: number) => C(a.re * s, a.im * s);
const div = (a: Cx, b: Cx) => {
  const d = b.re * b.re + b.im * b.im;
  return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
const csqrt = (a: Cx): Cx => {
  const m = Math.hypot(a.re, a.im);
  const re = Math.sqrt(0.5 * (m + a.re));
  return C(re, re > 0 ? a.im / (2 * re) : Math.sqrt(m));
};
/** e^{-a·d} */
const cexpn = (a: Cx, d: number): Cx => {
  if (d === Infinity) return C(0);
  const e = Math.exp(-a.re * d);
  return C(e * Math.cos(a.im * d), -e * Math.sin(a.im * d));
};
const ONE = C(1);

/** Bessel J0 and J1 for x ≥ 0 (Numerical-approximation forms, A&S 9.4). */
export function j0(x: number): number {
  if (x < 3) {
    const t = (x / 3) ** 2;
    return 1 + t * (-2.2499997 + t * (1.2656208 + t * (-0.3163866 + t * (0.0444479 + t * (-0.0039444 + t * 0.00021)))));
  }
  const t = 3 / x;
  const f = 0.79788456 + t * (-7.7e-7 + t * (-0.0055274 + t * (-9.512e-5 + t * (0.00137237 + t * (-2.0073e-4 + t * 1.3558e-4)))));
  const th = x - 0.78539816 + t * (-0.04166397 + t * (-3.954e-5 + t * (0.00262573 + t * (-5.4125e-4 + t * (-2.9333e-4 + t * 1.3558e-4)))));
  return (f * Math.cos(th)) / Math.sqrt(x);
}
/** J1(x)/x, finite at 0. */
export function j1x(x: number): number {
  if (x < 3) {
    const t = (x / 3) ** 2;
    return 0.5 + t * (-0.56249985 + t * (0.21093573 + t * (-0.03954289 + t * (0.00443319 + t * (-3.1761e-4 + t * 1.109e-5)))));
  }
  const t = 3 / x;
  const f = 0.79788456 + t * (1.56e-6 + t * (0.01659667 + t * (1.7105e-4 + t * (-0.00249511 + t * (0.00113653 - t * 2.0033e-4)))));
  const th = x - 2.35619449 + t * (0.12499612 + t * (5.65e-5 + t * (-0.00637879 + t * (7.4348e-4 + t * (7.9824e-4 - t * 2.9166e-4)))));
  return (f * Math.cos(th)) / Math.sqrt(x) / x;
}

export interface Layers {
  /** Interface depths along the layer normal (m), increasing; n-1 values. */
  z: number[];
  sh: number[];
  sv: number[];
}

interface Mode { u: Cx[]; up: Cx[]; dn: Cx[] }

/** Vertical wavenumbers and generalized reflection coefficients for one κ. */
function reflect(L: Layers, k: number, w: number, tm: boolean): Mode {
  const n = L.sh.length;
  const u: Cx[] = new Array(n);
  const p: Cx[] = new Array(n);
  for (let j = 0; j < n; j++) {
    const lam = tm ? L.sh[j] / L.sv[j] : 1;
    u[j] = csqrt(C(k * k * lam, w * MU0 * L.sh[j]));
    p[j] = tm ? scl(u[j], 1 / L.sh[j]) : u[j];
  }
  const up: Cx[] = new Array(n);
  const dn: Cx[] = new Array(n);
  const step = (j: number, m: number, R: Cx, h: number) => {
    const r = div(sub(p[j], p[m]), add(p[j], p[m]));
    const e = mul(R, cexpn(u[m], 2 * h));
    return div(add(r, e), add(ONE, mul(r, e)));
  };
  up[0] = C(0);
  for (let j = 1; j < n; j++) up[j] = step(j, j - 1, up[j - 1], j - 1 === 0 ? Infinity : L.z[j - 1] - L.z[j - 2]);
  dn[n - 1] = C(0);
  for (let j = n - 2; j >= 0; j--) dn[j] = step(j, j + 1, dn[j + 1], j + 1 === n - 1 ? Infinity : L.z[j + 1] - L.z[j]);
  return { u, up, dn };
}

const layerAt = (z: number, b: number[]) => {
  let i = 0;
  while (i < b.length && b[i] < z) i++;
  return i;
};

/** G and its derivatives for source zs in layer js, receiver z in layer jr. */
function green(L: Layers, M: Mode, zs: number, js: number, z: number, jr: number) {
  const n = L.sh.length;
  const u = M.u[js];
  const zt = js === 0 ? -Infinity : L.z[js - 1];
  const zb = js === n - 1 ? Infinity : L.z[js];
  const ds = zs - zt; // source to top
  const db = zb - zs; // source to bottom
  const h = zb - zt;
  const Ru = M.up[js];
  const Rd = M.dn[js];
  const D = sub(ONE, mul(mul(Ru, Rd), cexpn(u, 2 * h)));
  // Reflected amplitudes at the top (going down) and at the bottom (going up),
  // with their derivatives with respect to source depth.
  const e1 = cexpn(u, ds);
  const e2 = mul(Rd, cexpn(u, h + db));
  const e3 = cexpn(u, db);
  const e4 = mul(Ru, cexpn(u, h + ds));
  const A = div(mul(Ru, add(e1, e2)), D);
  const Ap = mul(u, div(mul(Ru, sub(e2, e1)), D));
  const B = div(mul(Rd, add(e3, e4)), D);
  const Bp = mul(u, div(mul(Rd, sub(e3, e4)), D));
  const half = div(C(0.5), u);
  const eval1 = (zz: number) => {
    const s = zz >= zs ? 1 : -1;
    const e = cexpn(u, Math.abs(zz - zs));
    const ea = cexpn(u, zz - zt);
    const eb = cexpn(u, zb - zz);
    const g = add(add(e, mul(A, ea)), mul(B, eb));
    const gz = mul(u, add(add(scl(e, -s), scl(mul(A, ea), -1)), mul(B, eb)));
    const gs = add(add(mul(u, scl(e, s)), mul(Ap, ea)), mul(Bp, eb));
    const gzs = mul(u, add(add(scl(mul(u, e), -1), scl(mul(Ap, ea), -1)), mul(Bp, eb)));
    return { g: mul(half, g), gz: mul(half, gz), gs: mul(half, gs), gzs: mul(half, gzs) };
  };
  if (jr === js) return eval1(z);
  const down = jr > js;
  const edge = eval1(down ? zb : zt);
  let V = edge.g;
  let Vs = edge.gs;
  let j = js;
  for (;;) {
    j += down ? 1 : -1;
    const uj = M.u[j];
    const R = down ? M.dn[j] : M.up[j];
    const top = j === 0 ? -Infinity : L.z[j - 1];
    const bot = j === n - 1 ? Infinity : L.z[j];
    const hj = bot - top;
    const den = add(ONE, mul(R, cexpn(uj, 2 * hj)));
    const f = (d: number) => {
      const a = cexpn(uj, d);
      const b = mul(R, cexpn(uj, 2 * hj - d));
      return { t: div(add(a, b), den), d: mul(uj, div(sub(b, a), den)) };
    };
    if (j === jr) {
      const q = f(down ? z - top : bot - z);
      const sg = down ? 1 : -1;
      return { g: mul(V, q.t), gz: scl(mul(V, q.d), sg), gs: mul(Vs, q.t), gzs: scl(mul(Vs, q.d), sg) };
    }
    const q = f(hj);
    V = mul(V, q.t);
    Vs = mul(Vs, q.t);
  }
}

// 8-point Gauss-Legendre.
const GX = [0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const GW = [0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];

function quadrature(dz: number, rho: number): { k: Float64Array; w: Float64Array } {
  const kmax = 26 / dz;
  const base = [0, 0.004, 0.015, 0.04, 0.09, 0.18, 0.32, 0.55, 1].map((x) => x * kmax);
  const dk = rho > 0 ? 4 / rho : Infinity;
  const ks: number[] = [];
  const ws: number[] = [];
  for (let i = 0; i + 1 < base.length; i++) {
    const m = Math.max(1, Math.ceil((base[i + 1] - base[i]) / dk));
    const h = (base[i + 1] - base[i]) / m;
    for (let q = 0; q < m; q++) {
      const c = base[i] + (q + 0.5) * h;
      for (let g = 0; g < 4; g++) {
        ks.push(c - 0.5 * h * GX[g], c + 0.5 * h * GX[g]);
        ws.push(0.5 * h * GW[g], 0.5 * h * GW[g]);
      }
    }
  }
  return { k: Float64Array.from(ks), w: Float64Array.from(ws) };
}

export interface Couplings {
  /** Coil axes along the tool (coaxial). */
  axial: Cx;
  /** Both coils perpendicular to the tool, in the dip plane (coplanar). */
  cross: Cx;
}

/**
 * Transmitter-receiver couplings for tool positions zMid (sonde mid-point along
 * the layer normal, m), normalized by the coaxial free-space value 1/(2πL³).
 * dip = angle between the tool axis and the layer normal (radians, < 86°).
 */
export function couplings(L: Layers, zMid: ArrayLike<number>, spacing: number, freq: number, dip = 0, wantCross = false): Couplings[] {
  const w = 2 * Math.PI * freq;
  const c = Math.cos(dip);
  const s = Math.sin(dip);
  const dz = Math.abs(spacing) * Math.max(c, 0.07);
  const rho = Math.abs(spacing) * s;
  const { k, w: wk } = quadrature(dz, rho);
  const needTm = wantCross || s > 1e-9;
  const n = zMid.length;
  const hz = Array.from({ length: n }, () => C(0));
  const hx = Array.from({ length: n }, () => C(0));
  const hc = Array.from({ length: n }, () => C(0)); // Hxz + Hzx
  const lay = Array.from({ length: n }, (_, i) => {
    const zs = zMid[i] - 0.5 * spacing * c;
    const zr = zMid[i] + 0.5 * spacing * c;
    return { zs, zr, js: layerAt(zs, L.z), jr: layerAt(zr, L.z) };
  });
  const sgn = Math.sign(spacing) || 1;
  for (let q = 0; q < k.length; q++) {
    const kk = k[q];
    const te = reflect(L, kk, w, false);
    const tm = needTm ? reflect(L, kk, w, true) : null;
    const x = kk * rho;
    const J0 = j0(x);
    const J1x = j1x(x);
    for (let i = 0; i < n; i++) {
      const { zs, zr, js, jr } = lay[i];
      const g = green(L, te, zs, js, zr, jr);
      const a = wk[q] * kk ** 3 * J0;
      hz[i].re += a * g.g.re;
      hz[i].im += a * g.g.im;
      if (tm) {
        const t = green(L, tm, zs, js, zr, jr).g;
        const b = wk[q] * kk * (J0 - J1x);
        const wm = w * MU0 * L.sh[js]; // γh'² = i·wm
        const d = wk[q] * kk * J1x;
        hx[i].re += b * g.gzs.re + d * wm * t.im;
        hx[i].im += b * g.gzs.im - d * wm * t.re;
        const e = wk[q] * kk * kk * J1x * x * sgn;
        hc[i].re += e * (g.gs.re - g.gz.re);
        hc[i].im += e * (g.gs.im - g.gz.im);
      }
    }
  }
  const norm = Math.abs(spacing) ** 3; // (1/2π) / (1/2πL³)
  const out: Couplings[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const ax = add(add(scl(hz[i], c * c), scl(hx[i], s * s)), scl(hc[i], s * c));
    const cr = sub(add(scl(hz[i], s * s), scl(hx[i], c * c)), scl(hc[i], s * c));
    out[i] = { axial: scl(ax, norm), cross: scl(cr, norm) };
  }
  return out;
}

/** Coaxial coupling in a uniform isotropic medium, normalized: (1+γL)e^{-γL}. */
export function uniformAxial(sigma: number, L: number, freq: number): Cx {
  const g = csqrt(C(0, 2 * Math.PI * freq * MU0 * sigma));
  return mul(add(ONE, scl(g, L)), cexpn(g, L));
}

/** Two-coil apparent conductivity (S/m) with the uniform-medium skin effect removed. */
export function skinCorrected(h: Cx, L: number, freq: number): number {
  const k = 2 / (2 * Math.PI * freq * MU0 * L * L);
  const raw = -h.im * k;
  if (raw <= 0) return raw;
  // The quadrature signal rises with σ up to L/δ ≈ 1.7; search below that.
  const sMax = (2 * 1.7 * 1.7) / (2 * Math.PI * freq * MU0 * L * L);
  let lo = 0;
  let hi = sMax;
  for (let i = 0; i < 45; i++) {
    const m = 0.5 * (lo + hi);
    if (-uniformAxial(m, L, freq).im * k < raw) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}

export interface PropagationReading { phase: number; atten: number; rps: number; rad: number }

/** Phase (deg) and attenuation (dB) between receivers at L1 < L2 in a uniform medium. */
function uniformProp(sigma: number, L1: number, L2: number, f: number): { ph: number; at: number } {
  return ratio(uniformAxial(sigma, L1, f), L1, uniformAxial(sigma, L2, f), L2);
}
function ratio(h1: Cx, L1: number, h2: Cx, L2: number) {
  const r = div(h1, h2);
  return { ph: (Math.atan2(r.im, r.re) * 180) / Math.PI, at: 20 * Math.log10((Math.hypot(r.re, r.im) * L2 ** 3) / L1 ** 3) };
}
function invertProp(v: number, get: (s: number) => number): number {
  let lo = Math.log(1e-5), hi = Math.log(50);
  if (v <= get(1e-5)) return 1e5;
  if (v >= get(50)) return 0.02;
  for (let i = 0; i < 45; i++) {
    const m = 0.5 * (lo + hi);
    if (get(Math.exp(m)) < v) lo = m;
    else hi = m;
  }
  return Math.exp(-0.5 * (lo + hi));
}

/** Compensated LWD propagation resistivity (phase and attenuation) at each position. */
export function propagation(L: Layers, zMid: ArrayLike<number>, spacing: number, gap: number, freq: number, dip: number): PropagationReading[] {
  const c = Math.cos(dip);
  const L1 = spacing - gap / 2;
  const L2 = spacing + gap / 2;
  // zMid is the mid-point between the receivers; transmitters sit on both sides.
  const run = (s: number, len: number) => {
    // For transmitter at zMid - s·spacing·c the pair mid-point shifts with length.
    const mid = Float64Array.from(zMid as ArrayLike<number>, (z) => z - s * spacing * c + 0.5 * s * len * c);
    return couplings(L, mid, s * len, freq, dip).map((x) => x.axial);
  };
  const sides = [1, -1].map((s) => ({ a: run(s, L1), b: run(s, L2) }));
  return Array.from(zMid as ArrayLike<number>, (_, i) => {
    let ph = 0, at = 0;
    for (const q of sides) {
      const r = ratio(q.a[i], L1, q.b[i], L2);
      ph += 0.5 * r.ph;
      at += 0.5 * r.at;
    }
    return { phase: ph, atten: at, rps: invertProp(ph, (x) => uniformProp(x, L1, L2, freq).ph), rad: invertProp(at, (x) => uniformProp(x, L1, L2, freq).at) };
  });
}

/** Rh and Rv from the coaxial and coplanar readings of a two-coil pair in a vertical well. */
export function rhRvUniform(axialSigma: number, cross: Cx, L: number, freq: number): number {
  // Low-frequency coplanar quadrature signal in a uniform TI medium scales with
  // σv through λ² = σh/σv; solve numerically on the same kernel.
  const sh = Math.max(1e-5, axialSigma);
  const f = (sv: number) => -couplings({ z: [], sh: [sh], sv: [sv] }, [0], L, freq, 0, true)[0].cross.im;
  const target = -cross.im;
  let lo = Math.log(sh / 100), hi = Math.log(sh * 2);
  const inc = f(Math.exp(hi)) > f(Math.exp(lo));
  for (let i = 0; i < 24; i++) {
    const m = 0.5 * (lo + hi);
    if (f(Math.exp(m)) < target === inc) lo = m;
    else hi = m;
  }
  return Math.exp(-0.5 * (lo + hi));
}
