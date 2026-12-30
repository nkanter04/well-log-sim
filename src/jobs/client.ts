import { create } from "zustand";
import { useStore } from "../model/store";
import type { JOBS, JobMessage, JobName } from "./worker";

interface Running { id: number; title: string; f: number; note: string }
export const useJob = create<{ job: Running | null; cancel: () => void }>((set) => ({
  job: null,
  cancel: () => {
    worker?.terminate();
    worker = null;
    fail?.(new Error("Stopped"));
    fail = null;
    set({ job: null });
  },
}));
let worker: Worker | null = null;
let fail: ((e: Error) => void) | null = null;
let next = 1;

/** Runs a heavy job in the background. A second job waits for nothing: it is refused while one runs. */
export function runJob<K extends JobName>(title: string, job: K, args: Parameters<(typeof JOBS)[K]>[0]): Promise<ReturnType<(typeof JOBS)[K]>> {
  if (useJob.getState().job) return Promise.reject(new Error("Another calculation is running. Stop it or wait for it to finish."));
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const id = next++;
  useJob.setState({ job: { id, title, f: 0, note: "" } });
  return new Promise((resolve, reject) => {
    fail = reject;
    const end = () => {
      useJob.setState({ job: null });
      fail = null;
    };
    worker!.onmessage = (e: MessageEvent<JobMessage>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === "progress") useJob.setState({ job: { id, title, f: m.f, note: m.note ?? "" } });
      else if (m.type === "done") {
        end();
        resolve(m.value as ReturnType<(typeof JOBS)[K]>);
      } else {
        end();
        reject(new Error(m.message));
      }
    };
    worker!.onerror = (e) => {
      end();
      reject(new Error(e.message));
    };
    worker!.postMessage({ id, job, args });
  });
}
/** Runs a job and reports failures in the status line. */
export async function tryJob<K extends JobName>(title: string, job: K, args: Parameters<(typeof JOBS)[K]>[0]): Promise<ReturnType<(typeof JOBS)[K]> | null> {
  const well = useStore.getState().activeWell;
  try {
    const t = performance.now();
    const v = await runJob(title, job, args);
    const s = useStore.getState();
    if (s.activeWell !== well) {
      s.setStatus(`${title} finished, but you switched wells, so the result was dropped. Run it again.`);
      return null;
    }
    s.setStatus(`${title} finished in ${((performance.now() - t) / 1000).toFixed(1)} s`);
    return v;
  } catch (e) {
    useStore.getState().setStatus(`${title}: ${e instanceof Error ? e.message : e}`, e instanceof Error && e.message === "Stopped" ? undefined : "problem");
    return null;
  }
}
