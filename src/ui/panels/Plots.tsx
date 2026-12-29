import { create } from "zustand";
import { useStore, useWork, type State } from "../../model/store";
import { curveLookup, gridOf, inputs, onGrid, paramsAt, zoneAt } from "../../model/interp";
import { robustRange } from "../../las/catalog";
import { neutronFromPhi, type Matrix } from "../../petro/materials";
import { thomasStieber } from "../../petro/compose";
import { evaluate } from "../../petro/expr";
import { lineFit } from "../../petro/welltest";
import { Check, f, Grid, Hint, Num, Field, PickField, Section, sig } from "../kit";
import { Plot, type Axis, type Line, type Points } from "../Plot";
import { NeedLogs } from "./Interpret";
import { Histogram } from "./Data";

type Kind = "nd" | "pickett" | "ts" | "buckles" | "hist" | "custom" | "pefrho" | "kphi";
interface PS { kind: Kind; color: string; zone: string; x: string; y: string; xlog: boolean; ylog: boolean; xr: [number, number] | null; yr: [number, number] | null; fit: boolean; hist: string; filter: string; dphis: number; dphish: number }
export const usePlots = create<PS & { set: (p: Partial<PS>) => void }>((set) => ({ kind: "nd", color: "GR", zone: "", x: "", y: "", xlog: false, ylog: false, xr: null, yr: null, fit: false, hist: "", filter: "", dphis: 0.3, dphish: 0.12, set }));
const KINDS: Array<{ id: Kind; name: string }> = [
  { id: "nd", name: "Neutron-density" }, { id: "pickett", name: "Pickett (porosity-resistivity)" }, { id: "ts", name: "Shale distribution (Thomas-Stieber)" },
  { id: "buckles", name: "Buckles (porosity-saturation)" }, { id: "pefrho", name: "Photoelectric-density" }, { id: "kphi", name: "Permeability-porosity" }, { id: "hist", name: "Histogram" }, { id: "custom", name: "Any two curves" },
];

export function PlotsPanel() {
  const s = useWork();
  const p = usePlots();
  if (!s.field) return <NeedLogs />;
  const names = s.field.curves.map((c) => c.mnemonic);
  const color = names.includes(p.color) ? p.color : s.interp.roles.gr ?? "";
  const bad = p.filter.trim() ? samplesOf(s, p.zone, p.filter).error : "";
  return (
    <>
      <Section title="Plot">
        <PickField label="Type" value={p.kind} options={KINDS} onChange={(v) => p.set({ kind: v as Kind })} />
        <Grid>
          <PickField label="Samples from" value={p.zone} empty="whole log" options={[{ id: "view", name: "Visible interval" }, ...s.zones]} onChange={(v) => p.set({ zone: v })} />
          {p.kind !== "hist" && <PickField label="Color by" value={color} empty="nothing" options={[{ id: "#depth", name: "Depth" }, ...names]} onChange={(v) => p.set({ color: v || "#none" })} />}
        </Grid>
        {p.kind === "hist" && <PickField label="Curve" value={p.hist} options={names} onChange={(v) => p.set({ hist: v })} />}
        {p.kind === "custom" && (
          <>
            {(["x", "y"] as const).map((a) => (
              <Grid key={a} cols={2}>
                <PickField label={a === "x" ? "Horizontal" : "Vertical"} value={p[a]} options={names} onChange={(v) => { const d = s.display[`f:${v}`]; p.set({ [a]: v, [`${a}log`]: d?.log ?? false, [`${a}r`]: null }); }} />
                <div className="row bottom"><Check label="Log scale" checked={p[`${a}log`]} onChange={(v) => p.set({ [`${a}log`]: v, [`${a}r`]: null })} /></div>
              </Grid>
            ))}
            <Check label="Fit a line" checked={p.fit} onChange={(v) => p.set({ fit: v })} />
          </>
        )}
        {p.kind === "ts" && <Grid><Field label="Clean porosity"><Num value={p.dphis} min={0.02} max={0.48} label="Clean porosity" onChange={(v) => p.set({ dphis: v })} /></Field><Field label="Shale porosity"><Num value={p.dphish} min={0} max={0.48} label="Shale porosity" onChange={(v) => p.set({ dphish: v })} /></Field></Grid>}
        <Field label="Only samples where"><input className="num" value={p.filter} placeholder="CSH < 0.4 && PHIE > 0.05" spellCheck={false} onChange={(e) => p.set({ filter: e.target.value })} /></Field>
        {bad && <p className="err" role="alert">{bad}</p>}
        <Hint>{HELP[p.kind]}</Hint>
        {p.kind !== "hist" && <Hint>Drag a box around points to shade their depths on the logs. Hover on a log to see that depth on the plot.</Hint>}
      </Section>
    </>
  );
}
const HELP: Record<Kind, string> = {
  nd: "Clean water-filled rock falls on its lithology line, with porosity marked. Shale pulls points down and right, light hydrocarbon pulls them up and left.",
  pickett: "Water zones line up along the Sw = 1 line, with slope -m. Drag the two handles onto your water points. Rw and m in Interpret follow the handles, and results recalculate.",
  ts: "Points between clean rock and shale along the straight line are laminated. Points below it hold dispersed shale. Drag the end points or type them.",
  buckles: "Points that follow one curve of constant bulk water volume are at irreducible water saturation and should produce without water.",
  hist: "Distribution of one curve in the chosen samples, with percentiles.",
  custom: "Scales start from the data. Click a track title to change a curve's usual scale.",
  pefrho: "Separates sandstone, limestone and dolomite. Do not use where the mud holds barite.",
  kphi: "Core plugs, or the log permeability estimate when there is no core.",
};

/** Samples on the common grid, limited to the chosen interval. */
export function samplesOf(s: State, zone: string, filter = "") {
  const g = gridOf(s)!;
  let ok: ArrayLike<number> | null = null, error = "";
  if (filter.trim()) try { ok = evaluate(filter, g.length, curveLookup(s, g)); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  const z = zone === "view" ? { top: s.view.top, base: s.view.bottom } : s.zones.find((x) => x.id === zone);
  const keep: number[] = [];
  g.forEach((d, i) => (!z || (d >= z.top && d < z.base)) && (!ok || ok[i] > 0) && keep.push(i));
  return { g, error, take: (a: ArrayLike<number>) => keep.map((i) => a[i]), depth: keep.map((i) => g[i]) };
}

export function PlotsPlot() {
  const s = useWork();
  const p = usePlots();
  // Scrolling matters here only when the plot is limited to the visible interval.
  useStore((q) => (p.zone === "view" ? q.view : null));
  if (!s.field) return <div className="empty">Crossplots appear here once a well is loaded.</div>;
  const inp = inputs(s)!;
  const { g, take, depth } = samplesOf(s, p.zone, p.filter);
  const cur = (m: string) => { const c = s.field!.curves.find((x) => x.mnemonic === m); return c && onGrid(c, g); };
  const cname = s.field.curves.some((c) => c.mnemonic === p.color) || p.color.startsWith("#") ? p.color : s.interp.roles.gr;
  const cv = cname === "#depth" ? g : cname && cname !== "#none" ? cur(cname) : undefined;
  const v = cv && take(cv);
  const cr = v && robustRange(v);
  const col = v && cr ? { c: { v, min: cr[0], max: cr[1], label: cname === "#depth" ? "Depth" : cname! } } : {};
  const pts = (x: ArrayLike<number>, y: ArrayLike<number>): Points[] => [{ x: take(x), y: take(y), depth, ...col }];
  const zp = paramsAt(s, zoneAt(s.zones, depth[0] ?? 0));
  const need = (t: string) => <div className="empty">{t}</div>;

  if (p.kind === "hist") {
    const c = s.field.curves.find((x) => x.mnemonic === p.hist);
    if (!c) return need("Choose a curve.");
    const z = p.zone === "view" ? { top: s.view.top, base: s.view.bottom } : s.zones.find((q) => q.id === p.zone);
    return <Histogram curves={[z ? { ...c, values: c.values.map((q, i) => (c.depths[i] >= z.top && c.depths[i] < z.base ? q : NaN)) } : c]} />;
  }
  if (p.kind === "nd") {
    if (!inp.nphi || !inp.rhob) return need("Needs neutron and density curves.");
    const nls = zp.neutronUnits === "limestone" ? inp.nphi : inp.nphi.map((q) => neutronFromPhi(q, zp.neutronUnits));
    const lines: Line[] = (["sandstone", "limestone", "dolomite"] as Matrix[]).map((m) => {
      const rho = { sandstone: 2.65, limestone: 2.71, dolomite: 2.87 }[m];
      const ph = Array.from({ length: 41 }, (_, i) => i / 100);
      return { x: ph.map((q) => neutronFromPhi(q, m)), y: ph.map((q) => rho - q * (rho - zp.rhow)), tag: m[0].toUpperCase() + m.slice(1), ticks: [0, 0.1, 0.2, 0.3].map((q) => ({ x: neutronFromPhi(q, m), y: rho - q * (rho - zp.rhow), text: `${q * 100}` })) };
    });
    return <Plot select name="Neutron-density" x={{ label: "Neutron porosity, limestone units (v/v)", min: -0.05, max: 0.6 }} y={{ label: "Bulk density (g/cc)", min: 3, max: 1.9 }} points={pts(nls, inp.rhob)} lines={lines}
      handles={[{ x: zp.nphiSh, y: zp.rhobSh, name: "Shale", onMove: (x, y) => s.setParams(zoneAt(s.zones, depth[0])?.id && s.interp.byZone[zoneAt(s.zones, depth[0])!.id] ? zoneAt(s.zones, depth[0])!.id : null, { nphiSh: +x.toFixed(3), rhobSh: +y.toFixed(3) }) }]} />;
  }
  if (p.kind === "pickett") {
    const phi = cur("PHIE") ?? inp.rhob?.map((q) => (zp.rhoma - q) / (zp.rhoma - zp.rhow));
    if (!phi || !inp.rt) return need("Needs deep resistivity and porosity.");
    const { a, m, n, rw } = zp.sw;
    const x: Axis = { label: "Deep resistivity (Ω·m)", min: 0.1, max: 1000, log: true };
    const at = (ph: number, sw: number) => (a * rw) / (ph ** m * sw ** n);
    const lines: Line[] = [1, 0.5, 0.3, 0.2].map((sw) => ({ x: [at(0.02, sw), at(0.5, sw)], y: [0.02, 0.5], tag: `${sw === 1 ? "Sw " : ""}${sw * 100} %`, width: sw === 1 ? 2 : 1, dash: sw === 1 ? undefined : [5, 3] }));
    const p1 = 0.3, p2 = 0.1;
    const set = (q: { r1: number; r2: number }) => {
      const mm = Math.min(3.5, Math.max(1.2, Math.log10(q.r2 / q.r1) / Math.log10(p1 / p2)));
      s.setParams(null, { sw: { ...zp.sw, m: +mm.toFixed(3), rw: +((q.r1 * p1 ** mm) / a).toPrecision(3) } });
    };
    const src = cur("PHIE") ? "Porosity, shale-free (v/v)" : "Density porosity (v/v)";
    return <Plot select name="Pickett" x={x} y={{ label: src, min: 0.02, max: 0.5, log: true }} points={pts(inp.rt, phi)} lines={lines} note={`m ${f(m)}, a·Rw ${sig(a * rw)} Ω·m`}
      handles={[{ x: at(p1, 1), y: p1, name: "Water", onMove: (r1) => set({ r1, r2: (r1 * at(p2, 1)) / at(p1, 1) }) }, { x: at(p2, 1), y: p2, name: "Slope", onMove: (r2) => set({ r1: at(p1, 1), r2 }) }]} />;
  }
  if (p.kind === "ts") {
    const c = cur("CSH"), t = cur("PHIT");
    if (!c || !t) return need("Run the interpretation first. This plot uses shale volume and total porosity.");
    const L = thomasStieber(p.dphis, p.dphish);
    const ln = (k: string, tag: string, dash?: number[]): Line => ({ x: L[k].map((q) => q[0]), y: L[k].map((q) => q[1]), tag, dash });
    return <Plot select name="Thomas-Stieber" x={{ label: "Shale volume (v/v)", min: 0, max: 1 }} y={{ label: "Total porosity (v/v)", min: 0, max: 0.5 }} points={pts(c, t)}
      lines={[ln("laminated", "Laminated"), ln("dispersed", "Dispersed", [5, 3]), ln("dispersedFull", "", [5, 3]), ln("structural", "Structural", [2, 3])]}
      handles={[{ x: 0, y: p.dphis, name: "Clean", onMove: (_, y) => p.set({ dphis: +Math.max(0.02, y).toFixed(3) }) }, { x: 1, y: p.dphish, name: "Shale", onMove: (_, y) => p.set({ dphish: +Math.max(0, y).toFixed(3) }) }]} />;
  }
  if (p.kind === "buckles") {
    const ph = cur("PHIE"), w = cur("SW");
    if (!ph || !w) return need("Run the interpretation first.");
    const xs = Array.from({ length: 100 }, (_, i) => 0.01 + i * 0.01);
    return <Plot select name="Buckles" x={{ label: "Water saturation (v/v)", min: 0, max: 1 }} y={{ label: "Porosity, shale-free (v/v)", min: 0, max: 0.4 }} points={pts(w, ph)} lines={[0.02, 0.04, 0.06, 0.1, 0.15].map((b) => ({ x: xs, y: xs.map((q) => b / q), tag: `BVW ${b}`, width: 1 }))} />;
  }
  if (p.kind === "pefrho") {
    if (!inp.pef || !inp.rhob) return need("Needs photoelectric and density curves.");
    const L: Line[] = [["Sandstone", 2.65, 1.81], ["Limestone", 2.71, 5.08], ["Dolomite", 2.87, 3.14]].map(([n, r, pe]) => {
      const ph = [0, 0.1, 0.2, 0.3, 0.4];
      const u0 = (pe as number) * (((r as number) + 0.1883) / 1.0704), uf = 0.398;
      const y = ph.map((q) => (r as number) - q * ((r as number) - 1));
      return { x: ph.map((q, i) => ((1 - q) * u0 + q * uf) / ((y[i] + 0.1883) / 1.0704)), y, tag: n as string };
    });
    return <Plot select name="Pe-density" x={{ label: "Photoelectric factor (b/e)", min: 0, max: 7 }} y={{ label: "Bulk density (g/cc)", min: 3, max: 1.9 }} points={pts(inp.pef, inp.rhob)} lines={L} />;
  }
  if (p.kind === "kphi") {
    const c = s.core.filter((q) => q.k > 0);
    const ph = cur("PHIE"), k = cur("PERM"), vs = cur("CSH");
    if (!c.length && !(ph && k)) return need("Load core or run the interpretation.");
    return <Plot select name="Permeability-porosity" x={{ label: "Porosity (v/v)", min: 0, max: 0.4 }} y={{ label: "Permeability (mD)", min: 0.01, max: 10000, log: true }}
      points={c.length ? [{ x: c.map((q) => q.phi), y: c.map((q) => q.k), depth: c.map((q) => q.depth), r: 3.5, name: "Core" }] : pts(ph!.map((q, i) => q / Math.max(0.05, 1 - (vs?.[i] ?? 0))), k!)} />;
  }
  const X = cur(p.x), Y = cur(p.y);
  if (!X || !Y) return need("Choose two curves.");
  const ax = (a: "x" | "y", d: Float64Array): Axis => {
    const st = s.display[`f:${p[a]}`];
    const log = p[`${a}log`];
    const r = robustRange(Array.from(d).filter((q) => !log || q > 0), 0.002, 0.998) ?? [0, 1];
    const u = s.field!.curves.find((q) => q.mnemonic === p[a])!.unit;
    const m = 0.06 * (r[1] - r[0]);
    return { label: `${p[a]}${u ? ` (${u})` : ""}`, log, ...(log ? { min: r[0] / 1.3, max: r[1] * 1.3 } : st && st.min > st.max ? { min: r[1] + m, max: r[0] - m } : { min: r[0] - m, max: r[1] + m }) };
  };
  const xa = ax("x", X), ya = ax("y", Y);
  let lines: Line[] = [], note = "";
  if (p.fit) {
    const lx = p.xlog ? Math.log10 : (q: number) => q, ly = p.ylog ? Math.log10 : (q: number) => q;
    const q = take(X).map((x, i) => [lx(x), ly(take(Y)[i])]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    if (q.length > 2) {
      const r = lineFit(q.map((t) => t[0]), q.map((t) => t[1]));
      const xs = Array.from({ length: 50 }, (_, i) => lx(xa.min) + ((lx(xa.max) - lx(xa.min)) * i) / 49);
      lines = [{ x: xs.map((t) => (p.xlog ? 10 ** t : t)), y: xs.map((t) => { const w = r.intercept + r.slope * t; return p.ylog ? 10 ** w : w; }), width: 2 }];
      note = `${p.ylog ? "log " : ""}y = ${sig(r.intercept)} + ${sig(r.slope)}·${p.xlog ? "log " : ""}x, R² ${f(r.r2)}`;
    }
  }
  return <Plot select name={`${p.x}-${p.y}`} x={xa} y={ya} points={pts(X, Y)} lines={lines} note={note} />;
}
