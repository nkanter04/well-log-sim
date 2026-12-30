// WebGL2 polyline renderer for log tracks. Each segment is an instanced quad
// expanded in the vertex shader, so thick anti-alias-friendly lines stay cheap
// (one draw call per curve, no CPU tessellation). Data coordinates are
// (x = log10 value or linear value, y = depth); the view uniform maps them to
// pixels, so pan/zoom only changes uniforms — buffers are re-uploaded only when
// curve data changes.

export interface LineSeries {
  key: string;
  /** Interleaved [x0, y0, x1, y1, ...]; x ≥ 1e29 marks a gap. */
  points: Float32Array;
  color: [number, number, number, number];
  width: number;
}

const GAP = 1e30;

const VS = `#version 300 es
in vec2 a;
in vec2 b;
uniform vec4 view;   // xmin, xmax, ytop, ybottom
uniform vec2 res;    // pixels (device)
uniform float width; // pixels (device)
void main() {
  int v = gl_VertexID;
  if (a.x > 1e29 || b.x > 1e29) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 pa = vec2((a.x - view.x) / (view.y - view.x), (a.y - view.z) / (view.w - view.z)) * res;
  vec2 pb = vec2((b.x - view.x) / (view.y - view.x), (b.y - view.z) / (view.w - view.z)) * res;
  vec2 d = pb - pa;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(0.0, 1.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float t = (v < 2) ? 0.0 : 1.0;
  float s = (v == 0 || v == 2) ? -1.0 : 1.0;
  vec2 p = mix(pa, pb, t) + nrm * s * width * 0.5 + dir * (t * 2.0 - 1.0) * width * 0.5;
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
uniform vec4 color;
out vec4 o;
void main() { o = color; }`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader error");
  return sh;
}

interface Buf {
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
  n: number;
}
interface Uploaded extends Buf {
  data: Float32Array;
  /** Depths never decrease, so a visible part can be found by bisection. */
  sorted: boolean;
  /** Thinned copies by number of samples in each step. */
  levels: Map<number, Buf>;
}

/** First point at or below depth y, for points sorted by depth. */
export function firstAt(points: Float32Array, y: number): number {
  let lo = 0, hi = points.length / 2;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (points[2 * m + 1] < y) lo = m + 1;
    else hi = m;
  }
  return lo;
}
/**
 * Two points for every `step` samples: the smallest and the largest reading, in depth order.
 * Drawn when many samples share a pixel row, so no peak disappears.
 */
export function thin(points: Float32Array, step: number): Float32Array {
  const n = points.length / 2, m = Math.ceil(n / step);
  const out = new Float32Array(4 * m);
  for (let k = 0; k < m; k++) {
    let a = -1, b = -1;
    const end = Math.min(n, (k + 1) * step);
    for (let i = k * step; i < end; i++) {
      const x = points[2 * i];
      if (x > 1e29) continue;
      if (a < 0 || x < points[2 * a]) a = i;
      if (b < 0 || x > points[2 * b]) b = i;
    }
    const p = a < 0 ? k * step : Math.min(a, b), q = a < 0 ? end - 1 : Math.max(a, b);
    out.set([points[2 * p], points[2 * p + 1], points[2 * q], points[2 * q + 1]], 4 * k);
  }
  return out;
}

export class LineRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private loc: { view: WebGLUniformLocation; res: WebGLUniformLocation; width: WebGLUniformLocation; color: WebGLUniformLocation; a: number; b: number };
  private uploaded = new Map<string, Uploaded>();

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, premultipliedAlpha: false, alpha: true });
    if (!gl) throw new Error("WebGL2 not available");
    this.gl = gl;
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link error");
    this.prog = p;
    this.loc = {
      view: gl.getUniformLocation(p, "view")!,
      res: gl.getUniformLocation(p, "res")!,
      width: gl.getUniformLocation(p, "width")!,
      color: gl.getUniformLocation(p, "color")!,
      a: gl.getAttribLocation(p, "a"),
      b: gl.getAttribLocation(p, "b"),
    };
  }

  private buffer(): Buf {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const l of [this.loc.a, this.loc.b]) {
      gl.enableVertexAttribArray(l);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindVertexArray(null);
    return { vao, buf, n: 0 };
  }
  private fill(b: Buf, points: Float32Array) {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, b.buf);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, points, this.gl.DYNAMIC_DRAW);
    b.n = points.length / 2;
  }
  private free(b: Buf) {
    this.gl.deleteBuffer(b.buf);
    this.gl.deleteVertexArray(b.vao);
  }

  private upload(s: LineSeries): Uploaded {
    let u = this.uploaded.get(s.key);
    if (u && u.data === s.points) return u;
    if (!u) this.uploaded.set(s.key, (u = { ...this.buffer(), data: s.points, sorted: true, levels: new Map() }));
    for (const l of u.levels.values()) this.free(l);
    u.levels.clear();
    this.fill(u, s.points);
    u.data = s.points;
    u.sorted = true;
    for (let i = 3; i < s.points.length && u.sorted; i += 2) u.sorted = s.points[i] >= s.points[i - 2];
    return u;
  }

  draw(series: LineSeries[], view: { xmin: number; xmax: number; ytop: number; ybottom: number }) {
    const gl = this.gl;
    const c = this.canvas;
    gl.viewport(0, 0, c.width, c.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog);
    gl.uniform4f(this.loc.view, view.xmin, view.xmax, view.ytop, view.ybottom);
    gl.uniform2f(this.loc.res, c.width, c.height);
    const dpr = window.devicePixelRatio || 1;
    const live = new Set<string>();
    for (const s of series) {
      live.add(s.key);
      const u = this.upload(s);
      if (u.n < 2) continue;
      // Only the visible samples, and no more of them than the screen can show.
      let part: Buf = u, from = 0, to = u.n;
      if (u.sorted) {
        from = Math.max(0, firstAt(u.data, view.ytop) - 1);
        to = Math.min(u.n, firstAt(u.data, view.ybottom) + 2);
        const step = 2 ** Math.floor(Math.log2(Math.max(1, (to - from) / (2 * c.height))));
        if (step >= 4) {
          let l = u.levels.get(step);
          if (!l) {
            this.fill((l = this.buffer()), thin(u.data, step));
            u.levels.set(step, l);
          }
          part = l;
          from = 2 * Math.floor(from / step);
          to = Math.min(l.n, 2 * Math.ceil(to / step));
        }
      }
      if (to - from < 2) continue;
      gl.uniform1f(this.loc.width, s.width * dpr);
      gl.uniform4f(this.loc.color, ...s.color);
      gl.bindVertexArray(part.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, part.buf);
      gl.vertexAttribPointer(this.loc.a, 2, gl.FLOAT, false, 8, 8 * from);
      gl.vertexAttribPointer(this.loc.b, 2, gl.FLOAT, false, 8, 8 * from + 8);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, to - from - 1);
    }
    gl.bindVertexArray(null);
    // Free buffers for series that disappeared.
    for (const [k, u] of this.uploaded) {
      if (!live.has(k)) {
        for (const b of [u, ...u.levels.values()]) this.free(b);
        this.uploaded.delete(k);
      }
    }
  }

  dispose() {
    for (const u of this.uploaded.values()) for (const b of [u, ...u.levels.values()]) this.free(b);
    this.uploaded.clear();
  }
}

/** Build interleaved points from depth/value arrays; log10 if requested. NaN/≤0 → gap. */
export function toPoints(depths: ArrayLike<number>, values: ArrayLike<number>, log: boolean): Float32Array {
  const n = Math.min(depths.length, values.length);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const ok = Number.isFinite(v) && (!log || v > 0) && Number.isFinite(depths[i]);
    out[2 * i] = ok ? (log ? Math.log10(v) : v) : GAP;
    out[2 * i + 1] = depths[i];
  }
  return out;
}

/**
 * Interleaved points with x normalised to the curve's own scale: 0 at `min`,
 * 1 at `max` (min > max gives a reversed scale, e.g. neutron). Log scales map
 * log10 linearly. Invalid samples become gaps.
 */
export function toNormPoints(
  depths: ArrayLike<number>,
  values: ArrayLike<number>,
  scale: { min: number; max: number; log: boolean },
): Float32Array {
  const n = Math.min(depths.length, values.length);
  const out = new Float32Array(n * 2);
  const log = scale.log && scale.min > 0 && scale.max > 0;
  const a = log ? Math.log10(scale.min) : scale.min;
  const b = log ? Math.log10(scale.max) : scale.max;
  const inv = 1 / (b - a || 1);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const ok = Number.isFinite(v) && (!log || v > 0) && Number.isFinite(depths[i]);
    out[2 * i] = ok ? ((log ? Math.log10(v) : v) - a) * inv : GAP;
    out[2 * i + 1] = depths[i];
  }
  return out;
}

export function hexToRgba(hex: string, alpha = 1): [number, number, number, number] {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}
