import { useEffect, useRef } from "react";
import { useStore } from "../model/store";
import { parseLas, writeLas, type LasCurve } from "../las/las";
import { Tracks } from "./Tracks";
import { SidePanel } from "./SidePanel";
import { FpsMeter } from "./FpsMeter";
import { Readout } from "./Readout";

export function App() {
  const status = useStore((s) => s.status);
  const sim = useStore((s) => s.sim);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const view = useStore((s) => s.view);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const hasField = useStore((s) => !!s.field);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const inForm = ["INPUT", "SELECT", "TEXTAREA"].includes(tgt.tagName);
      // Typing in a text/number field keeps its native undo; sliders/checkboxes still get app undo.
      const textField = inForm && !["range", "checkbox", "color"].includes((tgt as HTMLInputElement).type);
      if (textField) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        useStore.getState().undo();
      } else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        e.preventDefault();
        useStore.getState().redo();
      } else if (e.key === "Delete" && !inForm) {
        // Only Delete (not Backspace), and never while a slider/checkbox has focus.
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
      const s = useStore.getState();
      const n = s.field?.curves.length ?? 0;
      const built = s.status.startsWith("Built") ? ` · ${s.status.toLowerCase()}` : "";
      s.setStatus(`Loaded ${f.name}: ${n} curves${built}`);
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
    if (s.field) {
      s.setView({ top: s.field.top, bottom: s.field.bottom });
      return;
    }
    const b = s.model.boundaries;
    if (b.length) {
      const pad = Math.max(10, (b[b.length - 1] - b[0]) * 0.15);
      s.setView({ top: b[0] - pad, bottom: b[b.length - 1] + pad });
    }
  };

  /** Keep the view centre, change the visible depth span. */
  const setSpan = (span: number) => {
    const s = useStore.getState();
    const mid = (s.view.top + s.view.bottom) / 2;
    s.setView({ top: mid - span / 2, bottom: mid + span / 2 });
  };
  const span = view.bottom - view.top;
  const SPANS = [20, 50, 100, 200, 500, 1000];

  return (
    <div className={`app ${sidebarOpen ? "" : "no-side"}`}>
      <header className="toolbar">
        <button className="icon" onClick={() => useStore.getState().toggleSidebar()} title={sidebarOpen ? "Hide panel" : "Show panel"} aria-label="Toggle side panel">
          {sidebarOpen ? "⟨" : "☰"}
        </button>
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
        <span className="sep" />
        <button onClick={fitView}>{hasField ? "Whole log" : "Fit model"}</button>
        <label className="span-pick" title="Visible depth span">
          Span
          <select value={SPANS.includes(Math.round(span)) ? String(Math.round(span)) : ""} onChange={(e) => e.target.value && setSpan(Number(e.target.value))}>
            {!SPANS.includes(Math.round(span)) && <option value="">{Math.round(span)} ft</option>}
            {SPANS.map((s) => (
              <option key={s} value={s}>
                {s} ft
              </option>
            ))}
          </select>
        </label>
        <button className="icon" onClick={() => setSpan(span / 1.5)} title="Zoom in (Ctrl+wheel)" aria-label="Zoom in">
          +
        </button>
        <button className="icon" onClick={() => setSpan(span * 1.5)} title="Zoom out (Ctrl+wheel)" aria-label="Zoom out">
          −
        </button>
        <span className="grow" />
        <span className="status">{status}</span>
        {sim && <span className="status mono">sim {sim.ms.toFixed(0)} ms</span>}
        <FpsMeter />
      </header>
      <Readout />
      <main className="main">
        {sidebarOpen && <SidePanel />}
        <Tracks />
      </main>
      <footer className="footer">Drag a dashed bed boundary · click a bed to select · double-click to split · Del deletes the selected bed · Ctrl+Z undo</footer>
    </div>
  );
}
