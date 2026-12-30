// Menu bar, tool buttons, and the row with the well, the vertical scale and the track template.
import { useEffect, useRef, useState } from "react";
import { useStore, useWork, viewNow, type TrackView } from "../model/store";
import { addWell, C, fitView, MENUS, setSpan, TOOLBAR, VIEWS, viewName, zoomBy, type Command, type Entry } from "./commands";
import { Icon } from "./Icons";
import { applyTemplate, removeTemplate, saveTemplate, useTemplates } from "./templates";
import { travelView, useTrail, useUi, type TrackTool } from "./ui";

export function MenuBar() {
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLElement>(null);
  const menus = MENUS;
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => !bar.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const focusItem = (by: number) => {
    const all = Array.from(bar.current?.querySelectorAll<HTMLButtonElement>(".menu-list button:not(:disabled)") ?? []);
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + by + all.length) % all.length]?.focus();
  };
  const top = (i: number) => bar.current?.querySelectorAll<HTMLButtonElement>(".menu > button")[i]?.focus();
  const onKey = (e: React.KeyboardEvent) => {
    const i = open ?? menus.findIndex((_, k) => bar.current?.querySelectorAll(".menu > button")[k] === document.activeElement);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const n = (i + (e.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length;
      if (open !== null) setOpen(n);
      top(n);
    } else if (e.key === "ArrowDown") {
      if (open === null) { setOpen(i); setTimeout(() => focusItem(1)); } else focusItem(1);
    } else if (e.key === "ArrowUp") focusItem(-1);
    else if (e.key === "Escape" && open !== null) { setOpen(null); top(i); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <nav className="menubar" ref={bar} aria-label="Menu" onKeyDown={onKey}>
      {menus.map(([name, items], i) => (
        <div className="menu" key={name}>
          <button className={open === i ? "on" : ""} aria-haspopup="menu" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} onPointerEnter={() => open !== null && setOpen(i)}>{name}</button>
          {open === i && <div className="menu-list" role="menu" aria-label={name}>{items().map((c, k) => (c === "-" ? <hr key={k} /> : <Item key={k} c={c} done={() => setOpen(null)} />))}</div>}
        </div>
      ))}
      <span className="grow" />
      <span className="brand">Well Log Sim</span>
    </nav>
  );
}
function Item({ c, done }: { c: Command; done: () => void }) {
  return (
    <button role={c.on ? "menuitemcheckbox" : "menuitem"} aria-checked={c.on?.()} disabled={c.off?.()} title={c.tip} onClick={() => { done(); c.run(); }}>
      <span className="mi">{c.on ? (c.on() ? "✓" : "") : c.icon && <Icon name={c.icon} size={16} />}</span>{c.name}{c.keys && <kbd>{c.keys}</kbd>}
    </button>
  );
}
function Tools({ items, className }: { items: Entry[]; className: string }) {
  return (
    <div className={className} role="toolbar" aria-label="Tools">
      {items.map((c, i) => (c === "-" ? <i key={i} className="sep" /> : <ToolButton key={i} c={c} />))}
    </div>
  );
}
function ToolButton({ c }: { c: Command }) {
  return <button className={c.on?.() ? "tb on" : "tb"} disabled={c.off?.()} aria-pressed={c.on?.()} aria-label={c.name} title={[c.name, c.keys && `(${c.keys})`, c.tip && `\n${c.tip}`].filter(Boolean).join(" ")} onClick={c.run}>{c.icon && <Icon name={c.icon} />}</button>;
}
export function ToolBar() {
  useWork();
  useUi();
  return <Tools items={TOOLBAR} className="toolbar" />;
}

// ---- Well, vertical scale and template ----
const RATIOS = [40, 100, 200, 240, 500, 600, 1000, 1200, 2000, 5000, 10000];
/** Feet of hole on one screen pixel at 1:1, at 96 pixels per inch. */
const FT_PER_PX = 1 / 96 / 12;
const bodyHeight = () => document.querySelector(".track-body")?.clientHeight ?? 600;
function ScalePick() {
  const span = useStore((s) => s.view.bottom - s.view.top);
  const [h, setH] = useState(600);
  useEffect(() => {
    const el = document.querySelector(".track-body");
    if (!el) return;
    const ro = new ResizeObserver(() => setH(bodyHeight()));
    ro.observe(el);
    return () => ro.disconnect();
  });
  const now = span / (h * FT_PER_PX), near = RATIOS.find((r) => Math.abs(r - now) < r * 0.002);
  return (
    <label>View:
      <select aria-label="Vertical scale" title="Depth scale of the tracks, from the screen's nominal 96 pixels per inch" value={near ?? "now"} onChange={(e) => (e.target.value === "all" ? fitView() : setSpan(+e.target.value * h * FT_PER_PX))}>
        {!near && <option value="now">1:{now.toFixed(2)}</option>}
        {RATIOS.map((r) => <option key={r} value={r}>1:{r}</option>)}
        <option value="all">Whole log</option>
      </select>
    </label>
  );
}
export function WellRow() {
  const s = useWork();
  const { list, last } = useTemplates();
  const [more, setMore] = useState(false);
  const value = last && s.trackView === "all" ? `t:${last}` : s.trackView;
  const ask = () => { const n = window.prompt("Save this track layout as", last || "My template")?.trim(); if (n) saveTemplate(n); };
  return (
    <div className="wellrow">
      <label>Well:
        <select aria-label="Well" value={s.activeWell} onChange={(e) => s.switchWell(e.target.value)}>{s.allWells().map((w) => <option key={w.id} value={w.id}>{w.data.name}</option>)}</select>
      </label>
      <button className="sq" title="Add an empty well. Opening a log file also adds one." aria-label="Add a well" onClick={addWell}>+</button>
      <ScalePick />
      {s.zones.length > 0 && (
        <label>Zone:
          <select aria-label="Go to zone" value="" onChange={(e) => { const z = s.zones.find((q) => q.id === e.target.value); if (z) { const p = Math.max(5, (z.base - z.top) * 0.1); s.setView({ top: z.top - p, bottom: z.base + p }); } }}>
            <option value="">Go to…</option>{s.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
        </label>
      )}
      <span className="grow" />
      <label>Template:
        <select aria-label="Track template" value={value} disabled={!s.field && !list.length} title={s.trackView === "auto" ? `Default follows the window in front. Now: ${viewName()}` : undefined}
          onChange={(e) => { const v = e.target.value; if (v.startsWith("t:")) applyTemplate(v.slice(2)); else { useTemplates.setState({ last: "" }); s.patch({ trackView: v as TrackView }); } }}>
          {VIEWS.map(([id, n]) => <option key={id} value={id}>{id === "auto" && s.field ? `Default (${VIEWS.find(([v]) => v === viewNow({ ...s, trackView: "auto" }))![1].toLowerCase()})` : n}</option>)}
          {list.length > 0 && <optgroup label="Saved">{list.map((t) => <option key={t.name} value={`t:${t.name}`}>{t.name}</option>)}</optgroup>}
        </select>
      </label>
      <button className="sq" title="Save these tracks as a template" aria-label="Save template" onClick={ask}>+</button>
      <div className="menu">
        <button className="sq" title="Template options" aria-label="Template options" aria-expanded={more} onClick={() => setMore(!more)}>…</button>
        {more && (
          <div className="menu-list right" role="menu" onPointerLeave={() => setMore(false)}>
            <Item c={{ name: "Save as template…", icon: "keep", run: ask }} done={() => setMore(false)} />
            <Item c={{ name: last ? `Delete ${last}` : "Delete template", off: () => !last, run: () => window.confirm(`Delete the template ${last}?`) && removeTemplate(last) }} done={() => setMore(false)} />
            <hr />
            <Item c={{ name: "Add a track", icon: "addtrack", run: () => useUi.getState().set({ track: s.addTrack() }) }} done={() => setMore(false)} />
            {[C.bounds, C.values, C.numbers].map((c) => <Item key={c.name} c={c} done={() => setMore(false)} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Buttons under the tracks ----
const tool = (id: TrackTool, name: string, icon: Command["icon"], tip: string): Command => ({ name, icon, tip, run: () => useUi.getState().set({ tool: useUi.getState().tool === id ? "pan" : id }), on: () => useUi.getState().tool === id });
const SELECT = [
  tool("pan", "Move", "pan", "Drag the tracks to move along the well"), tool("select", "Select a layer", "select", "Click a layer on any track"),
  tool("zoom", "Zoom to an interval", "zoombox", "Drag over the depths to fill the screen with"), tool("ioo", "Set the interval of operation", "ioo", "Drag over the depths to work on"),
];
const EDIT = [
  tool("add", "Add a boundary", "addbed", "Click where a new layer starts"), tool("move", "Move a boundary", "movebed", "Drag a boundary on any track"), tool("remove", "Remove a boundary", "delbed", "Click a boundary to merge its two layers"),
];
export function TrackTools() {
  useWork();
  useUi();
  const t = useTrail();
  const addTrack: Command = { name: "Add a track", icon: "addtrack", run: () => { const s = useStore.getState(); useUi.getState().set({ track: s.addTrack() }); s.patch({ trackView: "all" }); } };
  return (
    <div className="tracktools">
      <Tools className="toolrow" items={[C.crossplot, C.hist, "-", ...SELECT, C.bounds, "-", { name: "Zoom in", icon: "zoomin", keys: "+", run: () => zoomBy(1 / 1.5) }, { name: "Zoom out", icon: "zoomout", keys: "−", run: () => zoomBy(1.5) }, { name: "Whole log", icon: "whole", run: fitView }]} />
      <Tools className="toolrow" items={[addTrack, C.values, "-", ...EDIT, "-", { name: "Last view", icon: "back", off: () => !t.back, run: () => travelView("back") }, { name: "Next view", icon: "ahead", off: () => !t.ahead, run: () => travelView("ahead") }]} />
    </div>
  );
}
