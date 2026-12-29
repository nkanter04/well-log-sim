import { useEffect } from "react";
import { useStore } from "../model/store";
import { Num, Pick } from "./kit";
import { curveRows } from "./curveRows";

/** Settings for one track: name, width, order, curves with their scales, and shading. */
export function TrackMenu({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useStore();
  const t = s.tracks.find((x) => x.id === id);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  if (!t) return null;
  const all = curveRows(s);
  const here = all.filter((r) => s.display[r.key]?.track === id);
  const rest = all.filter((r) => s.display[r.key]?.track !== id);
  const curves = !t.kind || t.kind === "curves";
  const ends = [...here.map((r) => ({ id: r.key, name: r.label })), { id: "left", name: "Left edge" }, { id: "right", name: "Right edge" }];
  return (
    <div className="track-menu" role="dialog" aria-label="Track settings">
      <div className="row">
        <input className="num" value={t.title} aria-label="Track name" onChange={(e) => s.renameTrack(id, e.target.value)} />
        <button onClick={() => s.moveTrack(id, -1)} title="Move left" aria-label="Move left">←</button>
        <button onClick={() => s.moveTrack(id, 1)} title="Move right" aria-label="Move right">→</button>
        <button onClick={onClose} aria-label="Close">Done</button>
      </div>
      <label className="row">Width <input type="range" min={0.4} max={2.5} step={0.1} value={t.width ?? 1} onChange={(e) => s.setTrack(id, { width: +e.target.value })} /></label>
      {curves && (
        <>
          <table className="tbl">
            <thead><tr><th /><th>Curve</th><th>Left</th><th>Right</th><th>Log</th><th /></tr></thead>
            <tbody>
              {here.map((r) => {
                const d = s.display[r.key];
                return (
                  <tr key={r.key}>
                    <td><input type="color" value={d.color} aria-label={`${r.label} color`} onChange={(e) => s.setDisplay(r.key, { color: e.target.value })} /></td>
                    <td title={r.hint}>{r.label}</td>
                    <td><Num value={d.min} label="Left scale" onChange={(v) => s.setDisplay(r.key, { min: v })} /></td>
                    <td><Num value={d.max} label="Right scale" onChange={(v) => s.setDisplay(r.key, { max: v })} /></td>
                    <td><input type="checkbox" checked={d.log} aria-label="Log scale" onChange={(e) => s.setDisplay(r.key, e.target.checked && (d.min <= 0 || d.max <= 0) ? { log: true, min: 0.2, max: 2000 } : { log: e.target.checked })} /></td>
                    <td><button className="link" title="Take off this track" onClick={() => s.setDisplay(r.key, { track: null })}>×</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Pick value="" empty="Add a curve…" label="Add a curve" options={rest.map((r) => ({ id: r.key, name: `${r.label}${r.hint ? ` (${r.hint})` : ""}` }))} onChange={(k) => k && s.setDisplay(k, { track: id })} />
          <h4>Shading</h4>
          {(t.fills ?? []).map((f, i) => {
            const set = (p: Partial<typeof f>) => s.setTrack(id, { fills: t.fills!.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            return (
              <div className="row" key={i}>
                <input type="color" value={f.color} aria-label="Shading color" onChange={(e) => set({ color: e.target.value })} />
                <Pick value={f.a} options={ends} label="From" onChange={(a) => set({ a })} />
                <Pick value={f.when} label="When" options={[{ id: "left", name: "is left of" }, { id: "right", name: "is right of" }, { id: "both", name: "to" }]} onChange={(w) => set({ when: w as "left" })} />
                <Pick value={f.b} options={ends} label="To" onChange={(b) => set({ b })} />
                <button className="link" onClick={() => s.setTrack(id, { fills: t.fills!.filter((_, j) => j !== i) })}>×</button>
              </div>
            );
          })}
          <button className="link" onClick={() => s.setTrack(id, { fills: [...(t.fills ?? []), { a: here[0]?.key ?? "left", b: here[1]?.key ?? "right", color: "#f5c400", when: "both" }] })}>Add shading</button>
        </>
      )}
      {id !== "model" && <button className="link danger" onClick={() => { s.removeTrack(id); onClose(); }}>Remove track</button>}
    </div>
  );
}
