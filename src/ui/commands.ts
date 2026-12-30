// Every command once, for the menus, the tool buttons and the project tree.
import { freshWell, uid, useStore, viewNow, type ModuleId, type TrackView } from "../model/store";
import { exportLas, readCore, readSurvey, readTops } from "../model/imports";
import { openExample } from "../model/interp";
import { newProject, saveProject, useSaved } from "../model/project";
import { download, loadTable, reveal } from "./kit";
import { pickFiles } from "./files";
import type { IconName } from "./Icons";
import { useUi } from "./ui";
import { usePlots } from "./panels/Plots";
import { useInv } from "./panels/Invert";
import { useFluid } from "./panels/Flushed";
import { useMech } from "./panels/Mechanics";
import { useMin } from "./panels/Minerals";
import { useTest } from "./panels/Testing";
import { useWells } from "./panels/Wells";
import { useRocks } from "./panels/Rocks";

export interface Command { name: string; icon?: IconName; keys?: string; run: () => void; off?: () => boolean; on?: () => boolean; tip?: string }
export type Entry = Command | "-";
const st = () => useStore.getState();
const noLogs = () => !st().field;
/** Opens a task window, at a tab or a section of it. */
export const go = (m: ModuleId, section?: string, before?: () => void) => () => { before?.(); if (section) reveal(section); st().setModule(m); };
const plot = (kind: ReturnType<typeof usePlots.getState>["kind"]) => go("plots", undefined, () => {
  const p = usePlots.getState(), gr = st().interp.roles.gr;
  p.set({ kind, ...(kind === "hist" && !p.hist && gr ? { hist: gr } : {}) });
});

export async function startNew() {
  if (useSaved.getState().off && !window.confirm("This browser is not keeping a copy of your work. Start a new project anyway?")) return;
  await newProject();
  useUi.getState().set({ started: false });
}
const saveLas = () => { const s = st(); try { download(`${s.name.replace(/[^\w.-]+/g, "_")}.las`, exportLas(s)); } catch (e) { s.setStatus(e instanceof Error ? e.message : String(e), "problem"); } };
export const addWell = () => { const s = st(); s.newWell({ ...freshWell(), name: `Well_${s.allWells().length + 1}` }); useUi.getState().set({ started: true }); };
async function tops() {
  const t = await loadTable("formation tops", (x) => readTops(x, st().field!.bottom), (x) => x.length);
  if (!t) return;
  st().setZones([...st().zones, ...t.value.map((z) => ({ ...z, id: uid("z") }))]);
  st().setStatus(`Added ${t.value.length} zones from ${t.from}`);
}
async function core() {
  const c = await loadTable("core data", readCore, (x) => x.length);
  if (c) st().patch({ core: c.value, status: `Loaded ${c.value.length} core samples from ${c.from}` });
}
async function survey() {
  const v = await loadTable("well survey", readSurvey, (x) => x.length);
  if (!v) return;
  st().setSurvey(v.value);
  st().setStatus(`Loaded ${v.value.length} survey stations from ${v.from}`);
}
export function fitView() {
  const s = st();
  if (s.field) return s.setView({ top: s.field.top, bottom: s.field.bottom });
  const b = s.model.boundaries;
  if (!b.length) return;
  const pad = Math.max(10, (b[b.length - 1] - b[0]) * 0.15);
  s.setView({ top: b[0] - pad, bottom: b[b.length - 1] + pad });
}
/** Zooms about the middle of the tracks. */
export function setSpan(x: number) {
  const { view: v, setView } = st(), mid = (v.top + v.bottom) / 2, w = Math.min(20000, Math.max(2, x));
  setView({ top: mid - w / 2, bottom: mid + w / 2 });
}
export const zoomBy = (k: number) => { const v = st().view; setSpan((v.bottom - v.top) * k); };

const flip = (k: "side" | "quick" | "bounds" | "values" | "numbers" | "metric") => ({ run: () => useUi.getState().set({ [k]: !useUi.getState()[k] }), on: () => useUi.getState()[k] });
export const VIEWS: Array<[TrackView, string]> = [["auto", "Default"], ["logs", "Input logs"], ["results", "Results"], ["model", "Model and simulation"], ["all", "All tracks"]];

export const C = {
  new: { name: "New project", run: () => void startNew() },
  open: { name: "Open logs or project…", icon: "open", keys: "Ctrl+O", run: () => void pickFiles(), tip: "LAS, DLIS, Excel, CSV or a project file" },
  save: { name: "Save project", icon: "save", keys: "Ctrl+S", run: () => void saveProject() },
  saveAs: { name: "Save project as…", keys: "Ctrl+Shift+S", run: () => void saveProject(true) },
  tops: { name: "Load formation tops…", icon: "import", run: () => void tops(), off: noLogs },
  core: { name: "Load core table…", icon: "import", run: () => void core(), off: noLogs },
  survey: { name: "Load well survey…", icon: "import", run: () => void survey() },
  las: { name: "Export LAS…", icon: "export", run: saveLas, off: noLogs },
  example: { name: "Open the synthetic example well", icon: "well", run: () => { openExample(); useUi.getState().set({ started: true }); } },
  close: { name: "Close this well", run: () => window.confirm(`Close ${st().name}? Its curves and results leave this project.`) && st().closeWell(st().activeWell) },
  undo: { name: "Undo", icon: "undo", keys: "Ctrl+Z", run: () => st().undo(), off: () => !st().past.length },
  redo: { name: "Redo", icon: "redo", keys: "Ctrl+Y", run: () => st().redo(), off: () => !st().future.length },

  addWell: { name: "Add a well", icon: "addwell", run: addWell },
  corr: { name: "Well correlation", icon: "wells", run: go("wells", undefined, () => useWells.getState().set({ mode: "logs" })) },
  maps: { name: "Zone maps and volumes", run: go("wells", undefined, () => useWells.getState().set({ mode: "map" })) },
  cube: { name: "3D view", run: go("wells", undefined, () => useWells.getState().set({ mode: "3d" })) },
  balance: { name: "Balance logs with another well", icon: "quality", run: go("quality", "3. Balance with another well"), off: noLogs },

  palette: { name: "Layer composition", icon: "makeup", run: () => { const s = st(); if (s.selectedBed == null) s.selectBed(Math.max(0, Math.floor(s.model.beds.length / 2))); s.setModule("model"); } },
  beds: { name: "Layer table", icon: "table", run: go("model", "Beds") },
  build: { name: "Detect layer boundaries", icon: "build", run: () => { st().selectBed(null); go("model", "Build beds from logs")(); }, off: noLogs },
  fillBeds: { name: "Fill layers from the interpretation", icon: "beds", run: () => { st().composeFromLogs(); st().setModule("model"); }, off: noLogs },
  classes: { name: "Rock classes and resistivity models", icon: "class", run: go("model", "Rock classes") },
  mud: { name: "Fluids and mud", icon: "fluids", run: go("model", "Fluids and mud") },
  invasion: { name: "Mud-filtrate invasion", icon: "invasion", run: go("invasion") },

  data: { name: "Curves used", icon: "tracks", run: go("data", "Curves used") },
  edit: { name: "Edit and depth-shift curves", icon: "edit", run: go("data", "Edit curves"), off: noLogs },
  zones: { name: "Formation zones", icon: "rocks", run: go("data", "Zones"), off: noLogs },
  quality: { name: "Log quality and bad hole", icon: "quality", run: go("quality") },
  match: { name: "Core and well path", icon: "well", run: go("data", "Core and well path"), off: noLogs },

  interpret: { name: "Petrophysical calculator", icon: "interpret", run: go("interpret") },
  pay: { name: "Net pay", run: go("interpret", "5. Net pay") },
  mc: { name: "Uncertainty (Monte Carlo)", run: go("interpret", "6. Uncertainty") },
  minerals: { name: "Mineral volumes", icon: "minerals", run: go("minerals", undefined, () => useMin.getState().set({ tab: "vol" })) },
  toc: { name: "Organic carbon", run: go("minerals", undefined, () => useMin.getState().set({ tab: "toc" })) },
  fluids: { name: "Rw from SP and flushed zone", icon: "fluids", run: go("flushed", undefined, () => useFluid.getState().set({ tab: "rw" })) },
  calc: { name: "Curve calculator", icon: "calc", run: go("data", "Calculate a curve"), off: noLogs },
  crossplot: { name: "Crossplot", icon: "crossplot", run: plot("nd") },
  pickett: { name: "Pickett plot", run: plot("pickett") },
  stieber: { name: "Thomas-Stieber plot", run: plot("ts") },
  hist: { name: "Histogram", icon: "hist", run: plot("hist") },
  rocks: { name: "Rock typing from core", icon: "rocks", run: go("rocks", undefined, () => useRocks.getState().set({ view: "kphi" })) },
  height: { name: "Saturation-height", run: go("rocks", undefined, () => useRocks.getState().set({ view: "height" })) },
  mechanics: { name: "Rock mechanics", icon: "mechanics", run: go("mechanics", undefined, () => useMech.getState().set({ tab: "elastic" })) },
  gradients: { name: "Pressure gradients and contacts", icon: "pressure", run: go("testing", undefined, () => useTest.getState().set({ tab: "grad" })) },
  script: { name: "Scripts", icon: "script", run: go("script") },

  resistivity: { name: "Resistivity logs", icon: "resistivity", run: go("simulate", "Exact simulations") },
  nuclear: { name: "Nuclear logs", icon: "nuclear", run: go("simulate", "Live tools") },
  sonic: { name: "Sonic waveforms", icon: "sonic", run: go("sonic") },
  nmr: { name: "NMR", icon: "nmr", run: go("nmr") },
  drawdown: { name: "Formation test (pressure transient)", icon: "pressure", run: go("testing", undefined, () => useTest.getState().set({ tab: "trans" })) },
  pores: { name: "Pore scale", icon: "pores", run: go("pores") },

  joint: { name: "Joint petrophysical inversion", icon: "invert", run: go("invert", undefined, () => useInv.getState().set({ tab: "joint" })) },
  layers: { name: "Layer-by-layer inversion", icon: "layers", run: go("invert", undefined, () => useInv.getState().set({ tab: "layers" })) },

  metric: { name: "Depth track in meters", icon: "units", tip: "Switch the depth track between feet and meters. Depths typed in the windows stay in feet.", ...flip("metric") },
  ioo: { name: "Interval of operation…", icon: "ioo", run: () => useUi.getState().set({ iooOpen: true }) },
  side: { name: "Project tree", icon: "tree", ...flip("side") },
  quick: { name: "Quick Info", ...flip("quick") },
  bounds: { name: "Layer boundaries on every track", icon: "bounds", ...flip("bounds") },
  values: { name: "Values at the cursor", icon: "values", ...flip("values") },
  numbers: { name: "Track numbers", ...flip("numbers") },
  help: { name: "Methods and references", icon: "help", run: go("help") },
  keys: { name: "Keys and mouse", run: go("help", "Keys and mouse") },
} satisfies Record<string, Command>;

export const MENUS: Array<[string, () => Entry[]]> = [
  ["File", () => [C.new, C.open, C.save, C.saveAs, "-", C.tops, C.core, C.survey, "-", C.las, "-", C.example, C.close]],
  ["Multiwell", () => [C.addWell, C.corr, C.maps, C.cube, C.balance]],
  ["Earth Model", () => [C.palette, C.beds, C.build, C.fillBeds, "-", C.classes, C.mud, C.invasion]],
  ["Logs", () => [C.data, C.edit, C.calc, C.quality, "-", C.zones, C.match]],
  ["General", () => [C.interpret, C.pay, C.mc, "-", C.crossplot, C.pickett, C.stieber, C.hist, "-", C.minerals, C.toc, C.fluids, C.rocks, C.height, C.mechanics, C.gradients, "-", C.script, "-", C.undo, C.redo]],
  ["Simulations", () => [C.resistivity, C.nuclear, C.sonic, C.nmr, "-", C.invasion, C.drawdown, C.pores]],
  ["Inversions", () => [C.joint, C.layers]],
  ["Units", () => [C.metric]],
  ["View", () => [...VIEWS.map(([id, name]): Command => ({ name: `Tracks: ${name}`, run: () => st().patch({ trackView: id }), on: () => st().trackView === id, off: noLogs })), "-", C.ioo, C.bounds, C.values, C.numbers, "-", C.side, C.quick]],
  ["Help", () => [C.help, C.keys]],
];
export const TOOLBAR: Entry[] = [
  C.save, "-", C.open, "-", C.palette, C.interpret, C.beds, C.build, C.edit, C.data, C.fillBeds, "-", C.classes, C.zones, "-", C.calc, C.quality, "-", C.rocks, "-",
  C.resistivity, C.nuclear, C.sonic, "-", C.nmr, C.invasion, "-", C.joint, C.layers, "-", C.undo, C.redo, "-", C.metric,
];
export const viewName = () => VIEWS.find(([id]) => id === viewNow(st()))?.[1] ?? "";
