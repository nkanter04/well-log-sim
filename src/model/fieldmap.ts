// Field-scale model: zones of every well turned into gridded layers.
import { paySummary } from "../petro/logcalc";
import { positionAt } from "../petro/curveops";
import { krige, layerVolume, type GridSpec, type KrigeOptions, type LayerVolume, type Pt, type Surface } from "../petro/surface";
import type { WellData } from "./store";

export interface Site { id: string; name: string; x: number; y: number; data: WellData }
/** Position at a measured depth: map east and north, and depth below sea level (ft). */
export function place(w: WellData, md: number): { x: number; y: number; z: number } {
  const h = w.head ?? { x: NaN, y: NaN, kb: 0 };
  const p = w.survey ? positionAt(w.survey.path, md) : { tvd: md, ns: 0, ew: 0 };
  return { x: h.x + p.ew, y: h.y + p.ns, z: p.tvd - h.kb };
}
export interface ZonePoint { id: string; well: string; x: number; y: number; top: number; base: number; thick: number; pay: number; phi: number; sw: number; hpt: number }
export type Prop = "top" | "base" | "thick" | "pay" | "phi" | "sw" | "hpt" | "topSd";
export const PROPS: Array<{ id: Prop; name: string; unit: string; digits: number }> = [
  { id: "top", name: "Depth of top", unit: "ft below sea level", digits: 0 }, { id: "base", name: "Depth of base", unit: "ft below sea level", digits: 0 },
  { id: "thick", name: "Thickness", unit: "ft", digits: 1 }, { id: "pay", name: "Pay fraction", unit: "v/v", digits: 2 }, { id: "phi", name: "Porosity of pay", unit: "v/v", digits: 3 },
  { id: "sw", name: "Water saturation of pay", unit: "v/v", digits: 2 }, { id: "hpt", name: "Hydrocarbon thickness", unit: "ft", digits: 1 }, { id: "topSd", name: "Uncertainty of top", unit: "ft (1 standard deviation)", digits: 1 },
];

/** One zone at every located well. Pay values describe the part above the contact, when there is one. */
export function zonePoints(sites: Site[], zone: string, contact: number | null): ZonePoint[] {
  return sites.flatMap((s) => {
    const w = s.data, z = w.zones.find((q) => q.name === zone);
    if (!z) return [];
    const a = place(w, z.top), b = place(w, z.base);
    const get = (m: string) => w.field?.curves.find((c) => c.mnemonic === m);
    const csh = get("CSH"), phie = get("PHIE"), sw = get("SW");
    let pay = NaN, phi = NaN, s1 = NaN, hpt = NaN;
    if (csh && phie && sw) {
      const kb = w.head?.kb ?? 0;
      const d = w.survey ? phie.depths.map((x) => positionAt(w.survey!.path, x).tvd) : phie.depths;
      const low = contact === null ? b.z : Math.min(b.z, contact);
      if (low > a.z) {
        const r = paySummary(d, { csh: csh.values, phie: phie.values, sw: sw.values }, a.z + kb, low + kb, w.interp.cut);
        pay = r.gross > 0 ? r.pay / r.gross : NaN;
        phi = r.phi;
        s1 = r.sw;
        hpt = r.hpt;
      } else hpt = 0;
    }
    return [{ id: s.id, well: s.name, x: a.x, y: a.y, top: a.z, base: b.z, thick: b.z - a.z, pay, phi, sw: s1, hpt }];
  });
}

/** Square cells around the wells, with a margin. */
export function gridFor(p: Array<{ x: number; y: number }>, margin: number, n = 60): GridSpec {
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  const x0 = Math.min(...xs) - margin, x1 = Math.max(...xs) + margin, y0 = Math.min(...ys) - margin, y1 = Math.max(...ys) + margin;
  const d = Math.max(x1 - x0, y1 - y0) / n;
  const nx = Math.max(2, Math.ceil((x1 - x0) / d - 1e-9) + 1), ny = Math.max(2, Math.ceil((y1 - y0) / d - 1e-9) + 1);
  return { x0, y0, dx: d, dy: d, nx, ny };
}
export interface Layer { zone: string; points: ZonePoint[]; maps: Record<Prop, Surface>; volume: LayerVolume | null; inside: Uint8Array }

export function buildLayer(sites: Site[], zone: string, spec: GridSpec, o: KrigeOptions, contact: number | null, reach: number): Layer | null {
  const points = zonePoints(sites, zone, contact);
  if (!points.length) return null;
  const pick = (k: "top" | "thick" | "pay" | "phi" | "sw"): Pt[] => points.map((p) => ({ x: p.x, y: p.y, v: p[k] })).filter((p) => Number.isFinite(p.v));
  const clamp = (s: Surface, lo: number, hi: number): Surface => ({ ...s, v: s.v.map((v) => Math.min(hi, Math.max(lo, v))) });
  const flat = { ...o, trend: false };
  const top = krige(pick("top"), spec, o), thick = clamp(krige(pick("thick"), spec, flat), 0, Infinity);
  // Properties stay within the range seen in the wells.
  const prop = (k: "pay" | "phi" | "sw") => {
    const p = pick(k), v = p.map((q) => q.v);
    return clamp(krige(p, spec, flat), Math.min(...v), Math.max(...v));
  };
  const pay = prop("pay"), phi = prop("phi"), sw = prop("sw");
  const inside = Uint8Array.from({ length: spec.nx * spec.ny }, (_, k) => {
    const x = spec.x0 + (k % spec.nx) * spec.dx, y = spec.y0 + Math.floor(k / spec.nx) * spec.dy;
    return points.some((p) => Math.hypot(p.x - x, p.y - y) <= reach) ? 1 : 0;
  });
  const known = [pay, phi, sw].every((s) => Number.isFinite(s.v[0]));
  const volume = known ? layerVolume(spec, top.v, thick.v, contact, pay.v, phi.v, sw.v, (k) => inside[k] === 1) : null;
  const base = { spec, sd: top.sd, v: top.v.map((v, i) => v + thick.v[i]) };
  const none = { spec, sd: top.sd, v: new Float64Array(top.v.length).fill(NaN) };
  return { zone, points, volume, inside, maps: { top, base, thick, pay, phi, sw, topSd: { ...top, v: top.sd }, hpt: volume ? { ...none, v: volume.column } : none } };
}
