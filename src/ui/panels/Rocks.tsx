import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { gridOf, inputs, onGrid, PERM_TRACK, tvdOf } from "../../model/interp";
import { blockedAccuracy, classify1d, fitJ, leverettJ, lorenz, pcHeight, predictForest, rockIndex, swFromJ, trainForest, type RockIndex } from "../../petro/rocktype";
import type { InputRole } from "../../model/well";
import { Check, download, f, Grid, Hint, NumField, PickField, Section, sig, Tabs, toCsv } from "../kit";
import { Plot, type Line } from "../Plot";

type JFit = ReturnType<typeof fitJ>;
interface RS {
  view: "kphi" | "height" | "lorenz"; index: RockIndex; n: number; feats: InputRole[]; train: { acc: number; conf: number[][]; imp: Array<[string, number]>; well: string } | null;
  fwl: number; sigma: number; cos: number; rhow: number; rhoh: number; fits: Record<number, JFit>; from: "log" | "core"; set: (p: Partial<RS>) => void;
}
export const useRocks = create<RS>((set) => ({ view: "kphi", index: "winland", n: 3, feats: ["gr", "rhob", "nphi", "rt"], train: null, fwl: 0, sigma: 26, cos: 1, rhow: 1.03, rhoh: 0.72, fits: {}, from: "log", set: (p) => set(p) }));
/** First three slots of the validated plot palette, then distinct extras that are always labelled. */
const CLASS_COLORS = ["#257de0", "#f47230", "#00b894", "#6a4ce2", "#ec4647", "#f2a600"];
const IDX: Array<{ id: RockIndex; name: string }> = [{ id: "winland", name: "Winland pore-throat radius" }, { id: "fzi", name: "Flow zone indicator" }, { id: "rqi", name: "Reservoir quality index" }];

export function RocksPanel() {
  const s = useWork();
  const q = useRocks();
  const good = s.core.filter((c) => c.k > 0 && c.phi > 0);
  if (!good.length) return <Section title="Core needed"><Hint>Rock classes start from core porosity and permeability. Load a core table from the File menu, or open the synthetic example.</Hint></Section>;
  const classed = s.core.some((c) => c.cls !== undefined);
  const inp = inputs(s);
  const classify = () => {
    const v = s.core.map((c) => (c.k > 0 && c.phi > 0 ? Math.log10(rockIndex(q.index, c.k, c.phi)) : NaN));
    const r = classify1d(v, q.n);
    s.patch({ core: s.core.map((c, i) => ({ ...c, cls: r.cls[i] >= 0 ? r.cls[i] : undefined })), classNames: r.means.map((_, i) => ({ name: `Class ${i + 1}`, color: CLASS_COLORS[i] })) });
    q.set({ train: null, fits: {} });
    s.setStatus(`${r.means.length} classes, best first. Limits: ${r.limits.map((x) => sig(10 ** x)).join(", ")}`);
  };
  const predict = () => {
    if (!inp) return;
    const feats = q.feats.filter((x) => inp[x as "gr"]);
    if (feats.length < 1) return s.setStatus("Choose at least one log.");
    const col = feats.map((x) => { const a = inp[x as "gr"]!; return x === "rt" || x === "rxo" || x === "rv" ? a.map(Math.log10) : a; });
    const at = (d: number) => { let b = 0; inp.depth.forEach((z, i) => { if (Math.abs(z - d) < Math.abs(inp.depth[b] - d)) b = i; }); return b; };
    const X: number[][] = [], y: number[] = [], z: number[] = [];
    for (const c of s.core) if (c.cls !== undefined) {
      const x = col.map((a) => a[at(c.depth)]);
      if (x.every(Number.isFinite)) { X.push(x); y.push(c.cls); z.push(c.depth); }
    }
    if (X.length < 15) return s.setStatus(`Only ${X.length} plugs have all chosen logs. At least 15 are needed.`);
    const n = s.classNames.length;
    const F = trainForest(X, y, n);
    const b = blockedAccuracy(z, X, y, n);
    const cls = new Float64Array(inp.depth.length).fill(NaN), prob = new Float64Array(inp.depth.length).fill(NaN), perm = new Float64Array(inp.depth.length).fill(NaN);
    const phie = s.field!.curves.find((c) => c.mnemonic === "PHIE"), csh = s.field!.curves.find((c) => c.mnemonic === "CSH");
    const P = phie && onGrid(phie, inp.depth), V = csh && onGrid(csh, inp.depth);
    // Permeability inside a class: k = φ·(class median √(k/φ))².
    const med = Array.from({ length: n }, (_, k) => { const t = good.filter((c) => c.cls === k).map((c) => Math.sqrt(c.k / c.phi)).sort((a, b) => a - b); return t[t.length >> 1] ?? NaN; });
    inp.depth.forEach((_, i) => {
      const x = col.map((a) => a[i]);
      if (!x.every(Number.isFinite) || (V && V[i] > 0.6)) return;
      const r = predictForest(F, x);
      cls[i] = r.cls + 1;
      prob[i] = r.prob;
      if (P) perm[i] = (P[i] / Math.max(0.05, 1 - (V?.[i] ?? 0))) * med[r.cls] ** 2;
    });
    s.ensureTrack({ id: "classes", title: "Rock class", kind: "classes", width: 0.5 });
    s.ensureTrack(PERM_TRACK);
    s.addCurves("Rock types", [
      { mnemonic: "RCLASS", unit: "", description: "Predicted rock class, 1 = best", values: cls, depths: inp.depth, style: { track: null, min: 0, max: n + 1 } },
      { mnemonic: "RCLASS_P", unit: "V/V", description: "Share of trees that agree with the class", values: prob, depths: inp.depth, style: { track: null, min: 0, max: 1 } },
      ...(P ? [{ mnemonic: "PERM_RC", unit: "MD", description: "Permeability from rock class and porosity", values: perm, depths: inp.depth, style: { track: "perm", color: "#7c2d12", min: 0.01, max: 10000, log: true } }] : []),
    ]);
    q.set({ train: { acc: b.accuracy, conf: b.confusion, imp: feats.map((x, i) => [x, F.importance[i]]), well: s.activeWell } });
    s.setStatus(`Predicted rock classes. ${Math.round(b.accuracy * 100)} % right on core intervals left out of training`);
  };
  return (
    <>
      <Tabs value={q.view} onChange={(view) => q.set({ view })} options={[["kphi", "Classes"], ["height", "Saturation-height"], ["lorenz", "Flow units"]]} />
      {q.view === "kphi" && (
        <>
          <Section title="1. Classify core" note={`${good.length} plugs`}>
            <Grid>
              <PickField label="Group by" value={q.index} options={IDX} onChange={(v) => q.set({ index: v as RockIndex })} />
              <NumField label="Classes" value={q.n} min={2} max={6} step={1} onChange={(v) => q.set({ n: Math.round(v) })} />
            </Grid>
            <button className="primary full" onClick={classify}>Classify</button>
            <Hint>Splits the logarithm of the index so that plugs inside a class are as alike as possible.</Hint>
          </Section>
          {classed && inp && (
            <Section title="2. Predict along the well">
              <div className="cols2">{(["gr", "rhob", "nphi", "pef", "dt", "rt", "rxo"] as InputRole[]).filter((x) => inp[x as "gr"]).map((x) => <Check key={x} label={s.interp.roles[x]!} checked={q.feats.includes(x)} onChange={(v) => q.set({ feats: v ? [...q.feats, x] : q.feats.filter((y) => y !== x) })} />)}</div>
              <button className="primary full" onClick={predict}>Train and predict</button>
              <Hint>A random forest learns the classes from logs at core depths. Accuracy is measured by leaving out whole depth intervals, because neighbouring plugs look alike. Resistivity also responds to fluid, so check the prediction without it near contacts.</Hint>
            </Section>
          )}
          {q.train?.well === s.activeWell && q.train && (
            <Section title="Prediction check" note={`${Math.round(q.train.acc * 100)} % right`}>
              <table className="tbl"><thead><tr><th>Core class</th>{s.classNames.map((c) => <th key={c.name}>→ {c.name}</th>)}</tr></thead><tbody>
                {q.train.conf.map((r, i) => <tr key={i}><td><i className="dot" style={{ background: s.classNames[i]?.color }} /> {s.classNames[i]?.name}</td>{r.map((n, j) => <td key={j} className={i === j ? "strong" : ""}>{n}</td>)}</tr>)}
              </tbody></table>
              <Hint>Influence: {q.train.imp.slice().sort((a, b) => b[1] - a[1]).map(([n, v]) => `${s.interp.roles[n as InputRole]} ${(v * 100).toFixed(0)} %`).join(", ")}.</Hint>
            </Section>
          )}
        </>
      )}
      {q.view === "height" && <Height />}
      {q.view === "lorenz" && <Section title="Flow units"><Hint>Cumulative flow capacity against storage capacity, from the top down. Steep stretches carry the flow, and flat ones are baffles. Permeability here comes from core plugs.</Hint></Section>}
    </>
  );
}

/** J and Sw samples above free water, from logs (or core Sw when present). */
function jSamples() {
  const s = useStore.getState(), q = useRocks.getState();
  const out: Array<{ d: number; j: number; sw: number; cls: number }> = [];
  const push = (d: number, phi: number, k: number, sw: number, cls: number) => {
    const h = q.fwl - tvdOf(s.survey, d);
    if (h > 0 && k > 0 && phi > 0.02 && sw > 0) out.push({ d, j: leverettJ(pcHeight(h, q.rhow - q.rhoh), k, phi, q.sigma, q.cos), sw, cls });
  };
  if (q.from === "core") {
    for (const c of s.core) if (c.sw != null && c.k > 0) push(c.depth, c.phi, c.k, c.sw, c.cls ?? 0);
    return out;
  }
  const g = s.field && gridOf(s);
  const cur = (m: string) => { const c = s.field?.curves.find((x) => x.mnemonic === m); return c && g ? onGrid(c, g) : undefined; };
  const ph = cur("PHIE"), v = cur("CSH"), sw = cur("SW"), k = cur("PERM_RC") ?? cur("PERM"), cl = cur("RCLASS");
  if (!g || !ph || !v || !sw || !k) return out;
  g.forEach((d, i) => { if (v[i] < 0.4) push(d, ph[i] / (1 - v[i]), k[i], sw[i], cl && cl[i] >= 1 ? cl[i] - 1 : 0); });
  return out;
}
function Height() {
  const s = useWork();
  const q = useRocks();
  const pts = jSamples();
  const n = Math.max(1, s.classNames.length);
  return (
    <Section title="Saturation-height">
      <Grid>
        <NumField label="Free-water level" unit={s.survey ? "ft TVD" : "ft"} digits={7} value={q.fwl} onChange={(v) => q.set({ fwl: v })} />
        <PickField label="Saturation from" value={q.from} options={[{ id: "log", name: "Log interpretation" }, { id: "core", name: "Core" }]} onChange={(v) => q.set({ from: v as "log" })} />
        <NumField label="Interfacial tension" unit="mN/m" value={q.sigma} min={1} onChange={(v) => q.set({ sigma: v })} />
        <NumField label="Cosine of contact angle" value={q.cos} min={0.1} max={1} onChange={(v) => q.set({ cos: v })} />
        <NumField label="Water density" unit="g/cc" value={q.rhow} min={0.8} onChange={(v) => q.set({ rhow: v })} />
        <NumField label="Hydrocarbon density" unit="g/cc" value={q.rhoh} min={0.02} onChange={(v) => q.set({ rhoh: v })} />
      </Grid>
      <button className="primary full" disabled={pts.length < 5} onClick={() => {
        const fits: Record<number, JFit> = {};
        for (let c = 0; c < n; c++) { const p = pts.filter((x) => x.cls === c); if (p.length >= 5) fits[c] = fitJ(p.map((x) => x.j), p.map((x) => x.sw)); }
        q.set({ fits });
        const g = gridOf(s), cur = (m: string) => { const c = s.field?.curves.find((x) => x.mnemonic === m); return c && g ? onGrid(c, g) : undefined; };
        const ph = cur("PHIE"), v = cur("CSH"), k = cur("PERM_RC") ?? cur("PERM"), cl = cur("RCLASS");
        if (g && ph && v && k) {
          const out = g.map((d, i) => {
            const F = fits[cl && cl[i] >= 1 ? cl[i] - 1 : 0];
            const h = q.fwl - tvdOf(s.survey, d), p = ph[i] / Math.max(0.05, 1 - v[i]);
            if (!F || !(p > 0.02) || !(k[i] > 0) || v[i] > 0.6) return NaN;
            return h <= 0 ? 1 : swFromJ(leverettJ(pcHeight(h, q.rhow - q.rhoh), k[i], p, q.sigma, q.cos), F);
          });
          s.addCurves("Rock types", [{ mnemonic: "SW_J_HGT", unit: "V/V", description: "Water saturation from the J function and height above free water", values: out, depths: g, style: { track: "sw", color: "#7c3aed", min: 1, max: 0 } }]);
        }
      }}>Fit one J curve per class</button>
      {pts.length < 5 && <Hint>Needs a free-water level below the samples, plus an interpretation with permeability (or core with Sw). The Pressure module finds the free-water level.</Hint>}
      {Object.entries(q.fits).length > 0 && <table className="tbl"><thead><tr><th>Class</th><th>Swirr</th><th>a</th><th>b</th><th>RMS</th></tr></thead><tbody>{Object.entries(q.fits).map(([k, v]) => <tr key={k}><td>{s.classNames[+k]?.name ?? "All"}</td><td>{f(v.swir, 3)}</td><td>{f(v.a, 3)}</td><td>{f(v.b, 3)}</td><td>{f(v.rms, 3)}</td></tr>)}</tbody></table>}
      <Hint>Sw = Swirr + a·J^b, with J = 0.2166·Pc·√(k/φ)/(σ·cos θ). Thin beds and invasion can only raise log Sw, so trust the lower edge of the cloud.</Hint>
    </Section>
  );
}

export function RocksPlot() {
  const s = useWork();
  const q = useRocks();
  const c = s.core.filter((x) => x.k > 0 && x.phi > 0);
  if (!c.length) return <div className="empty">Core plots appear here once core data is loaded.</div>;
  const names = s.classNames;
  const groups = names.length && c.some((x) => x.cls !== undefined) ? names.map((n, i) => ({ n: n.name, color: n.color, d: c.filter((x) => x.cls === i) })) : [{ n: "Core", color: "#257de0", d: c }];
  if (q.view === "height") {
    const p = jSamples();
    if (!p.length) return <div className="empty">Set a free-water level to plot saturation against the J function.</div>;
    const xs = Array.from({ length: 80 }, (_, i) => 10 ** (-2 + (4 * i) / 79));
    return <Plot select name="J function" x={{ label: "Water saturation (v/v)", min: 0, max: 1 }} y={{ label: "J (dimensionless)", min: 0.01, max: 100, log: true }}
      points={(names.length ? names : [{ name: "All", color: "#257de0" }]).map((n, i) => { const d = p.filter((x) => x.cls === i); return { x: d.map((x) => x.sw), y: d.map((x) => x.j), depth: d.map((x) => x.d), color: n.color, name: n.name }; }).filter((x) => x.x.length)}
      lines={Object.entries(q.fits).map(([k, v]): Line => ({ x: xs.map((j) => swFromJ(j, v)), y: xs, tag: names[+k]?.name ?? "Fit", width: 2, color: names[+k]?.color }))} />;
  }
  if (q.view === "lorenz") {
    const L = lorenz(c.map((x) => x.depth), c.map((x) => x.phi), c.map((x) => x.k));
    return <Plot name="Modified Lorenz" x={{ label: "Storage capacity, φh (fraction)", min: 0, max: 1 }} y={{ label: "Flow capacity, kh (fraction)", min: 0, max: 1 }} lines={[{ x: L.storage, y: L.flow, color: "#257de0", width: 2.2 }, { x: [0, 1], y: [0, 1], dash: [4, 3], tag: "uniform rock" }]} note={`Lorenz coefficient ${f(L.coefficient)}`} />;
  }
  const ph = Array.from({ length: 60 }, (_, i) => 0.01 + (0.39 * i) / 59);
  const iso: Line[] = q.index === "winland" ? [0.5, 2, 5, 10, 20].map((r) => ({ x: ph, y: ph.map((p) => 10 ** ((Math.log10(r) - 0.732 + 0.864 * Math.log10(100 * p)) / 0.588)), tag: `${r} µm`, width: 1, dash: [4, 3] })) : [];
  return (
    <div className="stack">
      <Plot select height={420} name="Core permeability-porosity" x={{ label: "Core porosity (v/v)", min: 0, max: 0.4 }} y={{ label: "Core permeability (mD)", min: 0.01, max: 10000, log: true }} points={groups.map((g) => ({ x: g.d.map((x) => x.phi), y: g.d.map((x) => x.k), depth: g.d.map((x) => x.depth), color: g.color, name: `${g.n} (${g.d.length})`, r: 3.8 }))} lines={iso} />
      <button className="link" onClick={() => download("core_classes.csv", toCsv([["Depth (ft)", "Porosity", "Permeability (mD)", "Class"], ...c.map((x) => [x.depth, x.phi, x.k, x.cls !== undefined ? x.cls + 1 : null])]), "text/csv")}>Save core table with classes</button>
    </div>
  );
}
