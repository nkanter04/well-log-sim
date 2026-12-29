// Core plugs, formation pressures and well deviation that arrive as LAS curves.
import type { Station } from "../petro/curveops";
import type { FieldCurve } from "./store";
import type { CoreSample, PressurePoint, WellHead } from "./well";
import type { LasHeaderItem } from "../las/las";
import { utm } from "../petro/surface";

const CORE = {
  phi: /^(CORE?_?(POR|PHI)|CPOR|CPHI|PHI_?CORE)$/, k: /^(CORE?_?(PERM|K|KH)|CPERM|CKH|K_?CORE)$/,
  sw: /^(CORE?_?SW|CSW|SW_?CORE)$/, rhog: /^(CORE?_?(RHOG|GD|GRAIN|RHOGR)|CGD|RHOG_?CORE)$/,
};
const PRESSURE = /^(FPRESS?|FPRES|MDT|RFT|FMT|PFORM|FORMP)$/;
const DEV = /^(SDEV|DEVI?|HDEV|INCL?|DEVIATION)$/, AZI = /^(HAZI|AZIM?|HDAZ|AZIMUTH)$/;

const count = (c: FieldCurve) => c.values.reduce((n, v) => n + (Number.isFinite(v) ? 1 : 0), 0);
/** Point data fills only part of a log; a curve with values nearly everywhere was calculated. */
const sparse = (c: FieldCurve) => count(c) < 0.4 * c.values.length;

export interface Attached { core: CoreSample[]; pressures: PressurePoint[]; used: string[] }

export function attached(curves: FieldCurve[]): Attached {
  const get = (re: RegExp) => curves.find((c) => re.test(c.mnemonic.toUpperCase()) && sparse(c));
  const out: Attached = { core: [], pressures: [], used: [] };
  const phi = get(CORE.phi);
  if (phi) {
    const k = get(CORE.k), sw = get(CORE.sw), g = get(CORE.rhog);
    const frac = (c?: FieldCurve) => {
      if (!c) return undefined;
      const v = Array.from(c.values).filter(Number.isFinite).sort((a, b) => a - b);
      return v[v.length >> 1] > 1 ? c.values.map((x) => x / 100) : c.values;
    };
    const p = frac(phi)!, w = frac(sw);
    const opt = (v?: number) => (v !== undefined && Number.isFinite(v) ? v : null);
    phi.depths.forEach((depth, i) => {
      if (Number.isFinite(p[i])) out.core.push({ depth, phi: p[i], k: k ? k.values[i] : NaN, sw: opt(w?.[i]), rhog: opt(g?.values[i]) });
    });
    out.used.push(...[phi, k, sw, g].filter((c) => c).map((c) => c!.mnemonic));
  }
  const fp = get(PRESSURE);
  if (fp) {
    fp.depths.forEach((depth, i) => Number.isFinite(fp.values[i]) && out.pressures.push({ depth, p: fp.values[i], fluid: "hc" }));
    out.used.push(fp.mnemonic);
  }
  return out;
}

/** Deviation curve and, when present, azimuth curve of a well. */
export function deviationCurves(curves: FieldCurve[]): { dev: FieldCurve; azi?: FieldCurve } | null {
  const get = (re: RegExp) => curves.find((c) => re.test(c.mnemonic.toUpperCase()) && c.values.some(Number.isFinite));
  const dev = get(DEV);
  return dev ? { dev, azi: get(AZI) } : null;
}
/** Survey stations every 30 ft from logged deviation. TVD counts from the first logged depth. */
export function surveyFromCurves(dev: FieldCurve, azi?: FieldCurve, step = 30): Station[] {
  const out: Station[] = [];
  let next = -Infinity;
  dev.depths.forEach((md, i) => {
    if (md < next || !Number.isFinite(dev.values[i])) return;
    const a = azi?.depths === dev.depths ? azi.values[i] : NaN;
    out.push({ md, inc: dev.values[i], azi: Number.isFinite(a) ? a : (out[out.length - 1]?.azi ?? 0) });
    next = md + step;
  });
  return out;
}

const degrees = (v: string): number => {
  const m = v.replace(/[°º'"′″]|deg|min|sec/gi, " ").match(/-?\d+(\.\d+)?/g)?.map(Number);
  if (!m) return NaN;
  const a = Math.abs(m[0]) + (m[1] ?? 0) / 60 + (m[2] ?? 0) / 3600;
  return /[SW]\s*$|^\s*[SW]/i.test(v) || m[0] < 0 ? -a : a;
};
/** Well-head position from a file header: map coordinates, or latitude and longitude turned into UTM. */
export function headFrom(items: LasHeaderItem[]): WellHead | null {
  const get = (re: RegExp) => items.find((h) => re.test(h.mnemonic) && /\d/.test(h.value));
  const ft = (h?: LasHeaderItem) => (h ? parseFloat(h.value.replace(/,/g, "")) * (/^m(et|$)/i.test(h.unit) || /\d\s*m\b/i.test(h.value) ? 3.28084 : 1) : NaN);
  const e = ft(get(/^(E?KB|EREF|ELZ|EDF|KBE?|E_?KB)$/i) ?? get(/^(DF|RT|ELEV)$/i));
  const kb = Number.isFinite(e) ? e : 0;
  const x = ft(get(/^(X|XCOORD|X_?COORD|XWELL|EAST(ING)?|UTM_?[XE]|SURF_?X)$/i)), y = ft(get(/^(Y|YCOORD|Y_?COORD|YWELL|NORTH(ING)?|UTM_?[YN]|SURF_?Y)$/i));
  if (x && y) return { x, y, kb };
  const la = get(/^(LATI|LAT|SLAT|LATITUDE)$/i), lo = get(/^(LONG|LON|SLON|LONGITUDE)$/i);
  const a = la ? degrees(la.value) : NaN, b = lo ? degrees(lo.value) : NaN;
  if (Math.abs(a) <= 84 && Math.abs(b) <= 180 && (a || b)) {
    const u = utm(a, b);
    return { x: u.e * 3.28084, y: u.n * 3.28084, kb };
  }
  return Number.isFinite(e) ? { x: NaN, y: NaN, kb } : null;
}
