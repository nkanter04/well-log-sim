// Project files and automatic saving in the browser.
import { create } from "zustand";
import { uid, useStore, WELL_KEYS, freshWell, type WellData } from "./store";
import { download } from "./download";
import { DEFAULT_TOOLS } from "./types";

const TAG = "__f64";
function b64(a: Uint8Array): string {
  let s = "";
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}
function un64(s: string): ArrayBuffer {
  const b = atob(s);
  const a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a.buffer;
}

interface ProjectFile { app: "well-log-sim"; version: 1; saved: string; active: string; wells: Array<{ id: string; data: WellData }>; nuc: string[]; toolsOn: string[]; skinEffect: boolean; scripts: Array<{ name: string; code: string }> }

function current(): ProjectFile {
  const s = useStore.getState();
  return {
    app: "well-log-sim", version: 1, saved: new Date().toISOString(), active: s.activeWell, wells: s.allWells(), nuc: s.nuc,
    toolsOn: s.tools.filter((t) => t.enabled).map((t) => t.id), skinEffect: s.skinEffect, scripts: s.scripts.map(({ name, code }) => ({ name, code })),
  };
}
export function serialize(): string {
  const file = current();
  // Curves that share a depth array keep sharing it, which also keeps files small.
  const seen = new Map<object, number>();
  return JSON.stringify(file, (_k, v) => {
    if (v instanceof Float64Array || v instanceof Float32Array) {
      const id = seen.get(v);
      if (id !== undefined) return { [TAG]: "", ref: id };
      seen.set(v, seen.size);
      return { [TAG]: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)), id: seen.size - 1, ...(v instanceof Float32Array ? { f32: 1 } : {}) };
    }
    return typeof v === "number" && !Number.isFinite(v) ? { __num: String(v) } : v;
  });
}

export function deserialize(text: string): ProjectFile {
  const arrays = new Map<number, Float64Array | Float32Array>();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o[TAG] === "string") {
        if (typeof o.ref === "number") {
          const a = arrays.get(o.ref);
          if (!a) throw new Error("The file is damaged.");
          return a;
        }
        const buf = un64(o[TAG] as string);
        const a = o.f32 ? new Float32Array(buf) : new Float64Array(buf);
        arrays.set(o.id as number, a);
        return a;
      }
      if (typeof o.__num === "string") return Number(o.__num);
      return Object.fromEntries(Object.entries(o).filter(([k]) => k !== "__proto__").map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const raw = JSON.parse(text);
  if (raw?.app !== "well-log-sim" || !Array.isArray(raw.wells) || !raw.wells.length) throw new Error("This is not a Well Log Sim project file.");
  if (raw.version > 1) throw new Error("This project was saved by a newer version of the app.");
  return walk(raw) as ProjectFile;
}

export function restore(p: ProjectFile) {
  const wells = p.wells.map((w) => {
    const base = freshWell();
    const data = Object.fromEntries(WELL_KEYS.map((k) => [k, w.data[k] ?? base[k]])) as unknown as WellData;
    if (!data.model?.beds?.length || data.model.boundaries.length !== data.model.beds.length - 1) throw new Error(`Well "${data.name}" has a damaged model.`);
    return { id: String(w.id), data };
  });
  const a = wells.find((w) => w.id === p.active) ?? wells[0];
  useStore.setState({
    wells, activeWell: a.id, ...a.data, nuc: (p.nuc ?? []) as never, tools: DEFAULT_TOOLS.map((t) => ({ ...t, enabled: p.toolsOn?.includes(t.id) ?? t.enabled })),
    skinEffect: p.skinEffect ?? true, scripts: (p.scripts ?? []).map((s) => ({ name: String(s.name), code: String(s.code) })), past: [], future: [], selectedBed: null, brush: [], pick: null,
  });
}

// ---- Browser storage ----
const db = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("well-log-sim", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("p");
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const tx = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
  const d = await db();
  return new Promise<T>((ok, no) => {
    const r = f(d.transaction("p", mode).objectStore("p"));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }).finally(() => d.close());
};

// Every project is kept under its own key, so starting a new one never loses the last.
export interface Saved { id: string; name: string; when: number }
const KEEP = 10;
interface SavedState { id: string; list: Saved[]; /** Time of the last copy in this browser; null before the first. */ at: number | null; off: boolean; file: string | null }
export const useSaved = create<SavedState>(() => ({ id: uid("p"), list: [], at: null, off: false, file: null }));
export const when = (t: number) => {
  const d = new Date(t), same = d.toDateString() === new Date().toDateString();
  return same ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const title = (f: ProjectFile) => {
  const w = f.wells.filter((x) => x.data.field), n = (w.length ? w : f.wells).map((x) => x.data.name);
  return n.length > 1 ? `${n[0]} and ${n.length - 1} more` : n[0] ?? "Project";
};
const worthKeeping = () => { const s = useStore.getState(); return s.past.length > 0 || s.allWells().some((w) => w.data.field); };

let timer = 0;
let dirty = false;
let writing: Promise<void> = Promise.resolve();
/** Writes the open project to browser storage now. Arrays are stored as they are, without conversion to text. */
export function flush(): Promise<void> {
  clearTimeout(timer);
  if (!dirty || !worthKeeping()) return writing;
  dirty = false;
  const file = current(), { id } = useSaved.getState();
  writing = writing.then(async () => {
    try {
      await tx("readwrite", (o) => o.put(file, `p:${id}`));
      const all = [{ id, name: title(file), when: Date.now() }, ...((await tx<Saved[] | undefined>("readonly", (o) => o.get("list"))) ?? []).filter((x) => x.id !== id)];
      for (const x of all.slice(KEEP)) await tx("readwrite", (o) => o.delete(`p:${x.id}`));
      const list = all.slice(0, KEEP);
      await tx("readwrite", (o) => o.put(list, "list"));
      useSaved.setState({ list, off: false, ...(useSaved.getState().id === id ? { at: Date.now() } : {}) });
    } catch {
      if (!useSaved.getState().off) useStore.getState().setStatus("Automatic saving is off: this browser refused storage or is out of space. Save the project to a file.");
      useSaved.setState({ off: true });
    }
  });
  return writing;
}

export async function openSaved(id: string) {
  await flush();
  const s = useStore.getState();
  try {
    const f = await tx<ProjectFile | undefined>("readonly", (o) => o.get(`p:${id}`));
    if (!f) throw new Error("it is no longer in this browser");
    handle = null;
    useSaved.setState({ id, at: useSaved.getState().list.find((x) => x.id === id)?.when ?? null, file: null });
    restore(f);
    dirty = false;
    s.setStatus(`Opened ${title(f)}`);
  } catch (e) {
    s.setStatus(`Could not open it: ${e instanceof Error ? e.message : e}`);
  }
}
export async function forgetSaved(id: string) {
  const list = useSaved.getState().list.filter((x) => x.id !== id);
  await tx("readwrite", (o) => o.delete(`p:${id}`)).catch(() => {});
  await tx("readwrite", (o) => o.put(list, "list")).catch(() => {});
  useSaved.setState({ list });
}

export async function startAutosave(): Promise<void> {
  try {
    const list = (await tx<Saved[] | undefined>("readonly", (s) => s.get("list"))) ?? [];
    useSaved.setState({ list });
    // One text copy was kept by earlier versions of the app.
    const old = await tx<string | undefined>("readonly", (s) => s.get("last"));
    if (list.length) await openSaved(list[0].id);
    else if (old) {
      restore(deserialize(old));
      dirty = true;
      await flush();
    }
    // The old copy goes only once the new one is safely stored.
    if (old && useSaved.getState().list.length && !useSaved.getState().off) await tx("readwrite", (s) => s.delete("last"));
    if (list.length || old) useStore.getState().setStatus("Restored your last session from this browser");
  } catch (e) {
    useStore.getState().setStatus(`Could not restore the last session: ${e instanceof Error ? e.message : e}`);
  }
  const keys = [...WELL_KEYS, "wells", "activeWell", "nuc", "tools", "scripts"] as const;
  useStore.subscribe((s, p) => {
    if (keys.every((k) => s[k] === p[k])) return;
    dirty = true;
    clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), 1500);
  });
  // Closing or leaving the tab must not lose the last changes.
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && void flush());
  window.addEventListener("pagehide", () => void flush());
}

/** Starts an empty project. The open one stays under recent work. */
export async function newProject() {
  await flush();
  blank();
  useStore.getState().setStatus(useSaved.getState().list.length ? "Started a new project. The last one is on the start page." : "Started a new project");
}
function blank() {
  handle = null;
  useSaved.setState({ id: uid("p"), at: null, file: null });
  useStore.setState({ wells: [], activeWell: "w0", ...freshWell(), scripts: [], past: [], future: [], selectedBed: null, brush: [], module: "data", windows: [] });
  dirty = false;
}
/** Opens a project file as a project of its own. */
export async function openProjectText(text: string) {
  const f = deserialize(text);
  await flush();
  handle = null;
  useSaved.setState({ id: uid("p"), at: null, file: null });
  restore(f);
}

// ---- Project files on disk ----
interface FileHandle { name: string; createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }> }
type Picker = (o: object) => Promise<FileHandle>;
let handle: FileHandle | null = null;
/** Saves to the same file each time where the browser allows it, otherwise as a download. */
export async function saveProject(as = false): Promise<void> {
  const s = useStore.getState();
  const name = `${s.name.replace(/[^\w.-]+/g, "_") || "project"}.wls`;
  const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  try {
    if (!picker) {
      download(name, serialize(), "application/json");
      return s.setStatus(`Saved ${name} to your downloads, with every well, model and setting`);
    }
    if (as || !handle) handle = await picker({ suggestedName: name, types: [{ description: "Well Log Sim project", accept: { "application/json": [".wls"] } }] });
    const w = await handle.createWritable();
    await w.write(serialize());
    await w.close();
    useSaved.setState({ file: handle.name });
    s.setStatus(`Saved ${handle.name}`);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return;
    handle = null;
    s.setStatus(`Could not save the file: ${e instanceof Error ? e.message : e}`);
  }
}
