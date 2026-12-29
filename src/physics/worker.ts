/// <reference lib="webworker" />
import { simulateAll } from "./live";
import { designWeights } from "./arrayInduction";
import { simulateNuclear, type NucCurve } from "./nuclear";
import type { EarthModel, ToolSpec } from "../model/types";

export interface SimRequest {
  id: number;
  model: EarthModel;
  tools: ToolSpec[];
  top: number;
  bottom: number;
  step: number;
  skinEffect: boolean;
  nuc: NucCurve[];
}

export type WorkerMessage =
  | { type: "ready"; ms: number }
  | { type: "result"; id: number; depths: Float64Array; curves: Record<string, Float64Array>; ms: number }
  | { type: "error"; id: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

// Design the focusing filters up front so the first edit is instant.
const t0 = performance.now();
for (const doi of [10, 20, 30, 60, 90]) designWeights(doi);
ctx.postMessage({ type: "ready", ms: performance.now() - t0 } satisfies WorkerMessage);

ctx.onmessage = (ev: MessageEvent<SimRequest>) => {
  const r = ev.data;
  try {
    const t = performance.now();
    const n = Math.max(2, Math.floor((r.bottom - r.top) / r.step) + 1);
    const depths = new Float64Array(n);
    for (let i = 0; i < n; i++) depths[i] = r.top + i * r.step;
    const sims = simulateAll(r.model, r.tools, depths, { skinEffect: r.skinEffect });
    const curves: Record<string, Float64Array> = {};
    const transfer: ArrayBuffer[] = [depths.buffer];
    for (const c of sims) {
      curves[c.toolId] = c.values;
      transfer.push(c.values.buffer as ArrayBuffer);
    }
    if (r.nuc.length && r.model.beds.some((b) => b.comp)) {
      for (const [k, v] of Object.entries(simulateNuclear(r.model, r.nuc, depths))) {
        curves[`n:${k}`] = v!;
        transfer.push(v!.buffer as ArrayBuffer);
      }
    }
    const msg: WorkerMessage = { type: "result", id: r.id, depths, curves, ms: performance.now() - t };
    ctx.postMessage(msg, transfer);
  } catch (e) {
    ctx.postMessage({ type: "error", id: r.id, message: String(e) } satisfies WorkerMessage);
  }
};
