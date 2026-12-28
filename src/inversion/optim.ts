// Bounded Gauss-Newton (Levenberg-Marquardt) and Metropolis sampling.
import { rng } from "../petro/logcalc";

/** In-place Cholesky solve of a symmetric positive system; also returns the factor. */
export function cholesky(A: Float64Array, n: number): Float64Array | null {
  const L = Float64Array.from(A);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = L[i * n + j];
    for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j) {
      if (!(s > 0)) return null;
      L[i * n + i] = Math.sqrt(s);
    } else L[i * n + j] = s / L[j * n + j];
  }
  return L;
}
export function cholSolve(L: Float64Array, b: ArrayLike<number>, n: number): Float64Array {
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k];
    x[i] /= L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k];
    x[i] /= L[i * n + i];
  }
  return x;
}
/** Diagonal of the inverse from a Cholesky factor. */
export function invDiag(L: Float64Array, n: number): Float64Array {
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    e.fill(0);
    e[i] = 1;
    d[i] = cholSolve(L, e, n)[i];
  }
  return d;
}

export interface Problem {
  x0: ArrayLike<number>;
  lo: ArrayLike<number>;
  hi: ArrayLike<number>;
  /** Weighted residuals (prediction - data)/σ; NaN entries are ignored. */
  residual: (x: Float64Array) => Float64Array;
  /** Prior standard deviation around x0 per unknown (Infinity = none). */
  prior?: ArrayLike<number>;
  /** Groups of unknowns that never affect the same datum, perturbed together. */
  groups?: number[][];
  /** For grouped problems: which unknown of the group datum i belongs to (-1 none). */
  owner?: (group: number, datum: number) => number;
}
export interface Fit {
  x: Float64Array;
  /** Linearized posterior standard deviations. */
  sd: Float64Array;
  /** Root-mean-square weighted misfit: about 1 when the data fit to their noise. */
  misfit: number;
  history: number[];
  iterations: number;
}

const cost = (r: Float64Array) => {
  let s = 0, n = 0;
  for (const v of r) if (Number.isFinite(v)) {
    s += v * v;
    n++;
  }
  return { s, n };
};

export function solveLM(p: Problem, maxIter = 25, onStep?: (i: number, misfit: number) => void): Fit {
  const n = p.x0.length;
  let x = Float64Array.from(p.x0, (v, i) => Math.min(p.hi[i], Math.max(p.lo[i], v)));
  const w = Float64Array.from({ length: n }, (_, i) => (p.prior && Number.isFinite(p.prior[i]) ? 1 / p.prior[i] ** 2 : 0));
  const reg = (y: Float64Array) => y.reduce((s, v, i) => s + w[i] * (v - p.x0[i]) ** 2, 0);
  let r = p.residual(x);
  let c = cost(r);
  let F = c.s + reg(x);
  let lam = 1e-2;
  const history = [Math.sqrt(c.s / Math.max(1, c.n))];
  let H = new Float64Array(n * n);
  let it = 0;
  const groups = p.groups ?? Array.from({ length: n }, (_, i) => [i]);
  const jac = () => {
    const m = r.length;
    H = new Float64Array(n * n);
    const g = new Float64Array(n);
    // Sparse columns: datum index and derivative.
    const cols: Array<{ i: number[]; v: number[] }> = Array.from({ length: n }, () => ({ i: [], v: [] }));
    groups.forEach((grp, gi) => {
      const y = Float64Array.from(x);
      const h = new Float64Array(n);
      for (const j of grp) {
        const s = 1e-3 * (p.hi[j] - p.lo[j]);
        h[j] = x[j] + s > p.hi[j] ? -s : s;
        y[j] += h[j];
      }
      const q = p.residual(y);
      for (let k = 0; k < m; k++) {
        const j = p.owner ? p.owner(gi, k) : grp[0];
        if (j < 0) continue;
        const d = (q[k] - r[k]) / h[j];
        if (Number.isFinite(d) && d !== 0) {
          cols[j].i.push(k);
          cols[j].v.push(d);
        }
      }
    });
    const row = new Float64Array(m);
    for (let a = 0; a < n; a++) {
      const A = cols[a];
      A.i.forEach((k, q) => {
        row[k] = A.v[q];
        g[a] += A.v[q] * r[k];
      });
      for (let b = 0; b <= a; b++) {
        const B = cols[b];
        let s = 0;
        for (let q = 0; q < B.i.length; q++) s += B.v[q] * row[B.i[q]];
        H[a * n + b] = H[b * n + a] = s;
      }
      A.i.forEach((k) => (row[k] = 0));
      H[a * n + a] += w[a];
      g[a] += w[a] * (x[a] - p.x0[a]);
    }
    return g;
  };
  for (; it < maxIter; it++) {
    const g = jac();
    let improved = false;
    const before = F;
    for (let t = 0; t < 8; t++) {
      // Unknowns pinned at a bound by the gradient are held there.
      const held = x.map((v, i) => ((v <= p.lo[i] && g[i] > 0) || (v >= p.hi[i] && g[i] < 0) ? 1 : 0));
      const A = Float64Array.from(H);
      const b = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        A[i * n + i] += lam * (H[i * n + i] + 1e-6) + 1e-12;
        b[i] = -g[i];
        if (held[i]) {
          for (let k = 0; k < n; k++) A[i * n + k] = A[k * n + i] = 0;
          A[i * n + i] = 1;
          b[i] = 0;
        }
      }
      const L = cholesky(A, n);
      if (L) {
        const dx = cholSolve(L, b, n);
        const y = Float64Array.from(x, (v, i) => Math.min(p.hi[i], Math.max(p.lo[i], v + dx[i])));
        const ry = p.residual(y);
        const cy = cost(ry);
        const Fy = cy.s + reg(y);
        if (Fy < F && cy.n >= c.n) {
          x = y;
          r = ry;
          c = cy;
          F = Fy;
          lam = Math.max(1e-7, lam / 5);
          improved = true;
          break;
        }
      }
      lam *= 5;
    }
    history.push(Math.sqrt(c.s / Math.max(1, c.n)));
    onStep?.(it + 1, history[history.length - 1]);
    if (!improved || before - F < 1e-5 * (F + 1e-9)) break;
  }
  jac();
  for (let i = 0; i < n; i++) {
    // A weak uniform prior from the bounds keeps unresolved unknowns finite.
    H[i * n + i] += 12 / (p.hi[i] - p.lo[i]) ** 2;
  }
  const L = cholesky(H, n);
  const sd = L ? invDiag(L, n).map(Math.sqrt) : new Float64Array(n).fill(NaN);
  return { x, sd, misfit: history[history.length - 1], history, iterations: it };
}

export interface Chain { mean: Float64Array; low: Float64Array; mid: Float64Array; high: Float64Array; accept: number }

/**
 * Metropolis sampling started from a fitted point. Unknowns in one group move
 * together but are accepted one by one on their own data, which is exact because
 * members of a group share no data.
 */
export function sample(p: Problem, start: Fit, blocks: number[][][], steps: number, onStep?: (f: number) => void, seed = 11): Chain {
  const n = start.x.length;
  const r = rng(seed);
  const x = Float64Array.from(start.x);
  const scale = start.sd.map((s, i) => Math.min(Number.isFinite(s) ? s : Infinity, (p.hi[i] - p.lo[i]) / 4));
  const tune = new Float64Array(blocks.length).fill(0.8);
  const res0 = p.residual(x);
  let res = res0;
  const keep: number[][] = Array.from({ length: n }, () => []);
  const burn = Math.floor(steps * 0.25);
  let acc = 0, tot = 0;
  const prior = (i: number, v: number) => (p.prior && Number.isFinite(p.prior[i]) ? ((v - p.x0[i]) / p.prior[i]) ** 2 : 0);
  for (let s = 0; s < steps; s++) {
    blocks.forEach((blk, bi) => {
      // blk: one entry per member, each a list of unknowns moved jointly.
      const y = Float64Array.from(x);
      const okB = blk.map((u) => {
        let ok = true;
        for (const i of u) {
          y[i] += tune[bi] * scale[i] * r.normal();
          if (y[i] < p.lo[i] || y[i] > p.hi[i]) ok = false;
        }
        if (!ok) for (const i of u) y[i] = x[i];
        return ok;
      });
      const q = p.residual(y);
      const d = new Float64Array(blk.length);
      const who = new Map<number, number>();
      blk.forEach((u, k) => u.forEach((i) => who.set(i, k)));
      for (let k = 0; k < q.length; k++) {
        const o = p.owner ? p.owner(-1 - bi, k) : blk[0][0];
        const m = who.get(o);
        if (m === undefined) continue;
        const a = q[k], b = res[k];
        if (Number.isFinite(a) && Number.isFinite(b)) d[m] += a * a - b * b;
      }
      let hit = 0;
      blk.forEach((u, m) => {
        for (const i of u) d[m] += prior(i, y[i]) - prior(i, x[i]);
        tot++;
        if (okB[m] && Math.log(1 - r.u()) < -0.5 * d[m]) {
          for (const i of u) x[i] = y[i];
          hit++;
          acc++;
        }
      });
      if (hit === blk.length) res = q;
      else if (hit > 0) res = p.residual(x);
      if (s < burn) tune[bi] *= Math.exp((hit / blk.length - 0.3) * 0.15);
    });
    if (s >= burn) for (let i = 0; i < n; i++) keep[i].push(x[i]);
    if (s % 20 === 0) onStep?.(s / steps);
  }
  const q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.floor(f * v.length))];
  keep.forEach((v) => v.sort((a, b) => a - b));
  return {
    mean: Float64Array.from(keep, (v) => v.reduce((a, b) => a + b, 0) / v.length),
    low: Float64Array.from(keep, (v) => q(v, 0.1)),
    mid: Float64Array.from(keep, (v) => q(v, 0.5)),
    high: Float64Array.from(keep, (v) => q(v, 0.9)),
    accept: acc / tot,
  };
}
