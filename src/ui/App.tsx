import { useEffect, useState } from "react";
import { useStore, type ModuleId } from "../model/store";
import { exportLas } from "../model/imports";
import { LOG_FILES, readLogs } from "../model/files";
import { clearSaved, deserialize, restore, serialize } from "../model/project";
import { useJob } from "../jobs/client";
import { choose, Chooser, download, openFile } from "./kit";
import { Tracks } from "./Tracks";
import { FpsMeter } from "./FpsMeter";
import { Readout } from "./Readout";
import { DataPanel, DataPlot } from "./panels/Data";
import { ModelPanel, ModelPlot } from "./panels/Model";
import { SimulatePanel } from "./panels/Simulate";
import { InterpretPanel, InterpretPlot } from "./panels/Interpret";
import { PlotsPanel, PlotsPlot } from "./panels/Plots";
import { InvertPanel, InvertPlot } from "./panels/Invert";
import { RocksPanel, RocksPlot } from "./panels/Rocks";
import { NmrPanel, NmrPlot } from "./panels/Nmr";
import { SonicPanel, SonicPlot } from "./panels/Sonic";
import { InvasionPanel, InvasionPlot } from "./panels/Invasion";
import { PoresPanel, PoresPlot } from "./panels/Pores";
import { TestingPanel, TestingPlot } from "./panels/Testing";
import { WellsPanel, WellsView } from "./panels/Wells";
import { ScriptPanel, ScriptPlot } from "./panels/Script";
import { QualityPanel, QualityPlot } from "./panels/Quality";
import { MineralsPanel, MineralsPlot } from "./panels/Minerals";
import { FlushedPanel, FlushedPlot } from "./panels/Flushed";
import { MechanicsPanel, MechanicsPlot } from "./panels/Mechanics";
import { HelpPanel } from "./panels/Help";

const MODULES: Array<{ id: ModuleId; name: string; panel: () => React.ReactNode; plot?: () => React.ReactNode }> = [
  { id: "data", name: "Data", panel: DataPanel, plot: DataPlot },
  { id: "quality", name: "Log quality", panel: QualityPanel, plot: QualityPlot },
  { id: "model", name: "Model", panel: ModelPanel, plot: ModelPlot },
  { id: "simulate", name: "Simulate", panel: SimulatePanel },
  { id: "interpret", name: "Interpret", panel: InterpretPanel, plot: InterpretPlot },
  { id: "minerals", name: "Minerals", panel: MineralsPanel, plot: MineralsPlot },
  { id: "flushed", name: "Fluids", panel: FlushedPanel, plot: FlushedPlot },
  { id: "plots", name: "Crossplots", panel: PlotsPanel, plot: PlotsPlot },
  { id: "invert", name: "Invert", panel: InvertPanel, plot: InvertPlot },
  { id: "rocks", name: "Rock types", panel: RocksPanel, plot: RocksPlot },
  { id: "nmr", name: "NMR", panel: NmrPanel, plot: NmrPlot },
  { id: "sonic", name: "Sonic", panel: SonicPanel, plot: SonicPlot },
  { id: "mechanics", name: "Mechanics", panel: MechanicsPanel, plot: MechanicsPlot },
  { id: "invasion", name: "Invasion", panel: InvasionPanel, plot: InvasionPlot },
  { id: "pores", name: "Pore scale", panel: PoresPanel, plot: PoresPlot },
  { id: "testing", name: "Pressure", panel: TestingPanel, plot: TestingPlot },
  { id: "wells", name: "Multi-well", panel: WellsPanel },
  { id: "script", name: "Script", panel: ScriptPanel, plot: ScriptPlot },
  { id: "help", name: "Methods", panel: HelpPanel },
];

export async function openAny(files: File[]) {
  for (const f of files) {
    const st = useStore.getState();
    try {
      if (/\.(wls|json)$/i.test(f.name)) {
        restore(deserialize(await f.text()));
        st.setStatus(`Opened project ${f.name}`);
        continue;
      }
      const parts = await choose(`${f.name} holds several sets of logs`, await readLogs(f), true);
      const done = new Set<number>();
      for (const x of parts) {
        // Frames recorded in the same run join the same well.
        if (x.well !== undefined && done.has(x.well)) {
          const added = useStore.getState().mergeLas(x.value, f.name);
          useStore.getState().setStatus(`Added ${added.join(", ")} from ${x.name}`);
          continue;
        }
        if (x.well !== undefined) done.add(x.well);
        st.loadField(parts.length > 1 || x.name !== f.name ? `${f.name.replace(/\.[^.]+$/, "")} ${x.name}` : f.name, x.value);
        const s = useStore.getState();
        s.setStatus(`Loaded ${x.name}: ${s.field?.curves.length ?? 0} curves${s.status.startsWith("Built") ? `. ${s.status}` : ""}`);
      }
    } catch (e) {
      st.setStatus(`Could not read ${f.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
export const pickFiles = async () => openAny(await openFile(`${LOG_FILES},.wls,.json`, true));
export const saveProject = () => {
  const s = useStore.getState();
  download(`${s.name.replace(/[^\w.-]+/g, "_") || "project"}.wls`, serialize(), "application/json");
  s.setStatus("Saved the project file with every well, model and setting");
};

export function App() {
  const s = useStore();
  const job = useJob();
  const [showPlot, setShowPlot] = useState(true);
  const [plotW, setPlotW] = useState(34);
  const [drop, setDrop] = useState(false);
  const wells = s.allWells();
  const mod = MODULES.find((m) => m.id === s.module)!;
  const Panel = mod.panel;
  const PlotPane = mod.plot;
  const multi = s.module === "wells";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const inForm = ["INPUT", "SELECT", "TEXTAREA"].includes(tgt.tagName);
      const mod = e.ctrlKey || e.metaKey;
      const st = useStore.getState();
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        return saveProject();
      }
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        return void pickFiles();
      }
      // Typing in a text or number field keeps its own undo.
      if (inForm && !["range", "checkbox", "color"].includes((tgt as HTMLInputElement).type)) return;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        st.redo();
      } else if (e.key === "Delete" && !inForm) {
        if (st.selectedBed != null) st.removeBed(st.selectedBed);
      } else if (e.key === "Escape") st.patch({ selectedBed: null, brush: [], pick: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const span = s.view.bottom - s.view.top;
  const setSpan = (x: number) => {
    const mid = (s.view.top + s.view.bottom) / 2;
    s.setView({ top: mid - x / 2, bottom: mid + x / 2 });
  };
  const fit = () => {
    if (s.field) return s.setView({ top: s.field.top, bottom: s.field.bottom });
    const b = s.model.boundaries;
    if (!b.length) return;
    const pad = Math.max(10, (b[b.length - 1] - b[0]) * 0.15);
    s.setView({ top: b[0] - pad, bottom: b[b.length - 1] + pad });
  };
  const SPANS = [20, 50, 100, 200, 500, 1000, 2000];
  const guard = (f: () => void) => () => {
    try { f(); } catch (e) { s.setStatus(e instanceof Error ? e.message : String(e)); }
  };
  const resize = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const main = el.parentElement!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const mv = (q: PointerEvent) => setPlotW(Math.min(70, Math.max(22, ((main.right - q.clientX) / main.width) * 100)));
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", () => el.removeEventListener("pointermove", mv), { once: true });
  };

  return (
    <div className="app" onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrop(false)}
      onDrop={(e) => { e.preventDefault(); setDrop(false); void openAny(Array.from(e.dataTransfer.files)); }}>
      <header className="toolbar">
        <div className="brand">Well Log Sim</div>
        <select className="well" aria-label="Well" value={s.activeWell} onChange={(e) => s.switchWell(e.target.value)}>
          {wells.map((w) => <option key={w.id} value={w.id}>{w.data.name}</option>)}
        </select>
        <button onClick={pickFiles} title="LAS, DLIS, Excel, CSV or project file (Ctrl+O). You can also drop files on the window.">Open…</button>
        <button onClick={saveProject} title="Save every well and setting to one file (Ctrl+S)">Save project</button>
        <button onClick={guard(() => download(`${s.name.replace(/[^\w.-]+/g, "_")}.las`, exportLas(s)))}>Export LAS</button>
        <button onClick={() => window.confirm("Start a new project? Save first if you want to keep this one.") && void clearSaved()}>New</button>
        <span className="sep" />
        <button onClick={s.undo} disabled={!s.past.length} title="Undo a model change (Ctrl+Z)">Undo</button>
        <button onClick={s.redo} disabled={!s.future.length} title="Redo (Ctrl+Y)">Redo</button>
        <span className="sep" />
        <button onClick={fit}>{s.field ? "Whole log" : "Fit model"}</button>
        <select className="spanpick" aria-label="Visible depth span" value={SPANS.includes(Math.round(span)) ? Math.round(span) : ""} onChange={(e) => e.target.value && setSpan(+e.target.value)}>
          {!SPANS.includes(Math.round(span)) && <option value="">{Math.round(span)} ft</option>}
          {SPANS.map((x) => <option key={x} value={x}>{x} ft</option>)}
        </select>
        <span className="grow" />
        {s.brush.length > 0 && <button className="link" onClick={() => s.patch({ brush: [] })}>Clear selection</button>}
        {PlotPane && <button onClick={() => setShowPlot(!showPlot)}>{showPlot ? "Hide plots" : "Show plots"}</button>}
        <button onClick={s.toggleSidebar}>{s.sidebarOpen ? "Hide panel" : "Show panel"}</button>
        <FpsMeter />
      </header>
      <Readout />
      <main className="main">
        <nav className="rail" aria-label="Modules">
          {MODULES.map((m) => <button key={m.id} className={m.id === s.module ? "on" : ""} aria-current={m.id === s.module} onClick={() => s.setModule(m.id)}>{m.name}</button>)}
        </nav>
        {s.sidebarOpen && <aside className="side" key={`${s.activeWell}-${s.module}`}><Panel /></aside>}
        {multi ? <WellsView /> : <Tracks />}
        {PlotPane && showPlot && !multi && (
          <>
            <div className="grip" onPointerDown={resize} role="separator" aria-orientation="vertical" />
            <section className="plots" style={{ flexBasis: `${plotW}%` }} key={`p-${s.activeWell}-${s.module}`}><PlotPane /></section>
          </>
        )}
        {drop && <div className="drop">Drop LAS, DLIS, Excel, CSV or project files here</div>}
      </main>
      <Chooser />
      <footer className="footer">
        <span className="status" role="status">{s.status}</span>
        {job.job && (
          <span className="job">
            {job.job.title} <progress value={job.job.f} max={1} /> {job.job.note} <button className="link" onClick={job.cancel}>Stop</button>
          </span>
        )}
        <span className="grow" />
        <span className="dim">Drag to pan, Ctrl+wheel to zoom. Click a track title for its settings.{s.sim ? ` Live simulation ${s.sim.ms.toFixed(0)} ms.` : ""}</span>
      </footer>
    </div>
  );
}
