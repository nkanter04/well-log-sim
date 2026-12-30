// Each task opens in its own window over the tracks. Windows can be moved, resized, docked beside the tracks or folded away.
import { useEffect, useRef, useState } from "react";
import { useStore, useWork, type ModuleId } from "../model/store";
import { Num } from "./kit";
import { Icon, type IconName } from "./Icons";
import { useUi, type Geom } from "./ui";

export interface Mod { id: ModuleId; name: string; icon: IconName; panel: () => React.ReactNode; plot?: () => React.ReactNode; size?: [number, number]; /** The window holds nothing that depends on a well. */ loose?: boolean }
const BAR = 30;

export function Windows({ mods, desk }: { mods: Mod[]; desk: { w: number; h: number } }) {
  const open = useStore((s) => s.windows);
  return <>{mods.map((m) => { const z = open.indexOf(m.id); return z < 0 ? null : <TaskWindow key={m.id} m={m} z={z} front={z === open.length - 1} desk={desk} />; })}</>;
}

function TaskWindow({ m, z, front, desk }: { m: Mod; z: number; front: boolean; desk: { w: number; h: number } }) {
  const s = useWork();
  const saved = useUi((u) => u.geom[m.id]);
  const setGeom = useUi((u) => u.setGeom);
  const Panel = m.panel, PlotPane = m.plot;
  const [first] = useState<Geom>(() => {
    const w = m.size?.[0] ?? (m.plot ? 860 : 700), h = m.size?.[1] ?? 600, n = useStore.getState().windows.length - 1;
    return { x: Math.max(8, desk.w - w - 40 - 26 * (n % 5)), y: 12 + 26 * (n % 5), w, h };
  });
  const g = saved ?? first;
  useEffect(() => { if (!saved) setGeom(m.id, first); else if (saved.min) setGeom(m.id, { min: false }); }, []);
  const front2 = () => { if (!front) s.setModule(m.id); };
  const drag = (e: React.PointerEvent, kind: "move" | "size" | "dock") => {
    if ((e.target as HTMLElement).closest("button") || g.max) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, x0 = e.clientX, y0 = e.clientY, g0 = { ...g, x, y, w, h };
    el.setPointerCapture(e.pointerId);
    const mv = (q: PointerEvent) => {
      const dx = q.clientX - x0, dy = q.clientY - y0;
      if (kind === "dock") setGeom(m.id, { w: Math.max(320, g0.w - dx) });
      else if (kind === "size") setGeom(m.id, { w: Math.max(300, g0.w + dx), h: Math.max(180, g0.h + dy) });
      else if (g.dock) { if (Math.hypot(dx, dy) > 12) setGeom(m.id, { dock: false, x: g0.x + dx, y: Math.max(0, dy), h: Math.min(first.h, desk.h - 30) }); }
      else setGeom(m.id, { x: g0.x + dx, y: g0.y + dy });
    };
    el.addEventListener("pointermove", mv);
    const end = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  // Always inside the work area, whatever size the browser window has now.
  const small = desk.w < 820;
  const full = g.max || small;
  const w = full ? desk.w : Math.min(g.w, desk.w), h = full || g.dock ? desk.h : Math.min(g.h, desk.h);
  const x = full ? 0 : g.dock ? desk.w - w : Math.min(Math.max(g.x, 60 - w), desk.w - 90), y = full || g.dock ? 0 : Math.min(Math.max(g.y, 0), desk.h - BAR);
  const wide = w >= 620;
  return (
    <section className={`win ${front ? "front" : ""} ${g.dock ? "docked" : ""}`} role="dialog" aria-label={m.name} hidden={g.min} style={{ left: x, top: y, width: w, height: h, zIndex: 10 + z }} onPointerDownCapture={front2}>
      <header onPointerDown={(e) => drag(e, "move")} onDoubleClick={() => !small && setGeom(m.id, { max: !g.max })}>
        <Icon name={m.icon} size={16} /><b>{m.name}{!m.loose && ` :: ${s.name}`}</b>
        <button title="Fold away. The bar at the bottom brings it back." aria-label="Minimize" onClick={() => setGeom(m.id, { min: true })}>–</button>
        {!small && <button title={g.dock ? "Float over the tracks" : "Dock beside the tracks"} aria-label={g.dock ? "Float" : "Dock"} onClick={() => setGeom(m.id, g.dock ? { dock: false, x: first.x, y: first.y, h: first.h } : { dock: true, max: false, w: Math.min(w, Math.round(desk.w * 0.5)) })}>{g.dock ? "◱" : "◨"}</button>}
        {!small && <button title={g.max ? "Restore" : "Fill the work area"} aria-label={g.max ? "Restore" : "Maximize"} onClick={() => setGeom(m.id, { max: !g.max })}>{g.max ? "❐" : "□"}</button>}
        <button className="x" title="Close" aria-label="Close" onClick={() => s.closeWindow(m.id)}>×</button>
      </header>
      {!m.loose && <WellLine />}
      <div className={`win-body ${PlotPane ? (wide ? "two" : "over") : "solo"}`}>
        <div className="side" key={`${s.activeWell}`}><Panel /></div>
        {PlotPane && <div className="plots" key={`p-${s.activeWell}`}><PlotPane /></div>}
      </div>
      {!full && (g.dock ? <i className="size-dock" onPointerDown={(e) => drag(e, "dock")} /> : <i className="size" onPointerDown={(e) => drag(e, "size")} />)}
    </section>
  );
}
function WellLine() {
  const s = useWork();
  return (
    <div className="well-line">
      <label>Well: <select aria-label="Well" value={s.activeWell} onChange={(e) => s.switchWell(e.target.value)}>{s.allWells().map((w) => <option key={w.id} value={w.id}>{w.data.name}</option>)}</select></label>
      {s.field && <button title="Interval of operation. Runs, plots and statistics that offer it are limited to these depths." onClick={() => useUi.getState().set({ iooOpen: true })}>IoO: {s.ioo ? `${s.ioo[0]} to ${s.ioo[1]} ft` : "whole log"}</button>}
    </div>
  );
}

/** Open windows, along the bottom. */
export function TaskBar({ mods }: { mods: Mod[] }) {
  const s = useWork();
  const { geom, setGeom } = useUi();
  const list = mods.filter((m) => s.windows.includes(m.id));
  return <>{list.map((m) => {
    const min = geom[m.id]?.min, front = !min && s.windows[s.windows.length - 1] === m.id;
    return <button key={m.id} className={front ? "task on" : "task"} aria-pressed={front} onClick={() => { if (front) return setGeom(m.id, { min: true }); setGeom(m.id, { min: false }); s.setModule(m.id); }}><Icon name={m.icon} size={14} />{m.name}</button>;
  })}</>;
}

/** Limits of the depths to work on. */
export function IooDialog() {
  const s = useWork();
  const { iooOpen, set } = useUi();
  const [t, setT] = useState<[number, number]>([0, 0]);
  const box = useRef<HTMLDivElement>(null);
  const all: [number, number] = s.field ? [s.field.top, s.field.bottom] : [s.view.top, s.view.bottom];
  useEffect(() => { if (iooOpen) { setT(s.ioo ?? [+all[0].toFixed(2), +all[1].toFixed(2)]); box.current?.querySelector("input")?.focus(); } }, [iooOpen]);
  if (!iooOpen) return null;
  const done = () => set({ iooOpen: false });
  const ok = t[1] > t[0];
  const v = useStore.getState().view;
  return (
    <div className="ask" role="dialog" aria-modal="true" aria-label="Interval of operation" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") done(); }}>
      <div ref={box} className="ioo">
        <h2>Interval of operation</h2>
        <p className="hint">Limits simulations, inversions, crossplots and Quick Info to part of the well. The interpretation and net pay still cover the whole log and its zones.</p>
        <div className="row"><label>Top (ft) <Num value={t[0]} digits={8} label="Top" onChange={(x) => setT([x, t[1]])} /></label><label>Base (ft) <Num value={t[1]} digits={8} label="Base" onChange={(x) => setT([t[0], x])} /></label></div>
        <div className="row wrap">
          <button onClick={() => setT([+v.top.toFixed(2), +v.bottom.toFixed(2)])}>Visible interval</button>
          {s.zones.map((z) => <button key={z.id} onClick={() => setT([z.top, z.base])}>{z.name}</button>)}
          <button onClick={() => { set({ tool: "ioo" }); done(); s.setStatus("Drag over the tracks to set the interval of operation"); }}>Drag on the tracks</button>
        </div>
        {!ok && <p className="err">The base must be below the top.</p>}
        <div className="row"><button onClick={() => { s.patch({ ioo: null }); done(); }}>Use the whole log</button><span className="grow" /><button className="primary" disabled={!ok} onClick={() => { s.patch({ ioo: [t[0], t[1]] }); done(); }}>Set</button><button onClick={done}>Cancel</button></div>
      </div>
    </div>
  );
}
