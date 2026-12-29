// Surfaces between wells: kriging with an optional tilted-plane trend, contour
// lines, and in-place volumes from gridded layers.
export interface Pt { x: number; y: number; v: number }
export interface GridSpec { x0: number; y0: number; dx: number; dy: number; nx: number; ny: number }
export interface KrigeOptions { model: "spherical" | "exponential" | "gaussian"; range: number; trend: boolean; nugget?: number }
export interface Surface { spec: GridSpec; v: Float64Array; sd: Float64Array }

/** LU factors with partial pivoting; returns a solver, or null when singular. */
function factor(a: number[][]): ((b: number[]) => number[]) | null {
  const n = a.length, m = a.map((r) => r.slice()), p = m.map((_, i) => i);
  const scale = Math.max(...m.flat().map(Math.abs));
  for (let k = 0; k < n; k++) {
    let q = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(m[i][k]) > Math.abs(m[q][k])) q = i;
    if (!(Math.abs(m[q][k]) > 1e-12 * scale)) return null;
    [m[k], m[q]] = [m[q], m[k]];
    [p[k], p[q]] = [p[q], p[k]];
    for (let i = k + 1; i < n; i++) {
      const f = (m[i][k] /= m[k][k]);
      if (f) for (let j = k + 1; j < n; j++) m[i][j] -= f * m[k][j];
    }
  }
  return (b) => {
    const x = p.map((i) => b[i]);
    for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) x[i] -= m[i][j] * x[j];
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) x[i] -= m[i][j] * x[j];
      x[i] /= m[i][i];
    }
    return x;
  };
}

/** Correlation at distance h for a practical range r (95 % of the sill, or all of it for spherical). */
export function correlation(model: KrigeOptions["model"], h: number, r: number): number {
  const t = h / r;
  if (model === "spherical") return t >= 1 ? 0 : 1 - 1.5 * t + 0.5 * t ** 3;
  return model === "exponential" ? Math.exp(-3 * t) : Math.exp(-3 * t * t);
}

/** Wells at the same place are averaged, since they cannot be honored separately. */
function merged(pts: Pt[], tol: number): Pt[] {
  const g: Array<Pt & { n: number }> = [];
  for (const p of pts) {
    if (![p.x, p.y, p.v].every(Number.isFinite)) continue;
    const q = g.find((o) => Math.hypot(o.x - p.x, o.y - p.y) < tol);
    if (q) { q.v = (q.v * q.n + p.v) / (q.n + 1); q.n++; } else g.push({ x: p.x, y: p.y, v: p.v, n: 1 });
  }
  return g;
}

/**
 * Kriging estimate and standard deviation. The trend needs four or more wells that
 * are not on one line; otherwise the mean is used. The sill is the variance left
 * after the trend, so the deviation is a guide to coverage rather than a calibrated error.
 */
export function krige(points: Pt[], spec: GridSpec, o: KrigeOptions): Surface & { trend: boolean } {
  const p = merged(points, 1e-6 * Math.max(spec.dx * spec.nx, spec.dy * spec.ny) + 1);
  const N = spec.nx * spec.ny, v = new Float64Array(N).fill(NaN), sd = new Float64Array(N).fill(NaN);
  const n = p.length;
  if (!n) return { spec, v, sd, trend: false };
  if (n === 1) { v.fill(p[0].v); return { spec, v, sd, trend: false }; }
  // Centered, scaled coordinates keep the trend terms well conditioned.
  const cx = p.reduce((s, q) => s + q.x, 0) / n, cy = p.reduce((s, q) => s + q.y, 0) / n;
  const L = Math.max(...p.map((q) => Math.hypot(q.x - cx, q.y - cy))) || 1;
  const X = p.map((q) => [(q.x - cx) / L, (q.y - cy) / L]), r = o.range / L, nug = o.nugget ?? 0;
  const cov = (h: number) => (h < 1e-9 ? 1 : (1 - nug) * correlation(o.model, h, r));
  const build = (basis: (x: number, y: number) => number[]) => {
    const m = basis(0, 0).length;
    const A = Array.from({ length: n + m }, () => new Array<number>(n + m).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] = cov(Math.hypot(X[i][0] - X[j][0], X[i][1] - X[j][1]));
      basis(X[i][0], X[i][1]).forEach((b, k) => { A[i][n + k] = b; A[n + k][i] = b; });
    }
    return factor(A);
  };
  const flat = () => [1], plane = (x: number, y: number) => [1, x, y];
  const collinear = (() => {
    const sxx = X.reduce((s, q) => s + q[0] ** 2, 0), syy = X.reduce((s, q) => s + q[1] ** 2, 0), sxy = X.reduce((s, q) => s + q[0] * q[1], 0);
    return sxx * syy - sxy * sxy < 1e-3 * (sxx + syy) ** 2;
  })();
  let trend = o.trend && n >= 4 && !collinear, basis: (x: number, y: number) => number[] = trend ? plane : flat;
  let solve = build(basis);
  if (!solve && trend) { trend = false; basis = flat; solve = build(basis); }
  if (!solve) throw new Error("the wells are too close together for this range. Use a shorter one");
  // Dual form: one solve gives every estimate.
  const pad = basis(0, 0).map(() => 0), w = solve([...p.map((q) => q.v), ...pad]);
  const s2 = Math.max(0, p.reduce((s, q, i) => s + q.v * w[i], 0) / Math.max(1, n - pad.length));
  for (let j = 0; j < spec.ny; j++) for (let i = 0; i < spec.nx; i++) {
    const x = (spec.x0 + i * spec.dx - cx) / L, y = (spec.y0 + j * spec.dy - cy) / L;
    const c = [...X.map((q) => cov(Math.hypot(q[0] - x, q[1] - y))), ...basis(x, y)];
    const k = j * spec.nx + i, u = solve(c);
    v[k] = c.reduce((s, a, q) => s + a * w[q], 0);
    sd[k] = Math.sqrt(Math.max(0, s2 * (1 - c.reduce((s, a, q) => s + a * u[q], 0))));
  }
  return { spec, v, sd, trend };
}

/** Bilinear value at a point, NaN outside the grid. */
export function sample(s: Pick<Surface, "spec" | "v">, x: number, y: number): number {
  const { x0, y0, dx, dy, nx, ny } = s.spec;
  const a = (x - x0) / dx, b = (y - y0) / dy;
  if (a < 0 || b < 0 || a > nx - 1 || b > ny - 1) return NaN;
  const i = Math.min(nx - 2, Math.floor(a)), j = Math.min(ny - 2, Math.floor(b)), u = a - i, w = b - j, k = j * nx + i;
  return (1 - w) * ((1 - u) * s.v[k] + u * s.v[k + 1]) + w * ((1 - u) * s.v[k + nx] + u * s.v[k + nx + 1]);
}

/** Contour segments of one level by marching triangles, as [x1, y1, x2, y2] lists. */
export function contour(s: Pick<Surface, "spec" | "v">, level: number): number[][] {
  const { x0, y0, dx, dy, nx, ny } = s.spec, out: number[][] = [];
  const P = (i: number, j: number) => [x0 + i * dx, y0 + j * dy, s.v[j * nx + i] - level];
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
    for (const t of [[a, b, c], [a, c, d]]) {
      if (!t.every((q) => Number.isFinite(q[2]))) continue;
      const e: number[] = [];
      for (let k = 0; k < 3; k++) {
        const p = t[k], q = t[(k + 1) % 3];
        if (p[2] >= 0 === q[2] >= 0) continue;
        const f = p[2] / (p[2] - q[2]);
        e.push(p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1]));
      }
      if (e.length === 4) out.push(e);
    }
  }
  return out;
}

export interface LayerVolume { area: number; bulk: number; hcpv: number; column: Float64Array }
/**
 * Volumes of one layer above a contact (depths positive down, ft; areas ft²).
 * Properties describe the rock above the contact: pay fraction, porosity, Sw.
 */
export function layerVolume(spec: GridSpec, top: ArrayLike<number>, thick: ArrayLike<number>, contact: number | null, pay: ArrayLike<number>, phi: ArrayLike<number>, sw: ArrayLike<number>, inside: (k: number) => boolean): LayerVolume {
  const N = spec.nx * spec.ny, column = new Float64Array(N).fill(NaN);
  let area = 0, bulk = 0, hcpv = 0;
  for (let k = 0; k < N; k++) {
    if (!inside(k)) continue;
    // Border nodes own half a cell.
    const i = k % spec.nx, j = (k - i) / spec.nx;
    const a = spec.dx * spec.dy * (i === 0 || i === spec.nx - 1 ? 0.5 : 1) * (j === 0 || j === spec.ny - 1 ? 0.5 : 1);
    const h = Math.max(0, thick[k]);
    const g = contact === null ? h : Math.max(0, Math.min(h, contact - top[k]));
    const c = g * Math.min(1, Math.max(0, pay[k])) * Math.max(0, phi[k]) * (1 - Math.min(1, Math.max(0, sw[k])));
    column[k] = Number.isFinite(c) ? c : 0;
    if (g > 0) { area += a; bulk += a * g; hcpv += a * column[k]; }
  }
  return { area, bulk, hcpv, column };
}
export const ACRE = 43560;
/** Stock-tank barrels from hydrocarbon pore volume in ft³. */
export const stockTankOil = (hcpv: number, bo: number) => hcpv / 5.614583 / bo;
/** Standard cubic feet from hydrocarbon pore volume in ft³ and Bg in reservoir ft³ per scf. */
export const standardGas = (hcpv: number, bg: number) => hcpv / bg;

/** Latitude and longitude (degrees, WGS84) to UTM easting and northing in metres. */
export function utm(lat: number, lon: number, zone = Math.floor((lon + 180) / 6) + 1): { e: number; n: number; zone: number } {
  const R = Math.PI / 180, a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep = e2 / (1 - e2);
  const p = lat * R, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p) ** 2, C = ep * c * c, A = c * (lon - (zone * 6 - 183)) * R;
  const N = a / Math.sqrt(1 - e2 * s * s);
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  return {
    zone,
    e: 500000 + k0 * N * (A + ((1 - t + C) * A ** 3) / 6 + ((5 - 18 * t + t * t + 72 * C - 58 * ep) * A ** 5) / 120),
    n: (lat < 0 ? 1e7 : 0) + k0 * (M + N * Math.tan(p) * (A ** 2 / 2 + ((5 - t + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * t + t * t + 600 * C - 330 * ep) * A ** 6) / 720)),
  };
}
