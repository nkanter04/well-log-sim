// What belongs to the window layout rather than to the work. Kept between visits.
import { create } from "zustand";
import { useStore, type ModuleId, type View } from "../model/store";

export type TrackTool = "pan" | "select" | "add" | "move" | "remove" | "zoom" | "ioo";
export type TreePick = { kind: "well" } | { kind: "curve"; name: string } | { kind: "model" } | { kind: "zones" };
export interface Geom { x: number; y: number; w: number; h: number; dock?: boolean; max?: boolean; min?: boolean }

interface Kept {
  side: boolean; quick: boolean; sideW: number; quickH: number;
  /** Bed boundaries on every track, not only on the model. */
  bounds: boolean;
  values: boolean; numbers: boolean; metric: boolean; onlyIoo: boolean;
  geom: Partial<Record<ModuleId, Geom>>;
}
interface Ui extends Kept {
  tool: TrackTool;
  pick: TreePick;
  iooOpen: boolean;
  /** Track whose settings are open. */
  track: string | null;
  /** The starting model was chosen on purpose, so the start page stays away. */
  started: boolean;
  set: (p: Partial<Ui>) => void;
  setGeom: (id: ModuleId, p: Partial<Geom>) => void;
}
const KEY = "wls-layout";
const base: Kept = { side: true, quick: true, sideW: 232, quickH: 250, bounds: false, values: true, numbers: true, metric: false, onlyIoo: true, geom: {} };
function kept(): Kept {
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return base; }
}
export const useUi = create<Ui>((set) => ({
  ...kept(), tool: "pan", pick: { kind: "well" }, iooOpen: false, track: null, started: false,
  set: (p) => set(p),
  setGeom: (id, p) => set((s) => ({ geom: { ...s.geom, [id]: { ...s.geom[id]!, ...p } } })),
}));
let timer: ReturnType<typeof setTimeout> | undefined;
useUi.subscribe((s) => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries((Object.keys(base) as Array<keyof Kept>).map((k) => [k, s[k]])))); } catch { /* the layout is then not remembered */ }
  }, 300);
});

/** Feet in one unit of the depth track. */
export const depthUnit = (metric: boolean) => (metric ? { k: 0.3048, name: "m" } : { k: 1, name: "ft" });

// ---- Back and forward through the depths looked at ----
const trail: { back: View[]; ahead: View[]; at: View | null; busy: boolean } = { back: [], ahead: [], at: null, busy: false };
export const useTrail = create<{ back: number; ahead: number }>(() => ({ back: 0, ahead: 0 }));
const count = () => useTrail.setState({ back: trail.back.length, ahead: trail.ahead.length });
let settle: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s, p) => {
  if (s.activeWell !== p.activeWell) {
    Object.assign(trail, { back: [], ahead: [], at: s.view });
    return count();
  }
  if (s.view === p.view || trail.busy) return;
  trail.at ??= p.view;
  clearTimeout(settle);
  settle = setTimeout(() => {
    const now = useStore.getState().view;
    if (trail.at && (trail.at.top !== now.top || trail.at.bottom !== now.bottom)) { trail.back = [...trail.back.slice(-49), trail.at]; trail.ahead = []; }
    trail.at = now;
    count();
  }, 400);
});
export function travelView(from: "back" | "ahead") {
  const v = trail[from].pop();
  if (!v) return;
  const now = useStore.getState().view;
  trail[from === "back" ? "ahead" : "back"].push(now);
  trail.busy = true;
  useStore.getState().setView(v);
  trail.busy = false;
  trail.at = v;
  count();
}
