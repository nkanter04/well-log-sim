import { parseLas, writeLas, type LasCurve, type LasFile } from "../las/las";
import { depthUnit, findCol, parseTable, type Table } from "../las/table";
import type { State } from "./store";
import type { CoreSample, PressurePoint, Zone } from "./well";
import type { Station } from "../petro/curveops";
import { resample } from "../petro/curveops";

const pct = (v: number[]) => {
  const f = v.filter(Number.isFinite).sort((a, b) => a - b);
  return f.length && f[f.length >> 1] > 1 ? v.map((x) => x / 100) : v;
};
const need = (t: Table, what: string, ...re: RegExp[]) => {
  const i = findCol(t, ...re);
  if (i < 0) throw new Error(`No ${what} column found. Columns: ${t.head.join(", ")}`);
  return i;
};
const DEPTH = [/^md\b/i, /dep/i, /^md/i];

export function tableAsLas(t: Table): LasFile {
  const d = need(t, "depth", ...DEPTH);
  const k = depthUnit(t.head[d]);
  const rows = t.rows.filter((r) => Number.isFinite(r[d])).sort((a, b) => a[d] - b[d]);
  const split = (h: string) => /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/.exec(h) ?? [h, h, ""];
  const order = [d, ...t.head.map((_, i) => i).filter((i) => i !== d)];
  const curves: LasCurve[] = order.map((i) => {
    const [, m, u] = split(t.head[i]);
    return { mnemonic: i === d ? "DEPT" : m.trim().replace(/\s+/g, "_") || `COL${i + 1}`, unit: i === d ? "F" : u, description: t.head[i], data: Float64Array.from(rows, (r) => r[i] * (i === d ? k : 1)) };
  });
  return { version: [], well: [], params: [], other: "", curves, nullValue: -999.25, wrap: false };
}
export function readCore(text: string): CoreSample[] {
  const t = parseTable(text);
  const d = need(t, "depth", ...DEPTH), p = need(t, "porosity", /por|phi/i), k = findCol(t, /^k(_|\b)|perm|kair|kh/i), s = findCol(t, /^sw|satur/i), g = findCol(t, /rhog|grain/i);
  const u = depthUnit(t.head[d]);
  const phi = pct(t.rows.map((r) => r[p])), sw = s >= 0 ? pct(t.rows.map((r) => r[s])) : null;
  const v = (x: number | undefined) => (x !== undefined && Number.isFinite(x) ? x : null);
  return t.rows.map((r, i) => ({ depth: r[d] * u, phi: phi[i], k: k >= 0 ? r[k] : NaN, sw: sw ? v(sw[i]) : null, rhog: g >= 0 ? v(r[g]) : null })).filter((c) => Number.isFinite(c.depth) && Number.isFinite(c.phi)).sort((a, b) => a.depth - b.depth);
}
export function readPressures(text: string): PressurePoint[] {
  const t = parseTable(text);
  const d = need(t, "depth", ...DEPTH), p = need(t, "pressure", /pres|^p(\b|_)|psi/i);
  const u = depthUnit(t.head[d]);
  return t.rows.filter((r) => Number.isFinite(r[d]) && Number.isFinite(r[p])).map((r) => ({ depth: r[d] * u, p: r[p], fluid: "hc" as const }));
}
export function readSurvey(text: string): Station[] {
  const t = parseTable(text);
  const d = need(t, "depth", ...DEPTH), i = need(t, "inclination", /inc|dev/i), a = findCol(t, /az/i);
  const u = depthUnit(t.head[d]);
  return t.rows.filter((r) => Number.isFinite(r[d]) && Number.isFinite(r[i])).map((r) => ({ md: r[d] * u, inc: r[i], azi: a >= 0 && Number.isFinite(r[a]) ? r[a] : 0 }));
}

/** Formation tops: a name, a top and optionally a base on each line. Missing bases run to the next top. */
export function readTops(text: string, bottom: number): Array<Omit<Zone, "id">> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!lines.length) throw new Error("the file is empty");
  const sep = lines[0].includes("\t") ? /\t/ : lines[0].includes(";") ? /;/ : lines[0].includes(",") ? /,/ : /\s{2,}/;
  const rows = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, "")));
  const isNum = (c?: string) => c !== undefined && c !== "" && Number.isFinite(Number(c));
  const head = rows[0].some(isNum) ? null : rows.shift()!;
  if (!rows.length) throw new Error("no tops found");
  const col = (re: RegExp) => head?.findIndex((h) => re.test(h)) ?? -1;
  const nums = rows[0].map((_, i) => i).filter((i) => rows.every((r) => !r[i] || isNum(r[i])));
  let t = col(/top|depth|^md/i), b = col(/base|bottom/i), n = col(/name|zone|form|marker|unit/i);
  if (t < 0) t = nums.find((i) => i !== b) ?? -1;
  if (t < 0) throw new Error("no column of depths found");
  if (!head && b < 0) b = nums.find((i) => i > t) ?? -1;
  if (n < 0 || n === t) n = rows[0].findIndex((_, i) => !nums.includes(i));
  const k = head ? depthUnit(head[t]) : 1;
  const z = rows.filter((r) => isNum(r[t])).map((r, i) => ({ name: (n >= 0 && r[n]) || `Zone ${i + 1}`, top: Number(r[t]) * k, base: b >= 0 && isNum(r[b]) ? Number(r[b]) * k : NaN })).sort((p, q) => p.top - q.top);
  return z.map((x, i) => ({ ...x, base: Number.isFinite(x.base) ? x.base : z[i + 1]?.top ?? Math.max(bottom, x.top + 1) })).filter((x) => x.base > x.top);
}
/** Depths from the first numeric or depth-named column, in feet. */
export function readDepths(text: string): number[] {
  const t = parseTable(text);
  const named = findCol(t, ...DEPTH, /bound|top/i);
  const i = named >= 0 ? named : t.head.findIndex((_, j) => t.rows.every((r) => Number.isFinite(r[j])));
  if (i < 0) throw new Error("no column of depths found");
  return [...new Set(t.rows.map((r) => +(r[i] * depthUnit(t.head[i])).toFixed(2)).filter(Number.isFinite))].sort((a, b) => a - b);
}

const isLas = (name: string, text: string) => /\.las$/i.test(name) || /^\s*(#.*\n\s*)*~V/i.test(text);
export const readCurves = (name: string, text: string): LasFile => {
  const las = isLas(name, text) ? parseLas(text) : tableAsLas(parseTable(text));
  if (las.curves.length < 2 || !las.curves[0].data.length) throw new Error("no curve data found");
  const u = las.version.find((v) => v.mnemonic.toUpperCase() === "VERS");
  if (u && parseFloat(u.value) >= 3) throw new Error("LAS 3 files are not supported yet. Save the file as LAS 2.0.");
  return las;
};

/** All curves of the active well on one depth grid, plus the live simulation. */
export function exportLas(s: State, names?: string[]): string {
  const base = s.field?.curves[0]?.depths ?? s.sim?.depths;
  if (!base) throw new Error("Nothing to export yet.");
  const out: LasCurve[] = [{ mnemonic: "DEPT", unit: "F", description: "Measured depth", data: base }];
  const on = (d: Float64Array, v: Float64Array) => (d === base ? v : resample(d, v, base, 5));
  for (const c of s.field?.curves ?? []) if (!names || names.includes(c.mnemonic)) out.push({ mnemonic: c.mnemonic, unit: c.unit, description: `${c.description} [${c.set ?? "Input"}]`, data: on(c.depths, c.values) });
  if (s.sim && !names && !s.field) {
    for (const t of s.tools) if (s.sim.curves[t.id]) out.push({ mnemonic: t.id.toUpperCase(), unit: "OHMM", description: `Simulated ${t.label}`, data: on(s.sim.depths, s.sim.curves[t.id]) });
    for (const [k, v] of Object.entries(s.sim.curves)) if (k.startsWith("n:")) out.push({ mnemonic: `${k.slice(2).toUpperCase()}_SIM`, unit: "", description: "Simulated", data: on(s.sim.depths, v) });
  }
  const bedAt = (f: (b: (typeof s.model.beds)[0]) => number) => base.map((z) => {
    let j = 0;
    while (j < s.model.boundaries.length && s.model.boundaries[j] <= z) j++;
    return f(s.model.beds[j]);
  });
  if (!names) out.push({ mnemonic: "RT_MOD", unit: "OHMM", description: "Model Rt", data: bedAt((b) => b.rt) }, { mnemonic: "RXO_MOD", unit: "OHMM", description: "Model Rxo", data: bedAt((b) => (b.ri > s.model.borehole.diameter / 2 ? b.rxo : b.rt)) });
  return writeLas(out, { wellName: s.name });
}
