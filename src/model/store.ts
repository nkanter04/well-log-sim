import { create } from "zustand";
import { DEFAULT_TOOLS, defaultModel, newBedId, type Bed, type Borehole, type EarthModel, type ToolSpec } from "./types";
import type { LasFile } from "../las/las";

export interface SimResult {
  depths: Float64Array;
  curves: Record<string, Float64Array>;
  ms: number;
}

export interface FieldCurve {
  mnemonic: string;
  unit: string;
  depths: Float64Array;
  values: Float64Array;
  show: boolean;
  color: string;
}

interface View {
  top: number;
  bottom: number;
}

interface State {
  model: EarthModel;
  tools: ToolSpec[];
  skinEffect: boolean;
  view: View;
  field: { name: string; curves: FieldCurve[] } | null;
  sim: SimResult | null;
  status: string;
  selectedBed: number | null;
  past: EarthModel[];
  future: EarthModel[];

  /** Snapshot the model onto the undo stack (call once before a drag / edit). */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  setModel: (m: EarthModel, record?: boolean) => void;
  updateBed: (i: number, patch: Partial<Bed>, record?: boolean) => void;
  moveBoundary: (i: number, depth: number) => void;
  splitBed: (depth: number) => void;
  removeBed: (i: number) => void;
  setBorehole: (patch: Partial<Borehole>) => void;
  toggleTool: (id: string) => void;
  setSkinEffect: (v: boolean) => void;
  setView: (v: View) => void;
  setSim: (s: SimResult) => void;
  setStatus: (s: string) => void;
  selectBed: (i: number | null) => void;
  loadField: (name: string, las: LasFile) => void;
  toggleField: (mnemonic: string) => void;
}

const FIELD_COLORS = ["#6b7280", "#111827", "#9ca3af", "#4b5563", "#a16207", "#0f766e"];
const MIN_THICK = 0.25;
const HISTORY = 200;

const clone = (m: EarthModel): EarthModel => structuredClone(m);

function isResistivityUnit(unit: string, mnem: string): boolean {
  const u = unit.toUpperCase().replace(/[^A-Z]/g, "");
  if (u.includes("OHM")) return true;
  return /^(RT|RXO|ILD|ILM|LLD|LLS|MSFL|AT|AF|AO|M2R|RD|RS|RM|SFL)/i.test(mnem);
}

export const useStore = create<State>((set, get) => ({
  model: defaultModel(),
  tools: DEFAULT_TOOLS,
  skinEffect: true,
  view: { top: 1000, bottom: 1115 },
  field: null,
  sim: null,
  status: "Designing focusing filters…",
  selectedBed: null,
  past: [],
  future: [],

  checkpoint: () =>
    set((s) => ({ past: [...s.past.slice(-HISTORY + 1), clone(s.model)], future: [] })),
  undo: () =>
    set((s) => {
      if (!s.past.length) return s;
      const prev = s.past[s.past.length - 1];
      return { model: prev, past: s.past.slice(0, -1), future: [clone(s.model), ...s.future] };
    }),
  redo: () =>
    set((s) => {
      if (!s.future.length) return s;
      const [next, ...rest] = s.future;
      return { model: next, future: rest, past: [...s.past, clone(s.model)] };
    }),
  setModel: (m, record = true) => {
    if (record) get().checkpoint();
    set({ model: m });
  },
  updateBed: (i, patch, record = true) => {
    if (record) get().checkpoint();
    set((s) => {
      const beds = s.model.beds.slice();
      const b = { ...beds[i], ...patch };
      // Keep values physical.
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
    // Remove the boundary above the bed (or below, for the top bed); the neighbour expands.
    boundaries.splice(i === 0 ? 0 : i - 1, 1);
    set({ model: { ...m, beds, boundaries }, selectedBed: null });
  },
  setBorehole: (patch) => {
    get().checkpoint();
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
    const toFt = /^M/i.test(depthCurve.unit) && !/^MS/i.test(depthCurve.unit) ? 3.28084 : 1;
    const depths = depthCurve.data.map((d) => d * toFt);
    let colorIdx = 0;
    const curves: FieldCurve[] = las.curves.slice(1).map((c) => {
      const res = isResistivityUnit(c.unit, c.mnemonic);
      return {
        mnemonic: c.mnemonic,
        unit: c.unit,
        depths,
        values: c.data,
        show: res && colorIdx < 4,
        color: FIELD_COLORS[res ? colorIdx++ % FIELD_COLORS.length : 0],
      };
    });
    let top = Infinity;
    let bot = -Infinity;
    for (const d of depths) {
      if (Number.isFinite(d)) {
        top = Math.min(top, d);
        bot = Math.max(bot, d);
      }
    }
    set({ field: { name, curves }, view: Number.isFinite(top) ? { top, bottom: bot } : get().view });
  },
  toggleField: (mn) =>
    set((s) =>
      s.field
        ? { field: { ...s.field, curves: s.field.curves.map((c) => (c.mnemonic === mn ? { ...c, show: !c.show } : c)) } }
        : s,
    ),
}));
