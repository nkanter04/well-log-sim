import { useEffect, useRef } from "react";
import { useStore } from "../model/store";
import { parseLas, writeLas, type LasCurve } from "../las/las";
import { Tracks } from "./Tracks";
import { SidePanel } from "./SidePanel";
import { FpsMeter } from "./FpsMeter";

export function App() {
  const status = useStore((s) => s.status);
  const sim = useStore((s) => s.sim);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (tgt.tagName === "INPUT" && (tgt as HTMLInputElement).type !== "range" && (tgt as HTMLInputElement).type !== "checkbox") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        useStore.getState().undo();
      } else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        e.preventDefault();
        useStore.getState().redo();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const i = useStore.getState().selectedBed;
        if (i != null) useStore.getState().removeBed(i);
      } else if (e.key === "Escape") {
        useStore.getState().selectBed(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openLas = async (f: File) => {
    const text = await f.text();
    try {
      const las = parseLas(text);
      if (las.curves.length < 2) throw new Error("no curves found");
      useStore.getState().loadField(f.name, las);
      useStore.getState().setStatus(`Loaded ${f.name}: ${las.curves.length - 1} curves, ${las.curves[0].data.length} samples`);
    } catch (e) {
      useStore.getState().setStatus(`Could not read ${f.name}: ${String(e)}`);
    }
  };

  const exportLas = () => {
    const s = useStore.getState();
    if (!s.sim) return;
    const { depths, curves } = s.sim;
    const out: LasCurve[] = [{ mnemonic: "DEPT", unit: "F", description: "Depth", data: depths }];
    // Model curves sampled on the same grid.
    const rt = new Float64Array(depths.length);
    const rxo = new Float64Array(depths.length);
    for (let i = 0; i < depths.length; i++) {
      let j = 0;
      while (j < s.model.boundaries.length && s.model.boundaries[j] <= depths[i]) j++;
      rt[i] = s.model.beds[j].rt;
      rxo[i] = s.model.beds[j].ri > s.model.borehole.diameter / 2 ? s.model.beds[j].rxo : s.model.beds[j].rt;
    }
    out.push({ mnemonic: "RT_MOD", unit: "OHMM", description: "Model Rt", data: rt });
    out.push({ mnemonic: "RXO_MOD", unit: "OHMM", description: "Model Rxo", data: rxo });
    for (const t of s.tools) {
      const c = curves[t.id];
      if (c) out.push({ mnemonic: t.id.toUpperCase(), unit: "OHMM", description: `Simulated ${t.label}`, data: c });
    }
    const blob = new Blob([writeLas(out, { wellName: "SYNTHETIC" })], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "simulated.las";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const fitView = () => {
    const s = useStore.getState();
    const b = s.model.boundaries;
    if (b.length) {
      const pad = Math.max(10, (b[b.length - 1] - b[0]) * 0.15);
      s.setView({ top: b[0] - pad, bottom: b[b.length - 1] + pad });
    }
  };

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">Well Log Sim</div>
        <button onClick={() => fileInput.current?.click()}>Open LAS…</button>
        <input
          ref={fileInput}
          type="file"
          accept=".las,.LAS,.txt"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) openLas(f);
            e.target.value = "";
          }}
        />
        <button onClick={exportLas} disabled={!sim}>
          Export LAS
        </button>
        <span className="sep" />
        <button onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Ctrl+Z">
          Undo
        </button>
        <button onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Ctrl+Y">
          Redo
        </button>
        <button onClick={fitView}>Fit model</button>
        <span className="grow" />
        <span className="status">{status}</span>
        {sim && <span className="status mono">sim {sim.ms.toFixed(1)} ms</span>}
        <FpsMeter />
      </header>
      <main className="main">
        <SidePanel />
        <Tracks />
      </main>
      <footer className="footer">Drag a dashed bed boundary · wheel to scroll · Ctrl+wheel to zoom · drag tracks to pan · Del removes the selected bed</footer>
    </div>
  );
}
