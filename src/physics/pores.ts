// Pore-scale rock physics on a small 3D image: 1 = pore, 0 = grain.
//   permeability      Stokes flow, two-relaxation-time lattice Boltzmann (D3Q19)
//   formation factor  Laplace equation in the connected brine, conjugate gradients
//   drainage          largest spheres that fit and reach the inlet (morphological opening)
// Flow, current and invasion run along z. Lengths are in voxels unless stated.
type Progress = (f: number, note?: string) => void;
export interface Image3 { n: number; pore: Uint8Array; /** Edges join up, as in a generated pack. */ periodic: boolean }

/** Small repeatable random generator. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface PackSetup { n: number; /** Mean grain diameters along one side. */ across: number; /** Standard deviation of ln(diameter). */ sorting: number; phi: number; seed: number }
/** Random grains with cement grown evenly on them until the porosity is reached. Periodic. */
export function makePack(o: PackSetup): Image3 {
  const { n } = o, r = random(o.seed), R = n / o.across / 2;
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const grains: Array<[number, number, number, number]> = [];
  const wrap = (d: number) => d - n * Math.round(d / n);
  // Loose grains fill about 60 % of the volume, largest first.
  const radii: number[] = [];
  for (let v = 0; v < 0.6 * n ** 3; ) {
    const q = Math.min(n / 3, Math.max(0.35 * R, R * Math.exp(o.sorting * normal())));
    radii.push(q);
    v += (4 / 3) * Math.PI * q ** 3;
  }
  radii.sort((a, b) => b - a);
  for (const q of radii) grains.push([r() * n, r() * n, r() * n, q]);
  // Push overlapping grains apart.
  for (let it = 0; it < 250; it++) {
    let worst = 0;
    for (let i = 0; i < grains.length; i++) for (let j = 0; j < i; j++) {
      const a = grains[i], b = grains[j], x = wrap(a[0] - b[0]), y = wrap(a[1] - b[1]), z = wrap(a[2] - b[2]);
      const d = Math.hypot(x, y, z) || 1e-6, over = a[3] + b[3] - d;
      if (over <= 0) continue;
      worst = Math.max(worst, over);
      const k = (0.5 * over) / d;
      a[0] += k * x; a[1] += k * y; a[2] += k * z; b[0] -= k * x; b[1] -= k * y; b[2] -= k * z;
    }
    if (worst < 0.02 * R) break;
  }
  // Distance to the nearest grain surface; the porosity fixes the cement thickness.
  const gap = new Float32Array(n ** 3).fill(1e9);
  for (const [x, y, z, q] of grains) for (let k = 0, m = 0; k < n; k++) {
    const c = wrap(k - z) ** 2;
    for (let j = 0; j < n; j++) {
      const b = c + wrap(j - y) ** 2;
      for (let i = 0; i < n; i++, m++) { const d = Math.sqrt(b + wrap(i - x) ** 2) - q; if (d < gap[m]) gap[m] = d; }
    }
  }
  const sorted = gap.slice().sort(), cut = sorted[Math.min(sorted.length - 1, Math.floor((1 - o.phi) * sorted.length))];
  return { n, periodic: true, pore: Uint8Array.from(gap, (g) => (g >= cut ? 1 : 0)) };
}

/** Pore voxels joined face to face with both ends of the image. */
export function connected(m: Image3, open: Uint8Array = m.pore): Uint8Array {
  const { n } = m, reach = (from: number) => {
    const on = new Uint8Array(n ** 3), stack: number[] = [];
    for (let i = 0; i < n * n; i++) { const k = from * n * n + i; if (open[k]) { on[k] = 1; stack.push(k); } }
    flood(m, open, on, stack);
    return on;
  };
  const a = reach(0), b = reach(n - 1);
  return a.map((v, i) => v & b[i]);
}
function flood({ n, periodic }: Image3, open: ArrayLike<number>, on: Uint8Array, stack: number[]) {
  while (stack.length) {
    const k = stack.pop()!, x = k % n, y = Math.floor(k / n) % n, z = Math.floor(k / (n * n));
    const go = (q: number) => { if (open[q] && !on[q]) { on[q] = 1; stack.push(q); } };
    // Sideways edges wrap in a periodic image; the ends do not.
    if (x > 0) go(k - 1); else if (periodic) go(k + n - 1);
    if (x < n - 1) go(k + 1); else if (periodic) go(k - n + 1);
    if (y > 0) go(k - n); else if (periodic) go(k + n * (n - 1));
    if (y < n - 1) go(k + n); else if (periodic) go(k - n * (n - 1));
    if (z > 0) go(k - n * n);
    if (z < n - 1) go(k + n * n);
  }
}

/** Squared Euclidean distance to the nearest voxel where set is 1, wrapping or mirroring at the edges. */
export function distance2(n: number, set: ArrayLike<number>, periodic: boolean): Float64Array {
  const BIG = 1e12, d = Float64Array.from({ length: n ** 3 }, (_, i) => (set[i] ? 0 : BIG));
  const pad = Math.min(n, Math.ceil(n / 2)), L = n + 2 * pad;
  const f = new Float64Array(L), v = new Int32Array(L), z = new Float64Array(L + 1);
  const src = Int32Array.from({ length: L }, (_, i) => { let q = i - pad; if (periodic) q = (q + n) % n; else { if (q < 0) q = -1 - q; if (q >= n) q = 2 * n - 1 - q; } return q; });
  for (const st of [1, n, n * n]) for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    const o = st === 1 ? (a * n + b) * n : st === n ? a * n * n + b : a * n + b;
    for (let i = 0; i < L; i++) f[i] = d[o + src[i] * st];
    // Lower envelope of parabolas.
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < L; q++) {
      let s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * (q - v[k]));
      while (s <= z[k]) { k--; s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * (q - v[k])); }
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = pad; q < pad + n; q++) { while (z[k + 1] < q) k++; d[o + (q - pad) * st] = Math.min(BIG, (q - v[k]) ** 2 + f[v[k]]); }
  }
  return d;
}

export interface DrainStep { /** Throat radius (voxels). */ r: number; sw: number }
/**
 * Drainage from the z = 0 face. Wetting fluid keeps escaping along films, so nothing
 * is trapped. Returns the radius at which each voxel fills (0 = never).
 */
export function drainage(m: Image3, conn: Uint8Array, steps = 24, progress?: Progress): { curve: DrainStep[]; filled: Float32Array } {
  const { n } = m, N = n ** 3, dt = distance2(n, m.pore.map((v) => 1 - v), m.periodic);
  // Voxel centers sit half a voxel from the grain face.
  const rad = Float32Array.from(dt, (d, i) => (conn[i] ? Math.max(0.5, Math.sqrt(d) - 0.5) : 0));
  let max = 0, total = 0;
  for (let i = 0; i < N; i++) { max = Math.max(max, rad[i]); total += m.pore[i]; }
  // Throats under about two voxels across are not resolved, so the curve ends there.
  const least = Math.min(max, 0.9);
  const filled = new Float32Array(N), curve: DrainStep[] = [];
  for (let s = 0; s <= steps; s++) {
    const r = max * Math.pow(least / max, s / steps);
    const open = Uint8Array.from(rad, (v) => (v >= r - 1e-6 ? 1 : 0)), on = new Uint8Array(N), stack: number[] = [];
    for (let i = 0; i < n * n; i++) if (open[i]) { on[i] = 1; stack.push(i); }
    flood(m, open, on, stack);
    if (on.some((v) => v === 1)) {
      const d = distance2(n, on, m.periodic), r2 = r * r;
      for (let i = 0; i < N; i++) if (conn[i] && !filled[i] && (on[i] || d[i] < r2)) filled[i] = r;
    }
    let oil = 0;
    for (let i = 0; i < N; i++) if (filled[i]) oil++;
    curve.push({ r, sw: 1 - oil / total });
    progress?.((s + 1) / (steps + 1));
  }
  return { curve, filled };
}

/**
 * Laplace equation along z with a conductivity per voxel (0 = none) between fixed
 * potentials half a voxel beyond each end. Sides wrap or are closed.
 * Returns the effective conductivity and the potential, 1 at z = 0 and 0 at the far end.
 */
export function laplace(m: Image3, s: ArrayLike<number>, progress?: Progress, tol = 1e-6): { sigma: number; v: Float64Array } {
  const { n } = m, id = new Int32Array(n ** 3).fill(-1), list: number[] = [], v = new Float64Array(n ** 3);
  for (let i = 0; i < id.length; i++) if (s[i] > 0) { id[i] = list.length; list.push(i); }
  const N = list.length;
  if (!N) return { sigma: 0, v };
  const nb = new Int32Array(N * 6).fill(-1), gb = new Float64Array(N * 6), diag = new Float64Array(N), b = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    const k = list[c], x = k % n, y = Math.floor(k / n) % n, z = Math.floor(k / (n * n));
    const add = (j: number, q: number) => { const t = id[q]; if (t >= 0) { const g = (2 * s[k] * s[q]) / (s[k] + s[q]); nb[c * 6 + j] = t; gb[c * 6 + j] = g; diag[c] += g; } };
    if (x > 0) add(0, k - 1); else if (m.periodic) add(0, k + n - 1);
    if (x < n - 1) add(1, k + 1); else if (m.periodic) add(1, k - n + 1);
    if (y > 0) add(2, k - n); else if (m.periodic) add(2, k + n * (n - 1));
    if (y < n - 1) add(3, k + n); else if (m.periodic) add(3, k - n * (n - 1));
    if (z > 0) add(4, k - n * n); else { diag[c] += 2 * s[k]; b[c] += 2 * s[k]; }
    if (z < n - 1) add(5, k + n * n); else diag[c] += 2 * s[k];
  }
  const x = Float64Array.from(list, (k) => 1 - (Math.floor(k / (n * n)) + 0.5) / n);
  const mul = (p: Float64Array, o: Float64Array) => {
    for (let c = 0; c < N; c++) { let q = diag[c] * p[c]; for (let j = c * 6; j < c * 6 + 6; j++) if (nb[j] >= 0) q -= gb[j] * p[nb[j]]; o[c] = q; }
  };
  const Ap = new Float64Array(N), r = new Float64Array(N), p = new Float64Array(N);
  mul(x, Ap);
  let rz = 0, b2 = 0;
  for (let c = 0; c < N; c++) { r[c] = b[c] - Ap[c]; p[c] = r[c] / (diag[c] || 1); rz += r[c] * p[c]; b2 += b[c] ** 2; }
  for (let it = 0; it < 4000; it++) {
    mul(p, Ap);
    let pa = 0;
    for (let c = 0; c < N; c++) pa += p[c] * Ap[c];
    if (!(pa > 0)) break;
    const a = rz / pa;
    let r2 = 0, nz = 0;
    for (let c = 0; c < N; c++) { x[c] += a * p[c]; r[c] -= a * Ap[c]; r2 += r[c] ** 2; nz += (r[c] * r[c]) / (diag[c] || 1); }
    if (r2 < tol * tol * b2) break;
    const q = nz / rz;
    rz = nz;
    for (let c = 0; c < N; c++) p[c] = r[c] / (diag[c] || 1) + q * p[c];
    if (it % 20 === 0) progress?.(Math.min(0.95, Math.log10(b2 / r2 + 1) / 12));
  }
  let I = 0;
  for (let c = 0; c < N; c++) { v[list[c]] = x[c]; if (list[c] < n * n) I += 2 * s[list[c]] * (1 - x[c]); }
  return { sigma: I / n, v }; // current ÷ (area n² · gradient 1/n)
}
export const conductivity = (m: Image3, s: ArrayLike<number>, progress?: Progress, tol?: number) => laplace(m, s, progress, tol).sigma;

const DIR = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1], [0, 1, 1], [0, -1, -1], [0, 1, -1], [0, -1, 1]];
/**
 * Permeability along z in voxels squared, and the z velocity of each voxel (per unit force).
 * The body force acts in an image that repeats along z; a real image gets open layers at its ends.
 */
export function permeability(m: Image3, conn: Uint8Array, progress?: Progress, maxSteps = 6000): { k: number; speed: Float32Array; steps: number; converged: boolean } {
  const { n } = m, gap = m.periodic ? 0 : 4, nz = n + gap, layer = n * n;
  const speed = new Float32Array(n ** 3), id = new Int32Array(layer * nz).fill(-1);
  let N = 0;
  for (let i = 0; i < id.length; i++) if (i >= layer * n || conn[i]) id[i] = N++;
  if (!N) return { k: 0, speed, steps: 0, converged: true };
  // Where each population comes from; walls send back the opposite one.
  const from = new Int32Array(N * 19);
  for (let i = 0; i < id.length; i++) {
    const c = id[i];
    if (c < 0) continue;
    const x = i % n, y = Math.floor(i / n) % n, z = Math.floor(i / layer);
    for (let q = 0; q < 19; q++) {
      let a = x - DIR[q][0], b = y - DIR[q][1];
      const e = (z - DIR[q][2] + nz) % nz;
      if (m.periodic) { a = (a + n) % n; b = (b + n) % n; }
      const s = a < 0 || b < 0 || a >= n || b >= n ? -1 : id[e * layer + b * n + a];
      const back = q === 0 ? 0 : q % 2 ? q + 1 : q - 1;
      from[c * 19 + q] = s >= 0 ? s * 19 + q : c * 19 + back;
    }
  }
  // Two relaxation times with product 3/16 put the wall halfway between voxels at any viscosity.
  const tp = 0.7, tm = 0.5 + 3 / 16 / (tp - 0.5), nu = (tp - 0.5) / 3, F = 1e-6, wp = 1 / tp, wm = 1 / tm, src = 1 - 0.5 * wm;
  let f = new Float64Array(N * 19), g = new Float64Array(N * 19);
  const u = new Float64Array(N);
  // Pressure settles by slow diffusion, so start from the field of a simpler problem:
  // each voxel conducts as the square of its distance from the wall.
  const wall = distance2(n, conn.map((v) => 1 - v), m.periodic), guess = laplace(m, wall.map((d, i) => (conn[i] ? Math.min(d, 1e4) : 0)), undefined, 1e-5).v;
  for (let i = 0; i < n ** 3; i++) if (id[i] >= 0) {
    const z = Math.floor(i / layer) + 0.5, p = F * (guess[i] * nz - (gap ? 0.5 * gap : 0) - (n - z));
    for (let q = 0; q < 19; q++) f[id[i] * 19 + q] = 3 * p * (q === 0 ? 1 / 3 : q < 7 ? 1 / 18 : 1 / 36);
  }
  // Pressure is read a few layers inside a real image, past the entrance. Voxel numbers follow depth.
  const inset = Math.min(4, n >> 3), below = (z: number) => { let c = 0; for (let i = 0; i < layer * z; i++) if (id[i] >= 0) c++; return c; };
  const a0 = below(inset), a1 = below(inset + 1), b0 = below(n - 1 - inset), b1 = below(n - inset);
  let last = 0, steps = 0, converged = false, k = 0, before = 0;
  for (steps = 1; steps <= maxSteps; steps++) {
    let sum = 0, p0 = 0, n0 = 0, p1 = 0, n1 = 0;
    for (let c = 0, o = 0; c < N; c++, o += 19) {
      const f0 = f[from[o]], f1 = f[from[o + 1]], f2 = f[from[o + 2]], f3 = f[from[o + 3]], f4 = f[from[o + 4]], f5 = f[from[o + 5]], f6 = f[from[o + 6]], f7 = f[from[o + 7]], f8 = f[from[o + 8]], f9 = f[from[o + 9]];
      const h0 = f[from[o + 10]], h1 = f[from[o + 11]], h2 = f[from[o + 12]], h3 = f[from[o + 13]], h4 = f[from[o + 14]], h5 = f[from[o + 15]], h6 = f[from[o + 16]], h7 = f[from[o + 17]], h8 = f[from[o + 18]];
      const rho = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8 + f9 + h0 + h1 + h2 + h3 + h4 + h5 + h6 + h7 + h8;
      const ux = f1 - f2 + f7 - f8 + f9 - h0 + h1 - h2 + h3 - h4, uy = f3 - f4 + f7 - f8 - f9 + h0 + h5 - h6 + h7 - h8, uz = f5 - f6 + h1 - h2 - h3 + h4 + h5 - h6 - h7 + h8 + 0.5 * F;
      u[c] = uz;
      if (gap) { if (c >= a0 && c < a1) { p0 += rho; n0++; } else if (c >= b0 && c < b1) { p1 += rho; n1++; } }
      if (gap === 0 || c < N - layer * gap) sum += uz;
      g[o] = f0 - wp * (f0 - rho / 3);
      const pair = (q: number, a: number, b: number, w: number, cu: number, cf: number) => {
        const e = 0.5 * wp * (a + b - 2 * w * rho), d = 0.5 * wm * (a - b - 6 * w * cu) - 3 * w * cf * src;
        g[o + q] = a - e - d;
        g[o + q + 1] = b - e + d;
      };
      pair(1, f1, f2, 1 / 18, ux, 0); pair(3, f3, f4, 1 / 18, uy, 0); pair(5, f5, f6, 1 / 18, uz, F);
      pair(7, f7, f8, 1 / 36, ux + uy, 0); pair(9, f9, h0, 1 / 36, ux - uy, 0);
      pair(11, h1, h2, 1 / 36, ux + uz, F); pair(13, h3, h4, 1 / 36, ux - uz, -F);
      pair(15, h5, h6, 1 / 36, uy + uz, F); pair(17, h7, h8, 1 / 36, uy - uz, -F);
    }
    [f, g] = [g, f];
    // Odd and even steps can carry a small alternating part, so two steps are averaged.
    const mean = 0.5 * (sum + before);
    before = sum;
    if (steps % 25 === 0) {
      // Mean flux over the rock and the drive measured between two layers inside it,
      // which leaves out the resistance of the open ends.
      const drive = gap ? F + (p0 / n0 - p1 / n1) / 3 / (n - 1 - 2 * inset) : F;
      k = ((mean / (layer * n)) * nu) / drive;
      const change = Math.abs(k / last - 1);
      progress?.(Math.min(0.97, Math.log(change + 1e-9) / Math.log(2e-4)), `step ${steps}`);
      if (change < 2e-4) { converged = true; break; }
      last = k;
    }
  }
  for (let i = 0; i < n ** 3; i++) if (id[i] >= 0) speed[i] = u[id[i]] / F;
  return { k, speed, steps: Math.min(steps, maxSteps), converged };
}

/** Grain surface per bulk volume (1/voxel), from face counts corrected for the voxel staircase. */
export function surface(m: Image3): number {
  const { n, pore } = m;
  let s = 0;
  for (let k = 0; k < pore.length; k++) for (const [st, at] of [[1, k % n], [n, Math.floor(k / n) % n], [n * n, Math.floor(k / (n * n))]]) if (at < n - 1 && pore[k] !== pore[k + st]) s++;
  return ((2 / 3) * s) / n ** 3;
}

/** ok = the throats of this step are wide enough for the voxels to show the water left beside them. */
export interface RiPoint { sw: number; ri: number; ok: boolean }
/** Smallest throat radius, in voxels, whose resistivity settles when the image is refined. */
export const RESOLVED = 1.5;

export interface PoreResult {
  image: Image3; voxel: number;
  phi: number; phiConn: number; /** mD */ perm: number; converged: boolean; F: number; m: number; /** 1/µm of pore volume */ sv: number;
  pc: Array<{ /** µm */ r: number; sw: number }>; ri: RiPoint[]; n: number; /** Enough resolved steps to trust n. */ nOk: boolean;
  /** Image used for drainage and resistivity; filled belongs to it. */ grid: Image3;
  filled: Float32Array; speed: Float32Array;
}
/**
 * Everything for one image. voxel = edge length and film = thickness of the water left
 * on grain surfaces after drainage, both in µm. fine = the same rock on more voxels, used
 * for drainage and resistivity, which need finer detail than flow does.
 */
export function analyzePores(image: Image3, voxel: number, progress: Progress = () => {}, film = 0, fine?: Image3): PoreResult {
  const grid = fine ?? image, N = grid.pore.length, conn = connected(grid), count = (a: Uint8Array) => a.reduce((s, v) => s + v, 0);
  const flowing = fine ? connected(image) : conn, side = (voxel * image.n) / grid.n;
  const phi = count(grid.pore) / N, phiConn = count(conn) / N;
  const blank = { image, grid, voxel, phi, phiConn, sv: surface(grid) / Math.max(phi, 1e-9) / side, filled: new Float32Array(N), speed: new Float32Array(image.pore.length), pc: [], ri: [], n: NaN, nOk: false };
  if (!phiConn) return { ...blank, perm: 0, converged: true, F: Infinity, m: NaN };
  progress(0.02, "Formation factor");
  const cond = conductivity(grid, conn, (f) => progress(0.02 + 0.08 * f, "Formation factor"));
  const d = drainage(grid, conn, 24, (f) => progress(0.1 + 0.15 * f, "Drainage"));
  // Resistivity index at a few saturations while brine still connects both ends.
  const ri: PoreResult["ri"] = [{ sw: 1, ri: 1, ok: true }];
  const stages = d.curve.filter((c, i, a) => c.sw < 0.995 && c.sw > 0.05 && (i === 0 || a[i - 1].sw - c.sw > 0.01));
  const spread = (a: DrainStep[], most: number) => (a.length > most ? Array.from({ length: most }, (_, i) => a[Math.round((i * (a.length - 1)) / (most - 1))]) : a);
  const picked = [...spread(stages.filter((c) => c.r >= RESOLVED), 8), ...spread(stages.filter((c) => c.r < RESOLVED), 2)];
  // Drained voxels beside a grain keep their film, as a share of the voxel.
  const n1 = grid.n, share = Math.min(1, Math.max(0, film / side)), touch = new Uint8Array(N);
  if (share) for (let k = 0; k < N; k++) if (conn[k]) {
    const x = k % n1, y = Math.floor(k / n1) % n1, z = Math.floor(k / (n1 * n1));
    const wall = (q: number, edge: boolean) => !edge && !grid.pore[q];
    if (wall(k - 1, x === 0) || wall(k + 1, x === n1 - 1) || wall(k - n1, y === 0) || wall(k + n1, y === n1 - 1) || wall(k - n1 * n1, z === 0) || wall(k + n1 * n1, z === n1 - 1)) touch[k] = 1;
  }
  const total = count(grid.pore);
  for (const [i, c] of picked.entries()) {
    let kept = 0;
    const s = Float64Array.from(conn, (v, k) => {
      if (!v) return 0;
      if (!(d.filled[k] > 0 && d.filled[k] >= c.r - 1e-6)) return 1;
      kept += touch[k] * share;
      return touch[k] * share;
    });
    const g = share ? conductivity(grid, s, undefined, 1e-4) : conductivity(grid, connected(grid, Uint8Array.from(s)), undefined, 1e-4);
    if (g > 1e-6) ri.push({ sw: c.sw + kept / total, ri: cond / g, ok: c.r >= RESOLVED });
    progress(0.25 + (0.15 * (i + 1)) / picked.length, "Resistivity index");
  }
  // Slope through (1, 1) on log axes, from the resolved steps.
  let sxy = 0, sxx = 0;
  const used = ri.filter((q) => q.ok && q.sw < 1);
  for (const q of used) { sxy += Math.log(q.sw) * Math.log(q.ri); sxx += Math.log(q.sw) ** 2; }
  const flow = permeability(image, flowing, (f, note) => progress(0.4 + 0.6 * f, `Flow, ${note}`));
  return {
    ...blank, F: 1 / cond, m: Math.log(cond) / Math.log(phi), perm: (flow.k * voxel * voxel) / 9.869233e-4, converged: flow.converged,
    pc: d.curve.map((c) => ({ r: c.r * side, sw: c.sw })), ri, n: sxx > 0 ? -sxy / sxx : NaN, nOk: used.length >= 3 && used.some((q) => q.sw < 0.5), filled: d.filled, speed: flow.speed,
  };
}
/** Capillary pressure (psi) for a throat radius in µm, interfacial tension in mN/m and contact angle in degrees. */
export const pcOf = (rUm: number, ift: number, angle: number) => ((2 * ift * 1e-3 * Math.abs(Math.cos((angle * Math.PI) / 180))) / (rUm * 1e-6)) * 1.450377e-4;

/** Cube of 8-bit values, one byte per voxel. Values from the threshold up are grain. Large cubes are cropped to the middle. */
export function imageFromRaw(buf: ArrayBuffer, threshold: number, limit = 100): Image3 {
  const b = new Uint8Array(buf), side = Math.round(Math.cbrt(b.length));
  if (side < 16 || side ** 3 !== b.length) throw new Error("the file is not a cube of 8-bit voxels");
  const n = Math.min(side, limit), o = (side - n) >> 1, pore = new Uint8Array(n ** 3);
  for (let z = 0, i = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) pore[i] = b[((z + o) * side + y + o) * side + x + o] >= threshold ? 0 : 1;
  return { n, pore, periodic: false };
}
