// Core analysis, rock classes and class prediction from logs.
import { rng } from "./logcalc";
import { lineFit } from "./welltest";

/** Reservoir quality index (µm), k in mD, φ fraction. */
export const rqi = (k: number, phi: number) => 0.0314 * Math.sqrt(k / phi);
export const fzi = (k: number, phi: number) => rqi(k, phi) / (phi / (1 - phi));
/** Winland pore-throat radius at 35 % mercury saturation (µm). */
export const winland = (k: number, phi: number) => Math.pow(10, 0.732 + 0.588 * Math.log10(k) - 0.864 * Math.log10(100 * phi));
export type RockIndex = "rqi" | "fzi" | "winland";
export const rockIndex = (m: RockIndex, k: number, phi: number) => (m === "rqi" ? rqi(k, phi) : m === "fzi" ? fzi(k, phi) : winland(k, phi));

/** Exact 1D k-means by dynamic programming: the best split of sorted values. Class 0 has the highest mean. */
export function classify1d(v: number[], k: number): { cls: number[]; limits: number[]; means: number[] } {
  const idx = v.map((_, i) => i).filter((i) => Number.isFinite(v[i])).sort((a, b) => v[a] - v[b]);
  const n = idx.length;
  k = Math.min(k, n);
  const s = new Float64Array(n + 1), q = new Float64Array(n + 1);
  idx.forEach((id, i) => {
    s[i + 1] = s[i] + v[id];
    q[i + 1] = q[i] + v[id] ** 2;
  });
  const cost = (a: number, b: number) => q[b] - q[a] - (s[b] - s[a]) ** 2 / (b - a);
  const D = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const B = Array.from({ length: k + 1 }, () => new Int32Array(n + 1));
  D[0][0] = 0;
  for (let c = 1; c <= k; c++) for (let j = c; j <= n; j++) for (let i = c - 1; i < j; i++) {
    const d = D[c - 1][i] + cost(i, j);
    if (d < D[c][j]) {
      D[c][j] = d;
      B[c][j] = i;
    }
  }
  const cls = v.map(() => -1);
  const limits: number[] = [];
  const means: number[] = [];
  let j = n;
  for (let c = k; c >= 1; c--) {
    const i = B[c][j];
    for (let t = i; t < j; t++) cls[idx[t]] = k - c;
    means.push((s[j] - s[i]) / (j - i));
    if (c > 1) limits.push(0.5 * (v[idx[i]] + v[idx[i - 1]]));
    j = i;
  }
  return { cls, limits, means };
}

/** Leverett J (dimensionless). Pc psi, k mD, σ dyn/cm. */
export const leverettJ = (pc: number, k: number, phi: number, sigma: number, cos: number) => (0.21645 * pc * Math.sqrt(k / phi)) / (sigma * cos);
/** Capillary pressure (psi) at height h (ft) above free water for a density contrast (g/cc). */
export const pcHeight = (h: number, dRho: number) => 0.433 * dRho * h;

/** Fit Sw = swir + a·J^b by scanning swir and regressing in log space. */
export function fitJ(j: number[], sw: number[]): { swir: number; a: number; b: number; rms: number } {
  const ok = j.map((x, i) => [x, sw[i]] as const).filter(([x, y]) => x > 0 && y > 0 && y < 0.999);
  let best = { swir: 0, a: 1, b: -1, rms: Infinity };
  if (ok.length < 3) return best;
  const lo = Math.min(...ok.map(([, y]) => y));
  for (let f = 0; f < 60; f++) {
    const swir = (lo * f) / 60;
    const l = lineFit(ok.map(([x]) => Math.log(x)), ok.map(([, y]) => Math.log(y - swir)));
    const a = Math.exp(l.intercept);
    const rms = Math.sqrt(ok.reduce((s, [x, y]) => s + (swir + a * x ** l.slope - y) ** 2, 0) / ok.length);
    if (rms < best.rms) best = { swir, a, b: l.slope, rms };
  }
  return best;
}
export const swFromJ = (j: number, f: { swir: number; a: number; b: number }) => (j <= 0 ? 1 : Math.min(1, f.swir + f.a * Math.pow(j, f.b)));

/** Stratigraphic modified Lorenz plot: cumulative flow against storage capacity from the top. */
export function lorenz(z: number[], phi: number[], k: number[]) {
  const o = z.map((_, i) => i).sort((a, b) => z[a] - z[b]);
  const x = [0], y = [0];
  for (let q = 0; q < o.length; q++) {
    const i = o[q];
    const a = q > 0 ? 0.5 * (z[i] - z[o[q - 1]]) : 0;
    const b = q < o.length - 1 ? 0.5 * (z[o[q + 1]] - z[i]) : 0;
    x.push(x[q] + phi[i] * (a + b));
    y.push(y[q] + k[i] * (a + b));
  }
  const X = x[x.length - 1] || 1, Y = y[y.length - 1] || 1;
  // Lorenz coefficient uses the k/φ-sorted order.
  const s = o.slice().sort((a, b) => k[b] / phi[b] - k[a] / phi[a]);
  const sp = s.reduce((t, i) => t + phi[i], 0), sk = s.reduce((t, i) => t + k[i], 0);
  let area = 0, cx = 0, cy = 0;
  for (const i of s) {
    const nx = cx + phi[i] / sp, ny = cy + k[i] / sk;
    area += 0.5 * (cy + ny) * (nx - cx);
    cx = nx;
    cy = ny;
  }
  return { storage: x.map((v) => v / X), flow: y.map((v) => v / Y), coefficient: 2 * (area - 0.5) };
}

// ---- Random forest ----
interface Node { f: number; t: number; l: number; r: number; p: Float64Array | null }
export interface Forest { trees: Node[][]; nClass: number; mean: number[]; importance: number[] }

function tree(X: number[][], y: number[], rows: number[], nC: number, u: () => number, depth: number, minLeaf: number, imp: number[]): Node[] {
  const nodes: Node[] = [];
  const nF = X[0].length;
  const tryF = Math.max(1, Math.round(Math.sqrt(nF)));
  const count = (r: number[]) => {
    const c = new Float64Array(nC);
    for (const i of r) c[y[i]]++;
    return c;
  };
  const gini = (c: Float64Array, n: number) => 1 - c.reduce((s, x) => s + (x / n) ** 2, 0);
  const build = (r: number[], d: number): number => {
    const id = nodes.length;
    const c = count(r);
    nodes.push({ f: -1, t: 0, l: -1, r: -1, p: c.map((x) => x / r.length) });
    const g = gini(c, r.length);
    if (d === 0 || r.length < 2 * minLeaf || g === 0) return id;
    const fs = Array.from({ length: nF }, (_, i) => i);
    for (let i = nF - 1; i > 0; i--) {
      const j = Math.floor(u() * (i + 1));
      [fs[i], fs[j]] = [fs[j], fs[i]];
    }
    let best = { gain: 1e-9, f: -1, t: 0 };
    for (const f of fs.slice(0, tryF)) {
      const s = r.slice().sort((a, b) => X[a][f] - X[b][f]);
      const L = new Float64Array(nC);
      const R = Float64Array.from(c);
      for (let i = 0; i < s.length - 1; i++) {
        L[y[s[i]]]++;
        R[y[s[i]]]--;
        const nl = i + 1, nr = s.length - nl;
        if (nl < minLeaf || nr < minLeaf || X[s[i]][f] === X[s[i + 1]][f]) continue;
        const gain = g - (nl * gini(L, nl) + nr * gini(R, nr)) / s.length;
        if (gain > best.gain) best = { gain, f, t: 0.5 * (X[s[i]][f] + X[s[i + 1]][f]) };
      }
    }
    if (best.f < 0) return id;
    imp[best.f] += best.gain * r.length;
    const n = nodes[id];
    n.f = best.f;
    n.t = best.t;
    n.p = null;
    n.l = build(r.filter((i) => X[i][best.f] <= best.t), d - 1);
    n.r = build(r.filter((i) => X[i][best.f] > best.t), d - 1);
    return id;
  };
  build(rows, depth);
  return nodes;
}

export function trainForest(X: number[][], y: number[], nClass: number, nTrees = 80, depth = 8, minLeaf = 2, seed = 7): Forest {
  const r = rng(seed);
  const imp = new Array(X[0].length).fill(0);
  const trees = Array.from({ length: nTrees }, () => tree(X, y, X.map(() => Math.floor(r.u() * X.length)), nClass, r.u, depth, minLeaf, imp));
  const s = imp.reduce((a: number, b: number) => a + b, 0) || 1;
  return { trees, nClass, mean: [], importance: imp.map((v: number) => v / s) };
}
export function predictForest(f: Forest, x: number[]): { cls: number; prob: number } {
  const p = new Float64Array(f.nClass);
  for (const t of f.trees) {
    let i = 0;
    while (t[i].f >= 0) i = x[t[i].f] <= t[i].t ? t[i].l : t[i].r;
    t[i].p!.forEach((v, c) => (p[c] += v));
  }
  let b = 0;
  p.forEach((v, c) => v > p[b] && (b = c));
  return { cls: b, prob: p[b] / f.trees.length };
}
/**
 * Accuracy with whole depth blocks held out. Neighbouring samples look alike, so
 * a random split would overstate how well classes carry to uncored rock.
 */
export function blockedAccuracy(z: number[], X: number[][], y: number[], nClass: number, blocks = 5) {
  const o = z.map((_, i) => i).sort((a, b) => z[a] - z[b]);
  const conf = Array.from({ length: nClass }, () => new Array(nClass).fill(0));
  let ok = 0;
  for (let b = 0; b < blocks; b++) {
    const lo = Math.floor((b * o.length) / blocks), hi = Math.floor(((b + 1) * o.length) / blocks);
    const te = o.slice(lo, hi);
    const tr = [...o.slice(0, lo), ...o.slice(hi)];
    if (!te.length || !tr.length) continue;
    const f = trainForest(tr.map((i) => X[i]), tr.map((i) => y[i]), nClass, 60);
    for (const i of te) {
      const c = predictForest(f, X[i]).cls;
      conf[y[i]][c]++;
      if (c === y[i]) ok++;
    }
  }
  return { accuracy: ok / o.length, confusion: conf };
}
