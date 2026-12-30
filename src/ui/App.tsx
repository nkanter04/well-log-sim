import { useEffect, useState } from "react";
import { useStore, useWork, viewNow, type ModuleId, type TrackView } from "../model/store";
import { exportLas } from "../model/imports";
import { LOG_FILES, readLogs } from "../model/files";
import { newProject, openProjectText, saveProject, useSaved, when } from "../model/project";
import type { LasFile } from "../las/las";
import { useJob } from "../jobs/client";
import { choose, Chooser, download, openFile } from "./kit";
import { Tracks } from "./Tracks";
import { FpsMeter } from "./FpsMeter";
import { Readout } from "./Readout";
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

/** Lets the browser draw before a long read blocks it. */
const breathe = () => new Promise((r) => setTimeout(r, 30));
/** An open well that the logs of a file seem to belong to. */
const sameWell = (las: LasFile) => {
  const n = las.well.find((h) => /^WELL$/i.test(h.mnemonic))?.value.trim().toLowerCase();
  return n && !/^unknown$/.test(n) ? useStore.getState().allWells().find((w) => w.data.field && w.data.name.trim().toLowerCase() === n) : undefined;
};
export async function openAny(files: File[]) {
  const say = (t: string, k?: "problem") => useStore.getState().setStatus(t, k);
  const bad: string[] = [], good: string[] = [];
  for (const f of files) {
    try {
      say(`Reading ${f.name}…`);
      await breathe();
      if (/\.(wls|json)$/i.test(f.name)) {
        await openProjectText(await f.text());
        good.push(`Opened project ${f.name}`);
        continue;
      }
      const parts = await choose(`${f.name} holds several sets of logs`, await readLogs(f), true);
      const done = new Set<number>();
      for (const x of parts) {
        // Frames recorded in the same run join the same well.
        if (x.well !== undefined && done.has(x.well)) {
          const added = useStore.getState().mergeLas(x.value, f.name);
          good.push(`Added ${added.join(", ")} from ${x.name}`);
          continue;
        }
        if (x.well !== undefined) done.add(x.well);
        const twin = sameWell(x.value);
        if (twin) {
          const [how] = await choose(`${twin.data.name} is already open`, [
            { name: "Add these curves to it", note: "For another run or service in the same well", join: true }, { name: "Open as a separate well", note: "Keeps the two files apart", join: false }]);
          if (!how) continue;
          if (how.join) {
            useStore.getState().switchWell(twin.id);
            const added = useStore.getState().mergeLas(x.value, f.name);
            good.push(added.length ? `Added ${added.join(", ")} to ${twin.data.name}` : `${f.name} had nothing new`);
            continue;
          }
        }
        useStore.getState().loadField(parts.length > 1 || x.name !== f.name ? `${f.name.replace(/\.[^.]+$/, "")} ${x.name}` : f.name, x.value);
        const s = useStore.getState();
        good.push(`Loaded ${x.name}: ${s.field?.curves.length ?? 0} curves${s.status.startsWith("Built") ? `. ${s.status}` : ""}`);
        // The next thing to do is to check the matched curves.
        s.setModule("data");
      }
    } catch (e) {
      bad.push(`Could not read ${f.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (bad.length) say([...bad, ...good].join(". "), "problem");
  else say(good.length > 2 ? `Opened ${good.length} files` : good.join(". ") || "Cancelled");
}
export const pickFiles = async () => openAny(await openFile(`${LOG_FILES},.wls,.json`, true));
export function App() {
  const s = useWork();
  const job = useJob();
  const dataPlot = useDataPlotReady(), interpPlot = useInterpretPlotReady();
  const [showPlot, setShowPlot] = useState(true);
  const [plotW, setPlotW] = useState(30);
  const [drop, setDrop] = useState(false);
  const wells = s.allWells();
  const mod = MODULES.find((m) => m.id === s.module)!;
  const Panel = mod.panel;
  // An empty plot area would only take room from the tracks.
  const PlotPane = (mod.id === "data" && !dataPlot) || (mod.id === "interpret" && !interpPlot) ? undefined : mod.plot;
  const multi = s.module === "wells";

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
      else if (e.key === "Escape") st.patch({ selectedBed: null, brush: [], pick: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const fit = () => {
    if (s.field) return s.setView({ top: s.field.top, bottom: s.field.bottom });
    const b = s.model.boundaries;
    if (!b.length) return;
    const pad = Math.max(10, (b[b.length - 1] - b[0]) * 0.15);
    s.setView({ top: b[0] - pad, bottom: b[b.length - 1] + pad });
  };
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
        <button onClick={() => void saveProject()} title="Save every well and setting to one file (Ctrl+S). Ctrl+Shift+S saves under a new name.">Save project</button>
        <button onClick={guard(() => download(`${s.name.replace(/[^\w.-]+/g, "_")}.las`, exportLas(s)))}>Export LAS</button>
        <button title="Start an empty project. This one stays under Data, Recent work." onClick={() => (!useSaved.getState().off || window.confirm("This browser is not keeping a copy of your work. Start a new project anyway?")) && void newProject()}>New</button>
        <span className="sep" />
        <button onClick={s.undo} disabled={!s.past.length} title={s.past.length ? `Undo: ${s.past[s.past.length - 1].label} (Ctrl+Z)` : "Nothing to undo"}>Undo</button>
        <button onClick={s.redo} disabled={!s.future.length} title={s.future.length ? `Redo: ${s.future[s.future.length - 1].label} (Ctrl+Y)` : "Nothing to redo"}>Redo</button>
        <span className="sep" />
        <button onClick={fit}>{s.field ? "Whole log" : "Fit model"}</button>
        <SpanPick />
        {s.zones.length > 0 && !multi && (
          <select aria-label="Go to zone" value="" onChange={(e) => { const z = s.zones.find((q) => q.id === e.target.value); if (z) { const p = Math.max(5, (z.base - z.top) * 0.1); s.setView({ top: z.top - p, bottom: z.base + p }); } }}>
            <option value="">Go to zone…</option>
            {s.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
        )}
        {s.field && !multi && (
          <select aria-label="Tracks shown" title="Which tracks are on screen. Auto follows the step you are in." value={s.trackView} onChange={(e) => s.patch({ trackView: e.target.value as TrackView })}>
            <option value="auto">Auto: {VIEWS[viewNow({ ...s, trackView: "auto" })]}</option>
            {Object.entries(VIEWS).map(([id, n]) => <option key={id} value={id}>{n[0].toUpperCase() + n.slice(1)}</option>)}
          </select>
        )}
        <span className="grow" />
        {s.brush.length > 0 && <button className="link" onClick={() => s.patch({ brush: [] })}>Clear selection</button>}
        {PlotPane && <button onClick={() => setShowPlot(!showPlot)}>{showPlot ? "Hide plots" : "Show plots"}</button>}
        <button onClick={s.toggleSidebar}>{s.sidebarOpen ? "Hide panel" : "Show panel"}</button>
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
      <Problem />
      <Chooser />
      <footer className="footer">
        <Status />
        {job.job && (
          <span className="job">
            {job.job.title} <progress value={job.job.f} max={1} /> {job.job.note} <button className="link" onClick={job.cancel}>Stop</button>
          </span>
        )}
        <span className="grow" />
        <SavedNote />
        <FpsMeter />
        <span className="dim">Drag to pan, Ctrl+wheel to zoom. Click a track title for its settings.</span>
      </footer>
    </div>
  );
}

const VIEWS: Record<Exclude<TrackView, "auto">, string> = { logs: "input logs", results: "results", model: "model and simulation", all: "all tracks" };
const SPANS = [20, 50, 100, 200, 500, 1000, 2000, 5000];
/** Zooms about the middle of the tracks. */
function setSpan(x: number) {
  const { view: v, setView } = useStore.getState(), mid = (v.top + v.bottom) / 2;
  setView({ top: mid - x / 2, bottom: mid + x / 2 });
}
function SpanPick() {
  const span = useStore((s) => Math.round(s.view.bottom - s.view.top));
  return (
    <select className="spanpick" aria-label="Visible depth span" value={SPANS.includes(span) ? span : ""} onChange={(e) => e.target.value && setSpan(+e.target.value)}>
      {!SPANS.includes(span) && <option value="">{span} ft</option>}
      {SPANS.map((x) => <option key={x} value={x}>{x} ft</option>)}
    </select>
  );
}
/** Keys that move along the well. True when the key was one of them. */
function moveView(key: string): boolean {
  const { view: v, field, setView } = useStore.getState(), span = v.bottom - v.top;
  const by = { ArrowDown: 0.1, ArrowUp: -0.1, PageDown: 0.9, PageUp: -0.9 }[key];
  if (by) setView({ top: v.top + by * span, bottom: v.bottom + by * span });
  else if (key === "Home" && field) setView({ top: field.top, bottom: field.top + span });
  else if (key === "End" && field) setView({ top: field.bottom - span, bottom: field.bottom });
  else if (key === "+" || key === "=") setSpan(Math.max(2, span / 1.5));
  else if (key === "-") setSpan(Math.min(20000, span * 1.5));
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
