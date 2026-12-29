// Pore-scale screen: a small rock image, its properties, and what they mean for logs.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useStore } from "../../model/store";
import { DEFAULT_CLASSES } from "../../petro/compose";
import { imageFromRaw, makePack, pcOf, type Image3, type PoreResult } from "../../physics/pores";
import { tryJob } from "../../jobs/client";
import { download, f, Grid, Hint, NumField, openFile, PickField, Section, sig, Slider, Tabs, toCsv } from "../kit";
import { Plot, ramp } from "../Plot";

type Tab = "image" | "pc" | "ri";
interface PS {
  n: number; grain: number; sorting: number; phi: number; seed: number; film: number; ift: number; angle: number; voxel: number; threshold: number;
  file: { name: string; buf: ArrayBuffer } | null; res: PoreResult | null; from: string; tab: Tab; show: "fluid" | "flow"; step: number; cut: number; cls: string; set: (p: Partial<PS>) => void;
}
const usePores = create<PS>((set) => ({
  n: 64, grain: 180, sorting: 0.25, phi: 0.22, seed: 1, film: 0.5, ift: 30, angle: 0, voxel: 5, threshold: 128,
  file: null, res: null, from: "", tab: "image", show: "fluid", step: 12, cut: 0.5, cls: "", set: (p) => set(p),
}));
const ACROSS = 4;
/** Voxels along a side for drainage and resistivity in a generated rock: about 24 per grain. */
const FINE = 96;

// The panel and the plot share one image object, which also marks which rock a result belongs to.
interface Shown { image: Image3 | null; voxel: number; error: string }
let last: { key: unknown[]; image: Image3 | null; error: string } | null = null;
function useImage(): Shown {
  const { file, threshold, voxel, n, sorting, phi, seed, grain } = usePores();
  const key = file ? [file, threshold] : [n, sorting, phi, seed];
  if (!last || last.key.length !== key.length || key.some((k, i) => k !== last!.key[i])) {
    try {
      last = { key, error: "", image: file ? imageFromRaw(file.buf, threshold) : makePack({ n, across: ACROSS, sorting, phi, seed }) };
    } catch (e) { last = { key, image: null, error: e instanceof Error ? e.message : String(e) }; }
  }
  return { image: last.image, error: last.error, voxel: file ? voxel : (grain * ACROSS) / n };
}

export function PoresPanel() {
  const s = useStore();
  const q = usePores();
  const { image, voxel, error } = useImage();
  const r = q.res && q.res.image === image && q.res.voxel === voxel ? q.res : null;
  const run = async () => {
    if (!image) return;
    const fine = q.file || q.n >= FINE ? undefined : makePack({ n: FINE, across: ACROSS, sorting: q.sorting, phi: q.phi, seed: q.seed });
    const v = await tryJob("Pore-scale simulation", "pores", { image, voxel, film: q.film, fine });
    // Keep the image object, so a result is known to belong to what is on screen.
    if (v) q.set({ res: { ...v, image } });
  };
  const open = async () => {
    const [x] = await openFile(".raw,.bin");
    if (!x) return;
    try {
      const buf = await x.arrayBuffer();
      imageFromRaw(buf, q.threshold);
      q.set({ file: { name: x.name, buf }, res: null });
    } catch (e) { s.setStatus(`Could not read ${x.name}: ${e instanceof Error ? e.message : e}`); }
  };
  const classes = s.model.classes ?? DEFAULT_CLASSES, cls = classes.find((c) => c.id === q.cls) ?? classes[0];
  const goodM = r && Number.isFinite(r.m) && r.m > 1 && r.m < 5, goodN = r && r.nOk && r.n > 1 && r.n < 5;
  return (
    <>
      <Section title="Rock image" note={image ? `${image.n}³ voxels of ${sig(voxel)} µm` : undefined}>
        {q.file ? (
          <>
            <Hint>{q.file.name}</Hint>
            <Grid>
              <NumField label="Voxel size" unit="µm" value={q.voxel} min={0.01} onChange={(v) => q.set({ voxel: v })} />
              <NumField label="Grain from value" title="Voxels at or above this 0 to 255 value are grain" value={q.threshold} min={1} max={255} onChange={(v) => q.set({ threshold: Math.round(v) })} />
            </Grid>
            <button className="link" onClick={() => q.set({ file: null, res: null })}>Go back to a generated rock</button>
          </>
        ) : (
          <>
            <Slider label="Porosity" value={q.phi} min={0.05} max={0.38} onChange={(v) => q.set({ phi: v })} />
            <Grid>
              <NumField label="Grain diameter" unit="µm" value={q.grain} min={5} max={2000} onChange={(v) => q.set({ grain: v })} />
              <NumField label="Sorting" title="Standard deviation of the logarithm of grain diameter. 0 is one size, 0.5 is poorly sorted" value={q.sorting} min={0} max={0.6} step={0.05} onChange={(v) => q.set({ sorting: v })} />
              <PickField label="Voxels for flow" value={String(q.n)} options={["32", "48", "64"]} onChange={(v) => q.set({ n: +v })} />
              <div className="field"><span>Arrangement</span><button onClick={() => q.set({ seed: q.seed + 1 })}>Shuffle grains</button></div>
            </Grid>
          </>
        )}
        <Grid>
          <NumField label="Water film" unit="µm" title="Water left on grain surfaces after drainage. It keeps the brine connected" value={q.film} min={0} max={20} step={0.1} onChange={(v) => q.set({ film: v })} />
        </Grid>
        {error && <p className="err">{error}</p>}
        <div className="row"><button className="primary" disabled={!image} onClick={run}>Simulate</button><button onClick={open} title="A cube with one byte per voxel, such as a segmented micro-CT image">Open image…</button></div>
        <Hint>{q.file ? "Cubes above 100 voxels are cropped to the middle." : "Round grains are packed at random, then cement grows evenly on them until the porosity is reached."} The calculation takes seconds to a few minutes.</Hint>
      </Section>
      {r && (
        <Section title="Results">
          <table className="tbl kv"><tbody>
            <tr><td>Porosity</td><td>{f(r.phi, 3)}</td></tr>
            <tr><td title="Joined to both ends of the image">Connected porosity</td><td>{f(r.phiConn, 3)}</td></tr>
            <tr><td>Permeability</td><td>{r.perm > 0 ? `${sig(r.perm)} mD${r.converged ? "" : " (not settled)"}` : "0"}</td></tr>
            <tr><td>Formation factor</td><td>{Number.isFinite(r.F) ? sig(r.F) : "–"}</td></tr>
            <tr><td>Cementation exponent m</td><td>{f(r.m)}</td></tr>
            <tr><td>Saturation exponent n</td><td>{f(r.n)}{r.nOk || !Number.isFinite(r.n) ? "" : " (not resolved)"}</td></tr>
            <tr><td>Grain surface per pore volume</td><td>{sig(r.sv)} 1/µm</td></tr>
          </tbody></table>
          {!r.phiConn && <p className="err">No pore path joins the two ends, so nothing flows.</p>}
          <Grid>
            <PickField label="Rock class" value={cls?.id} options={classes.map((c) => ({ id: c.id, name: c.name }))} onChange={(v) => q.set({ cls: v })} />
            <div className="field"><span>Put into the model</span><button disabled={!cls || !goodM} onClick={() => {
              s.checkpoint();
              s.setModel({ ...s.model, classes: classes.map((c) => (c.id === cls.id ? { ...c, a: 1, m: +r.m.toFixed(2), ...(goodN ? { n: +r.n.toFixed(2) } : {}) } : c)) }, false);
              s.setStatus(`${cls.name}: a 1, m ${r.m.toFixed(2)}${goodN ? `, n ${r.n.toFixed(2)}` : ""}`);
            }}>{goodN ? "Use m and n" : "Use m"}</button></div>
          </Grid>
          <button className="link" onClick={() => download("pore_scale.csv", toCsv([["Porosity", r.phi], ["Connected porosity", r.phiConn], ["Permeability (mD)", r.perm], ["Formation factor", r.F], ["m", r.m], ["n", r.n], [], ["Throat radius (um)", "Capillary pressure (psi)", "Water saturation"], ...r.pc.map((c) => [c.r, pcOf(c.r, q.ift, q.angle), c.sw]), [], ["Water saturation", "Resistivity index", "Resolved"], ...r.ri.map((c) => [c.sw, c.ri, c.ok ? "yes" : "no"])]), "text/csv")}>Save results</button>
          <Hint>An image this small holds a few grains, so shuffle and repeat before trusting a number. {r.nOk ? "n is fitted to the drainage steps that the voxels resolve." : "Too few drainage steps are resolved to trust n, so only m can be passed on. A finer image helps."}</Hint>
        </Section>
      )}
      <Section title="Capillary pressure" open={false}>
        <Grid>
          <PickField label="Fluids" value="" empty="Set from a pair…" options={[{ id: "480,140", name: "Air and mercury" }, { id: "30,30", name: "Oil and brine" }, { id: "50,0", name: "Gas and brine" }]} onChange={(v) => { const [ift, angle] = v.split(",").map(Number); if (ift) q.set({ ift, angle }); }} />
          <NumField label="Interfacial tension" unit="mN/m" value={q.ift} min={0.1} max={600} onChange={(v) => q.set({ ift: v })} />
          <NumField label="Contact angle" unit="°" value={q.angle} min={0} max={180} onChange={(v) => q.set({ angle: v })} />
        </Grid>
        <Hint>The nonwetting fluid enters from one end. A place fills once a sphere of the matching radius can travel to it.</Hint>
      </Section>
    </>
  );
}

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "#888";
const rgb = (c: string): number[] => (/^#...$/.test(c) ? [1, 2, 3].map((i) => 17 * parseInt(c[i], 16)) : c.startsWith("#") ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g)!.slice(0, 3).map(Number));

/** The image as a cube with three visible faces; the front face can cut into the rock. */
function Cube({ image, res, radius, show, cut }: { image: Image3; res: PoreResult | null; radius: number; show: "fluid" | "flow"; cut: number }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0), [h, setH] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => { setW(Math.floor(e.contentRect.width)); setH(Math.floor(e.contentRect.height)); });
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const top = useMemo(() => { if (!res) return 1; const v = Array.from(res.speed).filter((x) => x > 0).sort((a, b) => a - b); return v[Math.floor(v.length * 0.98)] || 1; }, [res]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !w || !h) return;
    const dpr = window.devicePixelRatio || 1, { n } = image;
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext("2d")!;
    const grain = rgb(css("--grain")), water = rgb(css("--s1")), oil = rgb(css("--s2")), still = rgb(css("--track-bg"));
    const face = (at: (a: number, b: number) => number, light: number) => {
      const e = document.createElement("canvas");
      e.width = e.height = n;
      const id = new ImageData(n, n);
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const k = at(a, b);
        const col = !image.pore[k] ? grain : show === "flow" ? (res && res.speed[k] > 0 ? rgb(ramp(res.speed[k] / top)) : still) : res && res.filled[k] > 0 && res.filled[k] * res.voxel >= radius * 0.999 ? oil : water;
        const o = 4 * (b * n + a);
        for (let j = 0; j < 3; j++) id.data[o + j] = col[j] * light;
        id.data[o + 3] = 255;
      }
      e.getContext("2d")!.putImageData(id, 0, 0);
      return e;
    };
    // Isometric axes: x to the lower right, y to the lower left, z down. The near half beyond the cut is removed.
    const S = Math.min(w / 1.9, h / 2.15), ux = [0.866 * S, 0.5 * S], uy = [-0.866 * S, 0.5 * S], uz = [0, S * 0.98];
    const y1 = Math.max(1, Math.round(cut * n)), F = y1 / n;
    const o = [w / 2 - ((ux[0] + uy[0] * F) / 2), (h - (ux[1] + uy[1] * F + uz[1])) / 2];
    const P = (x: number, y: number, z: number) => [o[0] + ux[0] * x + uy[0] * y + uz[0] * z, o[1] + ux[1] * x + uy[1] * y + uz[1] * z];
    g.imageSmoothingEnabled = false;
    const put = (img: HTMLCanvasElement, p: number[], a: number[], b: number[]) => { g.setTransform((dpr * (a[0] - p[0])) / n, (dpr * (a[1] - p[1])) / n, (dpr * (b[0] - p[0])) / n, (dpr * (b[1] - p[1])) / n, dpr * p[0], dpr * p[1]); g.drawImage(img, 0, 0); };
    const N2 = n * n;
    // Top (z = 0), front (y = cut) and right side (x = end).
    put(face((a, b) => Math.min(y1 - 1, Math.floor(b * F)) * n + a, 1), P(0, 0, 0), P(1, 0, 0), P(0, F, 0));
    put(face((a, b) => b * N2 + (y1 - 1) * n + a, 0.92), P(0, F, 0), P(1, F, 0), P(0, F, 1));
    put(face((a, b) => b * N2 + Math.min(y1 - 1, Math.floor(a * F)) * n + n - 1, 0.78), P(1, 0, 0), P(1, F, 0), P(1, 0, 1));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.strokeStyle = css("--text-dim"); g.lineWidth = 1;
    const line = (...q: number[][]) => { g.beginPath(); q.forEach((t, i) => (i ? g.lineTo(t[0], t[1]) : g.moveTo(t[0], t[1]))); g.stroke(); };
    line(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(1, F, 1), P(0, F, 1), P(0, F, 0), P(0, 0, 0));
    line(P(0, F, 0), P(1, F, 0), P(1, 0, 0)); line(P(1, F, 0), P(1, F, 1));
    g.fillStyle = css("--text-dim"); g.font = "11px system-ui, sans-serif"; g.textAlign = "right"; g.textBaseline = "middle";
    const m = P(0, F, 0.5);
    g.save(); g.translate(m[0] - 12, m[1]); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillText("inlet on top, flow downward", 0, 0); g.restore();
  });
  return <div className="cube" ref={box}><canvas ref={cv} role="img" aria-label="Pore image as a cube" /></div>;
}

export function PoresPlot() {
  const q = usePores();
  const { image, voxel } = useImage();
  const r = q.res && q.res.image === image && q.res.voxel === voxel ? q.res : null;
  const steps = r?.pc ?? [], at = steps[Math.min(q.step, steps.length - 1)];
  if (!image) return <div className="empty">Open an image or go back to a generated rock.</div>;
  const need = <div className="empty">Press Simulate to calculate this for the rock on the Image tab.</div>;
  const pcs = steps.map((c) => pcOf(c.r, q.ift, q.angle)).filter((v) => v > 0);
  return (
    <>
      <Tabs value={q.tab} onChange={(tab) => q.set({ tab })} options={[["image", "Image"], ["pc", "Capillary pressure"], ["ri", "Resistivity"]]} />
      {q.tab === "image" && <>
        <Cube image={r && q.show === "fluid" ? r.grid : image} res={r} radius={at?.r ?? Infinity} show={r ? q.show : "fluid"} cut={q.cut} />
        <div className="pad"><div className="keys">
          <span><i style={{ background: "var(--grain)" }} />Grain</span>
          {r && q.show === "flow" ? <span><i style={{ background: `linear-gradient(90deg, ${ramp(0)}, ${ramp(1)})`, width: 42 }} />Slow to fast flow</span> : <><span><i style={{ background: "var(--s1)" }} />Water</span>{r && <span><i style={{ background: "var(--s2)" }} />Hydrocarbon</span>}</>}
        </div>
        <Slider label="Cut" value={q.cut} min={0.05} max={1} digits={2} onChange={(v) => q.set({ cut: v })} />
        {r && r.phiConn > 0 && <>
          <PickField label="Color by" value={q.show} options={[{ id: "fluid", name: "Fluid during drainage" }, { id: "flow", name: "Flow speed" }]} onChange={(v) => q.set({ show: v as "fluid" })} />
          {q.show === "fluid" && at && <>
            <label className="slider"><span className="slider-label">Drainage</span><input type="range" min={0} max={steps.length - 1} value={Math.min(q.step, steps.length - 1)} aria-label="Drainage step" onChange={(e) => q.set({ step: +e.target.value })} /></label>
            <Hint>At {sig(pcOf(at.r, q.ift, q.angle))} psi, throats wider than {sig(at.r)} µm in radius are open and water saturation is {f(at.sw)}.</Hint>
          </>}
        </>}
        </div>
      </>}
      {q.tab === "pc" && (!r || !pcs.length ? need : <Plot name="capillary_pressure" x={{ label: "Water saturation (v/v)", min: 0, max: 1 }} y={{ label: "Capillary pressure (psi)", min: Math.min(...pcs) / 1.3, max: Math.max(...pcs) * 1.3, log: true }}
        lines={[{ x: r.pc.map((c) => c.sw), y: r.pc.map((c) => pcOf(c.r, q.ift, q.angle)), color: css("--s1"), width: 2 }]}
        points={[{ x: r.pc.map((c) => c.sw), y: r.pc.map((c) => pcOf(c.r, q.ift, q.angle)), color: css("--s1"), r: 3, label: (i) => `Sw ${f(r.pc[i].sw)}, ${sig(pcOf(r.pc[i].r, q.ift, q.angle))} psi, throat ${sig(r.pc[i].r)} µm` }]} />)}
      {q.tab === "ri" && (!r || r.ri.length < 2 ? (r ? <div className="empty">Water loses its connection at the first drainage step. Add a water film or use a finer image.</div> : need) : (() => {
        const lo = Math.max(0.03, Math.min(...r.ri.map((c) => c.sw)) / 1.4), hi = Math.max(10, Math.max(...r.ri.map((c) => c.ri)) * 1.6), xs = [lo, 1];
        return <Plot name="resistivity_index" x={{ label: "Water saturation (v/v)", min: lo, max: 1, log: true }} y={{ label: "Resistivity index Rt/Ro", min: 1, max: hi, log: true }}
          points={[true, false].map((ok) => ({ ok, p: r.ri.filter((c) => c.ok === ok) })).filter((g) => g.p.length).map(({ ok, p }) => ({ name: ok ? "Simulated" : "Finer than the voxels, not fitted", x: p.map((c) => c.sw), y: p.map((c) => c.ri), color: css(ok ? "--s1" : "--text-dim"), r: ok ? 4 : 3, label: (i: number) => `Sw ${f(p[i].sw)}, index ${sig(p[i].ri)}` }))}
          lines={[...(Number.isFinite(r.n) ? [{ name: `Fit, n = ${f(r.n)}`, x: xs, y: xs.map((x) => x ** -r.n), color: css("--s1"), width: 1.5 }] : []), { name: "n = 2", x: xs, y: xs.map((x) => x ** -2), color: css("--text-dim"), dash: [5, 4] }]} />;
      })())}
    </>
  );
}
