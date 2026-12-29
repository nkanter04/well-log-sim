// Runs a user's script in its own short-lived worker, with copies of the curves and no network.
import type { CurveInput } from "../model/store";

export interface ScriptResult { ok: boolean; log: string[]; ms: number }
export interface ScriptInput { depth: Float64Array; curves: Record<string, Float64Array>; params: Record<string, unknown>; zones: Array<{ name: string; top: number; base: number }> }
interface Out { ok: boolean; log: string[]; curves: Array<Pick<CurveInput, "mnemonic" | "unit" | "description" | "values">> }

/** Source of the worker. Kept as one function so that it can be tested outside a browser. */
export function execute(code: string, inp: ScriptInput): Out {
  const log: string[] = [];
  const curves: Out["curves"] = [];
  const n = inp.depth.length;
  const show = (v: unknown) => (typeof v === "number" ? String(+v.toPrecision(6)) : typeof v === "string" ? v : ArrayBuffer.isView(v) ? `[${n} values]` : JSON.stringify(v));
  const good = (a: ArrayLike<number>) => Array.from(a).filter(Number.isFinite);
  const api = {
    depth: inp.depth,
    names: Object.keys(inp.curves),
    zones: inp.zones,
    params: inp.params,
    curve: (name: string) => {
      const c = inp.curves[String(name).toUpperCase()];
      if (!c) throw new Error(`No curve named ${name}`);
      return c.slice();
    },
    map: (f: (i: number, depth: number) => number) => Float64Array.from({ length: n }, (_, i) => f(i, inp.depth[i])),
    add: (name: string, values: ArrayLike<number>, unit = "", description = "From script") => {
      const m = String(name).trim().toUpperCase().replace(/[^\w]+/g, "_").slice(0, 24);
      if (!m) throw new Error("add() needs a curve name");
      if (values?.length !== n) throw new Error(`${m} has ${values?.length ?? 0} values, but the depth grid has ${n}`);
      curves.push({ mnemonic: m, unit: String(unit), description: String(description), values: Float64Array.from(values, Number) });
    },
    print: (...a: unknown[]) => { if (log.length < 500) log.push(a.map(show).join(" ").slice(0, 2000)); },
    mean: (a: ArrayLike<number>) => { const g = good(a); return g.reduce((x, y) => x + y, 0) / g.length; },
    percentile: (a: ArrayLike<number>, p: number) => { const g = good(a).sort((x, y) => x - y); const t = (p / 100) * (g.length - 1), i = Math.floor(t); return g[i] + (t - i) * ((g[i + 1] ?? g[i]) - g[i]); },
  };
  try {
    new Function(...Object.keys(api), `"use strict";\n${code}`)(...Object.values(api));
    return { ok: true, log, curves };
  } catch (e) {
    log.push(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    return { ok: false, log, curves: [] };
  }
}

export function runScript(code: string, inp: ScriptInput, limitMs = 20000): Promise<Out & { ms: number }> {
  // Runs from its own source text, so nothing from this app is reachable. Network calls are switched off.
  const src = `for (const k of ["fetch","XMLHttpRequest","WebSocket","EventSource","importScripts","indexedDB","caches","Worker","BroadcastChannel","WebTransport"]) { try { Object.defineProperty(self, k, { value: undefined }); } catch {} }
const execute = ${execute.toString()};
self.onmessage = (e) => { self.postMessage(execute(e.data.code, e.data.inp)); };`;
  const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
  const w = new Worker(url);
  const t = performance.now();
  return new Promise((resolve) => {
    const end = (o: Out) => {
      clearTimeout(timer);
      w.terminate();
      URL.revokeObjectURL(url);
      resolve({ ...o, ms: performance.now() - t });
    };
    const timer = setTimeout(() => end({ ok: false, log: [`Stopped after ${limitMs / 1000} s`], curves: [] }), limitMs);
    w.onmessage = (e: MessageEvent<Out>) => end(e.data);
    w.onerror = (e) => end({ ok: false, log: [e.message || "The script could not start"], curves: [] });
    w.postMessage({ code, inp });
  });
}
