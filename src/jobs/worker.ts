/// <reference lib="webworker" />
// Heavy calculations, one job at a time. Cancelling ends the worker.
import { couplings, propagation, rhRvUniform, skinCorrected, type Layers } from "../physics/em1d";
import { laterolog2d } from "../physics/laterolog2d";
import { analyzePores, type Image3 } from "../physics/pores";
import { simulateWaveforms, stc } from "../physics/sonicWave";
import { invertLayers, type LayerSetup } from "../inversion/layers";
import { blankJoint, invertPoints, samplePoint, type JointLog, type JointSetup } from "../inversion/joint";
import { monteCarlo, type Cutoffs, type InterpretInput, type InterpretParams, type Uncertainty } from "../petro/logcalc";
import type { EarthModel } from "../model/types";

type Progress = (f: number, note?: string) => void;
type A = Float64Array;

/** The model as TI layers along the bedding normal (m). */
export function toLayers(m: EarthModel): { L: Layers; cos: number } {
  const cos = Math.cos(((m.dip ?? 0) * Math.PI) / 180);
  return { cos, L: { z: m.boundaries.map((b) => b * 0.3048 * cos), sh: m.beds.map((b) => 1 / b.rt), sv: m.beds.map((b) => 1 / (b.rv ?? b.rt)) } };
}
/** Beds that can matter for one block of depths, so long models stay fast. */
function cut(L: Layers, a: number, b: number): Layers {
  let i = 0;
  while (i < L.z.length && L.z[i] < a) i++;
  let j = i;
  while (j < L.z.length && L.z[j] <= b) j++;
  return { z: L.z.slice(i, j), sh: L.sh.slice(i, j + 1), sv: L.sv.slice(i, j + 1) };
}
function blocks(m: EarthModel, depths: A, size: number, pad: number, run: (L: Layers, z: number[], from: number) => void, progress: Progress) {
  const { L, cos } = toLayers(m);
  for (let i = 0; i < depths.length; i += size) {
    const z = Array.from(depths.subarray(i, i + size), (d) => d * 0.3048 * cos);
    run(cut(L, z[0] - pad, z[z.length - 1] + pad), z, i);
    progress(Math.min(1, (i + size) / depths.length));
  }
}

export const JOBS = {
  /** Coaxial two-coil induction with full skin effect, shoulder beds and dip. */
  induction(a: { model: EarthModel; depths: A; spacings: number[]; freq: number }, progress: Progress) {
    const out: Record<string, A> = {};
    a.spacings.forEach((s, k) => {
      const v = (out[`IND${s}`] = new Float64Array(a.depths.length));
      const dip = ((a.model.dip ?? 0) * Math.PI) / 180;
      blocks(a.model, a.depths, 40, 25, (L, z, from) => {
        couplings(L, z, s * 0.0254, a.freq, dip).forEach((c, i) => (v[from + i] = 1 / skinCorrected(c.axial, s * 0.0254, a.freq)));
      }, (f) => progress((k + f) / a.spacings.length));
    });
    for (const v of Object.values(out)) for (let i = 0; i < v.length; i++) if (!(v[i] > 0)) v[i] = NaN;
    return out;
  },
  /** Horizontal and vertical resistivity from coaxial and coplanar couplings. */
  triaxial(a: { model: EarthModel; depths: A; spacing: number; freq: number }, progress: Progress) {
    const RH = new Float64Array(a.depths.length), RV = new Float64Array(a.depths.length);
    const m = { ...a.model, dip: 0 };
    blocks(m, a.depths, 20, 25, (L, z, from) => {
      const s = a.spacing * 0.0254;
      couplings(L, z, s, a.freq, 0, true).forEach((c, i) => {
        const sh = skinCorrected(c.axial, s, a.freq);
        RH[from + i] = sh > 0 ? 1 / sh : NaN;
        RV[from + i] = sh > 0 ? 1 / rhRvUniform(sh, c.cross, s, a.freq) : NaN;
      });
    }, progress);
    return { RH_SIM: RH, RV_SIM: RV };
  },
  /** LWD propagation: phase and attenuation resistivity for each spacing. */
  propagation(a: { model: EarthModel; depths: A; spacings: number[]; freq: number }, progress: Progress) {
    const out: Record<string, A> = {};
    const dip = ((a.model.dip ?? 0) * Math.PI) / 180;
    const tag = a.freq >= 1e6 ? "H" : "L";
    a.spacings.forEach((s, k) => {
      const p = (out[`P${s}${tag}`] = new Float64Array(a.depths.length));
      const q = (out[`A${s}${tag}`] = new Float64Array(a.depths.length));
      blocks(a.model, a.depths, 40, 20, (L, z, from) => {
        propagation(L, z, s * 0.0254, 6 * 0.0254, a.freq, dip).forEach((r, i) => {
          p[from + i] = r.rps;
          q[from + i] = r.rad;
        });
      }, (f) => progress((k + f) / a.spacings.length));
    });
    return out;
  },
  laterolog(a: { model: EarthModel; depths: A }, progress: Progress) {
    const r = laterolog2d(a.model, a.depths, progress);
    return { LLD_2D: r.deep, LLS_2D: r.shallow };
  },
  joint(a: { parts: Array<{ setup: JointSetup; from: number; to: number }>; data: Partial<Record<JointLog, A>>; n: number; holdCsh?: A }, progress: Progress) {
    // Each zone runs with its own parameters and is written into one result.
    let out: ReturnType<typeof invertPoints> | null = null;
    a.parts.forEach((q, k) => {
      const cut = Object.fromEntries(Object.entries(a.data).map(([l, v]) => [l, v?.slice(q.from, q.to)]));
      const r = invertPoints(q.setup, cut, q.to - q.from, (f) => progress((k + f) / a.parts.length), a.holdCsh?.slice(q.from, q.to));
      if (!out) out = blankJoint(q.setup.logs, a.n);
      const { fit, ...rest } = r;
      for (const [key, v] of Object.entries(rest)) (out[key as "csh"] as A).set(v as A, q.from);
      for (const [l, v] of Object.entries(fit)) out.fit[l as JointLog]!.set(v, q.from);
    });
    return out!;
  },
  jointSample(a: { setup: JointSetup; data: Partial<Record<JointLog, number>>; steps: number }) {
    return samplePoint(a.setup, a.data, a.steps);
  },
  layers(a: LayerSetup, progress: Progress) {
    return invertLayers(a, progress);
  },
  monteCarlo(a: { input: InterpretInput; params: InterpretParams; unc: Uncertainty; zone: { top: number; base: number }; cut: Cutoffs; runs: number; cosDev: number }, progress: Progress) {
    progress(0.05, `${a.runs} runs`);
    return monteCarlo(a.input, a.params, a.unc, a.zone, a.cut, a.runs, a.cosDev);
  },
  /** Flow, conduction and drainage in a small rock image. */
  pores(a: { image: Image3; voxel: number; film: number; fine?: Image3 }, progress: Progress) {
    return analyzePores(a.image, a.voxel, progress, a.film, a.fine);
  },
  sonic(a: { rock: Parameters<typeof simulateWaveforms>[0]; sMax: number }, progress: Progress) {
    progress(0.05, "Waveforms");
    const wf = simulateWaveforms(a.rock);
    progress(0.8, "Coherence");
    return { wf, stc: stc(wf, 40, a.sMax) };
  },
};
export type JobName = keyof typeof JOBS;
export type JobMessage = { type: "progress"; id: number; f: number; note?: string } | { type: "done"; id: number; value: unknown } | { type: "error"; id: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
if (typeof DedicatedWorkerGlobalScope !== "undefined") {
  ctx.onmessage = (e: MessageEvent<{ id: number; job: JobName; args: never }>) => {
    const { id, job, args } = e.data;
    let last = 0;
    try {
      const value = JOBS[job](args, (f, note) => {
        const t = performance.now();
        if (t - last < 80) return;
        last = t;
        ctx.postMessage({ type: "progress", id, f, note } satisfies JobMessage);
      });
      ctx.postMessage({ type: "done", id, value } satisfies JobMessage);
    } catch (err) {
      ctx.postMessage({ type: "error", id, message: err instanceof Error ? err.message : String(err) } satisfies JobMessage);
    }
  };
}
