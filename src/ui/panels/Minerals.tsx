import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { assignRole, blank, components, inInterval, quartiles, volumeLogs, workspace } from "../../model/additions";
import { robustRange } from "../../las/catalog";
import { MINERAL } from "../../petro/materials";
import { checkSetup, crossPhi, deltaLogR, GR_API, grFromSpectral, kerogenVolume, litho, mineralComponent, SOLVE_MINERALS, solveVolumes, TH_K, thKClass, tocPasseyWt, tocSchmokerWt, VOL_LOGS, volumeErrors, WATER_FLUID, type Component, type OrganicWith, type VolLog } from "../../petro/lithology";
import { Check, f, Grid, Hint, Num, NumField, PickField, Section, sig, Slider, Tabs } from "../kit";
import { Plot, type Line, type Points } from "../Plot";
import { NeedLogs } from "./Interpret";
import { askDepth, attempt, IntervalField, readAt, style } from "./shared";

type XPlot = "mn" | "ru" | "sd" | "sn";
interface MS {
  tab: "vol" | "clay" | "toc"; minerals: string[]; shale: boolean; logs: VolLog[]; ends: Record<string, Partial<Record<VolLog, number>>>; sigma: Partial<Record<VolLog, number>>; zone: string; skipBad: boolean;
  plot: XPlot; done: { well: string; text: string; bad: boolean } | null;
  withLog: OrganicWith; rBase: number; xBase: Record<OrganicWith, number>; lom: number; back: number; set: (p: Partial<MS>) => void;
}
export const useMin = create<MS>((set) => ({
  tab: "vol", minerals: ["quartz", "calcite"], shale: true, logs: ["rhob", "nphi", "u", "gr"], ends: {}, sigma: {}, zone: "", skipBad: true, plot: "ru", done: null,
  withLog: "dt", rBase: 2, xBase: { dt: 95, rhob: 2.5, nphi: 0.3 }, lom: 10, back: 0.8, set: (p) => set(p),
}));

export function MineralsPanel() {
  const s = useWork();
  const q = useMin();
  if (!s.field) return <NeedLogs />;
  return (
    <>
      <Tabs value={q.tab} onChange={(tab) => q.set({ tab })} options={[["vol", "Volumes"], ["clay", "Clay type"], ["toc", "Organic carbon"]]} />
      {q.tab === "vol" ? <Volumes /> : q.tab === "clay" ? <Clay /> : <Organic />}
    </>
  );
}
const applyEnds = (c: Component[], e: MS["ends"]) => c.map((x) => ({ ...x, ends: { ...x.ends, ...e[x.id] } }));

function Volumes() {
  const s = useWork();
  const q = useMin();
  const have = volumeLogs(s);
  const logs = VOL_LOGS.filter((l) => have[l.id] && q.logs.includes(l.id)).map((l) => l.id);
  const comp = applyEnds(components(s, q.minerals, q.shale), q.ends);
  const problem = checkSetup(comp, logs);
  const err = problem ? [] : volumeErrors(comp, logs, q.sigma);
  const twins = comp.filter((_, i) => err[i] > 0.15).map((c) => c.name);
  const hasBad = s.field!.curves.some((c) => c.mnemonic === "BADHOLE");
  const run = () => attempt(() => {
    const w = workspace(s)!;
    const inside = inInterval(s, q.zone), bad = q.skipBad ? w.cur("BADHOLE") : undefined;
    const use = Object.fromEntries(logs.map((l) => [l, have[l]!.map((v, i) => (inside(w.g[i]) && bad?.[i] !== 1 ? v : NaN))]));
    const r = solveVolumes(comp, use, q.sigma, w.g.length);
    const m = quartiles(r.misfit);
    if (!m.n) throw new Error("No sample in this interval has every chosen log.");
    // Volumes from an earlier choice of minerals would no longer add up with these.
    s.removeCurves(s.field!.curves.filter((c) => c.set === "Minerals").map((c) => c.mnemonic));
    const st = useStore.getState();
    st.ensureTrack({ id: "minerals", title: "Minerals", kind: "minerals" });
    st.addCurves("Minerals", [
      ...comp.map((c) => ({ mnemonic: `V_${c.id.toUpperCase()}`, unit: "V/V", description: `${c.name} volume`, values: r.vol[c.id], depths: w.g, style: style(null, c.color, 0, 1) })),
      { mnemonic: "RHOMA_V", unit: "G/C3", description: "Density of the non-shale grains from mineral volumes", values: r.rhoma, depths: w.g, style: style(null, "#78716c", 2.5, 3) },
      { mnemonic: "V_MISFIT", unit: "", description: "Log misfit of the mineral solution, in noise units", values: r.misfit, depths: w.g, style: style(null, "#b91c1c", 0, 5) },
    ]);
    const exact = comp.length === logs.length + 1;
    q.set({ done: { well: s.activeWell, bad: m.mid > 2, text: `${m.n} samples solved. Middle misfit ${f(m.mid)}, three quarters below ${f(m.high)}.${exact ? " There are only just enough logs, so a small misfit proves little." : ""}` } });
    st.setStatus("Mineral volumes added");
  });
  return (
    <>
      <Section title="Rock is made of">
        <div className="cols2">{SOLVE_MINERALS.map((id) => <Check key={id} label={MINERAL[id].name} checked={q.minerals.includes(id)} onChange={(v) => q.set({ minerals: v ? SOLVE_MINERALS.filter((x) => x === id || q.minerals.includes(x)) : q.minerals.filter((x) => x !== id) })} />)}
          <Check label="Shale" checked={q.shale} onChange={(v) => q.set({ shale: v })} /></div>
        <Hint>Pores are always included. Choose only minerals you expect here, because spare ones absorb noise.</Hint>
      </Section>
      <Section title="Logs to honor">
        <div className="cols2">{VOL_LOGS.filter((l) => have[l.id]).map((l) => <Check key={l.id} label={l.name} checked={q.logs.includes(l.id)} onChange={(v) => q.set({ logs: v ? [...q.logs, l.id] : q.logs.filter((x) => x !== l.id) })} />)}</div>
        <Grid><IntervalField value={q.zone} onChange={(v) => q.set({ zone: v })} /></Grid>
        {hasBad && <Check label="Leave out bad hole" checked={q.skipBad} onChange={(v) => q.set({ skipBad: v })} />}
        {problem && <p className="err">{problem}</p>}
        {twins.length > 0 && <p className="err">These logs can hardly tell apart: {twins.join(", ")}. Remove one or add a log.</p>}
        <button className="primary full" disabled={!!problem} onClick={run}>Solve volumes</button>
        {q.done?.well === s.activeWell && q.done && <p className={q.done.bad ? "err" : ""}>{q.done.text}{q.done.bad ? " A mineral is missing or an end point is wrong." : ""}</p>}
      </Section>
      <Section title="End points and noise" open={false}>
        <div className="scroll"><table className="tbl"><thead><tr><th>Pure</th>{logs.map((l) => <th key={l}>{VOL_LOGS.find((v) => v.id === l)!.name.split(" ")[0]}</th>)}{err.length > 0 && <th title="Standard error of the volume from log noise">± v/v</th>}</tr></thead><tbody>
          {comp.map((c, i) => <tr key={c.id}><td>{c.name}</td>{logs.map((l) => <td key={l}><Num label={`${c.name} ${l}`} value={c.ends[l]} digits={4} onChange={(v) => q.set({ ends: { ...q.ends, [c.id]: { ...q.ends[c.id], [l]: v } } })} /></td>)}{err.length > 0 && <td>{Number.isFinite(err[i]) ? f(err[i], 2) : "?"}</td>}</tr>)}
          <tr><td>Noise</td>{logs.map((l) => <td key={l}><Num label={`Noise ${l}`} value={q.sigma[l] ?? VOL_LOGS.find((v) => v.id === l)!.sigma} min={1e-4} onChange={(v) => q.set({ sigma: { ...q.sigma, [l]: v } })} /></td>)}{err.length > 0 && <td />}</tr>
        </tbody></table></div>
        <button className="link" onClick={() => q.set({ ends: {}, sigma: {} })}>Back to standard values</button>
        <Hint>Shale values come from the Petrophysical calculator. Light hydrocarbon near the well lowers the density and neutron of the pores: change the pore values there, or gas will show up as wrong minerals. Barite mud spoils the photoelectric log.</Hint>
      </Section>
    </>
  );
}

function Clay() {
  const s = useWork();
  const w = workspace(s)!;
  const { th, u, k, gr } = w.inp;
  if (!th || !k) return <Section title="Spectral gamma ray"><Hint>Needs thorium and potassium curves, and uranium for the uranium-free gamma ray. If the well has them under other names, choose them under Logs, Curves used.</Hint></Section>;
  const cls = Array.from(th, (t, i) => thKClass(t, k[i]));
  const n = cls.filter((c) => c >= 0).length;
  const sum = u && th.map((t, i) => grFromSpectral(t, u[i], k[i]));
  const ratio = sum && gr ? quartiles(gr.map((v, i) => v / sum[i])) : null;
  const part = u && sum ? quartiles(u.map((v, i) => (100 * GR_API.u * v) / sum[i])) : null;
  const free = () => {
    const v = th.map((t, i) => grFromSpectral(t, 0, k[i]));
    s.addCurves("Spectral", [
      { mnemonic: "GR_KT", unit: "GAPI", description: "Gamma ray from potassium and thorium only", values: v, depths: w.g, family: "gr", style: style("corr", "#65a30d", 0, 150) },
      { mnemonic: "TH_K", unit: "", description: "Thorium over potassium (ppm per %)", values: th.map((t, i) => (k[i] > 0 ? t / k[i] : NaN)), depths: w.g, style: style("spectralr", "#7c3aed", 0.1, 100, true) },
      ...(u ? [{ mnemonic: "TH_U", unit: "", description: "Thorium over uranium (ppm per ppm)", values: th.map((t, i) => (u[i] > 0 ? t / u[i] : NaN)), depths: w.g, style: style("spectralr", "#b45309", 0.1, 100, true) }] : []),
    ], { track: { id: "spectralr", title: "Spectral ratios", width: 0.8 }, quiet: true });
    return v;
  };
  return (
    <>
      <Section title="Spectral gamma ray">
        {ratio && <p>Measured gamma ray is {f(ratio.mid)} times the sum of the three parts{ratio.mid < 0.7 || ratio.mid > 1.4 ? ". That is far from 1, so check the units: ppm, ppm and percent." : "."}</p>}
        {part && <p>Uranium gives {f(part.mid, 0)} % of the gamma ray in the middle sample, {f(part.high, 0)} % in the upper quarter.</p>}
        <button className="primary full" onClick={() => { free(); s.setStatus("Added GR_KT and the ratio curves"); }}>Add uranium-free gamma ray and ratios</button>
        <button className="full" onClick={() => {
          const r = robustRange(free(), 0.05, 0.95);
          if (!r) return;
          assignRole("gr", "GR_KT");
          useStore.getState().setParams(null, { grClean: Math.round(r[0]), grShale: Math.round(r[1]) });
          s.setStatus(`Shale volume now uses GR_KT, from ${Math.round(r[0])} to ${Math.round(r[1])} API. Check both values in the Petrophysical calculator`);
        }}>Use it for shale volume</button>
        <Hint>Uranium follows organic matter and moving water rather than clay. Taking it out helps in source rock and in fractured or altered zones. Zones with their own parameters keep their gamma-ray limits.</Hint>
      </Section>
      <Section title="Thorium over potassium" note={`${n} samples`}>
        <table className="tbl"><thead><tr><th>Suggests</th><th>Ratio</th><th>Share</th></tr></thead><tbody>
          {TH_K.map((c, i) => <tr key={c.name}><td><i className="dot" style={{ background: c.color }} /> {c.name}</td><td>{i ? TH_K[i - 1].max : 0} to {Number.isFinite(c.max) ? c.max : "∞"}</td><td>{n ? f((100 * cls.filter((x) => x === i).length) / n, 0) : "–"} %</td></tr>)}
        </tbody></table>
        <Hint>A guide only. Mixtures fall between their members: illite with kaolinite plots like mixed-layer clay. Confirm with core or cuttings.</Hint>
      </Section>
    </>
  );
}

const ORG: Record<OrganicWith, { name: string; unit: string }> = { dt: { name: "Sonic", unit: "µs/ft" }, rhob: { name: "Density", unit: "g/cc" }, nphi: { name: "Neutron", unit: "v/v" } };
function Organic() {
  const s = useWork();
  const q = useMin();
  const { inp, g } = workspace(s)!;
  const x = inp[q.withLog], ready = x && inp.rt;
  const run = () => {
    if (!ready) return;
    const inside = inInterval(s, q.zone), n = g.length;
    const dl = blank(n), toc = blank(n), sch = blank(n), kv = blank(n);
    for (let i = 0; i < n; i++) if (inside(g[i])) {
      dl[i] = inp.rt![i] > 0 ? deltaLogR(inp.rt![i], x[i], q.rBase, q.xBase[q.withLog], q.withLog) : NaN;
      if (Number.isFinite(dl[i])) toc[i] = tocPasseyWt(dl[i], q.lom, q.back);
      if (inp.rhob) { sch[i] = tocSchmokerWt(inp.rhob[i]); kv[i] = kerogenVolume(toc[i], inp.rhob[i]); }
    }
    s.addCurves("Organic", [
      { mnemonic: "DLOGR", unit: "", description: `Resistivity and ${ORG[q.withLog].name.toLowerCase()} separation`, values: dl, depths: g, style: style(null, "#78716c", -1, 2) },
      { mnemonic: "TOC", unit: "WT%", description: "Organic carbon from log separation", values: toc, depths: g, style: style("toc", "#7b8794", 0, 15) },
      ...(inp.rhob ? [{ mnemonic: "TOC_RHOB", unit: "WT%", description: "Organic carbon from density alone", values: sch, depths: g, style: style("toc", "#f47230", 0, 15) }, { mnemonic: "KEROGEN", unit: "V/V", description: "Kerogen volume", values: kv, depths: g, style: style(null, "#3b3b3b", 0, 0.3) }] : []),
    ], { track: { id: "toc", title: "Organic carbon" }, quiet: true });
    s.setStatus("Added TOC. It has meaning only in shale and carbonate mud rock");
  };
  return (
    <Section title="Organic carbon from logs">
      <PickField label="Compare resistivity with" value={q.withLog} options={(["dt", "rhob", "nphi"] as OrganicWith[]).filter((k) => inp[k]).map((k) => ({ id: k, name: ORG[k].name }))} onChange={(v) => q.set({ withLog: v as OrganicWith })} />
      <button className="full" disabled={!ready} onClick={() => askDepth("Click in a lean, water-bearing shale", (d) => {
        const r = readAt("rt", d), v = readAt(q.withLog, d);
        if (r > 0 && Number.isFinite(v)) q.set({ rBase: +r.toPrecision(3), xBase: { ...q.xBase, [q.withLog]: +v.toPrecision(4) } });
      })}>Read baseline from a lean shale</button>
      <Grid>
        <NumField label="Baseline R" unit="Ω·m" value={q.rBase} min={0.05} onChange={(v) => q.set({ rBase: v })} />
        <NumField label={`Baseline ${ORG[q.withLog].name.toLowerCase()}`} unit={ORG[q.withLog].unit} value={q.xBase[q.withLog]} onChange={(v) => q.set({ xBase: { ...q.xBase, [q.withLog]: v } })} />
        <NumField label="Background carbon" unit="wt %" value={q.back} min={0} max={5} onChange={(v) => q.set({ back: v })} />
        <IntervalField value={q.zone} onChange={(v) => q.set({ zone: v })} />
      </Grid>
      <Slider label="Maturity (LOM)" value={q.lom} min={6} max={12} onChange={(v) => q.set({ lom: v })} />
      {q.lom > 10.5 && <p className="err">The published relation stops near LOM 10.5. Above that it gives too little carbon.</p>}
      <button className="primary full" disabled={!ready} onClick={run}>Calculate</button>
      <Hint>In lean shale, resistivity and the porosity log lie on each other when scaled this way. Organic matter pulls them apart. Reservoir rock with hydrocarbon also separates, so ignore the result there. Calibrate with core carbon. The density-only curve was set up for the Bakken shale.</Hint>
    </Section>
  );
}

const XP: Array<[XPlot, string]> = [["ru", "Matrix density-U"], ["mn", "M-N"], ["sd", "Sonic-density"], ["sn", "Sonic-neutron"]];
export function MineralsPlot() {
  const s = useWork();
  const q = useMin();
  const w = s.field && workspace(s);
  if (!w) return <div className="empty">Mineral crossplots appear here once a well is loaded.</div>;
  const inside = inInterval(s, q.tab === "clay" ? "" : q.zone), v = volumeLogs(s), { inp, g } = w;
  const bad = q.skipBad ? w.cur("BADHOLE") : undefined;
  const id = Array.from(g.keys()).filter((i) => inside(g[i]) && bad?.[i] !== 1);
  const cv = q.tab === "vol" ? inp.gr : undefined, cr = cv && robustRange(cv);
  const pts = (x: (i: number) => number, y: (i: number) => number): Points[] => [{ x: id.map(x), y: id.map(y), depth: id.map((i) => g[i]), ...(cv && cr ? { c: { v: id.map((i) => cv[i]), min: cr[0], max: cr[1], label: s.interp.roles.gr! } } : {}) }];
  const need = (t: string) => <div className="empty">Needs {t}.</div>;
  if (q.tab === "clay") {
    const { th, k } = inp;
    if (!th || !k) return need("thorium and potassium curves");
    const cls = id.map((i) => thKClass(th[i], k[i]));
    const kx = Math.max(4, (robustRange(k) ?? [0, 4])[1] * 1.2), ty = Math.max(20, (robustRange(th) ?? [0, 20])[1] * 1.2);
    const lines: Line[] = TH_K.filter((c) => Number.isFinite(c.max)).map((c) => { const e = Math.min(kx, ty / c.max); return { x: [0, e], y: [0, e * c.max], tag: String(c.max), width: 1, dash: [5, 3] }; });
    return <Plot select name="Thorium-potassium" x={{ label: "Potassium (%)", min: 0, max: kx }} y={{ label: "Thorium (ppm)", min: 0, max: ty }} lines={lines} points={[{ x: id.map((i) => k[i]), y: id.map((i) => th[i]), depth: id.map((i) => g[i]), cls: { v: cls, colors: TH_K.map((c) => c.color) } }]} note="Lines show thorium over potassium" />;
  }
  if (q.tab === "toc") {
    const x = inp[q.withLog], rt = inp.rt;
    if (!x || !rt) return need("deep resistivity and the chosen porosity log");
    const [a, b] = robustRange(x) ?? [0, 1], m = 0.1 * (b - a), kk = q.withLog === "dt" ? 0.02 : q.withLog === "rhob" ? -2.5 : 4;
    const wt = [0, 2, 5, 10].map((t): Line => {
      const dl = t / 10 ** (2.297 - 0.1688 * q.lom), xs = Array.from({ length: 30 }, (_, i) => a - m + ((b - a + 2 * m) * i) / 29);
      const p = xs.map((z) => [z, q.rBase * 10 ** (dl - kk * (z - q.xBase[q.withLog]))]).filter(([, r]) => r > 0.1 && r < 1000);
      return { x: p.map((z) => z[0]), y: p.map((z) => z[1]), tag: t ? `${sig(t + q.back)} %` : "lean", dash: t ? [5, 3] : undefined, width: t ? 1 : 2 };
    }).filter((l) => l.x.length > 1);
    return <Plot select name="Organic carbon" x={{ label: `${ORG[q.withLog].name} (${ORG[q.withLog].unit})`, min: a - m, max: b + m }} y={{ label: "Deep resistivity (Ω·m)", min: 0.1, max: 1000, log: true }} points={pts((i) => x[i], (i) => rt[i])} lines={wt} note="Lines of equal carbon" />;
  }
  const F = { ...WATER_FLUID, rho: s.interp.base.rhow, dt: s.interp.base.dtf };
  const M = ["quartz", "calcite", "dolomite", "anhydrite", "halite"].map(mineralComponent);
  const marks = (x: (c: Component) => number, y: (c: Component) => number): Points => ({ x: M.map(x), y: M.map(y), color: "#f47230", r: 6, name: "Minerals", label: (i) => M[i].name });
  const tags = (x: (c: Component) => number, y: (c: Component) => number): Line[] => M.map((c) => ({ x: [x(c), x(c)], y: [y(c), y(c)], tag: c.name }));
  let body: React.ReactNode;
  const { rhob, nphi, u, dt } = v;
  if (q.plot === "mn") {
    const x = (c: Component) => litho.n(c.ends.nphi, c.ends.rhob, F), y = (c: Component) => litho.m(c.ends.dt, c.ends.rhob, F);
    body = !rhob || !nphi || !dt ? need("density, neutron and sonic") : <Plot select name="M-N" x={{ label: "N, from neutron and density", min: 0.3, max: 1 }} y={{ label: "M, from sonic and density", min: 0.5, max: 1.15 }} points={[...pts((i) => litho.n(nphi[i], rhob[i], F), (i) => litho.m(dt[i], rhob[i], F)), marks(x, y)]} lines={tags(x, y)} note="Porosity cancels out" />;
  } else if (q.plot === "ru") {
    const x = (c: Component) => c.ends.u, y = (c: Component) => c.ends.rhob;
    const ph = (i: number) => crossPhi(rhob![i], nphi![i], F.rho);
    body = !rhob || !nphi || !u ? need("density, neutron and photoelectric") : <Plot select name="Matrix density-U" x={{ label: "Apparent matrix U (b/cc)", min: 2, max: 16 }} y={{ label: "Apparent matrix density (g/cc)", min: 3.1, max: 2.1 }} points={[...pts((i) => litho.umaa(u[i], ph(i), F), (i) => litho.rhomaa(rhob[i], ph(i), F)), marks(x, y)]}
      lines={[...tags(x, y), { x: [M[0], M[1], M[2], M[0]].map(x), y: [M[0], M[1], M[2], M[0]].map(y), width: 1 }]} />;
  } else {
    const other = q.plot === "sd" ? rhob : nphi;
    const at = (c: Component, p: number): [number, number] => [c.ends.dt + p * (F.dt - c.ends.dt), q.plot === "sd" ? c.ends.rhob + p * (F.rho - c.ends.rhob) : c.ends.nphi + p * (1 - c.ends.nphi)];
    const L: Line[] = M.slice(0, 3).map((c) => { const p = [0, 0.1, 0.2, 0.3, 0.4].map((a) => at(c, a)); return { x: p.map((a) => a[0]), y: p.map((a) => a[1]), tag: c.name, ticks: p.map((a, i) => ({ x: a[0], y: a[1], text: String(i * 10) })) }; });
    body = !dt || !other ? need(`sonic and ${q.plot === "sd" ? "density" : "neutron"}`) : <Plot select name={q.plot === "sd" ? "Sonic-density" : "Sonic-neutron"} x={{ label: "Compressional slowness (µs/ft)", min: 40, max: 130 }} y={q.plot === "sd" ? { label: "Bulk density (g/cc)", min: 3, max: 1.9 } : { label: "Neutron porosity, limestone units (v/v)", min: -0.05, max: 0.5 }} points={pts((i) => dt[i], (i) => other[i])} lines={L} note="Straight lines, porosity in percent" />;
  }
  return <><Tabs value={q.plot} onChange={(plot) => q.set({ plot })} options={XP} />{body}</>;
}
