// Saved track layouts, kept in this browser and usable on any well.
import { create } from "zustand";
import { useStore, type CurveDisplay, type TrackDef } from "../model/store";
import type { InputRole } from "../model/well";

export interface Template { name: string; tracks: TrackDef[]; display: Record<string, CurveDisplay>; roles: Partial<Record<InputRole, CurveDisplay>> }
const KEY = "wls-templates";
const load = (): Template[] => { try { const t = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(t) ? t : []; } catch { return []; } };
/** last: the template applied most recently, until another view is chosen. */
export const useTemplates = create<{ list: Template[]; last: string }>(() => ({ list: load(), last: "" }));
function keep(list: Template[], last: string) {
  useTemplates.setState({ list, last });
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { useStore.getState().setStatus("Could not keep the template: this browser refused storage"); }
}
export function saveTemplate(name: string) {
  const s = useStore.getState();
  const roles = Object.fromEntries(Object.entries(s.interp.roles).flatMap(([r, m]) => (m && s.display[`f:${m}`] ? [[r, s.display[`f:${m}`]]] : [])));
  keep([...useTemplates.getState().list.filter((t) => t.name !== name), { name, tracks: s.tracks, display: s.display, roles }], name);
  s.patch({ trackView: "all" });
  s.setStatus(`Saved the track layout as ${name}`);
}
export const removeTemplate = (name: string) => keep(useTemplates.getState().list.filter((t) => t.name !== name), "");
/** Puts curves on the tracks of the template by name, or by what they are used for when the names differ. */
export function layoutFrom(t: Template, display: Record<string, CurveDisplay>, roles: Partial<Record<InputRole, string>>): Record<string, CurveDisplay> {
  const out: Record<string, CurveDisplay> = {};
  const role = new Map(Object.entries(roles).map(([r, m]) => [`f:${m}`, r as InputRole]));
  for (const [k, d] of Object.entries(display)) {
    const r = role.get(k), from = t.display[k] ?? (r && t.roles[r]);
    out[k] = from ? { ...from } : { ...d, track: null };
  }
  return out;
}
export function applyTemplate(name: string) {
  const t = useTemplates.getState().list.find((x) => x.name === name);
  if (!t) return;
  const s = useStore.getState();
  s.checkpoint();
  s.patch({ tracks: t.tracks, display: layoutFrom(t, s.display, s.interp.roles), trackView: "all" });
  useTemplates.setState({ last: name });
  s.setStatus(`Applied the template ${name}`);
}
