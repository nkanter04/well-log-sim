import { create } from "zustand";
import { DEFAULT_TOOLS, newBedId, type Bed, type Borehole, type EarthModel, type ToolSpec } from "./types";
import type { LasFile, LasHeaderItem } from "../las/las";
import { baseName, familyStyle, neutronMatrix, robustRange, styleFor, TRACK_TITLES, type CurveStyle, type Family } from "../las/catalog";
import { knownRole, rememberName, ROLE_FAMILY } from "../las/alias";
import { buildModelFromLogs, DEFAULT_AUTO } from "./autoModel";
import { bedMedians, edgesFromCurve } from "./squares";
import { exampleModel, exampleWell, EXAMPLE_CLASSES, EXAMPLE_FIELD } from "./example";
import { DEFAULT_COMP, DEFAULT_ENV, type Composition, type Environment, type RockClass } from "../petro/compose";
import { applyComposition, NUC_CURVES, type NucCurve } from "../physics/nuclear";
import { DEFAULT_INTERPRET, DEFAULT_UNC, type InterpretParams } from "../petro/logcalc";
import { tvdSurvey, type Station } from "../petro/curveops";
import type { CoreSample, InputRole, InterpState, PressurePoint, WellHead, Zone } from "./well";
import type { ScriptResult } from "../script/run";
import { attached, headFrom } from "./attach";

export interface SimResult {
  depths: Float64Array;
  curves: Record<string, Float64Array>;
  ms: number;
}

export interface FieldCurve {
  mnemonic: string;
  unit: string;
  description: string;
  family: Family;
  depths: Float64Array;
  values: Float64Array;
  /** Where the curve came from: "Input", "Interpretation", "Inversion", ... */
  set?: string;
}

/** Display settings for one curve. Keys: "f:<mnemonic>", "s:<toolId>", "m:rt", "m:rxo", "n:<nuclear curve>". */
export interface CurveDisplay {
  /** Track id, or null = hidden. */
  track: string | null;
  color: string;
  min: number;
  max: number;
  log: boolean;
  width: number;
}

export type TrackKind = "curves" | "comp" | "volumes" | "classes" | "t2" | "minerals";
export interface Fill {
  /** Curve key, or an edge of the track. */
  a: string;
  b: string;
  color: string;
  /** Shade where a plots left of b, right of b, or both. */
  when: "left" | "right" | "both";
}
export interface TrackDef {
  id: string;
  title: string;
  kind?: TrackKind;
  fills?: Fill[];
  /** Relative width; 1 is normal. */
  width?: number;
}

export type ModuleId = "data" | "model" | "simulate" | "interpret" | "plots" | "invert" | "rocks" | "nmr" | "sonic" | "invasion" | "pores" | "testing" | "quality" | "minerals" | "flushed" | "mechanics" | "wells" | "script" | "help";

/** T2 distributions for the image track: rows of 48 bins. */
export interface T2Data { depths: Float64Array; dist: Float32Array }

export interface Survey { stations: Station[]; path: ReturnType<typeof tvdSurvey> }

/** One depth pick requested by a panel; the next click on a track answers it. */
export interface Pick { label: string; done: (depth: number) => void }

export interface View {
  top: number;
  bottom: number;
}

export interface AutoSettings {
  /** Curve that places the bed boundaries; null = the Rt curve. */
  edgeCurve: string | null;
  rtCurve: string | null;
  rxoCurve: string | null;
  minThickness: number;
  minContrast: number;
}

/** Everything that belongs to one well. */
export interface WellData {
  name: string;
  model: EarthModel;
  field: State["field"];
  header: LasHeaderItem[];
  display: Record<string, CurveDisplay>;
  tracks: TrackDef[];
  auto: AutoSettings;
  view: View;
  zones: Zone[];
  interp: InterpState;
  core: CoreSample[];
  pressures: PressurePoint[];
  survey: Survey | null;
  t2: T2Data | null;
  classNames: Array<{ name: string; color: string }>;
  head: WellHead | null;
  /** Interval of operation: the depths that calculations, plots and statistics are limited to. Null is the whole log. */
  ioo: [number, number] | null;
}
export const WELL_KEYS = ["ioo", "name", "model", "field", "header", "display", "tracks", "auto", "view", "zones", "interp", "core", "pressures", "survey", "t2", "classNames", "head"] as const;

/** Which tracks are on screen. "auto" follows the open module. */
export type TrackView = "auto" | "logs" | "results" | "model" | "all";

/** One undoable step: the work as it was before the change. */
export interface Step { state: Work; label: string; bytes: number }

export interface CurveInput { mnemonic: string; unit: string; description: string; values: Float64Array; depths?: Float64Array; family?: Family; style?: Partial<CurveDisplay> }

export interface State {
  /** Loaded wells; the active one is a stale copy until the next switch. */
  wells: Array<{ id: string; data: WellData }>;
  activeWell: string;
  name: string;
  header: LasHeaderItem[];
  zones: Zone[];
  interp: InterpState;
  core: CoreSample[];
  pressures: PressurePoint[];
  survey: Survey | null;
  t2: T2Data | null;
  classNames: Array<{ name: string; color: string }>;
  head: WellHead | null;
  ioo: [number, number] | null;
  /** The task window in front. */
  module: ModuleId;
  /** Open task windows, back to front. */
  windows: ModuleId[];
  nuc: NucCurve[];
  /** Depth intervals chosen on a crossplot or in a table, shaded on every track. */
  brush: Array<[number, number]>;
  pick: Pick | null;
  scripts: Array<{ name: string; code: string; result?: ScriptResult }>;
  model: EarthModel;
  tools: ToolSpec[];
  skinEffect: boolean;
  view: View;
  field: { name: string; curves: FieldCurve[]; top: number; bottom: number } | null;
  display: Record<string, CurveDisplay>;
  tracks: TrackDef[];
  auto: AutoSettings;
  sim: SimResult | null;
  status: string;
  /** A message the user should not miss, shown until dismissed or until something succeeds. */
  problem: string | null;
  selectedBed: number | null;
  past: Step[];
  future: Step[];
  trackView: TrackView;

  /** The next change starts a new undo step. */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  updateBed: (i: number, patch: Partial<Bed>, record?: boolean) => void;
  moveBoundary: (i: number, depth: number) => void;
  splitBed: (depth: number) => void;
  removeBed: (i: number) => void;
  setBorehole: (patch: Partial<Borehole>, record?: boolean) => void;
  toggleTool: (id: string) => void;
  setSkinEffect: (v: boolean) => void;
  setView: (v: View) => void;
  setSim: (s: SimResult) => void;
  setStatus: (s: string, kind?: "problem") => void;
  selectBed: (i: number | null) => void;
  loadField: (name: string, las: LasFile) => void;
  setDisplay: (key: string, patch: Partial<CurveDisplay>) => void;
  addTrack: (title?: string) => string;
  renameTrack: (id: string, title: string) => void;
  setAuto: (patch: Partial<AutoSettings>) => void;
  buildModelFromField: () => void;
  closeWindow: (m: ModuleId) => void;

  setModule: (m: ModuleId) => void;
  patch: (p: Partial<State>) => void;
  setModel: (m: EarthModel, record?: boolean) => void;
  setComp: (i: number, c: Partial<Composition> | null, record?: boolean) => void;
  setEnv: (p: Partial<Environment>, record?: boolean) => void;
  setClasses: (c: RockClass[]) => void;
  toggleNuc: (c: NucCurve) => void;
  composeFromLogs: () => void;
  /** Add or replace curves by mnemonic. */
  addCurves: (set: string, curves: CurveInput[], opts?: { track?: TrackDef; quiet?: boolean }) => void;
  renameCurve: (from: string, to: string) => boolean;
  removeCurves: (names: string[]) => void;
  setTrack: (id: string, p: Partial<TrackDef>) => void;
  ensureTrack: (t: TrackDef, before?: string) => void;
  removeTrack: (id: string) => void;
  moveTrack: (id: string, by: number) => void;
  setInterp: (p: Partial<InterpState>) => void;
  setParams: (zone: string | null, p: Partial<InterpretParams>) => void;
  /** Use a curve for an input, and remember its name for the next file. */
  setRole: (role: InputRole, mnemonic: string) => void;
  setZones: (z: Zone[]) => void;
  setSurvey: (s: Station[]) => void;
  newWell: (d: WellData) => void;
  switchWell: (id: string) => void;
  closeWell: (id: string) => void;
  loadExample: () => void;
  mergeLas: (las: LasFile, fileName: string) => string[];
  allWells: () => Array<{ id: string; data: WellData }>;
}

/** Status lines that report a failure, whoever wrote them. */
const PROBLEM = /^(could not|cannot|can't|no |nothing |run the|another calculation|simulation error|worker error|the two curves do not|automatic saving is off)|is already used$|\bfailed\b/i;
const MIN_THICK = 0.25;
const RES = { min: 0.2, max: 2000, log: true };


/** Default simulated-curve + model display (no field data). */
export function baseDisplay(tools: ToolSpec[]): Record<string, CurveDisplay> {
  const d: Record<string, CurveDisplay> = {
    "m:rt": { track: "model", color: "#3b6cf0", width: 2.25, ...RES },
    "m:rxo": { track: "model", color: "#f05a5a", width: 1.75, ...RES },
  };
  for (const t of tools) {
    d[`s:${t.id}`] = { track: t.kind === "laterolog" ? "shallow" : "ind", color: t.color, width: 1.5, ...RES };
  }
  const N: Record<NucCurve, [string, string, number, number]> = {
    gr: ["corr", "#0f7a3d", 0, 150], sp: ["corr", "#2563eb", -100, 20], rhob: ["por", "#b91c1c", 1.95, 2.95], nphi: ["por", "#1d4ed8", 0.45, -0.15],
    pef: ["por", "#a21caf", 0, 20], dtc: ["sonic", "#7c3aed", 140, 40], dts: ["sonic", "#be185d", 240, 40], sigma: ["", "#92400e", 60, 0],
  };
  for (const c of NUC_CURVES) {
    const [track, color, min, max] = N[c.id];
    d[`n:${c.id}`] = { track: track || null, color, min, max, log: false, width: 1.5 };
  }
  return d;
}

const COMP_TRACK: TrackDef = { id: "comp", title: "Bed makeup", kind: "comp", width: 0.7 };
/** Gas-type crossover: density plots left of neutron on the usual scales. */
export const crossover = (rhob: string, nphi: string): Fill => ({ a: rhob, b: nphi, color: "#f5c400", when: "left" });
const BASE_TRACKS: TrackDef[] = [
  { id: "corr", title: "Gamma ray · SP", width: 0.8 },
  COMP_TRACK,
  { id: "model", title: TRACK_TITLES.model },
  { id: "ind", title: "Induction" },
  { id: "shallow", title: "Laterolog" },
  { id: "por", title: "Density · neutron", fills: [crossover("n:rhob", "n:nphi")] },
  { id: "sonic", title: "Sonic", width: 0.8 },
];

const FIELD_TRACK_ORDER = ["corr", "model", "ind", "shallow", "por", "sonic", "spectral"] as const;

let seq = 1;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const freshInterp = (): InterpState => ({
  roles: {}, base: structuredClone(DEFAULT_INTERPRET), byZone: {}, cut: { csh: 0.5, phi: 0.1, sw: 0.6 }, unc: { ...DEFAULT_UNC }, live: true,
});
const noAuto = (): AutoSettings => ({ edgeCurve: null, rtCurve: null, rxoCurve: null, minThickness: DEFAULT_AUTO.minThickness, minContrast: DEFAULT_AUTO.minContrast });
export const freshWell = (): WellData => ({
  name: "Model", model: exampleModel(), field: null, header: [], display: baseDisplay(DEFAULT_TOOLS), tracks: BASE_TRACKS, auto: noAuto(),
  view: { top: 1000, bottom: 1115 }, zones: [], interp: freshInterp(), core: [], pressures: [], survey: null, t2: null, classNames: [], head: null, ioo: null,
});

/** Standard input curve for each interpretation role, from curve families. */
function guessRoles(curves: FieldCurve[]): Partial<Record<InputRole, string>> {
  // A usual name wins, then the curve with the most data. Core measurements are never logs.
  const USUAL: Partial<Record<Family, RegExp>> = {
    gr: /^(GR|GRC?|GR_?EDTC|HSGR|SGR)$/, density: /^(RHOB|RHOZ|DEN|ZDEN|ROBB)$/, neutron: /^(NPHI|TNPH|NPOR|CNC?|TNPL)$/, resShallow: /^(RXOZ?|RXO8|MSFL|MLL)$/, caliper: /^(CALI?|[HL]CAL)$/,
  };
  const logs = curves.filter((c) => !/CORE|^C(POR|PERM|SW)/i.test(c.mnemonic));
  const n = new Map(logs.map((c) => [c, c.values.reduce((k, v) => k + (Number.isFinite(v) ? 1 : 0), 0)]));
  const by = (f: Family) => {
    const c = logs.filter((x) => x.family === f);
    const most = Math.max(0, ...c.map((x) => n.get(x)!));
    const full = c.filter((x) => n.get(x)! >= 0.8 * most);
    return (full.find((x) => USUAL[f]?.test(baseName(x.mnemonic))) ?? full[0])?.mnemonic;
  };
  // Resistivity by name alone still has to be a resistivity: RHOB is not Rh.
  const nm = (re: RegExp) => curves.find((c) => re.test(baseName(c.mnemonic)))?.mnemonic;
  const res = (re: RegExp) => curves.find((c) => re.test(baseName(c.mnemonic)) && (c.family.startsWith("res") || c.unit.trim() === ""))?.mnemonic;
  const shear = nm(/^(DTS|DTSM|DT4S|DTSH)/);
  const o: Partial<Record<InputRole, string | undefined>> = {
    gr: by("gr"), rhob: by("density"), nphi: by("neutron"), pef: by("pe"), dts: shear,
    dt: curves.find((c) => c.family === "sonic" && c.mnemonic !== shear)?.mnemonic,
    rt: by("resDeep") ?? by("resMedium") ?? res(/^R_?H(ORZ?)?(_.*|\d+)?$/), rv: res(/^R_?V(ERT)?(_.*|\d+)?$/), rxo: by("resShallow"), cali: by("caliper") === nm(/^(BS|BIT)/) ? curves.find((c) => c.family === "caliper" && !/^(BS|BIT)/i.test(c.mnemonic))?.mnemonic : by("caliper"),
    sp: by("sp"), bs: nm(/^(BS|BIT)(_|\d|$|SIZE)/), drho: by("densityCorr"),
    th: nm(/^(H?THOR|TH|HTHO|THOR_.*)$/), u: nm(/^(H?URAN?|U|URAN_.*)$/), k: nm(/^(H?POTA|K|HFK|POTA_.*)$/),
  };
  // Names the user matched before win over the guesses.
  for (const c of logs) {
    const r = knownRole(c.mnemonic);
    if (r && knownRole(o[r] ?? "") !== r) o[r] = c.mnemonic;
  }
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as Partial<Record<InputRole, string>>;
}

/** Standard look for a new curve: as the user matched it before, otherwise from its name and unit. */
function lookFor(mnemonic: string, unit: string, description: string, values: ArrayLike<number>): CurveStyle {
  const st = styleFor(mnemonic, unit, description, values);
  const role = knownRole(mnemonic), fam = role && ROLE_FAMILY[role];
  return fam && st.family !== fam ? fitted(familyStyle(fam), unit, values) : st;
}
/** Family scale adjusted for percent and metric readings. */
function fitted(s: CurveStyle, unit: string, values: ArrayLike<number>): CurveStyle {
  const like: Partial<Record<Family, string>> = { density: "RHOB", neutron: "NPHI", sonic: "DTC" };
  const n = like[s.family];
  return n ? { ...s, ...styleFor(n, unit, "", values), family: s.family } : s;
}

const STD_TITLE = (id: keyof typeof TRACK_TITLES) => (id === "shallow" ? "Shallow · laterolog" : id === "ind" ? "Deep · induction" : TRACK_TITLES[id]);
/** Adds any standard track that a curve needs and the well does not have, in the usual order. */
function withStandard(tracks: TrackDef[], ids: Array<string | null | undefined>): TrackDef[] {
  const out = tracks.slice();
  for (const id of ids) {
    const k = FIELD_TRACK_ORDER.indexOf(id as never);
    if (k < 0 || out.some((t) => t.id === id)) continue;
    const next = out.findIndex((t) => FIELD_TRACK_ORDER.indexOf(t.id as never) > k || !FIELD_TRACK_ORDER.includes(t.id as never));
    out.splice(next < 0 ? out.length : next, 0, { id: id!, title: STD_TITLE(FIELD_TRACK_ORDER[k]) });
  }
  return out;
}

/** First guess of shale and clean readings from the data, for the user to refine. */
function guessParams(curves: FieldCurve[], roles: InterpState["roles"]): InterpretParams {
  const p = structuredClone(DEFAULT_INTERPRET);
  const nc = curves.find((c) => c.mnemonic === roles.nphi);
  p.neutronUnits = (nc && neutronMatrix(nc.mnemonic, nc.description)) ?? p.neutronUnits;
  // Start from methods that the available curves allow.
  if (!roles.rhob && !roles.nphi && roles.dt) p.porosity = "sonic";
  if (!roles.gr && roles.rhob && roles.nphi) p.shaleFrom = "nd";
  const g = curves.find((c) => c.mnemonic === roles.gr);
  const r = g && robustRange(g.values, 0.05, 0.95);
  if (!g || !r) return p;
  p.grClean = Math.round(r[0]);
  p.grShale = Math.round(r[1]);
  const med = (role: InputRole) => {
    const c = curves.find((x) => x.mnemonic === roles[role]);
    if (!c) return null;
    const v: number[] = [];
    const cut = r[0] + 0.9 * (r[1] - r[0]);
    for (let i = 0; i < c.values.length; i++) if (g.values[i] >= cut && Number.isFinite(c.values[i])) v.push(c.values[i]);
    v.sort((a, b) => a - b);
    return v.length > 5 ? +v[v.length >> 1].toPrecision(3) : null;
  };
  const rb = med("rhob"), nn = med("nphi"), rs = med("rt"), rv = med("rv"), dt = med("dt");
  if (rb) p.rhobSh = rb > 100 ? rb / 1000 : rb;
  if (nn) p.nphiSh = nn > 1.5 ? nn / 100 : nn;
  if (rs) p.sw.rsh = rs;
  if (rv) p.sw.rshv = rv;
  if (dt) p.dtSh = dt;
  return p;
}

const derive = (m: EarthModel) => applyComposition(m);

export const useStore = create<State>((set, get) => ({
  wells: [],
  activeWell: "w0",
  ...freshWell(),
  module: "data",
  windows: [],
  trackView: "auto",
  nuc: ["gr", "rhob", "nphi", "dtc"],
  brush: [],
  pick: null,
  scripts: [],
  tools: DEFAULT_TOOLS,
  skinEffect: true,
  sim: null,
  status: "Starting…",
  problem: null,
  selectedBed: null,
  past: [],
  future: [],

  checkpoint: () => { hist.fresh = true; },
  undo: () => travel("past", "future"),
  redo: () => travel("future", "past"),
  updateBed: (i, patch, record = true) => {
    if (record) get().checkpoint();
    set((s) => {
      const beds = s.model.beds.slice();
      const b = { ...beds[i], ...patch };
      b.rt = Math.max(0.01, b.rt);
      b.rxo = Math.max(0.01, b.rxo);
      b.ri = Math.max(0, b.ri);
      beds[i] = b;
      return { model: { ...s.model, beds } };
    });
  },
  moveBoundary: (i, depth) =>
    set((s) => {
      const bs = s.model.boundaries.slice();
      const lo = i > 0 ? bs[i - 1] + MIN_THICK : -Infinity;
      const hi = i < bs.length - 1 ? bs[i + 1] - MIN_THICK : Infinity;
      bs[i] = Math.round(Math.min(hi, Math.max(lo, depth)) * 100) / 100;
      return { model: { ...s.model, boundaries: bs } };
    }),
  splitBed: (depth) => {
    get().checkpoint();
    set((s) => {
      const m = s.model;
      const d = Math.round(depth * 4) / 4;
      if (m.boundaries.some((b) => Math.abs(b - d) < MIN_THICK)) return s;
      let i = 0;
      while (i < m.boundaries.length && m.boundaries[i] < d) i++;
      const beds = m.beds.slice();
      beds.splice(i + 1, 0, { ...beds[i], id: newBedId() });
      const boundaries = m.boundaries.slice();
      boundaries.splice(i, 0, d);
      return { model: { ...m, beds, boundaries }, selectedBed: i + 1 };
    });
  },
  removeBed: (i) => {
    const m = get().model;
    if (m.beds.length <= 1) return;
    get().checkpoint();
    const beds = m.beds.slice();
    beds.splice(i, 1);
    const boundaries = m.boundaries.slice();
    boundaries.splice(i === 0 ? 0 : i - 1, 1);
    set({ model: { ...m, beds, boundaries }, selectedBed: null });
  },
  setBorehole: (patch, record = true) => {
    if (record) get().checkpoint();
    set((s) => ({ model: { ...s.model, borehole: { ...s.model.borehole, ...patch } } }));
  },
  toggleTool: (id) =>
    set((s) => ({ tools: s.tools.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)) })),
  setSkinEffect: (v) => set({ skinEffect: v }),
  setView: (v) => set((s) => ({ view: keepInReach(s, v) })),
  setSim: (sim) => set({ sim }),
  setStatus: (status, kind) => set({ status, problem: kind === "problem" || PROBLEM.test(status) ? status : null }),
  selectBed: (i) => set({ selectedBed: i }),

  loadField: (fileName, las) => {
    const w = wellFromLas(fileName, las, get().tools);
    if (!w) return;
    get().newWell(w);
    if (w.auto.rtCurve) quietly(() => get().buildModelFromField());
  },

  setDisplay: (key, patch) => set((s) => {
    const tracks = withStandard(s.tracks, [patch.track]);
    // A curve that was just put on a track must be visible.
    const lost = patch.track && !(trackVisible(s, patch.track) && curveVisible(s, key));
    return { display: { ...s.display, [key]: { ...s.display[key], ...patch } }, ...(tracks.length > s.tracks.length ? { tracks } : {}), ...(lost ? { trackView: "all" as const } : {}) };
  }),
  addTrack: (title = "New track") => {
    const id = uid("t");
    set((s) => ({ tracks: [...s.tracks, { id, title }] }));
    return id;
  },
  renameTrack: (id, title) => set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, title } : t)) })),
  setAuto: (patch) => set((s) => ({ auto: { ...s.auto, ...patch } })),
  buildModelFromField: () => {
    const s = get();
    if (!s.field || !s.auto.rtCurve) return;
    const cur = (m: string | null) => s.field!.curves.find((c) => c.mnemonic === m) ?? null;
    const rt = cur(s.auto.rtCurve);
    const rxo = cur(s.auto.rxoCurve);
    const edge = cur(s.auto.edgeCurve);
    if (!rt) return;
    try {
      const o = { minThickness: s.auto.minThickness, minContrast: s.auto.minContrast };
      const m =
        edge && edge.mnemonic !== rt.mnemonic
          ? bedMedians(edgesFromCurve(edge.depths, edge.values, edge.family.startsWith("res"), o), rt, rxo, s.model.borehole)
          : buildModelFromLogs(rt.depths, rt.values, rxo?.values ?? null, s.model.borehole, o);
      s.checkpoint();
      set({
        model: { ...m, dip: s.model.dip, env: s.model.env, classes: s.model.classes },
        selectedBed: null,
        status: `Built ${m.beds.length} beds from ${(edge ?? rt).mnemonic}`,
      });
    } catch (e) {
      get().setStatus(`Could not build a model: ${e instanceof Error ? e.message : e}`);
    }
  },

  setModule: (module) => set((s) => ({ module, windows: s.windows[s.windows.length - 1] === module ? s.windows : [...s.windows.filter((w) => w !== module), module], pick: null })),
  closeWindow: (m) => set((s) => {
    const windows = s.windows.filter((w) => w !== m);
    return { windows, module: windows[windows.length - 1] ?? s.module, pick: null };
  }),
  patch: (p) => set(p),
  setModel: (m, record = true) => {
    if (record) get().checkpoint();
    set({ model: derive(m) });
  },
  setComp: (i, c, record = true) => {
    if (record) get().checkpoint();
    set((s) => {
      const beds = s.model.beds.slice();
      const b = beds[i];
      if (c === null) beds[i] = { ...b, comp: undefined };
      else {
        const comp = { ...(b.comp ?? { ...DEFAULT_COMP, phish: s.interp.base.sw.phish }), ...c };
        // Flushed-zone saturation follows Sw until it is set on its own.
        if (c.sw !== undefined && c.sxo === undefined) comp.sxo = Math.max(comp.sw, Math.pow(comp.sw, 0.2));
        beds[i] = { ...b, comp, cls: b.cls ?? s.model.classes?.[0]?.id };
      }
      return { model: derive({ ...s.model, classes: s.model.classes ?? EXAMPLE_CLASSES, env: s.model.env ?? DEFAULT_ENV, beds }) };
    });
  },
  setEnv: (p, record = true) => {
    if (record) get().checkpoint();
    set((s) => ({ model: derive({ ...s.model, env: { ...(s.model.env ?? DEFAULT_ENV), ...p } }) }));
  },
  setClasses: (classes) => {
    get().checkpoint();
    set((s) => ({ model: derive({ ...s.model, classes }) }));
  },
  toggleNuc: (c) => set((s) => ({ nuc: s.nuc.includes(c) ? s.nuc.filter((x) => x !== c) : [...s.nuc, c] })),

  composeFromLogs: () => {
    const s = get();
    const c = (m: string) => s.field?.curves.find((x) => x.mnemonic === m);
    const csh = c("CSH"), phie = c("PHIE"), sw = c("SW");
    if (!csh || !phie || !sw) return get().setStatus("Run the interpretation first: beds take their makeup from CSH, PHIE and SW.");
    s.checkpoint();
    const base = s.interp.base;
    const classes = (s.model.classes ?? EXAMPLE_CLASSES).map((k) =>
      k.model === "archie" ? k : { ...k, model: base.model, a: base.sw.a, m: base.sw.m, n: base.sw.n, rsh: base.sw.rsh, rshv: base.sw.rshv ?? base.sw.rsh, rwb: base.sw.rwb, qvsh: base.sw.qvsh });
    const beds = s.model.beds.map((b, i) => {
      const a = i ? s.model.boundaries[i - 1] : -Infinity, z = i < s.model.boundaries.length ? s.model.boundaries[i] : Infinity;
      const own = s.zones.find((q) => (a + z) / 2 >= q.top && (a + z) / 2 < q.base);
      const p = (own && s.interp.byZone[own.id]) || base;
      const med = (f: FieldCurve) => {
        const v: number[] = [];
        const edge = Math.min(0.75, (z - a) / 4);
        for (let k = 0; k < f.depths.length; k++) if (f.depths[k] > a + edge && f.depths[k] < z - edge && Number.isFinite(f.values[k])) v.push(f.values[k]);
        v.sort((x, y) => x - y);
        return v.length ? v[v.length >> 1] : NaN;
      };
      const vs = med(csh), pe = med(phie), w = med(sw);
      if (!Number.isFinite(vs) || !Number.isFinite(pe)) return b;
      const lam = p.model === "laminated" || p.model === "archie";
      const v = Math.min(1, Math.max(0, vs));
      const phis = Math.min(0.45, lam ? pe / Math.max(0.05, 1 - v) : pe + v);
      const swv = Number.isFinite(w) ? Math.min(1, Math.max(0.02, w)) : 1;
      const matrix: Composition["matrix"] = p.matrix === "limestone" ? { calcite: 1 } : p.matrix === "dolomite" ? { dolomite: 1 } : { quartz: 1 };
      const comp: Composition = {
        ...DEFAULT_COMP, structure: lam ? "laminated" : "dispersed", csh: lam ? v : Math.min(v, phis), phis: v > 0.95 ? 0.2 : phis,
        phish: p.sw.phish, matrix, sw: swv, sxo: Math.max(swv, swv ** 0.2),
      };
      const id = v > 0.8 ? "sh" : p.matrix === "sandstone" ? "ss" : "ls";
      return { ...b, comp, cls: classes.some((k) => k.id === id) ? id : classes[0].id };
    });
    set({ model: derive({ ...s.model, beds, classes, env: { ...(s.model.env ?? DEFAULT_ENV), salinity: s.model.env?.salinity ?? 80000 } }), status: `Gave ${beds.length} beds a makeup from the interpretation` });
  },

  addCurves: (setName, curves, opts = {}) => {
    const s = get();
    if (!s.field && !curves.every((c) => c.depths)) return;
    const base = s.field?.curves.find((c) => (c.set ?? "Input") === "Input")?.depths ?? s.field?.curves[0]?.depths;
    const list = (s.field?.curves ?? []).slice();
    const display = { ...s.display };
    for (const c of curves) {
      const st = lookFor(c.mnemonic, c.unit, c.description, c.values);
      const f: FieldCurve = { mnemonic: c.mnemonic, unit: c.unit, description: c.description, family: c.family ?? st.family, depths: c.depths ?? base!, values: c.values, set: setName };
      const i = list.findIndex((x) => x.mnemonic === c.mnemonic);
      if (i >= 0) list[i] = f;
      else list.push(f);
      const k = `f:${c.mnemonic}`;
      if (!display[k]) display[k] = { track: opts.track ? opts.track.id : st.track, color: st.color, min: st.min, max: st.max, log: st.log, width: 1.5, ...c.style };
      else if (opts.track && !display[k].track && !opts.quiet) display[k] = { ...display[k], track: opts.track.id };
    }
    let top = s.field?.top ?? Infinity, bottom = s.field?.bottom ?? -Infinity;
    for (const c of curves) if (c.depths) for (const d of c.depths) {
      if (d < top) top = d;
      if (d > bottom) bottom = d;
    }
    const std = withStandard(s.tracks, curves.map((c) => display[`f:${c.mnemonic}`]?.track));
    const own = std.length > s.tracks.length ? std : s.tracks;
    const tracks = opts.track && !own.some((t) => t.id === opts.track!.id) ? [...own, opts.track] : own;
    set({ field: { name: s.field?.name ?? s.name, curves: list, top, bottom }, display, tracks });
  },
  renameCurve: (from, to) => {
    const s = get();
    const t = to.trim();
    if (!s.field || !t || t === from || s.field.curves.some((c) => c.mnemonic === t)) return false;
    const { [`f:${from}`]: d, ...rest } = s.display;
    const swap = (k: string) => (k === `f:${from}` ? `f:${t}` : k);
    set({
      field: { ...s.field, curves: s.field.curves.map((c) => (c.mnemonic === from ? { ...c, mnemonic: t } : c)) },
      display: { ...rest, [`f:${t}`]: d },
      tracks: s.tracks.map((x) => (x.fills ? { ...x, fills: x.fills.map((f) => ({ ...f, a: swap(f.a), b: swap(f.b) })) } : x)),
      auto: { ...s.auto, rtCurve: s.auto.rtCurve === from ? t : s.auto.rtCurve, rxoCurve: s.auto.rxoCurve === from ? t : s.auto.rxoCurve, edgeCurve: s.auto.edgeCurve === from ? t : s.auto.edgeCurve },
      interp: { ...s.interp, roles: Object.fromEntries(Object.entries(s.interp.roles).map(([k, v]) => [k, v === from ? t : v])) },
    });
    return true;
  },
  removeCurves: (names) =>
    set((s) => (s.field ? {
      field: { ...s.field, curves: s.field.curves.filter((c) => !names.includes(c.mnemonic)) },
      interp: { ...s.interp, roles: Object.fromEntries(Object.entries(s.interp.roles).filter(([, v]) => !names.includes(v!))) },
    } : s)),
  setTrack: (id, p) => set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...p } : t)) })),
  ensureTrack: (t, before) =>
    set((s) => {
      if (s.tracks.some((x) => x.id === t.id)) return s;
      const i = before ? s.tracks.findIndex((x) => x.id === before) : -1;
      const tracks = s.tracks.slice();
      tracks.splice(i < 0 ? tracks.length : i, 0, t);
      return { tracks };
    }),
  removeTrack: (id) =>
    set((s) => ({
      tracks: s.tracks.filter((t) => t.id !== id),
      display: Object.fromEntries(Object.entries(s.display).map(([k, d]) => [k, d.track === id ? { ...d, track: null } : d])),
    })),
  moveTrack: (id, by) =>
    set((s) => {
      const i = s.tracks.findIndex((t) => t.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= s.tracks.length) return s;
      const tracks = s.tracks.slice();
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      return { tracks };
    }),
  setInterp: (p) => set((s) => ({ interp: { ...s.interp, ...p } })),
  setParams: (zone, p) =>
    set((s) => {
      if (!zone) return { interp: { ...s.interp, base: { ...s.interp.base, ...p } } };
      return { interp: { ...s.interp, byZone: { ...s.interp.byZone, [zone]: { ...(s.interp.byZone[zone] ?? s.interp.base), ...p } } } };
    }),
  setRole: (role, mnemonic) => {
    const s = get();
    const curves = s.field?.curves ?? [];
    const roles = { ...s.interp.roles, [role]: mnemonic || undefined };
    const c = curves.find((x) => x.mnemonic === mnemonic);
    const fam = ROLE_FAMILY[role];
    set({ interp: { ...s.interp, roles, base: reguess(curves, s.interp, roles) } });
    if (!c) return;
    rememberName(c.mnemonic, role);
    // A curve that was not recognized gets the scale and track of its new job.
    if (fam && c.family === "other") {
      const d = get().display[`f:${mnemonic}`], st = fitted(familyStyle(fam), c.unit, c.values), rt = get().display["m:rt"];
      const { min, max } = fam.startsWith("res") && rt ? rt : st;
      set((q) => ({ field: { ...q.field!, curves: q.field!.curves.map((x) => (x.mnemonic === mnemonic ? { ...x, family: fam } : x)) } }));
      get().setDisplay(`f:${mnemonic}`, { min, max, log: st.log, color: st.color, track: d?.track ?? st.track });
    }
    if (role === "rt" && !s.auto.rtCurve) {
      get().setAuto({ rtCurve: mnemonic });
      get().buildModelFromField();
    }
    if (role === "rxo" && !s.auto.rxoCurve) get().setAuto({ rxoCurve: mnemonic });
  },
  setZones: (zones) => set({ zones: zones.slice().sort((a, b) => a.top - b.top) }),
  setSurvey: (stations) => set({ survey: stations.length ? { stations, path: tvdSurvey(stations) } : null }),

  allWells: () => {
    const s = get();
    const data = snapshot(s);
    return s.wells.some((w) => w.id === s.activeWell) ? s.wells.map((w) => (w.id === s.activeWell ? { ...w, data } : w)) : [...s.wells, { id: s.activeWell, data }];
  },
  newWell: (d) => {
    const s = get();
    // The starting sketch is replaced rather than kept as an empty well.
    const keep = s.allWells().filter((w) => w.id !== s.activeWell || w.data.field || s.past.some((h) => h.label === "model" && h.state.activeWell === s.activeWell));
    const id = uid("w");
    set({ wells: [...keep, { id, data: d }], activeWell: id, ...d, selectedBed: null, brush: [], pick: null });
  },
  switchWell: (id) => {
    const wells = get().allWells();
    const w = wells.find((x) => x.id === id);
    if (!w || id === get().activeWell) return;
    quietly(() => set({ wells, activeWell: id, ...w.data, selectedBed: null, brush: [], pick: null }));
  },
  closeWell: (id) => {
    const s = get();
    const wells = s.allWells().filter((w) => w.id !== id);
    if (id !== s.activeWell) return set({ wells });
    const next = wells[0] ?? { id: uid("w"), data: freshWell() };
    set({ wells: wells.length ? wells : [next], activeWell: next.id, ...next.data, selectedBed: null, brush: [] });
  },
  loadExample: () => {
    get().newWell(exampleData(0, get().tools));
    get().buildModelFromField();
    set({ status: "Loaded the synthetic example: logs, core, pressures and a well survey" });
  },
  mergeLas: (las, fileName) => {
    const dc = las.curves[0];
    const s = get();
    if (!dc || !s.field) return [];
    const k = depthScale(depthUnitOf(las));
    las = ascending(las);
    const depths = las.curves[0].data.map((d) => d * k);
    const have = new Set(s.field.curves.map((c) => c.mnemonic));
    const added: CurveInput[] = [];
    for (const c of las.curves.slice(1)) {
      if (!c.data.some(Number.isFinite) || isDepthCopy(c, las.curves[0])) continue;
      let m = c.mnemonic;
      for (let i = 2; have.has(m); i++) m = `${c.mnemonic}_${i}`;
      have.add(m);
      added.push({ mnemonic: m, unit: c.unit, description: c.description || fileName, values: c.data, depths });
    }
    s.addCurves("Input", added);
    // The new curves may fill a gap in the inputs.
    const q = get(), roles = { ...guessRoles(q.field!.curves), ...Object.fromEntries(Object.entries(q.interp.roles).filter(([, v]) => v)) };
    q.setInterp({ roles, base: reguess(q.field!.curves, q.interp, roles) });
    if (!q.auto.rtCurve && roles.rt) {
      q.setAuto({ rtCurve: roles.rt, rxoCurve: q.auto.rxoCurve ?? roles.rxo ?? null });
      q.buildModelFromField();
    }
    return added.map((c) => c.mnemonic);
  },
}));

/** Parameters for changed inputs: guessed again, unless the user has already set their own. */
function reguess(curves: FieldCurve[], i: InterpState, roles: InterpState["roles"]): InterpretParams {
  return JSON.stringify(guessParams(curves, i.roles)) === JSON.stringify(i.base) ? guessParams(curves, roles) : i.base;
}

// ---- What is on screen ----
const RESULT_TRACKS = ["volumes", "phi", "sw", "perm"], MODEL_TRACKS = ["comp", "model"];
const HIDDEN: Record<Exclude<TrackView, "auto">, string[]> = {
  all: [], logs: [...MODEL_TRACKS, ...RESULT_TRACKS], results: [...MODEL_TRACKS, "shallow", "sonic", "spectral"], model: RESULT_TRACKS,
};
const VIEW_FOR: Partial<Record<ModuleId, Exclude<TrackView, "auto">>> = {
  data: "logs", plots: "logs", quality: "logs", minerals: "logs", mechanics: "logs", flushed: "results", interpret: "results", rocks: "results", testing: "results", wells: "results", model: "model", simulate: "model", invert: "all", nmr: "results", sonic: "all", invasion: "model",
};
interface Seen { trackView: TrackView; module: ModuleId; field: State["field"] }
/** The view in force: the chosen one, or the one that suits the open module. */
export function viewNow(s: Seen): Exclude<TrackView, "auto"> {
  if (!s.field) return "all";
  if (s.trackView !== "auto") return s.trackView;
  const v = VIEW_FOR[s.module] ?? "all";
  return v === "results" && !s.field.curves.some((c) => c.mnemonic === "PHIE") ? "logs" : v;
}
/** Tracks the user or a calculation added are never hidden. */
export const trackVisible = (s: Seen, id: string) => !HIDDEN[viewNow(s)].includes(id);
/** Simulated curves stay off the input logs and the results. */
export const curveVisible = (s: Seen, key: string) => key.startsWith("f:") || key.startsWith("core:") || ["model", "all"].includes(viewNow(s));

/** Keeps part of the well on screen however far someone scrolls. */
function keepInReach(s: State, v: View): View {
  const b = s.model.boundaries, f = s.field;
  const lo = Math.min(f?.top ?? Infinity, b[0] ?? Infinity), hi = Math.max(f?.bottom ?? -Infinity, b[b.length - 1] ?? -Infinity);
  if (!(hi > lo) || !(v.bottom > v.top)) return v;
  const mid = (v.top + v.bottom) / 2, by = mid < lo ? lo - mid : mid > hi ? hi - mid : 0;
  return by ? { top: v.top + by, bottom: v.bottom + by } : v;
}

// ---- Undo for everything that belongs to the work ----
const WORK_KEYS = [...WELL_KEYS, "wells", "activeWell"] as const;
type Work = { [K in (typeof WORK_KEYS)[number]]: State[K] };
const work = (s: State): Work => Object.fromEntries(WORK_KEYS.map((k) => [k, s[k]])) as unknown as Work;
const LABELS: Array<[keyof Work, string]> = [
  ["activeWell", "opening or closing a well"], ["zones", "zones"], ["ioo", "interval of operation"], ["interp", "interpretation settings"], ["core", "core data"], ["pressures", "pressures"], ["survey", "well survey"],
  ["model", "model"], ["field", "curves"], ["tracks", "track layout"], ["display", "curve display"], ["name", "well name"],
];
const MAX_STEPS = 200, MAX_BYTES = 200e6, PAUSE_MS = 1000;
/** fresh: the next change is a new step. held: a mouse button is down, so changes belong together. */
const hist = { fresh: true, held: false, last: 0, mode: "record" as "record" | "off" };
/** Runs a change that is not a step of its own, such as recalculating after one. */
export function quietly<T>(f: () => T): T {
  const was = hist.mode;
  hist.mode = "off";
  try { return f(); } finally { hist.mode = was; }
}
export const isQuiet = () => hist.mode === "off";

function travel(from: "past" | "future", to: "past" | "future") {
  const s = useStore.getState();
  const step = s[from][s[from].length - 1];
  if (!step) return;
  const { view, ...rest } = step.state;
  hist.fresh = true;
  quietly(() => useStore.setState({
    ...rest, ...(step.state.activeWell !== s.activeWell ? { view } : {}),
    [from]: s[from].slice(0, -1), [to]: [...s[to], { state: work(s), label: step.label, bytes: step.bytes }],
    selectedBed: null, brush: [], pick: null, status: `${from === "past" ? "Undid" : "Redid"} the change to ${step.label}`.replace("the change to opening", "opening"),
  }));
}

/** Memory held only by the older state: curves that the change replaced. */
function heldBytes(old: State, now: State): number {
  if (old.field === now.field) return 0;
  const kept = new Set(now.field?.curves.map((c) => c.values));
  return (old.field?.curves ?? []).reduce((n, c) => n + (kept.has(c.values) ? 0 : c.values.byteLength), 0);
}
useStore.subscribe((s, p) => {
  if (hist.mode === "off" || s.past !== p.past) return;
  const changed = WORK_KEYS.filter((k) => k !== "view" && s[k] !== p[k]);
  if (!changed.length) return;
  const t = Date.now(), join = !hist.fresh && (hist.held || t - hist.last < PAUSE_MS) && s.past.length > 0;
  hist.last = t;
  hist.fresh = false;
  const rank = LABELS.findIndex(([k]) => changed.includes(k));
  const label = LABELS[rank]?.[1] ?? "settings";
  if (join) {
    // One step may touch several things; name it after the most telling one.
    const last = s.past[s.past.length - 1], better = rank >= 0 && rank < LABELS.findIndex(([, n]) => n === last.label);
    if (better || s.future.length) useStore.setState({ future: [], ...(better ? { past: [...s.past.slice(0, -1), { ...last, label }] } : {}) });
    return;
  }
  const past = [...s.past.slice(-MAX_STEPS + 1), { state: work(p), label, bytes: heldBytes(p, s) }];
  let total = past.reduce((n, h) => n + h.bytes, 0);
  while (past.length > 1 && total > MAX_BYTES) total -= past.shift()!.bytes;
  useStore.setState({ past, future: [] });
});
if (typeof window !== "undefined") {
  const start = () => { hist.fresh = true; };
  window.addEventListener("pointerdown", () => { hist.held = true; hist.fresh = true; }, true);
  for (const e of ["pointerup", "pointercancel", "blur"]) window.addEventListener(e, () => { hist.held = false; }, true);
  window.addEventListener("focusin", start, true);
}

type Cols = { curves: LasFile["curves"] };
const isDepthCopy = (c: LasFile["curves"][0], depth: LasFile["curves"][0]) => /^(DEPTH?|MD)(_?\d+)?$/i.test(c.mnemonic) && c.data.every((v, i) => !(Math.abs(v - depth.data[i]) > 0.01));
/** Rows from top to bottom. Files logged upward are often written that way, and calculations expect increasing depth. */
export function ascending<T extends Cols>(las: T): T {
  const d = las.curves[0]?.data;
  if (!d) return las;
  let ok = true;
  for (let i = 0; i < d.length && ok; i++) ok = Number.isFinite(d[i]) && (i === 0 || d[i] >= d[i - 1]);
  if (ok) return las;
  const order = Array.from(d.keys()).filter((i) => Number.isFinite(d[i])).sort((a, b) => d[a] - d[b]);
  return { ...las, curves: las.curves.map((c) => ({ ...c, data: Float64Array.from(order, (i) => c.data[i]) })) };
}

export const snapshot = (s: State): WellData => Object.fromEntries(WELL_KEYS.map((k) => [k, s[k]])) as unknown as WellData;
/** Feet in one unit of the depth column. Some files record tenths of an inch. */
export const depthScale = (unit: string) => (/^M$|^METER|^METRE/i.test(unit.trim()) ? 3.28084 : /^0?\.1\s*IN/i.test(unit.trim()) ? 1 / 120 : 1);
/** Unit of the depth column, or of the start depth when the column has none. */
const depthUnitOf = (las: LasFile) => las.curves[0].unit.trim() || las.well.find((h) => /^STRT$/i.test(h.mnemonic))?.unit || "";

/** Well record with recognized curves, scales and tracks from a parsed file. */
export function wellFromLas(fileName: string, las: LasFile, tools: ToolSpec[]): WellData | null {
  las = ascending(las);
  const depthCurve = las.curves[0];
  if (!depthCurve) return null;
  const toFt = depthScale(depthUnitOf(las));
  const depths = depthCurve.data.map((d) => d * toFt);
  const curves: FieldCurve[] = [];
  const display: Record<string, CurveDisplay> = baseDisplay(tools);
  const used = new Set<string>(["model", "ind", "shallow"]);
  for (const c of las.curves.slice(1)) {
    // Skip all-null curves and repeats of the depth column.
    if (!c.data.some((v) => Number.isFinite(v))) continue;
    if (isDepthCopy(c, depthCurve)) continue;
    const st = lookFor(c.mnemonic, c.unit, c.description, c.data);
    curves.push({ mnemonic: c.mnemonic, unit: c.unit, description: c.description, family: st.family, depths, values: c.data, set: "Input" });
    display[`f:${c.mnemonic}`] = { track: st.track, color: st.color, min: st.min, max: st.max, log: st.log, width: 1.5 };
    if (st.track) used.add(st.track);
  }
  // Core and pressure points become samples rather than broken lines.
  const pts = attached(curves);
  for (const m of pts.used) display[`f:${m}`] = { ...display[`f:${m}`], track: null };
  // One shared resistivity scale fitted to the data (field, model and simulated
  // curves must share it to be comparable): 1–99% range snapped to 1-2-5 steps,
  // at least two decades wide.
  const resVals: number[] = [];
  for (const c of curves) {
    if (!c.family.startsWith("res") || c.family === "resOther") continue;
    for (let i = 0; i < c.values.length; i += 2) if (c.values[i] > 0) resVals.push(c.values[i]);
  }
  if (resVals.length > 10) {
    const r = robustRange(resVals);
    if (r && r[0] > 0) {
      let lo = snap125(r[0], false);
      let hi = snap125(r[1], true);
      while (hi / lo < 99.9) {
        lo = snap125(lo / 2.01, false);
        if (hi / lo < 99.9) hi = snap125(hi * 2.01, true);
      }
      for (const [k, d] of Object.entries(display)) {
        const isRes = k.startsWith("m:") || k.startsWith("s:") || (k.startsWith("f:") && d.log && d.min === RES.min && d.max === RES.max);
        if (isRes) display[k] = { ...d, min: lo, max: hi };
      }
    }
  }
  // Several curves of the same family: vary their colors so they stay distinguishable.
  const famCount: Record<string, number> = {};
  for (const c of curves) {
    const k = `f:${c.mnemonic}`;
    const n = (famCount[c.family] = (famCount[c.family] ?? 0) + 1);
    if (n > 1) display[k] = { ...display[k], color: shade(display[k].color, n) };
  }
  const tracks: TrackDef[] = FIELD_TRACK_ORDER.filter((id) => used.has(id)).map((id) => ({
    id,
    title: STD_TITLE(id),
  }));

  let top = Infinity;
  let bottom = -Infinity;
  for (const d of depths) {
    if (Number.isFinite(d)) {
      top = Math.min(top, d);
      bottom = Math.max(bottom, d);
    }
  }
  const roles = guessRoles(curves);
  const pick = (fams: Family[]) => {
    for (const f of fams) {
      const c = curves.find((x) => x.family === f);
      if (c) return c.mnemonic;
    }
    return null;
  };
  const auto: AutoSettings = {
    ...noAuto(),
    rtCurve: roles.rt ?? null,
    rxoCurve: pick(["resShallow", "resMedium"]),
  };
  const por = tracks.find((t) => t.id === "por");
  if (por && roles.rhob && roles.nphi) por.fills = [crossover(`f:${roles.rhob}`, `f:${roles.nphi}`)];
  // Simulated porosity-type curves stay hidden until asked for, so field logs read clearly.
  for (const k of Object.keys(display)) if (k.startsWith("n:")) display[k] = { ...display[k], track: null };
  const v = las.well.find((h) => h.mnemonic.toUpperCase() === "WELL");
  const name = v && v.value && !/^unknown$/i.test(v.value) ? v.value : fileName.replace(/\.[^.]+$/, "");
  const w = freshWell();
  return {
    ...w, name, head: headFrom([...las.well, ...las.params]), core: pts.core, pressures: pts.pressures, header: [...las.well, ...las.params], field: { name: fileName, curves, top, bottom }, display, tracks, auto,
    view: Number.isFinite(top) ? { top, bottom: Math.min(bottom, top + 300) } : w.view,
    interp: { ...w.interp, roles, base: guessParams(curves, roles) },
  };
}

/** One of the synthetic wells as a complete well record, ready to interpret. */
export function exampleData(i: number, tools: ToolSpec[]): WellData {
  const e = exampleWell(3 + i, EXAMPLE_FIELD[i]);
  const name = `Example ${i + 1} (synthetic)`;
  const las: LasFile = { version: [], well: [{ mnemonic: "WELL", unit: "", value: name, description: "Well" }], params: [], other: "", curves: e.curves, nullValue: -999.25, wrap: false };
  const w = wellFromLas(name, las, tools)!;
  w.core = e.core;
  w.pressures = e.pressures;
  w.survey = { stations: e.survey, path: tvdSurvey(e.survey) };
  w.head = e.head;
  w.zones = e.zones.map((z) => ({ ...z, id: uid("z") }));
  const lime = w.zones[1];
  w.model = { ...w.model, env: e.truth.env, classes: e.truth.classes, borehole: e.truth.borehole };
  w.interp.base = { ...w.interp.base, rhow: 1.02, rhoh: 0.72, iterate: true, sw: { ...w.interp.base.sw, phish: 0.12, rw: 0.034, tempF: 185 } };
  // The limestone has its own grain properties and no shale model.
  w.interp.byZone = { [lime.id]: { ...w.interp.base, matrix: "limestone", rhoma: 2.71, dtma: 47.5, model: "archie" } };
  return w;
}

/** Snap a positive value down/up to the 1-2-5 sequence. */
export function snap125(x: number, up: boolean): number {
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const steps = [1, 2, 5, 10];
  const m = x / e;
  if (up) {
    for (const s of steps) if (s >= m - 1e-9) return +(s * e).toPrecision(3);
    return 10 * e;
  }
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i] <= m + 1e-9) return +(steps[i] * e).toPrecision(3);
  return e;
}

/** Lighten/darken a hex color for the n-th curve of a family. */
function shade(hex: string, n: number): string {
  const h = hex.replace("#", "");
  const v = parseInt(h, 16);
  const f = n % 2 === 0 ? 0.55 : 1.35;
  const ch = (x: number) => Math.max(0, Math.min(255, Math.round(x * f)));
  const r = ch((v >> 16) & 255);
  const g = ch((v >> 8) & 255);
  const b = ch(v & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

/** Separate tiny store for the hover crosshair so mouse moves don't re-render tracks. */
export const useHover = create<{ depth: number | null; set: (d: number | null) => void }>((set) => ({
  depth: null,
  set: (depth) => set({ depth }),
}));

// Panels need everything except what changes many times a second while scrolling.
const LIVE_KEYS = new Set<keyof State>(["view", "sim", "status"]);
let calm: State | null = null, seen: State | null = null;
function settled(s: State): State {
  if (s === seen && calm) return calm;
  if (!calm || !seen || (Object.keys(s) as Array<keyof State>).some((k) => !LIVE_KEYS.has(k) && s[k] !== seen![k])) {
    calm = { ...s };
    // Handlers that read these get the present value, not the one from the last drawing.
    for (const k of LIVE_KEYS) Object.defineProperty(calm, k, { get: () => useStore.getState()[k], enumerable: true });
  }
  seen = s;
  return calm;
}
/** The store for panels: does not redraw them when only the visible interval, live simulation or status line changes. */
export const useWork = () => useStore(settled);
