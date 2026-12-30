// Tracks that are pictures rather than curves: bed makeup, rock and fluid
// volumes, rock classes and T2 distributions.
import { DEFAULT_ENV, volumes } from "../petro/compose";
import { MINERAL, normalize } from "../petro/materials";
import type { FieldCurve, T2Data, TrackKind } from "../model/store";
import { bedSpan, type EarthModel } from "../model/types";
import { T2_BINS } from "../physics/nmr";
import type { Paint } from "./LogTrack";
import { ramp } from "./Plot";

export const FLUID = { water: "#5aa9e6", oil: "#3d8b40", gas: "#d1495b", bound: "#9db4c0", shale: "#7d8a55", matrix: "#e3b341" };
const hcColor = (rho: number) => (rho < 0.4 ? FLUID.gas : FLUID.oil);

export function compPaint(m: EarthModel): Paint {
  const cols = m.beds.map((b) => {
    if (!b.comp) return null;
    const c = b.comp, v = volumes(c);
    const out: Array<[number, string]> = [];
    const shale = Object.entries(normalize(c.shale));
    for (const [id, x] of shale) out.push([x * v.csh * (1 - c.phish), MINERAL[id].color]);
    out.push([v.csh * c.phish, FLUID.bound]);
    for (const [id, x] of Object.entries(normalize(c.matrix))) out.push([x * v.matrix, MINERAL[id].color]);
    out.push([v.phie * (1 - c.sw), hcColor((m.env ?? DEFAULT_ENV).hcRho)], [v.phie * c.sw, FLUID.water]);
    return out;
  });
  return (g, w, h, yOf) => {
    m.beds.forEach((_, i) => {
      const [a, b] = bedSpan(m, i);
      const y0 = Math.max(0, yOf(a)), y1 = Math.min(h, yOf(b));
      const c = cols[i];
      if (!c || y1 <= y0) return;
      let x = 0;
      for (const [f, col] of c) {
        g.fillStyle = col;
        g.fillRect(x * w, y0, f * w + 0.5, y1 - y0);
        x += f;
      }
    });
  };
}

/** Index of the sample nearest depth z (depths increasing or decreasing). */
export function nearest(d: ArrayLike<number>, z: number): number {
  const n = d.length;
  const up = d[n - 1] >= d[0];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (d[m] <= z === up) lo = m;
    else hi = m;
  }
  return Math.abs(d[lo] - z) <= Math.abs(d[hi] - z) ? lo : hi;
}
const rows = (d: ArrayLike<number>, h: number, depthAt: (y: number) => number, f: (i: number, y: number) => void) => {
  const step = d.length > 1 ? Math.abs(d[d.length - 1] - d[0]) / (d.length - 1) : 1;
  for (let y = 0; y < h; y++) {
    const z = depthAt(y + 0.5);
    const i = nearest(d, z);
    if (Math.abs(d[i] - z) <= step) f(i, y);
  }
};
export function volumesPaint(csh?: FieldCurve, phie?: FieldCurve, sw?: FieldCurve): Paint {
  return (g, w, h, _y, depthAt) => {
    if (!csh || !phie || !sw) return;
    rows(csh.depths, h, depthAt, (i, y) => {
      const c = csh.values[i], p = phie.values[i], s = sw.values[i];
      if (!Number.isFinite(c) || !Number.isFinite(p)) return;
      const wtr = p * (Number.isFinite(s) ? s : 1);
      let x = 0;
      for (const [f, col] of [[c, FLUID.shale], [Math.max(0, 1 - c - p), FLUID.matrix], [p - wtr, FLUID.oil], [wtr, FLUID.water]] as Array<[number, string]>) {
        g.fillStyle = col;
        g.fillRect(x * w, y, f * w + 0.5, 1);
        x += f;
      }
    });
  };
}
/** Stacked mineral, shale and pore volumes from the mineral solution (curves named V_<component>). */
const V_ORDER = ["shale", ...Object.keys(MINERAL), "fluid"];
const vColor = (id: string) => (id === "shale" ? FLUID.shale : id === "fluid" ? FLUID.water : MINERAL[id].color);
export const mineralCurves = (cs: FieldCurve[]) => V_ORDER.flatMap((id) => { const c = cs.find((x) => x.mnemonic === `V_${id.toUpperCase()}`); return c ? [{ id, c }] : []; });
export function mineralsPaint(cs: FieldCurve[]): Paint {
  const v = mineralCurves(cs);
  return (g, w, h, _y, depthAt) => {
    if (v.length) rows(v[0].c.depths, h, depthAt, (i, y) => {
      let x = 0;
      for (const { id, c } of v) {
        const f = c.values[i];
        if (!Number.isFinite(f)) return;
        g.fillStyle = vColor(id);
        g.fillRect(x * w, y, f * w + 0.5, 1);
        x += f;
      }
    });
  };
}
export const mineralsLegend = (cs: FieldCurve[]) => <Key items={mineralCurves(cs).map(({ id }) => [id === "shale" ? "Shale" : id === "fluid" ? "Pores" : MINERAL[id].name, vColor(id)])} />;
export function classesPaint(c: FieldCurve | undefined, names: Array<{ color: string }>): Paint {
  return (g, w, h, _y, depthAt) => {
    if (c) rows(c.depths, h, depthAt, (i, y) => {
      const k = Math.round(c.values[i]);
      if (!(k >= 1)) return;
      g.fillStyle = names[k - 1]?.color ?? "#888";
      g.fillRect(0, y, w, 1);
    });
  };
}
export function t2Paint(t: T2Data | null): Paint {
  if (!t) return () => {};
  let max = 0;
  for (const v of t.dist) if (v > max) max = v;
  return (g, w, h, _y, depthAt) => {
    rows(t.depths, h, depthAt, (i, y) => {
      for (let b = 0; b < T2_BINS; b++) {
        const v = t.dist[i * T2_BINS + b] / max;
        if (v < 0.02) continue;
        g.fillStyle = ramp(Math.sqrt(v));
        g.fillRect((b / T2_BINS) * w, y, w / T2_BINS + 0.5, 1);
      }
    });
    g.strokeStyle = "#d9480f";
    for (const c of [3, 33]) {
      const x = (Math.log10(c / 0.3) / 4) * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
  };
}

const Key = (p: { items: Array<[string, string]> }) => <div className="col-key">{p.items.map(([n, c]) => <span key={n}><i style={{ background: c }} />{n}</span>)}</div>;
export function columnLegend(k: TrackKind, m: EarthModel, names: Array<{ name: string; color: string }>) {
  if (k === "volumes") return <Key items={[["Shale", FLUID.shale], ["Grains", FLUID.matrix], ["Hydrocarbon", FLUID.oil], ["Water", FLUID.water]]} />;
  if (k === "classes") return <Key items={names.map((n) => [n.name, n.color])} />;
  if (k === "t2") return <div className="curve-head"><span>0.3</span><span className="curve-name">T2 (ms), lines at 3 and 33</span><span>3000</span></div>;
  const ids = new Set<string>();
  for (const b of m.beds) if (b.comp) for (const [id, v] of [...(b.comp.csh < 1 ? Object.entries(b.comp.matrix) : []), ...(b.comp.csh > 0 ? Object.entries(b.comp.shale) : [])]) if (v > 0 && MINERAL[id]) ids.add(id);
  return <Key items={[...[...ids].map((id) => [MINERAL[id].name, MINERAL[id].color] as [string, string]), [(m.env ?? DEFAULT_ENV).hcRho < 0.4 ? "Gas" : "Oil", hcColor((m.env ?? DEFAULT_ENV).hcRho)], ["Water", FLUID.water], ["Bound water", FLUID.bound]]} />;
}
