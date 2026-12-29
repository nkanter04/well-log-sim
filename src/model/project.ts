// Project files and automatic saving in the browser.
import { useStore, wellFromLas, WELL_KEYS, freshWell, type WellData } from "./store";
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

export function serialize(): string {
  const s = useStore.getState();
  const file: ProjectFile = {
    app: "well-log-sim", version: 1, saved: new Date().toISOString(), active: s.activeWell, wells: s.allWells(), nuc: s.nuc,
    toolsOn: s.tools.filter((t) => t.enabled).map((t) => t.id), skinEffect: s.skinEffect, scripts: s.scripts.map(({ name, code }) => ({ name, code })),
  };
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

export async function startAutosave(): Promise<void> {
  try {
    const t = await tx<string | undefined>("readonly", (s) => s.get("last"));
    if (t) {
      restore(deserialize(t));
      useStore.getState().setStatus("Restored your last session from this browser");
    }
  } catch (e) {
    useStore.getState().setStatus(`Could not restore the last session: ${e instanceof Error ? e.message : e}`);
  }
  let timer = 0;
  let warned = false;
  const keys = [...WELL_KEYS, "wells", "activeWell", "nuc", "tools", "scripts"] as const;
  useStore.subscribe((s, p) => {
    if (keys.every((k) => s[k] === p[k])) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      tx("readwrite", (o) => o.put(serialize(), "last")).catch(() => {
        if (!warned) useStore.getState().setStatus("Automatic saving is off: this browser refused storage. Save the project to a file.");
        warned = true;
      });
    }, 1500);
  });
}
export async function clearSaved() {
  await tx("readwrite", (s) => s.delete("last")).catch(() => {});
  const w = freshWell();
  useStore.setState({ wells: [], activeWell: "w0", ...w, scripts: [], past: [], future: [], selectedBed: null, brush: [], status: "Started a new project" });
}
export { wellFromLas };
