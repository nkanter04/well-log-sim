import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore, useWork } from "../model/store";
import { openExample } from "../model/interp";
import { openSaved, saveProject, useSaved, when } from "../model/project";
import { useJob } from "../jobs/client";
import { Chooser } from "./kit";
import { openAny, pickFiles } from "./files";
import { zoomBy, addWell } from "./commands";
import { MenuBar, ToolBar, TrackTools, WellRow } from "./Bars";
import { ProjectTree, QuickInfo } from "./Side";
import { IooDialog, TaskBar, Windows, type Mod } from "./Windows";
import { useUi } from "./ui";
import { Tracks } from "./Tracks";
import { FpsMeter } from "./FpsMeter";
import { DataPanel, DataPlot, useDataPlotReady } from "./panels/Data";
import { ModelPanel, ModelPlot } from "./panels/Model";
import { SimulatePanel } from "./panels/Simulate";
import { InterpretPanel, InterpretPlot, useInterpretPlotReady } from "./panels/Interpret";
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

const MODS: Mod[] = [
  { id: "data", name: "Curves and zones", icon: "tracks", panel: DataPanel, plot: DataPlot, size: [420, 620] },
  { id: "quality", name: "Log quality", icon: "quality", panel: QualityPanel, plot: QualityPlot },
  { id: "model", name: "Earth model", icon: "makeup", panel: ModelPanel, plot: ModelPlot },
  { id: "simulate", name: "Log simulation", icon: "resistivity", panel: SimulatePanel, size: [700, 520] },
  { id: "interpret", name: "Petrophysical calculator", icon: "interpret", panel: InterpretPanel, plot: InterpretPlot, size: [700, 640] },
  { id: "minerals", name: "Mineral volumes", icon: "minerals", panel: MineralsPanel, plot: MineralsPlot },
  { id: "flushed", name: "Water and flushed zone", icon: "fluids", panel: FlushedPanel, plot: FlushedPlot },
  { id: "plots", name: "Crossplots", icon: "crossplot", panel: PlotsPanel, plot: PlotsPlot },
  { id: "invert", name: "Inversion", icon: "invert", panel: InvertPanel, plot: InvertPlot },
  { id: "rocks", name: "Rock typing", icon: "rocks", panel: RocksPanel, plot: RocksPlot },
  { id: "nmr", name: "NMR", icon: "nmr", panel: NmrPanel, plot: NmrPlot },
  { id: "sonic", name: "Sonic", icon: "sonic", panel: SonicPanel, plot: SonicPlot },
  { id: "mechanics", name: "Rock mechanics", icon: "mechanics", panel: MechanicsPanel, plot: MechanicsPlot },
  { id: "invasion", name: "Invasion", icon: "invasion", panel: InvasionPanel, plot: InvasionPlot },
  { id: "pores", name: "Pore scale", icon: "pores", panel: PoresPanel, plot: PoresPlot },
  { id: "testing", name: "Pressure", icon: "pressure", panel: TestingPanel, plot: TestingPlot },
  { id: "wells", name: "Multiwell", icon: "wells", panel: WellsPanel, plot: WellsView, size: [1060, 640], loose: true },
  { id: "script", name: "Scripts", icon: "script", panel: ScriptPanel, plot: ScriptPlot },
  { id: "help", name: "Methods and references", icon: "help", panel: HelpPanel, size: [720, 640], loose: true },
];

export function App() {
  const s = useWork();
  const ui = useUi();
  const [drop, setDrop] = useState(false);
  const dataPlot = useDataPlotReady(), interpPlot = useInterpretPlotReady();
  const desk = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 600 });
  useLayoutEffect(() => {
    const el = desk.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // An empty plot area would only take room.
  const mods = MODS.map((m) => ((m.id === "data" && !dataPlot) || (m.id === "interpret" && !interpPlot) ? { ...m, plot: undefined } : m));
  const docked = s.windows.map((id) => ui.geom[id]).filter((g) => g?.dock && !g.min && !g.max);
  const room = size.w < 700 || !docked.length ? 0 : Math.min(size.w - 220, Math.max(...docked.map((g) => Math.min(g!.w, size.w))));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      const inForm = ["INPUT", "SELECT", "TEXTAREA"].includes(tgt.tagName);
      const mod = e.ctrlKey || e.metaKey;
      const st = useStore.getState();
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        return void saveProject(e.shiftKey);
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
      } else if (!mod && !e.altKey && tgt.tagName !== "INPUT" && moveView(e.key)) e.preventDefault();
      else if (e.key === "Escape") { st.patch({ selectedBed: null, brush: [], pick: null }); useUi.getState().set({ tool: "pan", track: null }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const resize = (e: React.PointerEvent, kind: "sideW" | "quickH") => {
    const el = e.currentTarget as HTMLElement, x0 = e.clientX, y0 = e.clientY, w0 = ui.sideW, h0 = ui.quickH;
    el.setPointerCapture(e.pointerId);
    const mv = (q: PointerEvent) => ui.set(kind === "sideW" ? { sideW: Math.min(460, Math.max(160, w0 + q.clientX - x0)) } : { quickH: Math.min(560, Math.max(90, h0 - (q.clientY - y0))) });
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", () => el.removeEventListener("pointermove", mv), { once: true });
  };
  const start = !s.field && !ui.started && !s.windows.length && s.wells.length < 2;

  return (
    <div className="app" onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrop(false)}
      onDrop={(e) => { e.preventDefault(); setDrop(false); void openAny(Array.from(e.dataTransfer.files)); }}>
      <MenuBar />
      <ToolBar />
      <main className="main">
        {ui.side && (
          <>
            <aside className="project" style={{ width: ui.sideW }}>
              <div className="tree-box"><ProjectTree /></div>
              {ui.quick && <><div className="grip-h" role="separator" aria-orientation="horizontal" onPointerDown={(e) => resize(e, "quickH")} /><div className="quick-box" style={{ height: ui.quickH }}><QuickInfo /></div></>}
            </aside>
            <div className="grip" role="separator" aria-orientation="vertical" onPointerDown={(e) => resize(e, "sideW")} />
          </>
        )}
        <div className="desk" ref={desk}>
          {start ? <Start /> : <div className="trackwin" style={{ marginRight: room }}><WellRow /><Tracks /><TrackTools /></div>}
          <Windows mods={mods} desk={size} />
          {drop && <div className="drop">Drop LAS, DLIS, Excel, CSV or project files here</div>}
        </div>
      </main>
      <Problem />
      <Chooser />
      <IooDialog />
      <Footer mods={MODS} />
    </div>
  );
}
function Footer({ mods }: { mods: Mod[] }) {
  const job = useJob();
  const s = useWork();
  return (
    <footer className="footer">
      <span className={job.job ? "state run" : "state"}>{job.job ? "Running" : "Ready"}</span>
      <Status />
      {job.job && <span className="job">{job.job.title} <progress value={job.job.f} max={1} /> {job.job.note} <button onClick={job.cancel}>Stop</button></span>}
      {s.brush.length > 0 && <button className="link" onClick={() => s.patch({ brush: [] })}>Clear selection</button>}
      <span className="grow" />
      <TaskBar mods={mods} />
      <SavedNote />
      <FpsMeter />
    </footer>
  );
}

/** Shown until a well is open. */
function Start() {
  const { list, id } = useSaved();
  const old = list.filter((x) => x.id !== id).slice(0, 5);
  const go = (f: () => void) => () => { f(); useUi.getState().set({ started: true }); };
  return (
    <div className="start">
      <div className="start-art">
        <svg viewBox="0 0 640 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <path d="M0 60C160 40 260 95 400 70S580 60 640 72V110C560 98 500 116 400 108S180 82 0 100Z" fill="#e8893c" />
          <path d="M0 100C180 82 300 116 400 108S560 98 640 110V150C540 138 470 152 400 146S160 126 0 142Z" fill="#8f3f0c" />
          <path d="M0 142C160 126 330 152 400 146S540 138 640 150V220H0Z" fill="#6d2f08" />
          <path d="M470 0C472 60 470 90 500 130S560 170 610 176" fill="none" stroke="#fff" strokeWidth="3" />
          <path d="M432 12l6 10-14 12 22 12-16 12 6 10-18 14 28 12-20 12 10 12-14 10 20 12-8 12 6 12" fill="none" stroke="#ffd9a8" strokeWidth="2" />
        </svg>
        <div><h1>Well Log Sim</h1><p>Well-log interpretation, simulation and inversion</p></div>
      </div>
      <div className="start-body">
        <fieldset><legend>Start</legend>
          <button className="primary" onClick={pickFiles}>Open logs or project…</button>
          <button onClick={go(openExample)}>Open the synthetic example well</button>
          <button onClick={go(() => {})}>Edit a simple earth model</button>
          <button onClick={addWell}>New empty well</button>
          <p className="hint">LAS 2.0, DLIS, Excel or CSV. You can also drop files here. They stay in your browser and are not uploaded.</p>
        </fieldset>
        <fieldset><legend>Recent work in this browser</legend>
          {old.map((x) => <button key={x.id} className="link recent" onClick={() => void openSaved(x.id)}>{x.name}<span className="dim">{when(x.when)}</span></button>)}
          {!old.length && <p className="hint">Nothing yet. Projects are kept here as you work.</p>}
        </fieldset>
      </div>
    </div>
  );
}

/** Keys that move along the well. True when the key was one of them. */
function moveView(key: string): boolean {
  const { view: v, field, setView } = useStore.getState(), span = v.bottom - v.top;
  const by = { ArrowDown: 0.1, ArrowUp: -0.1, PageDown: 0.9, PageUp: -0.9 }[key];
  if (by) setView({ top: v.top + by * span, bottom: v.bottom + by * span });
  else if (key === "Home" && field) setView({ top: field.top, bottom: field.top + span });
  else if (key === "End" && field) setView({ top: field.bottom - span, bottom: field.bottom });
  else if (key === "+" || key === "=") zoomBy(1 / 1.5);
  else if (key === "-") zoomBy(1.5);
  else return false;
  return true;
}
function Status() {
  return <span className="status" role="status">{useStore((s) => s.status)}</span>;
}
function SavedNote() {
  const { at, off, file } = useSaved();
  if (off) return <span className="err">Not kept in this browser</span>;
  return at ? <span className="dim" title={file ? `Last saved to ${file} with Save project` : "Use Save project for a file you can move or share"}>Kept in this browser, {when(at)}</span> : null;
}
/** Failures, where they cannot be missed. */
function Problem() {
  const text = useStore((s) => s.problem);
  if (!text) return null;
  return <div className="problem" role="alert"><span>{text}</span><button className="link" onClick={() => useStore.setState({ problem: null })}>Dismiss</button></div>;
}
