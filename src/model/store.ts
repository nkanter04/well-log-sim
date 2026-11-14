import { create } from "zustand";
import { DEFAULT_TOOLS, defaultModel, newBedId, type Bed, type Borehole, type EarthModel, type ToolSpec } from "./types";
import type { LasFile } from "../las/las";
import { robustRange, styleFor, TRACK_TITLES, type Family } from "../las/catalog";
import { buildModelFromLogs, DEFAULT_AUTO } from "./autoModel";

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
}

/** Display settings for one curve. Keys: "f:<mnemonic>", "s:<toolId>", "m:rt", "m:rxo". */
export interface CurveDisplay {
  /** Track id, or null = hidden. */
  track: string | null;
  color: string;
  min: number;
  max: number;
  log: boolean;
  width: number;
}

export interface TrackDef {
  id: string;
  title: string;
}

export interface View {
  top: number;
  bottom: number;
}

export interface AutoSettings {
  rtCurve: string | null;
  rxoCurve: string | null;
  minThickness: number;
  minContrast: number;
}

interface State {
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
  selectedBed: number | null;
  sidebarOpen: boolean;
  past: EarthModel[];
  future: EarthModel[];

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
  setStatus: (s: string) => void;
  selectBed: (i: number | null) => void;
  loadField: (name: string, las: LasFile) => void;
  setDisplay: (key: string, patch: Partial<CurveDisplay>) => void;
  addTrack: (title?: string) => string;
  renameTrack: (id: string, title: string) => void;
  setAuto: (patch: Partial<AutoSettings>) => void;
  buildModelFromField: () => void;
  toggleSidebar: () => void;
}

const MIN_THICK = 0.25;
const HISTORY = 200;
const RES = { min: 0.2, max: 2000, log: true };

const clone = (m: EarthModel): EarthModel => structuredClone(m);

/** Default simulated-curve + model display (no field data). */
function baseDisplay(tools: ToolSpec[]): Record<string, CurveDisplay> {
  const d: Record<string, CurveDisplay> = {
    "m:rt": { track: "model", color: "#3b6cf0", width: 2.25, ...RES },
    "m:rxo": { track: "model", color: "#f05a5a", width: 1.75, ...RES },
  };
  for (const t of tools) {
    d[`s:${t.id}`] = { track: t.kind === "laterolog" ? "shallow" : "ind", color: t.color, width: 1.5, ...RES };
  }
  return d;
}

const BASE_TRACKS: TrackDef[] = [
  { id: "model", title: TRACK_TITLES.model },
  { id: "ind", title: "Induction" },
  { id: "shallow", title: "Laterolog" },
];

const FIELD_TRACK_ORDER = ["corr", "model", "ind", "shallow", "por", "sonic", "spectral"] as const;

let trackSeq = 1;

export const useStore = create<State>((set, get) => ({
  model: defaultModel(),
  tools: DEFAULT_TOOLS,
  skinEffect: true,
  view: { top: 1000, bottom: 1115 },
  field: null,
  display: baseDisplay(DEFAULT_TOOLS),
  tracks: BASE_TRACKS,
  auto: { rtCurve: null, rxoCurve: null, minThickness: DEFAULT_AUTO.minThickness, minContrast: DEFAULT_AUTO.minContrast },
  sim: null,
  status: "Starting…",
  selectedBed: null,
  sidebarOpen: true,
  past: [],
  future: [],

  checkpoint: () => set((s) => ({ past: [...s.past.slice(-HISTORY + 1), clone(s.model)], future: [] })),
  undo: () =>
    set((s) => {
      if (!s.past.length) return s;
      const prev = s.past[s.past.length - 1];
      return { model: prev, past: s.past.slice(0, -1), future: [clone(s.model), ...s.future], selectedBed: null };
    }),
  redo: () =>
    set((s) => {
      if (!s.future.length) return s;
      const [next, ...rest] = s.future;
      return { model: next, future: rest, past: [...s.past, clone(s.model)], selectedBed: null };
    }),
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
  setView: (v) => set({ view: v }),
  setSim: (sim) => set({ sim }),
  setStatus: (status) => set({ status }),
  selectBed: (i) => set({ selectedBed: i }),

  loadField: (name, las) => {
    const depthCurve = las.curves[0];
    if (!depthCurve) return;
    const toFt = /^M$|^METER|^METRE/i.test(depthCurve.unit.trim()) ? 3.28084 : 1;
    const depths = depthCurve.data.map((d) => d * toFt);
    const curves: FieldCurve[] = [];
    const display: Record<string, CurveDisplay> = baseDisplay(get().tools);
    const used = new Set<string>(["model", "ind", "shallow"]);
    for (const c of las.curves.slice(1)) {
      // Skip all-null curves.
      if (!c.data.some((v) => Number.isFinite(v))) continue;
      const st = styleFor(c.mnemonic, c.unit, c.description, c.data);
      curves.push({ mnemonic: c.mnemonic, unit: c.unit, description: c.description, family: st.family, depths, values: c.data });
      display[`f:${c.mnemonic}`] = { track: st.track, color: st.color, min: st.min, max: st.max, log: st.log, width: 1.5 };
      if (st.track) used.add(st.track);
    }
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
      title: id === "shallow" ? "Shallow · Laterolog" : id === "ind" ? "Deep · Induction" : TRACK_TITLES[id],
    }));

    let top = Infinity;
    let bottom = -Infinity;
    for (const d of depths) {
      if (Number.isFinite(d)) {
        top = Math.min(top, d);
        bottom = Math.max(bottom, d);
      }
    }
    const pick = (fams: Family[]) => {
      for (const f of fams) {
        const c = curves.find((x) => x.family === f);
        if (c) return c.mnemonic;
      }
      return null;
    };
    const auto: AutoSettings = {
      ...get().auto,
      rtCurve: pick(["resDeep", "resMedium"]),
      rxoCurve: pick(["resShallow", "resMedium"]),
    };
    set({
      field: { name, curves, top, bottom },
      display,
      tracks,
      auto,
      view: Number.isFinite(top) ? { top, bottom: Math.min(bottom, top + 300) } : get().view,
      selectedBed: null,
    });
    if (auto.rtCurve) get().buildModelFromField();
  },

  setDisplay: (key, patch) => set((s) => ({ display: { ...s.display, [key]: { ...s.display[key], ...patch } } })),
  addTrack: (title = "New track") => {
    const id = `t${trackSeq++}`;
    set((s) => ({ tracks: [...s.tracks, { id, title }] }));
    return id;
  },
  renameTrack: (id, title) => set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, title } : t)) })),
  setAuto: (patch) => set((s) => ({ auto: { ...s.auto, ...patch } })),
  buildModelFromField: () => {
    const s = get();
    if (!s.field || !s.auto.rtCurve) return;
    const rt = s.field.curves.find((c) => c.mnemonic === s.auto.rtCurve);
    const rxo = s.field.curves.find((c) => c.mnemonic === s.auto.rxoCurve) ?? null;
    if (!rt) return;
    try {
      const m = buildModelFromLogs(rt.depths, rt.values, rxo?.values ?? null, s.model.borehole, {
        minThickness: s.auto.minThickness,
        minContrast: s.auto.minContrast,
      });
      s.checkpoint();
      set({
        model: m,
        selectedBed: null,
        status: `Built ${m.beds.length} beds from ${rt.mnemonic}${rxo ? ` / ${rxo.mnemonic}` : ""}`,
      });
    } catch (e) {
      set({ status: String(e instanceof Error ? e.message : e) });
    }
  },
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}));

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
