// Project tree and Quick Info, on the left.
import { useMemo, useState, type ReactNode } from "react";
import { trackVisible, useHover, useStore, useWork } from "../model/store";
import { bedIndexAt } from "../physics/live";
import { tvdAt } from "../petro/curveops";
import { C, go, VIEWS, type Command } from "./commands";
import { Icon, type IconName } from "./Icons";
import { Check, sig } from "./kit";
import { applyTemplate, useTemplates } from "./templates";
import { useUi, depthUnit } from "./ui";

function Node(p: { label: ReactNode; icon?: IconName; bold?: boolean; open?: boolean; note?: ReactNode; on?: boolean; title?: string; dot?: string; act?: () => void; children?: ReactNode }) {
  const [open, setOpen] = useState(p.open ?? false);
  const leaf = p.children === undefined;
  return (
    <li role="treeitem" aria-expanded={leaf ? undefined : open} aria-selected={p.on}>
      <div className={p.on ? "node on" : "node"}>
        {leaf ? <span className="tw" /> : <button className="tw" aria-label={open ? "Fold" : "Unfold"} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"}</button>}
        <button className={p.bold ? "nl bold" : "nl"} title={p.title} onClick={() => (p.act ? p.act() : setOpen(!open))}>
          {p.icon && <Icon name={p.icon} size={16} />}{p.dot && <i className="swatch" style={{ background: p.dot }} />}<span>{p.label}</span>{p.note !== undefined && <em>{p.note}</em>}
        </button>
      </div>
      {!leaf && open && <ul role="group">{p.children}</ul>}
    </li>
  );
}
const run = (c: Command) => <Node key={c.name} label={c.name} icon={c.icon} act={c.run} />;

export function ProjectTree() {
  const s = useWork();
  const { pick, set } = useUi();
  const { list, last } = useTemplates();
  return (
    <ul className="tree" role="tree" aria-label="Project">
      <Node label={`Project: ${s.allWells().length > 1 ? `${s.allWells().length} wells` : s.name}`} bold open>
        <Node label="Wells" icon="well" open>
          {s.allWells().map((w) => {
            const d = w.data, here = w.id === s.activeWell, sets = [...new Set(d.field?.curves.map((c) => c.set ?? "Input") ?? [])];
            const to = (f: () => void) => () => { if (!here) s.switchWell(w.id); f(); };
            return (
              <Node key={`${w.id}${here}`} label={d.name} bold={here} open={here} on={here && pick.kind === "well"} act={to(() => set({ pick: { kind: "well" } }))}>
                {sets.map((k) => (
                  <Node key={k} label={k === "Input" ? "Input logs" : k} icon="tracks" open={k === "Input" && d.field!.curves.length <= 12} note={d.field!.curves.filter((c) => (c.set ?? "Input") === k).length}>
                    {d.field!.curves.filter((c) => (c.set ?? "Input") === k).map((c) => (
                      <Node key={c.mnemonic} label={c.mnemonic} title={c.description} dot={d.display[`f:${c.mnemonic}`]?.track ? d.display[`f:${c.mnemonic}`].color : "transparent"} on={here && pick.kind === "curve" && pick.name === c.mnemonic} act={to(() => set({ pick: { kind: "curve", name: c.mnemonic } }))} />
                    ))}
                  </Node>
                ))}
                <Node label="Earth model" icon="beds" note={`${d.model.beds.length} layers`} on={here && pick.kind === "model"} act={to(() => set({ pick: { kind: "model" } }))} />
                {d.field && <Node label="Formation zones" icon="rocks" note={d.zones.length} on={here && pick.kind === "zones"} act={to(() => set({ pick: { kind: "zones" } }))} />}
                {d.core.length > 0 && <Node label="Core" note={`${d.core.length} plugs`} icon="class" act={to(C.rocks.run)} />}
                {d.pressures.length > 0 && <Node label="Pressures" note={`${d.pressures.length} points`} icon="pressure" act={to(C.gradients.run)} />}
                {d.survey && <Node label="Well survey" note={`${d.survey.stations.length} stations`} icon="well" act={to(go("data", "Core and well path"))} />}
              </Node>
            );
          })}
        </Node>
        <Node label="Multiwell" icon="wells">{[C.corr, C.maps, C.cube].map(run)}</Node>
        <Node label="Crossplots" icon="crossplot">{[C.crossplot, C.pickett, C.stieber, C.hist].map(run)}</Node>
      </Node>
      <Node label="User settings" bold open>
        <Node label="Templates" icon="tracks" open>
          {VIEWS.map(([id, n]) => <Node key={id} label={n} on={s.trackView === id && !(last && id === "all")} act={() => { useTemplates.setState({ last: "" }); s.patch({ trackView: id }); }} />)}
          {list.map((t) => <Node key={t.name} label={t.name} on={last === t.name && s.trackView === "all"} act={() => applyTemplate(t.name)} />)}
        </Node>
      </Node>
    </ul>
  );
}

const Rows = ({ rows }: { rows: Array<[ReactNode, ReactNode]> }) => <table className="info"><tbody>{rows.map(([a, b], i) => <tr key={i}><td>{a}</td><td>{b}</td></tr>)}</tbody></table>;
/** Count, limits, mean and percentiles of the finite values inside an interval. */
export function statsOf(depths: ArrayLike<number>, values: ArrayLike<number>, limits: [number, number] | null) {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i]) && (!limits || (depths[i] >= limits[0] && depths[i] <= limits[1]))) v.push(values[i]);
  if (!v.length) return null;
  v.sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const q = (p: number) => { const k = p * (v.length - 1), i = Math.floor(k); return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (k - i); };
  return { n: v.length, min: v[0], max: v[v.length - 1], mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, v.length - 1)), p10: q(0.1), p50: q(0.5), p90: q(0.9) };
}

export function QuickInfo() {
  const s = useWork();
  const { pick, onlyIoo, set } = useUi();
  const lim = onlyIoo ? s.ioo : null;
  const c = pick.kind === "curve" ? s.field?.curves.find((x) => x.mnemonic === pick.name) : undefined;
  const st = useMemo(() => (c ? statsOf(c.depths, c.values, lim) : null), [c, lim]);
  const d = c && s.display[`f:${c.mnemonic}`];
  const shown = !!d?.track && trackVisible(s, d.track);
  const f = s.field;
  return (
    <div className="quick">
      <h2>Quick Info</h2>
      <Check label="Only interval of operation (IoO)" checked={onlyIoo} onChange={(v) => set({ onlyIoo: v })} />
      {c ? (
        <>
          <Rows rows={[
            [<b key="a">{c.mnemonic}</b>, c.unit.toLowerCase() || "no unit"], ...(c.description ? [["Description", c.description] as [string, string]] : []),
            ...(st ? ([["Samples", st.n], ["Minimum", sig(st.min, 4)], ["Maximum", sig(st.max, 4)], ["Mean", sig(st.mean, 4)], ["Std. deviation", sig(st.sd, 4)], ["P10, P50, P90", `${sig(st.p10)}, ${sig(st.p50)}, ${sig(st.p90)}`]] as Array<[string, ReactNode]>) : [["Samples", "none here"] as [string, string]]),
          ]} />
          <div className="row">
            <button onClick={() => { if (shown) return s.setDisplay(`f:${c.mnemonic}`, { track: null }); s.setDisplay(`f:${c.mnemonic}`, { track: d?.track ?? s.addTrack(c.mnemonic) }); }}>{shown ? "Take off tracks" : "Show on a track"}</button>
            {shown && <button onClick={() => set({ track: d!.track })}>Scale…</button>}
          </div>
        </>
      ) : pick.kind === "zones" && s.zones.length ? (
        <Rows rows={s.zones.map((z) => [z.name, `${sig(z.top, 6)} to ${sig(z.base, 6)} ft`])} />
      ) : pick.kind === "model" ? (
        <><Rows rows={[["Layers", s.model.beds.length], ["With composition", s.model.beds.filter((b) => b.comp).length], ["Borehole", `${sig(s.model.borehole.diameter)} in`], ["Dip", `${s.model.dip ?? 0}°`]]} /><div className="row"><button onClick={C.beds.run}>Layer table</button><button onClick={C.build.run} disabled={!f}>Detect boundaries</button></div></>
      ) : (
        <Rows rows={[["Well", <b key="a">{s.name}</b>], ...(f ? ([["Logged", `${f.top.toFixed(1)} to ${f.bottom.toFixed(1)} ft`], ["Curves", f.curves.length]] as Array<[string, ReactNode]>) : []), ["IoO", s.ioo ? `${s.ioo[0]} to ${s.ioo[1]} ft` : "whole log"], ["Layers", s.model.beds.length], ["Zones", s.zones.length]]} />
      )}
      <AtCursor />
    </div>
  );
}
function AtCursor() {
  const z = useHover((h) => h.depth);
  const survey = useStore((s) => s.survey);
  const zones = useStore((s) => s.zones);
  const model = useStore((s) => s.model);
  const metric = useUi((u) => u.metric);
  const u = depthUnit(metric);
  if (z == null) return <p className="hint">Point at the tracks to read depth, layer and values.</p>;
  const i = bedIndexAt(model.boundaries, z), b = model.beds[i];
  return (
    <>
      <h3>At the cursor</h3>
      <Rows rows={[["Measured depth", `${(z * u.k).toFixed(2)} ${u.name}`], ...(survey ? [["True vertical", `${(tvdAt(survey.path, z) * u.k).toFixed(2)} ${u.name}`] as [string, string]] : []), ["Zone", zones.find((q) => z >= q.top && z < q.base)?.name ?? "none"], ["Layer", `${i + 1}, Rt ${sig(b.rt)} Ω·m`]]} />
    </>
  );
}
