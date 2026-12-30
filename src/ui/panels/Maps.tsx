// Maps, volumes and a 3D view of zones across wells.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { snapshot, useStore, useWork } from "../../model/store";
import type { WellHead } from "../../model/well";
import { buildLayer, gridFor, place, PROPS, type Layer, type Prop, type Site } from "../../model/fieldmap";
import { ACRE, contour, sample, standardGas, stockTankOil, type KrigeOptions } from "../../petro/surface";
import { findCol, parseTable } from "../../las/table";
import { Check, download, f, Grid, Hint, loadTable, Num, NumField, PickField, Section, sig, toCsv } from "../kit";
import { niceStep } from "../LogTrack";
import { ramp } from "../Plot";

interface MS {
  zone: string; prop: Prop; metres: boolean; model: KrigeOptions["model"]; range: number; trend: boolean; reach: number; contact: Record<string, number | null>;
  fluid: "oil" | "gas"; bo: number; bg: number; vx: number; yaw: number; pitch: number; zoom: number; hide: string[]; plane: boolean; set: (p: Partial<MS>) => void;
}
export const useMaps = create<MS>((set) => ({
  zone: "", prop: "top", metres: false, model: "spherical", range: 0, trend: true, reach: 0, contact: {}, fluid: "oil", bo: 1.25, bg: 0.004,
  vx: 12, yaw: -35, pitch: 28, zoom: 1, hide: [], plane: true, set: (p) => set(p),
}));

export function setHead(id: string, head: WellHead | null) {
  const s = useStore.getState();
  if (id === s.activeWell) s.patch({ head });
  else useStore.setState({ wells: s.wells.map((w) => (w.id === id ? { ...w, data: { ...w.data, head } } : w)) });
}
const located = (h: WellHead | null): h is WellHead => !!h && Number.isFinite(h.x) && Number.isFinite(h.y);

/** Everything the panel and both views need, rebuilt only when wells or settings change. */
export function useField(off: string[]) {
  const s = useWork();
  const q = useMaps();
  const wells = useMemo(() => (s.wells.some((w) => w.id === s.activeWell) ? s.wells.map((w) => (w.id === s.activeWell ? { ...w, data: snapshot(s) } : w)) : [...s.wells, { id: s.activeWell, data: snapshot(s) }]).filter((w) => w.data.field),
    [s.wells, s.activeWell, s.field, s.zones, s.head, s.survey, s.interp.cut, s.name]);
  const sites: Site[] = useMemo(() => wells.filter((w) => !off.includes(w.id) && located(w.data.head)).map((w) => ({ id: w.id, name: w.data.name, x: w.data.head!.x, y: w.data.head!.y, data: w.data })), [wells, off]);
  const zones = useMemo(() => [...new Set(sites.flatMap((x) => x.data.zones.map((z) => z.name)))], [sites]);
  const extent = useMemo(() => {
    const p = sites.flatMap((x) => [{ x: x.x, y: x.y }, ...x.data.zones.map((z) => place(x.data, z.top))]);
    if (!p.length) return null;
    const d = Math.max(Math.max(...p.map((a) => a.x)) - Math.min(...p.map((a) => a.x)), Math.max(...p.map((a) => a.y)) - Math.min(...p.map((a) => a.y)), 1000);
    return { d, spec: gridFor(p, d * 0.2) };
  }, [sites]);
  const range = q.range || (extent ? +(extent.d * 0.9).toPrecision(2) : 0), reach = q.reach || (extent ? +(extent.d * 0.3).toPrecision(2) : 0);
  const { layers, error } = useMemo(() => {
    if (!extent) return { layers: [] as Layer[], error: "" };
    try {
      return { layers: zones.map((z) => buildLayer(sites, z, extent.spec, { model: q.model, range, trend: q.trend }, q.contact[z] ?? null, reach)).filter((l): l is Layer => !!l), error: "" };
    } catch (e) { return { layers: [] as Layer[], error: e instanceof Error ? e.message : String(e) }; }
  }, [sites, zones, extent, q.model, range, q.trend, q.contact, reach]);
  // Surfaces of one zone at a time in order of depth.
  const order = [...layers].sort((a, b) => a.points[0].top - b.points[0].top);
  return { s, q, wells, sites, zones, layers: order, layer: order.find((l) => l.zone === q.zone) ?? order[0], range, reach, error };
}

export function MapsPanel({ off, three }: { off: string[]; three: boolean }) {
  const { s, q, wells, sites, layers, layer, range, reach, error } = useField(off);
  const k = q.metres ? 3.28084 : 1, u = q.metres ? "m" : "ft";
  const edit = (id: string, h: WellHead | null, p: Partial<WellHead>) => setHead(id, { ...(h ?? { x: NaN, y: NaN, kb: 0 }), ...p });
  const load = async () => {
    const r = await loadTable("well positions", (t) => {
      const lines = t.split(/\r?\n/).filter((l) => l.trim());
      const tab = parseTable(t), sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
      const n = findCol(tab, /well|name/i), x = findCol(tab, /^x|east/i), y = findCol(tab, /^y|north/i), b = findCol(tab, /kb|elev|datum/i);
      if (n < 0 || x < 0 || y < 0) throw new Error("the table needs columns for well, X and Y");
      const text = lines.slice(1).map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, "")));
      const m = (i: number) => (/\(\s*m\s*\)|_m$/i.test(tab.head[i]) || (i !== b && q.metres) ? 3.28084 : 1);
      return text.map((c) => ({ name: c[n], x: +c[x] * m(x), y: +c[y] * m(y), kb: b >= 0 && c[b] !== "" ? +c[b] * m(b) : NaN })).filter((c) => Number.isFinite(c.x) && Number.isFinite(c.y));
    }, (x) => x.length);
    if (!r) return;
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
    let n = 0;
    for (const w of wells) {
      const h = r.value.find((v) => norm(v.name) === norm(w.data.name));
      if (h) { setHead(w.id, { x: h.x, y: h.y, kb: Number.isFinite(h.kb) ? h.kb : w.data.head?.kb ?? 0 }); n++; }
    }
    s.setStatus(n ? `Placed ${n} of ${wells.length} wells from ${r.from}` : `No well name in ${r.from} matches an open well`);
  };
  const vol = layers.filter((l) => l.volume);
  const place1 = (l: Layer) => (q.fluid === "oil" ? stockTankOil(l.volume!.hcpv, q.bo) / 1e6 : standardGas(l.volume!.hcpv, q.bg) / 1e9);
  const pu = q.fluid === "oil" ? "million STB" : "billion scf";
  const cz = layer ? q.contact[layer.zone] ?? null : null;
  const noPay = layer && !layer.points.some((p) => Number.isFinite(p.hpt));
  return (
    <>
      <Section title="Well positions" note={`${sites.length} of ${wells.length} on the map`} open={sites.length < 3}>
        <div className="scroll"><table className="tbl"><thead><tr><th>Well</th><th>East ({u})</th><th>North ({u})</th><th title="Height of the depth reference above sea level">Datum (ft)</th></tr></thead><tbody>
          {wells.map((w) => {
            const h = w.data.head;
            return <tr key={w.id}><td title={w.data.name}>{w.data.name}</td>
              <td><Num value={h ? h.x / k : NaN} digits={9} label={`${w.data.name} east`} onChange={(v) => edit(w.id, h, { x: v * k })} /></td>
              <td><Num value={h ? h.y / k : NaN} digits={9} label={`${w.data.name} north`} onChange={(v) => edit(w.id, h, { y: v * k })} /></td>
              <td><Num value={h?.kb} digits={6} label={`${w.data.name} datum`} onChange={(v) => edit(w.id, h, { kb: v })} /></td></tr>;
          })}
        </tbody></table></div>
        <div className="row"><button onClick={load}>Load positions…</button><Check label="Metres" checked={q.metres} onChange={(v) => q.set({ metres: v })} /></div>
        <Hint>Read from the file header when it has coordinates. Latitude and longitude become UTM. Deviated wells are mapped where the path meets each zone.</Hint>
      </Section>
      {layer && <Section title={three ? "Layers" : "Map"} note={`${layer.points.length} wells in ${layer.zone}`}>
        <Grid>
          <PickField label="Zone" value={layer.zone} options={layers.map((l) => l.zone)} onChange={(v) => q.set({ zone: v })} />
          <PickField label={three ? "Color by" : "Show"} value={q.prop} options={PROPS.map((p) => ({ id: p.id, name: p.name }))} onChange={(v) => q.set({ prop: v as Prop })} />
          <NumField label="Contact" unit="ft below sea level" value={cz} digits={7} title={`Hydrocarbon-water contact of ${layer.zone}`} onChange={(v) => q.set({ contact: { ...q.contact, [layer.zone]: v } })} />
          <NumField label="Stop this far from wells" unit="ft" value={reach} min={1} onChange={(v) => q.set({ reach: v })} />
        </Grid>
        {cz !== null && <button className="link" onClick={() => q.set({ contact: { ...q.contact, [layer.zone]: null } })}>Remove the contact of {layer.zone}</button>}
        {three && <>
          <NumField label="Vertical stretch" value={q.vx} min={1} max={200} onChange={(v) => q.set({ vx: v })} />
          <div className="row wrap">{layers.map((l) => <Check key={l.zone} label={l.zone} checked={!q.hide.includes(l.zone)} onChange={(v) => q.set({ hide: v ? q.hide.filter((x) => x !== l.zone) : [...q.hide, l.zone] })} />)}
            <Check label="Contact" checked={q.plane} onChange={(v) => q.set({ plane: v })} /></div>
          <Hint>Drag to turn, wheel to zoom.</Hint>
        </>}
        {noPay && <Hint>Run the interpretation in each well to map pay, porosity and saturation.</Hint>}
      </Section>}
      {layer && <Section title="Surface between wells" open={false}>
        <Grid>
          <PickField label="Variogram" value={q.model} options={[{ id: "spherical", name: "Spherical" }, { id: "exponential", name: "Exponential" }, { id: "gaussian", name: "Gaussian (smooth)" }]} onChange={(v) => q.set({ model: v as "spherical" })} />
          <NumField label="Range" unit="ft" value={range} min={10} onChange={(v) => q.set({ range: v })} />
        </Grid>
        <Check label="Follow a tilted plane away from wells" checked={q.trend} onChange={(v) => q.set({ trend: v })} />
        <Hint>Kriging passes through every well. A handful of wells cannot define the range, so try short and long ones and see how much the volume moves. The plane needs four wells and applies to the depth map only.</Hint>
      </Section>}
      {error && <Hint>Could not map the wells: {error}.</Hint>}
      {vol.length > 0 && <Section title="In place" note={pu}>
        <Grid>
          <PickField label="Fluid" value={q.fluid} options={[{ id: "oil", name: "Oil" }, { id: "gas", name: "Gas" }]} onChange={(v) => q.set({ fluid: v as "oil" })} />
          {q.fluid === "oil" ? <NumField label="Bo" unit="rb/STB" value={q.bo} min={0.9} max={5} onChange={(v) => q.set({ bo: v })} /> : <NumField label="Bg" unit="rcf/scf" value={q.bg} min={0.0005} max={0.2} onChange={(v) => q.set({ bg: v })} />}
        </Grid>
        <div className="scroll"><table className="tbl"><thead><tr><th>Zone</th><th>Acres</th><th>Rock (acre-ft)</th><th>{pu}</th></tr></thead><tbody>
          {vol.map((l) => <tr key={l.zone}><td>{l.zone}</td><td>{f(l.volume!.area / ACRE, 0)}</td><td>{f(l.volume!.bulk / ACRE, 0)}</td><td>{sig(place1(l))}</td></tr>)}
          {vol.length > 1 && <tr><td>Total</td><td /><td /><td>{sig(vol.reduce((a, l) => a + place1(l), 0))}</td></tr>}
        </tbody></table></div>
        <button className="link" onClick={() => download("in_place.csv", toCsv([["Zone", "Contact (ft below sea level)", "Area (acres)", "Rock volume (acre-ft)", "Hydrocarbon pore volume (acre-ft)", `In place (${pu})`], ...vol.map((l) => [l.zone, q.contact[l.zone] ?? "none", l.volume!.area / ACRE, l.volume!.bulk / ACRE, l.volume!.hcpv / ACRE, place1(l)])]), "text/csv")}>Save table</button>
        {layer?.volume && <button className="link" onClick={() => {
          const g = layer.maps.top.spec, rows: Array<Array<string | number>> = [["East (ft)", "North (ft)", ...PROPS.map((p) => `${p.name} (${p.unit})`)]];
          for (let i = 0; i < g.nx * g.ny; i++) if (layer.inside[i]) rows.push([g.x0 + (i % g.nx) * g.dx, g.y0 + Math.floor(i / g.nx) * g.dy, ...PROPS.map((p) => layer.maps[p.id].v[i])]);
          download(`${layer.zone}_grid.csv`, toCsv(rows), "text/csv");
        }}>Save grid of {layer.zone}</button>}
        <Hint>Rock above the contact, inside the chosen distance from wells. Without a contact the full zone counts, with the water leg handled by each well's cutoffs.</Hint>
      </Section>}
    </>
  );
}

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "#888";
function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = cv.current;
    if (!c || !size.w || !size.h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.font = "12px system-ui, sans-serif";
    draw(g, size.w, size.h);
  });
  return { box, cv, size };
}
const limits = (v: ArrayLike<number>, on: Uint8Array): [number, number] => {
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < v.length; i++) if (on[i] && Number.isFinite(v[i])) { a = Math.min(a, v[i]); b = Math.max(b, v[i]); }
  if (!(b > a)) { const m = Number.isFinite(a) ? a : 0, e = Math.max(1e-3, Math.abs(m) * 0.01); return [m - e, m + e]; }
  return [a, b];
};
function scaleBar(g: CanvasRenderingContext2D, name: string, unit: string, lo: number, hi: number, digits: number, w: number) {
  const x = w - 214, W = 190;
  g.fillStyle = css("--panel"); g.globalAlpha = 0.88; g.fillRect(x - 12, 10, W + 24, 58); g.globalAlpha = 1;
  g.fillStyle = css("--text"); g.textAlign = "left"; g.textBaseline = "top"; g.font = "600 12px system-ui, sans-serif"; g.fillText(name, x, 16, W);
  for (let i = 0; i < W; i++) { g.fillStyle = ramp(i / W); g.fillRect(x + i, 34, 1.5, 10); }
  g.font = "11px system-ui, sans-serif"; g.fillStyle = css("--text-dim");
  g.fillText(lo.toFixed(digits), x, 49); g.textAlign = "right"; g.fillText(hi.toFixed(digits), x + W, 49); g.textAlign = "center"; g.fillText(unit, x + W / 2, 49, W - 70);
}
const halo = (g: CanvasRenderingContext2D, t: string, x: number, y: number) => {
  g.lineWidth = 3; g.lineJoin = "round"; g.strokeStyle = css("--panel"); g.strokeText(t, x, y); g.fillStyle = css("--text"); g.fillText(t, x, y);
};
const short = (n: string) => n.replace(/\s*\(synthetic\)/i, "");
const Nothing = ({ n }: { n: number }) => <div className="empty">{n ? "Set zones with the same names in these wells (Logs, Formation zones) to map them." : "Give at least one well a position in the panel to draw a map. Three or more make it useful."}</div>;

export function MapView({ off }: { off: string[] }) {
  const { q, layer, sites } = useField(off);
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null);
  const M = { l: 70, r: 20, t: 80, b: 44 };
  const view = (w: number, h: number) => {
    const g = layer!.maps.top.spec, W = (g.nx - 1) * g.dx, H = (g.ny - 1) * g.dy;
    const k = Math.min((w - M.l - M.r) / W, (h - M.t - M.b) / H), ox = M.l + (w - M.l - M.r - k * W) / 2, oy = M.t + (h - M.t - M.b + k * H) / 2;
    return { k, X: (x: number) => ox + (x - g.x0) * k, Y: (y: number) => oy - (y - g.y0) * k, inv: (a: number, b: number) => [g.x0 + (a - ox) / k, g.y0 + (oy - b) / k] };
  };
  const p = PROPS.find((x) => x.id === q.prop)!;
  const { box, cv, size } = useCanvas((g, w, h) => {
    if (!layer) return;
    const surf = layer.maps[q.prop], { spec } = surf, { X, Y, k } = view(w, h);
    const [lo, hi] = limits(surf.v, layer.inside);
    const img = document.createElement("canvas"), up = 4;
    img.width = (spec.nx - 1) * up; img.height = (spec.ny - 1) * up;
    const id = new ImageData(img.width, img.height), mask = { spec, v: Float64Array.from(layer.inside) };
    for (let j = 0; j < img.height; j++) for (let i = 0; i < img.width; i++) {
      const x = spec.x0 + ((i + 0.5) / up) * spec.dx, y = spec.y0 + ((j + 0.5) / up) * spec.dy, v = sample(surf, x, y);
      if (!Number.isFinite(v) || sample(mask, x, y) < 0.5) continue;
      const c = ramp((v - lo) / (hi - lo)).match(/\d+/g)!, o = 4 * ((img.height - 1 - j) * img.width + i);
      id.data[o] = +c[0]; id.data[o + 1] = +c[1]; id.data[o + 2] = +c[2]; id.data[o + 3] = 235;
    }
    img.getContext("2d")!.putImageData(id, 0, 0);
    const x1 = spec.x0 + (spec.nx - 1) * spec.dx, y1 = spec.y0 + (spec.ny - 1) * spec.dy;
    g.fillStyle = css("--track-bg"); g.fillRect(X(spec.x0), Y(y1), X(x1) - X(spec.x0), Y(spec.y0) - Y(y1));
    g.drawImage(img, X(spec.x0), Y(y1), X(x1) - X(spec.x0), Y(spec.y0) - Y(y1));
    // Coordinates along the frame.
    const c = q.metres ? 3.28084 : 1, st = niceStep(((x1 - spec.x0) / c) / Math.max(2, ((x1 - spec.x0) * k) / 130)) * c;
    g.fillStyle = css("--text-dim"); g.strokeStyle = css("--grid"); g.lineWidth = 1; g.font = "11px system-ui, sans-serif";
    for (let x = Math.ceil(spec.x0 / st) * st; x <= x1; x += st) { g.beginPath(); g.moveTo(X(x), Y(y1)); g.lineTo(X(x), Y(spec.y0)); g.stroke(); g.textAlign = "center"; g.textBaseline = "top"; g.fillText((x / c).toFixed(0), X(x), Y(spec.y0) + 6); }
    for (let y = Math.ceil(spec.y0 / st) * st; y <= y1; y += st) { g.beginPath(); g.moveTo(X(spec.x0), Y(y)); g.lineTo(X(x1), Y(y)); g.stroke(); g.textAlign = "right"; g.textBaseline = "middle"; g.fillText((y / c).toFixed(0), X(spec.x0) - 6, Y(y)); }
    g.strokeStyle = css("--border"); g.strokeRect(X(spec.x0), Y(y1), X(x1) - X(spec.x0), Y(spec.y0) - Y(y1));
    g.textAlign = "center"; g.textBaseline = "top"; g.fillText(`East (${q.metres ? "m" : "ft"})`, (X(spec.x0) + X(x1)) / 2, Y(spec.y0) + 22);
    // Contours, only where the map is drawn.
    const lines = (lv: number, dash: number[], width: number, color: string) => {
      g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash); g.beginPath();
      const s = contour(surf, lv).filter((e) => sample(mask, (e[0] + e[2]) / 2, (e[1] + e[3]) / 2) >= 0.5);
      for (const e of s) { g.moveTo(X(e[0]), Y(e[1])); g.lineTo(X(e[2]), Y(e[3])); }
      g.stroke(); g.setLineDash([]);
      return s;
    };
    const ds = niceStep((hi - lo) / 8), dg = Math.max(0, Math.ceil(-Math.log10(ds) - 1e-9));
    const used: Array<[number, number]> = layer.points.map((q1) => [X(q1.x), Y(q1.y)]);
    for (let n = Math.ceil(lo / ds + 1e-6); n * ds < hi; n++) {
      const s = lines(n * ds, [], 1, "rgba(10, 24, 52, 0.55)");
      // Label each contour once, away from wells and other labels.
      const e = s.find((v) => used.every((o) => Math.hypot(o[0] - X(v[0]), o[1] - Y(v[1])) > 46) && X(v[0]) > X(spec.x0) + 20 && X(v[0]) < X(x1) - 20);
      if (e) { const a = X(e[0]), b = Y(e[1]); used.push([a, b]); g.font = "11px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; halo(g, (n * ds).toFixed(dg), a, b); }
    }
    const cz = q.contact[layer.zone] ?? null;
    if (cz !== null) {
      const top = layer.maps.top, s = contour(top, cz).filter((e) => sample(mask, (e[0] + e[2]) / 2, (e[1] + e[3]) / 2) >= 0.5);
      g.strokeStyle = css("--s2"); g.lineWidth = 2.5; g.beginPath();
      for (const e of s) { g.moveTo(X(e[0]), Y(e[1])); g.lineTo(X(e[2]), Y(e[3])); }
      g.stroke();
      if (s.length) { const e = s[Math.floor(s.length / 3)]; g.textAlign = "center"; g.textBaseline = "middle"; halo(g, "Contact", X(e[0]), Y(e[1])); }
    }
    // Wells: head, path in map view, and where each meets the zone.
    for (const s of sites) {
      const pt = layer.points.find((z) => z.id === s.id);
      g.strokeStyle = css("--text"); g.lineWidth = 1.5;
      if (pt && Math.hypot(pt.x - s.x, pt.y - s.y) * k > 4) { g.beginPath(); g.moveTo(X(s.x), Y(s.y)); g.lineTo(X(pt.x), Y(pt.y)); g.stroke(); g.fillStyle = css("--panel"); g.beginPath(); g.arc(X(s.x), Y(s.y), 3.5, 0, 7); g.fill(); g.stroke(); }
      const a = X(pt?.x ?? s.x), b = Y(pt?.y ?? s.y);
      g.fillStyle = css("--text"); g.beginPath(); g.arc(a, b, 5, 0, 7); g.fill(); g.strokeStyle = css("--panel"); g.stroke();
      const v = pt && q.prop !== "topSd" ? pt[q.prop as "top"] : NaN;
      g.font = "600 12px system-ui, sans-serif"; g.textAlign = "left"; g.textBaseline = "bottom"; halo(g, short(s.name), a + 8, b - 1);
      g.font = "11px system-ui, sans-serif"; g.textBaseline = "top"; halo(g, pt ? (Number.isFinite(v) ? v.toFixed(p.digits) : "") : "zone not set", a + 8, b + 1);
    }
    g.fillStyle = css("--text"); g.font = "600 14px system-ui, sans-serif"; g.textAlign = "left"; g.textBaseline = "top"; g.fillText(`${layer.zone}: ${p.name.toLowerCase()}`, 16, 16);
    g.font = "12px system-ui, sans-serif"; g.fillStyle = css("--text-dim"); g.fillText(`Kriged from ${layer.points.length} well${layer.points.length > 1 ? "s" : ""}`, 16, 36);
    scaleBar(g, p.name, p.unit, lo, hi, p.digits, w);
  });
  const move = (e: React.PointerEvent) => {
    if (!layer) return;
    const r = box.current!.getBoundingClientRect(), a = e.clientX - r.left, b = e.clientY - r.top, [x, y] = view(size.w, size.h).inv(a, b);
    const v = sample(layer.maps[q.prop], x, y), sd = sample(layer.maps.topSd, x, y);
    setTip(Number.isFinite(v) ? { x: a, y: b, t: `${v.toFixed(p.digits)} ${p.unit}${q.prop === "top" ? `, ± ${sd.toFixed(0)}` : ""}` } : null);
  };
  return (
    <section className="wells-view" ref={box} onPointerMove={move} onPointerLeave={() => setTip(null)}>
      {layer ? <canvas ref={cv} className="layer" role="img" aria-label={`Map of ${p.name.toLowerCase()} for ${layer.zone}`} /> : <Nothing n={sites.length} />}
      {layer && tip && <div className="map-tip" style={{ left: Math.min(tip.x + 14, size.w - 220), top: tip.y + 14 }}>{tip.t}</div>}
      {layer && <button className="map-save" onClick={() => cv.current!.toBlob((b) => b && download(`${layer.zone}_${q.prop}.png`, b))}>Save image</button>}
    </section>
  );
}

export function View3D({ off }: { off: string[] }) {
  const { q, layers, sites } = useField(off);
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const shown = layers.filter((l) => !q.hide.includes(l.zone));
  const p = PROPS.find((x) => x.id === q.prop)!;
  const { box, cv } = useCanvas((g, w, h) => {
    if (!shown.length) return;
    const spec = shown[0].maps.top.spec, W = (spec.nx - 1) * spec.dx, H = (spec.ny - 1) * spec.dy;
    const zs = shown.flatMap((l) => [...limits(l.maps.top.v, l.inside), ...limits(l.maps.base.v, l.inside)]), z0 = Math.min(...zs), z1 = Math.max(...zs), zm = (z0 + z1) / 2;
    const cy = Math.cos((q.yaw * Math.PI) / 180), sy = Math.sin((q.yaw * Math.PI) / 180), cp = Math.cos((q.pitch * Math.PI) / 180), sp = Math.sin((q.pitch * Math.PI) / 180);
    const k = (q.zoom * Math.min(w, h * 1.5) * 0.72) / Math.hypot(W, H);
    // Orthographic: screen x, screen y, distance away from the viewer.
    const P = (x: number, y: number, z: number): [number, number, number] => {
      const a = x - spec.x0 - W / 2, b = y - spec.y0 - H / 2, c = (z - zm) * q.vx, u = a * cy + b * sy, v = -a * sy + b * cy;
      return [w / 2 + u * k, h * 0.56 + (c * cp - v * sp) * k, v * cp + c * sp];
    };
    type Item = { d: number; draw: () => void };
    const items: Item[] = [];
    const lim = limits(shown.length === 1 ? shown[0].maps[q.prop].v : Float64Array.from(shown.flatMap((l) => Array.from(l.maps[q.prop].v).filter((_, i) => l.inside[i]))), shown.length === 1 ? shown[0].inside : new Uint8Array(1e6).fill(1));
    const light = (c: string, s: number) => `rgb(${c.match(/\d+/g)!.map((v) => Math.round(Math.min(255, +v * s))).join(",")})`;
    const ST = 1;
    const face = (l: Layer, key: "top" | "base") => {
      const v = l.maps[key].v, val = l.maps[q.prop].v;
      for (let j = 0; j + ST < spec.ny; j += ST) for (let i = 0; i + ST < spec.nx; i += ST) {
        const n = [j * spec.nx + i, j * spec.nx + i + ST, (j + ST) * spec.nx + i + ST, (j + ST) * spec.nx + i];
        if (!n.every((m) => l.inside[m])) continue;
        const c = n.map((m) => P(spec.x0 + (m % spec.nx) * spec.dx, spec.y0 + Math.floor(m / spec.nx) * spec.dy, v[m]));
        // Shading from the slope, exaggerated like the view.
        const gx = ((v[n[1]] - v[n[0]]) * q.vx) / spec.dx, gy = ((v[n[3]] - v[n[0]]) * q.vx) / spec.dy;
        const s = (0.35 * gx + 0.25 * gy + 0.9) / Math.hypot(gx, gy, 1);
        const t = n.reduce((a, m) => a + val[m], 0) / 4;
        const color = Number.isFinite(t) ? light(ramp((t - lim[0]) / (lim[1] - lim[0])), key === "top" ? 0.72 + 0.4 * s : 0.62) : css("--border");
        items.push({ d: c.reduce((a, m) => a + m[2], 0) / 4, draw: () => { g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 0.7; g.beginPath(); c.forEach((m, e) => (e ? g.lineTo(m[0], m[1]) : g.moveTo(m[0], m[1]))); g.closePath(); g.fill(); g.stroke(); } });
        // Side walls close the layer at its edge.
        if (key === "top") for (const [a, b, oi, oj] of [[0, 1, 0, -1], [1, 2, 1, 0], [2, 3, 0, 1], [3, 0, -1, 0]] as const) {
          const ni = i + oi * ST, nj = j + oj * ST;
          const open = ni < 0 || nj < 0 || ni + ST >= spec.nx || nj + ST >= spec.ny || ![nj * spec.nx + ni, nj * spec.nx + ni + ST, (nj + ST) * spec.nx + ni + ST, (nj + ST) * spec.nx + ni].every((m) => l.inside[m]);
          if (!open) continue;
          const bs = l.maps.base.v, lo = [n[b], n[a]].map((m) => P(spec.x0 + (m % spec.nx) * spec.dx, spec.y0 + Math.floor(m / spec.nx) * spec.dy, bs[m]));
          const poly = [c[a], c[b], ...lo], wall = Number.isFinite(t) ? light(ramp((t - lim[0]) / (lim[1] - lim[0])), oi ? 0.8 : 0.7) : css("--border");
          items.push({ d: poly.reduce((x, m) => x + m[2], 0) / 4, draw: () => { g.fillStyle = wall; g.strokeStyle = wall; g.lineWidth = 0.7; g.beginPath(); poly.forEach((m, e) => (e ? g.lineTo(m[0], m[1]) : g.moveTo(m[0], m[1]))); g.closePath(); g.fill(); g.stroke(); } });
        }
      }
    };
    for (const l of shown) { face(l, "base"); face(l, "top"); }
    const pad = Math.max(30, (z1 - z0) * 0.35);
    for (const s of sites) {
      const f0 = s.data.field!, n = 60, pts: Array<[number, number, number]> = [];
      for (let i = 0; i <= n; i++) {
        const a = place(s.data, f0.top + ((f0.bottom - f0.top) * i) / n);
        if (a.z >= z0 - pad && a.z <= z1 + pad) pts.push(P(a.x, a.y, a.z));
      }
      for (let i = 1; i < pts.length; i++) items.push({ d: (pts[i][2] + pts[i - 1][2]) / 2 - 1, draw: () => { g.strokeStyle = css("--text"); g.lineWidth = 2.5; g.lineCap = "round"; g.beginPath(); g.moveTo(pts[i - 1][0], pts[i - 1][1]); g.lineTo(pts[i][0], pts[i][1]); g.stroke(); } });
    }
    const x1 = spec.x0 + W, y1 = spec.y0 + H;
    // Frame around the volume, back edges first.
    const corners = [[spec.x0, spec.y0], [x1, spec.y0], [x1, y1], [spec.x0, y1]] as const, zf = z1 + pad * 0.5, zt = z0 - pad * 0.5;
    g.strokeStyle = css("--grid-strong"); g.lineWidth = 1;
    g.beginPath();
    corners.forEach((c, i) => { const n = corners[(i + 1) % 4], a = P(c[0], c[1], zf), b = P(n[0], n[1], zf), t = P(c[0], c[1], zt); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.moveTo(a[0], a[1]); g.lineTo(t[0], t[1]); });
    g.stroke();
    items.sort((a, b) => b.d - a.d);
    for (const i of items) i.draw();
    if (q.plane) for (const l of shown) {
      const cz = q.contact[l.zone] ?? null;
      if (cz === null) continue;
      // The contact is drawn where it cuts the top and the base of the zone.
      for (const key of ["top", "base"] as const) {
        const m = { spec, v: Float64Array.from(l.inside) };
        g.strokeStyle = css("--s2"); g.lineWidth = key === "top" ? 3 : 1.5; g.setLineDash(key === "top" ? [] : [5, 4]); g.beginPath();
        for (const e of contour(l.maps[key], cz)) if (sample(m, e[0], e[1]) >= 0.99 && sample(m, e[2], e[3]) >= 0.99) { const a = P(e[0], e[1], cz), b = P(e[2], e[3], cz); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
        g.stroke(); g.setLineDash([]);
      }
    }
    g.textBaseline = "bottom"; g.textAlign = "center"; g.font = "600 12px system-ui, sans-serif";
    for (const s of sites) {
      const f0 = s.data.field!, a = place(s.data, f0.top), z = place(s.data, s.data.zones[0]?.top ?? f0.top), top = a.z > z0 - pad ? a : { ...z, z: z0 - pad }, c = P(top.x, top.y, top.z);
      halo(g, short(s.name), c[0], c[1] - 4);
    }
    // Zone names at the edge nearest the viewer.
    g.textAlign = "left"; g.font = "12px system-ui, sans-serif"; g.textBaseline = "middle";
    for (const l of shown) {
      let best: [number, number, number] | null = null;
      l.inside.forEach((on, m) => { if (on) { const c = P(spec.x0 + (m % spec.nx) * spec.dx, spec.y0 + Math.floor(m / spec.nx) * spec.dy, (l.maps.top.v[m] + l.maps.base.v[m]) / 2); if (!best || c[0] > best[0]) best = c; } });
      if (best) halo(g, l.zone, Math.min(w - 90, best[0] + 8), best[1]);
    }
    // Compass and depth scale.
    const o = [44, h - 48];
    g.strokeStyle = css("--text"); g.lineWidth = 2; g.beginPath(); g.moveTo(o[0], o[1]); g.lineTo(o[0] + sy * 26, o[1] - cy * sp * 26); g.stroke(); g.textAlign = "center"; halo(g, "N", o[0] + sy * 38, o[1] - cy * sp * 38);
    g.textAlign = "left"; g.fillStyle = css("--text-dim"); g.textBaseline = "top";
    g.fillText(`${z0.toFixed(0)} to ${z1.toFixed(0)} ft below sea level, vertical × ${q.vx}`, 16, 36);
    g.fillStyle = css("--text"); g.font = "600 14px system-ui, sans-serif"; g.fillText(shown.map((l) => l.zone).join(", "), 16, 16);
    scaleBar(g, p.name, p.unit, lim[0], lim[1], p.digits, w);
  });
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const s = useMaps.getState(); s.set({ zoom: Math.min(8, Math.max(0.3, s.zoom * Math.exp(-e.deltaY * 0.0012))) }); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <section className="wells-view turn" ref={box} tabIndex={0} aria-label="3D view, arrow keys turn it"
      onKeyDown={(e) => { const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (d) { e.preventDefault(); q.set({ yaw: q.yaw + d[0], pitch: Math.min(90, Math.max(5, q.pitch + d[1])) }); } }}
      onPointerDown={(e) => { if (e.target !== cv.current) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, yaw: q.yaw, pitch: q.pitch }; }}
      onPointerMove={(e) => { const d = drag.current; if (d) q.set({ yaw: d.yaw + (e.clientX - d.x) * 0.4, pitch: Math.min(90, Math.max(5, d.pitch + (e.clientY - d.y) * 0.3)) }); }}
      onPointerUp={() => (drag.current = null)}>
      {shown.length ? <canvas ref={cv} className="layer" role="img" aria-label="Layers between wells in three dimensions" /> : <Nothing n={sites.length} />}
      {shown.length > 0 && <button className="map-save" onClick={() => cv.current!.toBlob((b) => b && download("layers_3d.png", b))}>Save image</button>}
    </section>
  );
}
