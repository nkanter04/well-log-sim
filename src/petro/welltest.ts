// Formation testing: pressure gradients and contacts, drawdown and buildup.

/** Exponential integral E1(x), x > 0. */
export function e1(x: number): number {
  if (x <= 1) {
    let s = -0.5772156649 - Math.log(x);
    let t = -1;
    for (let k = 1; k < 25; k++) {
      t *= -x / k;
      s += t / k;
    }
    return s;
  }
  // Continued fraction (Lentz).
  let b = x + 1;
  let c = 1e30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 60; i++) {
    const a = -i * i;
    b += 2;
    d = 1 / (a * d + b);
    c = b + a / c;
    h *= c * d;
  }
  return h * Math.exp(-x);
}
function erfc(x: number): number {
  const t = 1 / (1 + 0.5 * x);
  return t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
}

export interface TestRock { k: number; kv: number; phi: number; mu: number; ct: number; h: number; rw: number; skin: number; pi: number }
export interface RateStep { t: number; q: number }

/** Radial flow pressure drop (psi) at the wellbore: q bbl/d, t hours, oilfield units. */
export function radialDrop(q: number, t: number, r: TestRock): number {
  if (t <= 0) return 0;
  const x = (948 * r.phi * r.mu * r.ct * r.rw ** 2) / (r.k * t);
  return ((70.6 * q * r.mu) / (r.k * r.h)) * (e1(x) + 2 * r.skin);
}
/** Spherical flow pressure drop (psi) at a probe of effective radius rp (ft). */
export function sphericalDrop(q: number, t: number, r: TestRock, rp: number): number {
  if (t <= 0) return 0;
  const ks = Math.cbrt(r.k * r.k * r.kv);
  const eta = (0.0002637 * ks) / (r.phi * r.mu * r.ct); // ft²/h
  return ((70.6 * q * r.mu) / (ks * rp)) * (erfc(rp / Math.sqrt(4 * eta * t)) + r.skin);
}
/** Superposition over rate changes. */
export function pressure(t: number, steps: RateStep[], r: TestRock, mode: "radial" | "spherical", rp = 0.05): number {
  let p = r.pi;
  let last = 0;
  for (const s of steps) {
    if (t <= s.t) break;
    const dq = s.q - last;
    last = s.q;
    p -= mode === "radial" ? radialDrop(dq, t - s.t, { ...r }) : sphericalDrop(dq, t - s.t, r, rp);
  }
  return p;
}

export interface LineFit { slope: number; intercept: number; r2: number; n: number }
export function lineFit(x: number[], y: number[]): LineFit {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 1, n };
}

/** Horner analysis of a buildup after constant-rate production for tp hours. */
export function horner(tp: number, dt: number[], p: number[], q: number, r: { mu: number; h: number }) {
  const f = lineFit(dt.map((d) => Math.log10((tp + d) / d)), p);
  return { pStar: f.intercept, k: (162.6 * q * r.mu) / (-f.slope * r.h), fit: f };
}
/** Spherical buildup: p against 1/√Δt - 1/√(tp+Δt) gives spherical mobility. */
export function sphericalBuildup(tp: number, dt: number[], p: number[], q: number, r: { mu: number; phi: number; ct: number }) {
  const f = lineFit(dt.map((d) => 1 / Math.sqrt(d) - 1 / Math.sqrt(tp + d)), p);
  const ks = r.mu * Math.cbrt(((2453 * q) / -f.slope) ** 2 * r.phi * r.ct);
  return { pStar: f.intercept, k: ks, fit: f };
}

/** Bourdet pressure derivative dp/dln(t). */
export function derivative(t: number[], dp: number[], L = 0.15): number[] {
  return t.map((ti, i) => {
    let a = i - 1, b = i + 1;
    while (a > 0 && Math.log(ti / t[a]) < L) a--;
    while (b < t.length - 1 && Math.log(t[b] / ti) < L) b++;
    if (a < 0 || b >= t.length) return NaN;
    const x1 = Math.log(ti / t[a]), x2 = Math.log(t[b] / ti);
    return (((dp[i] - dp[a]) / x1) * x2 + ((dp[b] - dp[i]) / x2) * x1) / (x1 + x2);
  });
}

/** Fluid density (g/cc) from a pressure gradient over true vertical depth (psi/ft). */
export const gradientDensity = (g: number) => g / 0.433;
/** Line of known density through the mean of a few points, when they cannot give a slope. */
export function assumedLine(z: number[], p: number[], rho: number): LineFit {
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const slope = 0.433 * rho;
  return { slope, intercept: mean(p) - slope * mean(z), r2: NaN, n: z.length };
}
/** Depth and pressure where two gradient lines cross. */
export function contact(a: LineFit, b: LineFit) {
  const z = (b.intercept - a.intercept) / (a.slope - b.slope);
  return { depth: z, pressure: a.intercept + a.slope * z };
}
