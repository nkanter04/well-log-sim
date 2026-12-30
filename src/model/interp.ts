// Glue between loaded curves and the log calculations.
import { interpret, paySummary, type InterpretInput, type InterpretOutput, type InterpretParams } from "../petro/logcalc";
import { robustRange } from "../las/catalog";
import { resample, tvdAt } from "../petro/curveops";
import type { FieldCurve, State, Survey, TrackDef } from "./store";
import { isQuiet, quietly, useStore } from "./store";
import type { InputRole, Zone } from "./well";

type A = Float64Array;

/** Convert common recording units to the ones calculations use. */
export function toStandard(role: InputRole, unit: string, v: A): A {
  const u = unit.toUpperCase().replace(/\s/g, "");
  if (role === "nphi" || role === "csh") {
    const pct = u.includes("PU") || u.includes("%");
    let big = 0, n = 0;
    if (!pct) for (const x of v) if (Number.isFinite(x)) {
      n++;
      if (x > 1.5) big++;
    }
    return pct || (n > 0 && big > 0.5 * n) ? v.map((x) => x / 100) : v;
  }
  if (role === "rhob") return /K(G)?\/M3/.test(u) || (robustRange(v, 0.5, 0.5)?.[0] ?? 0) > 100 ? v.map((x) => x / 1000) : v;
  if (role === "drho") return /K(G)?\/M3/.test(u) ? v.map((x) => x / 1000) : v;
  // Potassium comes in percent or as a weight fraction.
  if (role === "k") return /^(%|PCT|PERCENT|WT%)$/.test(u) || !(Math.max(0, ...Array.from(v).filter(Number.isFinite).slice(0, 50000)) < 0.2) ? v : v.map((x) => x * 100);
  if (role === "dt" || role === "dts") return /US\/M/.test(u) ? v.map((x) => x / 3.28084) : v;
  if (role === "cali" || role === "bs") return u === "MM" ? v.map((x) => x / 25.4) : u === "CM" ? v.map((x) => x / 2.54) : v;
  return v;
}

/** The depth grid results are stored on: that of the first input curve. */
export function gridOf(s: Pick<State, "field" | "interp">): A | null {
  const cs = s.field?.curves ?? [];
  for (const r of ["rt", "rhob", "gr", "nphi"] as InputRole[]) {
    const c = cs.find((x) => x.mnemonic === s.interp.roles[r]);
    if (c) return c.depths;
  }
  return cs.find((c) => (c.set ?? "Input") === "Input")?.depths ?? cs[0]?.depths ?? null;
}
export const onGrid = (c: FieldCurve, grid: A): A => (c.depths === grid ? c.values : resample(c.depths, c.values, grid, 3));

/** Curves by name for formulas, on one depth grid. */
export const curveLookup = (s: Pick<State, "field">, g: A) => (n: string): A | undefined => {
  if (/^(depth|md)$/i.test(n)) return g;
  const c = s.field!.curves.find((x) => x.mnemonic === n) ?? s.field!.curves.find((x) => x.mnemonic.toUpperCase() === n.toUpperCase());
  return c && onGrid(c, g);
};

export function inputs(s: Pick<State, "field" | "interp">): (InterpretInput & Partial<Record<InputRole, A>>) | null {
  const depth = gridOf(s);
  if (!depth) return null;
  const o: InterpretInput & Partial<Record<InputRole, A>> = { depth };
  for (const [r, m] of Object.entries(s.interp.roles)) {
    const c = s.field!.curves.find((x) => x.mnemonic === m);
    if (c) o[r as InputRole] = toStandard(r as InputRole, c.unit, onGrid(c, depth));
  }
  o.cshIn = o.csh;
  return o;
}

export const paramsAt = (s: Pick<State, "interp">, z: Zone | null): InterpretParams => (z && s.interp.byZone[z.id]) || s.interp.base;
export const zoneAt = (zones: Zone[], d: number) => zones.find((z) => d >= z.top && d < z.base) ?? null;

/** Interpretation of the whole well, with each zone's own parameters where it has them. */
export function runInterp(s: Pick<State, "field" | "interp" | "zones">): (InterpretOutput & { depth: A }) | null {
  const inp = inputs(s);
  if (!inp) return null;
  const out = interpret(inp, s.interp.base);
  for (const z of s.zones) {
    const p = s.interp.byZone[z.id];
    if (!p) continue;
    const idx: number[] = [];
    inp.depth.forEach((d, i) => d >= z.top && d < z.base && idx.push(i));
    if (!idx.length) continue;
    const a = idx[0], b = idx[idx.length - 1] + 1;
    const part = Object.fromEntries(Object.entries(inp).map(([k, v]) => [k, v && (v as A).subarray(a, b)])) as unknown as InterpretInput;
    const r = interpret(part, p);
    for (const k of Object.keys(r) as Array<keyof InterpretOutput>) out[k].set(r[k], a);
  }
  return { ...out, depth: inp.depth };
}

export const VOL_TRACK: TrackDef = { id: "volumes", title: "Rock and fluids", kind: "volumes" };
export const PHI_TRACK: TrackDef = { id: "phi", title: "Porosity" };
export const SW_TRACK: TrackDef = { id: "sw", title: "Water saturation", width: 0.8 };
export const PERM_TRACK: TrackDef = { id: "perm", title: "Permeability", width: 0.8 };

/** Calculate and store results as curves. */
export function applyInterp(): boolean {
  const s = useStore.getState();
  const o = runInterp(s);
  if (!o) return false;
  const first = !s.field!.curves.some((c) => c.mnemonic === "PHIE");
  const c = (mnemonic: string, unit: string, description: string, values: A, track: string | null, color: string, min: number, max: number, log = false) => ({
    mnemonic, unit, description, values, depths: o.depth, family: "other" as const, style: { track, color, min, max, log, width: 1.5 },
  });
  if (first) {
    // Right after the gamma ray, so that results are on screen without scrolling.
    const i = s.tracks.findIndex((t) => t.id === "corr");
    const next = s.tracks[i + 1]?.id;
    for (const t of [VOL_TRACK, PHI_TRACK, SW_TRACK, PERM_TRACK]) s.ensureTrack(t, next);
  }
  s.addCurves("Interpretation", [
    c("CSH", "V/V", "Shale volume", o.csh, null, "#6b7a3a", 0, 1),
    c("PHIE", "V/V", "Porosity of the shale-free rock, bulk volume", o.phie, "phi", "#0e7490", 0.4, 0),
    c("PHIT", "V/V", "Total porosity", o.phit, "phi", "#64748b", 0.4, 0),
    c("BVW", "V/V", "Bulk volume of water", o.bvw, "phi", "#2563eb", 0.4, 0),
    c("SW", "V/V", "Water saturation of the shale-free rock", o.sw, "sw", "#1d4ed8", 1, 0),
    c("SWT", "V/V", "Total water saturation", o.swt, null, "#7c93c4", 1, 0),
    c("PERM", "MD", "Permeability estimate", o.perm, "perm", "#b45309", 0.01, 10000, true),
    c("RWA", "OHMM", "Apparent water resistivity", o.rwa, null, "#78716c", 0.01, 10, true),
    c("SW_LIMIT", "", "1 where shale alone conducts more than the log reads, so the laminated model has no answer", o.swLimit, null, "#b91c1c", 0, 1),
    c("HPV", "V/V", "Hydrocarbon pore volume", o.hpv, null, "#15803d", 0, 0.4),
  ]);
  return true;
}

export interface InputGap { role: InputRole; text: string; /** No curve is assigned at all. */ missing: boolean }
/** Inputs that the chosen methods need and do not have, in words. */
export function inputGaps(s: Pick<State, "field" | "interp">, p: InterpretParams): InputGap[] {
  const r = s.interp.roles, need: Array<[InputRole, string]> = [];
  if (p.shaleFrom === "gr" || (p.shaleFrom === "min" && !r.nphi)) need.push(["gr", "gamma ray"]);
  if (p.shaleFrom === "nd") need.push(["rhob", "density"], ["nphi", "neutron"]);
  if (p.shaleFrom === "rhrv") need.push(["rv", "vertical resistivity"]);
  if (p.shaleFrom === "input") need.push(["csh", "shale volume"]);
  if (p.porosity === "density" || (p.porosity === "nd" && !r.nphi)) need.push(["rhob", "density"]);
  if (p.porosity === "neutron") need.push(["nphi", "neutron"]);
  if (p.porosity === "sonic") need.push(["dt", "compressional sonic"]);
  need.push(["rt", "deep resistivity"]);
  const out: InputGap[] = [], grid = gridOf(s);
  for (const [role, name] of need) {
    if (out.some((g) => g.role === role)) continue;
    const c = s.field?.curves.find((x) => x.mnemonic === r[role]);
    if (!c) { out.push({ role, missing: true, text: `No ${name} curve is chosen.` }); continue; }
    if (!grid) continue;
    let n = 0, top = NaN, base = NaN;
    const v = onGrid(c, grid);
    v.forEach((x, i) => { if (Number.isFinite(x)) { n++; if (!(grid[i] >= top)) top = grid[i]; base = grid[i]; } });
    const share = n / grid.length;
    if (share < 0.8) out.push({ role, missing: false, text: n ? `${c.mnemonic} (${name}) has readings for ${(100 * share).toFixed(0)} % of the log, between ${top.toFixed(0)} and ${base.toFixed(0)} ft. Results stop where it does.` : `${c.mnemonic} (${name}) has no readings.` });
  }
  return out;
}

/** Shares of samples with a porosity but no saturation, split by reason. */
export function saturationGaps(s: Pick<State, "field" | "interp">): { noRt: number; noAnswer: number } {
  const get = (m: string) => s.field?.curves.find((c) => c.mnemonic === m);
  const ph = get("PHIE"), sw = get("SW"), rt = get(s.interp.roles.rt ?? "");
  if (!ph || !sw) return { noRt: 0, noAnswer: 0 };
  const r = rt && onGrid(rt, ph.depths);
  let n = 0, a = 0, b = 0;
  ph.values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    n++;
    if (!Number.isFinite(sw.values[i])) r && r[i] > 0 ? b++ : a++;
  });
  return { noRt: n ? a / n : 0, noAnswer: n ? b / n : 0 };
}

/** Runs the interpretation and says how much of the log got an answer. */
export function interpretNow(): boolean {
  const st = useStore.getState();
  if (!applyInterp()) {
    st.setStatus("No usable curves to interpret. Choose the input curves first.", "problem");
    return false;
  }
  const c = (m: string) => useStore.getState().field!.curves.find((x) => x.mnemonic === m)!.values;
  const share = (v: A) => (100 * v.reduce((n, x) => n + (Number.isFinite(x) ? 1 : 0), 0)) / (v.length || 1);
  const phi = share(c("PHIE")), sw = share(c("SW"));
  if (phi === 0) st.setStatus("No porosity could be calculated. See the notes under Parameters for the missing inputs.", "problem");
  else st.setStatus(`Interpreted: porosity for ${phi.toFixed(0)} % and saturation for ${sw.toFixed(0)} % of the log`, sw === 0 ? "problem" : undefined);
  return phi > 0;
}

export const tvdOf = (sv: Survey | null, md: number) => (sv ? tvdAt(sv.path, md) : md);

/** Net pay for each zone (or the whole log), in true vertical thickness when there is a survey. */
export function payTable(s: State) {
  const get = (m: string) => s.field?.curves.find((c) => c.mnemonic === m);
  const csh = get("CSH"), phie = get("PHIE"), sw = get("SW");
  if (!csh || !phie || !sw || !s.field) return [];
  const zones = s.zones.length ? s.zones : [{ id: "all", name: "Whole log", top: s.field.top, base: s.field.bottom }];
  const d = s.survey ? phie.depths.map((x) => tvdOf(s.survey, x)) : phie.depths;
  return zones.map((z) => ({ zone: z, ...paySummary(d, { csh: csh.values, phie: phie.values, sw: sw.values }, tvdOf(s.survey, z.top), tvdOf(s.survey, z.base), s.interp.cut) }));
}

/** Recalculate when inputs or parameters change, once results exist and live mode is on. */
export function startLiveInterp() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, p) => {
    if (!s.interp.live || !s.field || isQuiet()) return;
    const inputsChanged = s.interp.base !== p.interp.base || s.interp.byZone !== p.interp.byZone || s.interp.roles !== p.interp.roles || s.zones !== p.zones;
    if (!inputsChanged || s.activeWell !== p.activeWell || !s.field.curves.some((c) => c.mnemonic === "PHIE")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (useStore.getState().activeWell === s.activeWell) quietly(applyInterp);
    }, 60);
  });
}

/** The synthetic well, already interpreted, with beds that have a rock and fluid makeup. */
export function openExample() {
  useStore.getState().loadExample();
  applyInterp();
  useStore.getState().composeFromLogs();
  useStore.setState({ status: "Loaded and interpreted the synthetic example: logs, core, pressures and a well survey" });
}
