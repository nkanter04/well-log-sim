// Small pieces shared by the added panels.
import { useStore, type CurveDisplay } from "../../model/store";
import { medianNear, workspace } from "../../model/additions";
import { PickField } from "../kit";

export function IntervalField(p: { value: string; onChange: (v: string) => void; label?: string }) {
  const zones = useStore((s) => s.zones);
  return <PickField label={p.label ?? "Interval"} value={p.value} empty="whole log" options={[{ id: "ioo", name: "Interval of operation" }, { id: "view", name: "Visible interval" }, ...zones]} onChange={p.onChange} />;
}
/** Asks for a click on the logs and hands back the depth. */
export const askDepth = (label: string, done: (d: number) => void) => useStore.getState().patch({ pick: { label, done } });
/** Reads a middle value of an input log around the clicked depth. */
export const readAt = (role: "sp" | "rt" | "dt" | "rhob" | "nphi", d: number) => { const w = workspace(useStore.getState()); return w ? medianNear(w.g, w.inp[role], d) : NaN; };
export const style = (track: string | null, color: string, min: number, max: number, log = false): Partial<CurveDisplay> => ({ track, color, min, max, log, width: 1.5 });
/** Runs a calculation and shows what went wrong in the status line. */
export function attempt(f: () => void) {
  try { f(); } catch (e) { useStore.getState().setStatus(e instanceof Error ? e.message : String(e), "problem"); }
}
export const COLORS = ["#257de0", "#f47230", "#00b894", "#6a4ce2", "#ec4647", "#f2a600"];
