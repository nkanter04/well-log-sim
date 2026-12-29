// Main-thread side of the simulation worker. Coalesces requests: while one is
// in flight only the latest pending request is kept, so dragging never queues
// stale work.
import { useStore } from "../model/store";
import type { SimRequest, WorkerMessage } from "./worker";

let worker: Worker | null = null;
let ready = false;
let inFlight = false;
let pending: Omit<SimRequest, "id"> | null = null;
let nextId = 1;

function send() {
  if (!worker || !ready || inFlight || !pending) return;
  const req: SimRequest = { ...pending, id: nextId++ };
  pending = null;
  inFlight = true;
  worker.postMessage(req);
}

export function startSimWorker() {
  if (worker) return;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (ev: MessageEvent<WorkerMessage>) => {
    const m = ev.data;
    const st = useStore.getState();
    if (m.type === "ready") {
      ready = true;
      st.setStatus(`Filters ready (${m.ms.toFixed(0)} ms)`);
      send();
    } else if (m.type === "result") {
      inFlight = false;
      st.setSim({ depths: m.depths, curves: m.curves, ms: m.ms });
      send();
    } else {
      inFlight = false;
      st.setStatus(`Simulation error: ${m.message}`);
      send();
    }
  };
  worker.onerror = (e) => useStore.getState().setStatus(`Worker error: ${e.message}`);

  // Re-simulate whenever the model, tools or view change.
  const request = () => {
    const s = useStore.getState();
    const span = s.view.bottom - s.view.top;
    const pad = span * 0.25;
    const top = s.view.top - pad;
    const bottom = s.view.bottom + pad;
    const step = Math.max(0.05, Math.min(0.5, (bottom - top) / 2000));
    pending = { model: s.model, tools: s.tools, top, bottom, step, skinEffect: s.skinEffect, nuc: s.nuc };
    send();
  };
  useStore.subscribe((s, prev) => {
    if (s.model !== prev.model || s.tools !== prev.tools || s.skinEffect !== prev.skinEffect || s.nuc !== prev.nuc) request();
    else if (s.view !== prev.view) {
      // Only recompute on pan/zoom if the view left the padded simulated range or resolution changed a lot.
      const sim = s.sim;
      if (!sim) return request();
      const d = sim.depths;
      const span = s.view.bottom - s.view.top;
      const step = d.length > 1 ? d[1] - d[0] : 1;
      if (s.view.top < d[0] || s.view.bottom > d[d.length - 1] || step > span / 400 || step < span / 8000) request();
    }
  });
  request();
}
