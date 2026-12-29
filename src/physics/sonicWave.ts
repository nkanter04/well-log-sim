// Monopole waveforms in a fluid-filled borehole (uniform isotropic formation) by
// real-axis wavenumber integration with a complex frequency, plus slowness-time
// coherence processing.

type P = [number, number];
const mul = (a: P, b: P): P => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: P, b: P): P => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const sc = (a: P, s: number): P => [a[0] * s, a[1] * s];
const sqrt = (a: P): P => {
  const m = Math.hypot(a[0], a[1]);
  const re = Math.sqrt(0.5 * (m + a[0]));
  const im = Math.sqrt(0.5 * (m - a[0]));
  return [re, a[1] < 0 ? -im : im];
};
const exp = (a: P): P => {
  const e = Math.exp(a[0]);
  return [e * Math.cos(a[1]), e * Math.sin(a[1])];
};

/** I0, I1, K0, K1 for complex z with Re z ≥ 0; I carries e^{-Re z}, K carries e^{+z}. */
export function bessel(z: P): { i0: P; i1: P; k0: P; k1: P } {
  const m = Math.hypot(z[0], z[1]);
  if (m < 7) {
    const q = sc(mul(z, z), 0.25);
    let t: P = [1, 0];
    let i0: P = [1, 0];
    let i1: P = [1, 0]; // times z/2
    let s0: P = [0, 0];
    let s1: P = [0.5, 0]; // K1 series, k = 0 term (ψ handled below)
    let h = 0;
    for (let k = 1; k < 45; k++) {
      t = sc(mul(t, q), 1 / (k * k));
      h += 1 / k;
      i0 = add(i0, t);
      s0 = add(s0, sc(t, h));
      i1 = add(i1, sc(t, 1 / (k + 1)));
      s1 = add(s1, sc(t, (h + 0.5 / (k + 1)) / (k + 1)));
      if (Math.hypot(t[0], t[1]) < 1e-18) break;
    }
    const half = sc(z, 0.5);
    const lg: P = [Math.log(m / 2) + 0.5772156649015329, Math.atan2(z[1], z[0])];
    const I1 = mul(half, i1);
    const k0 = add(sc(mul(lg, i0), -1), s0);
    // K1 = 1/z + ln(z/2)I1 - (z/2) Σ ... with ψ sums folded into s1.
    const k1 = add(add(div([1, 0], z), mul(lg, I1)), sc(mul(half, s1), -1));
    const e = exp(z);
    const d = Math.exp(-z[0]);
    return { i0: sc(i0, d), i1: sc(I1, d), k0: mul(k0, e), k1: mul(k1, e) };
  }
  const asy = (mu: number, sgn: number): P => {
    let t: P = [1, 0];
    let s: P = [1, 0];
    let last = Infinity;
    for (let k = 1; k < 25; k++) {
      t = div(sc(t, (sgn * (mu - (2 * k - 1) ** 2)) / (8 * k)), z);
      const a = Math.hypot(t[0], t[1]);
      if (a > last) break;
      last = a;
      s = add(s, t);
    }
    return s;
  };
  const r = sqrt(z);
  const ck = Math.sqrt(Math.PI / 2);
  const ci = 1 / Math.sqrt(2 * Math.PI);
  const ph: P = [Math.cos(z[1]), Math.sin(z[1])];
  // The second exponential of I matters near the imaginary axis.
  const s2 = z[1] >= 0 ? 1 : -1;
  const e2 = sc(mul(exp([-2 * z[0], -z[1]]), [0, s2]), 1);
  const i0 = sc(div(add(mul(ph, asy(0, -1)), mul(e2, asy(0, 1))), r), ci);
  const i1 = sc(div(add(mul(ph, asy(4, -1)), sc(mul(e2, asy(4, 1)), -1)), r), ci);
  return { i0, i1, k0: sc(div(asy(0, 1), r), ck), k1: sc(div(asy(4, 1), r), ck) };
}

export interface SonicSetup {
  /** Velocities (km/s) and densities (g/cc). */
  vp: number; vs: number; rho: number; vf: number; rhof: number;
  /** Borehole radius (in). */
  radius: number;
  freqKHz: number;
  /** Source-to-receiver offsets (ft). */
  offsets: number[];
  /** Record length (ms). */
  tMax: number;
}
export interface Waveforms { dt: number; offsets: number[]; w: Float64Array[] }

export function simulateWaveforms(s: SonicSetup): Waveforms {
  const a = s.radius * 0.0254;
  const z = s.offsets.map((x) => x * 0.3048);
  const T = s.tMax * 1e-3;
  const vf = s.vf * 1e3, vp = s.vp * 1e3, vs = s.vs * 1e3;
  const mu = s.rho * vs * vs;
  const dw = (2 * Math.PI) / (T * 1.15);
  const wMax = 2 * Math.PI * s.freqKHz * 1e3 * 2.6;
  const nw = Math.ceil(wMax / dw);
  const alpha = Math.log(200) / (T * 1.15); // damping against time wrap-around
  const Lz = 1.15 * T * Math.max(vp, vf) + 2 * Math.max(...z);
  const dk = (2 * Math.PI) / Lz;
  const slow = Math.min(vf, vs) * 0.72;
  const f0 = 2 * Math.PI * s.freqKHz * 1e3;
  const spec: P[][] = z.map(() => []);
  for (let iw = 1; iw <= nw; iw++) {
    const w: P = [iw * dw, alpha];
    const w2 = mul(w, w);
    const acc: P[] = z.map(() => [0, 0]);
    const kEnd = (iw * dw) / slow + 14 / Math.max(a, z[0]);
    for (let ik = 0; ik * dk <= kEnd; ik++) {
      const k = ik * dk;
      const k2 = k * k;
      const rad = (v: number) => sqrt([k2 - w2[0] / (v * v), -w2[1] / (v * v)]);
      const f = rad(vf), p = rad(vp), q = rad(vs);
      const bp = bessel(sc(p, a)), bs = bessel(sc(q, a)), bf = bessel(sc(f, a));
      const g: P = add([k2, 0], mul(q, q)); // k² + s²
      const r0p = div(bp.k0, bp.k1); // K0/K1 at pa
      const r0s = div(bs.k0, bs.k1);
      // With B·K1(pa) = 1: C·K1(sa) = 2ikp / g
      const c = div(sc(mul([0, 1], p), 2 * k), g);
      const U = sc(add(p, mul([0, k], c)), -1);
      const Sig = sc(
        add(add(mul(g, r0p), sc(p, 2 / a)), mul(mul([0, 2 * k], mul(q, c)), add(r0s, div([1 / a, 0], q)))),
        mu,
      );
      const Z = div(Sig, U);
      const rw = sc(w2, s.rhof);
      const Zf = mul(Z, f);
      const num = add(mul(Zf, bf.k1), sc(mul(rw, bf.k0), -1));
      const den = add(mul(Zf, bf.i1), mul(rw, bf.i0));
      const e = exp([-2 * f[0] * a, -f[1] * a]); // undo the scalings
      const A = mul(div(num, den), e);
      const wt = ik === 0 ? 1 : 2;
      for (let j = 0; j < z.length; j++) {
        const cs = Math.cos(k * z[j]) * wt;
        acc[j][0] += A[0] * cs;
        acc[j][1] += A[1] * cs;
      }
    }
    const x = (iw * dw) / f0;
    const src = x * x * Math.exp(1 - x * x); // Ricker spectrum
    for (let j = 0; j < z.length; j++) {
      const d = sc(exp([(-w[1] * z[j]) / vf, (w[0] * z[j]) / vf]), 1 / z[j]);
      spec[j].push(sc(add(d, sc(acc[j], dk / Math.PI)), src));
    }
  }
  const dt = 1 / (s.freqKHz * 1e3 * 14);
  const nt = Math.floor(T / dt);
  const t0 = 1 / (s.freqKHz * 1e3); // source centred one period after zero
  const w = z.map((_, j) => {
    const y = new Float64Array(nt);
    for (let i = 0; i < nt; i++) {
      const t = i * dt - t0;
      let v = 0;
      for (let iw = 1; iw <= nw; iw++) {
        const ph = iw * dw * t;
        v += spec[j][iw - 1][0] * Math.cos(ph) + spec[j][iw - 1][1] * Math.sin(ph);
      }
      y[i] = v * Math.exp(alpha * t);
    }
    return y;
  });
  return { dt: dt * 1e6, offsets: s.offsets, w };
}

export interface Stc { slowness: Float64Array; time: Float64Array; coh: Float64Array; peaks: Array<{ dt: number; t: number; coh: number }> }

/** Slowness-time semblance. Slowness in µs/ft, time in µs at the first receiver. */
export function stc(wf: Waveforms, sMin = 40, sMax = 260, ns = 111, windowUs = 300): Stc {
  const nr = wf.w.length;
  const nt = wf.w[0].length;
  const nWin = Math.max(4, Math.round(windowUs / wf.dt));
  const hop = Math.max(1, Math.round(25 / wf.dt));
  const nT = Math.max(1, Math.floor((nt - nWin) / hop));
  const slowness = Float64Array.from({ length: ns }, (_, i) => sMin + ((sMax - sMin) * i) / (ns - 1));
  const time = Float64Array.from({ length: nT }, (_, i) => i * hop * wf.dt);
  const coh = new Float64Array(ns * nT);
  let peakE = 0;
  const en = new Float64Array(ns * nT);
  for (let i = 0; i < ns; i++) {
    const lag = wf.offsets.map((z) => ((z - wf.offsets[0]) * slowness[i]) / wf.dt);
    const num = new Float64Array(nt + 1);
    const den = new Float64Array(nt + 1);
    for (let t = 0; t < nt; t++) {
      let s = 0, e = 0;
      for (let r = 0; r < nr; r++) {
        const x = t + lag[r];
        const j = Math.floor(x);
        const v = j + 1 < nt ? wf.w[r][j] * (1 - x + j) + wf.w[r][j + 1] * (x - j) : 0;
        s += v;
        e += v * v;
      }
      num[t + 1] = num[t] + s * s;
      den[t + 1] = den[t] + e;
    }
    for (let q = 0; q < nT; q++) {
      const a = q * hop;
      const e = den[a + nWin] - den[a];
      en[i * nT + q] = e;
      peakE = Math.max(peakE, e);
      coh[i * nT + q] = e > 0 ? (num[a + nWin] - num[a]) / (nr * e) : 0;
    }
  }
  const peaks: Stc["peaks"] = [];
  // Early arrivals are weak, so their floor is low. After the strongest wave only its
  // own tail and slower waves count, not the numerical noise left behind it.
  let tPeak = 0;
  en.forEach((e, i) => { if (e === peakE) tPeak = i % nT; });
  for (let i = 0; i < ns * nT; i++) if (en[i] < peakE * (i % nT > tPeak ? 3e-3 : 1e-7)) coh[i] = 0;
  for (let i = 1; i < ns - 1; i++) for (let q = 1; q < nT - 1; q++) {
    const c = coh[i * nT + q];
    if (c < 0.6) continue;
    let top = true;
    for (let a = -3; a <= 3 && top; a++) for (let b = -4; b <= 4; b++) {
      const ii = i + a, qq = q + b;
      if (ii >= 0 && qq >= 0 && ii < ns && qq < nT && coh[ii * nT + qq] > c) { top = false; break; }
    }
    if (top) peaks.push({ dt: slowness[i], t: time[q], coh: c });
  }
  peaks.sort((a, b) => b.coh - a.coh);
  return { slowness, time, coh, peaks: peaks.slice(0, 12) };
}
