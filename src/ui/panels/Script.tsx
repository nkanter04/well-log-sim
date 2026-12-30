import { create } from "zustand";
import { useStore, useWork } from "../../model/store";
import { gridOf, onGrid } from "../../model/interp";
import { runScript } from "../../script/run";
import { download, Hint, openFile, Pick, Section } from "../kit";
import { NeedLogs } from "./Interpret";

const EXAMPLES: Array<{ name: string; code: string }> = [
  { name: "Clean-rock flag", code: `// 1 where shale is low and porosity is good
const csh = curve("CSH");
const phi = curve("PHIE");
add("GOOD", map(i => csh[i] < 0.3 && phi[i] > 0.15 ? 1 : 0), "", "Good rock flag");
print("Median porosity", percentile(phi, 50));` },
  { name: "Statistics by zone", code: `// Mean gamma ray in every zone
const gr = curve("GR");
if (!zones.length) print("Add zones under Data first");
for (const z of zones) {
  const v = gr.filter((_, i) => depth[i] >= z.top && depth[i] < z.base);
  print(z.name, "mean GR", mean(v));
}` },
  { name: "Bulk water volume", code: `const phi = curve("PHIE"), sw = curve("SW");
add("BVW_S", map(i => phi[i] * sw[i]), "V/V", "Bulk volume of water");` },
];
const useSc = create<{ i: number; busy: boolean; set: (p: object) => void }>((set) => ({ i: 0, busy: false, set }));

export function ScriptPanel() {
  const s = useWork();
  const { i, busy, set } = useSc();
  if (!s.field) return <NeedLogs />;
  const list = s.scripts;
  const cur = list[Math.min(i, list.length - 1)];
  const add = (x: { name: string; code: string }) => { s.patch({ scripts: [...list, { ...x }] }); set({ i: list.length }); };
  const up = (p: Partial<(typeof list)[number]>) => { const now = useStore.getState().scripts; s.patch({ scripts: now.map((x) => (x === cur ? { ...x, ...p } : x)) }); };
  const run = async () => {
    const st = useStore.getState();
    const g = gridOf(st)!;
    const well = st.activeWell;
    set({ busy: true });
    const r = await runScript(cur.code, { depth: g, curves: Object.fromEntries(st.field!.curves.map((c) => [c.mnemonic.toUpperCase(), onGrid(c, g)])), params: JSON.parse(JSON.stringify(st.interp.base)), zones: st.zones.map(({ name, top, base }) => ({ name, top, base })) });
    set({ busy: false });
    const now = useStore.getState();
    now.patch({ scripts: now.scripts.map((x) => (x.name === cur.name && x.code === cur.code ? { ...x, result: { ok: r.ok, log: r.log, ms: r.ms } } : x)) });
    if (now.activeWell !== well) return now.setStatus("You switched wells while the script ran, so its curves were not added.");
    if (r.curves.length) now.addCurves("Script", r.curves.map((c) => ({ ...c, depths: g })));
    now.setStatus(r.ok ? `Script finished: ${r.curves.length} curve${r.curves.length === 1 ? "" : "s"} added` : "The script stopped with an error");
  };
  return (
    <>
      <Section title="Scripts">
        <Pick value="" empty="Start from an example…" label="Example" options={EXAMPLES.map((e) => e.name)} onChange={(n) => { const e = EXAMPLES.find((x) => x.name === n); if (e) add(e); }} />
        <div className="row">
          <button onClick={() => add({ name: `Script ${list.length + 1}`, code: "" })}>New</button>
          <button onClick={async () => { const [file] = await openFile(".js,.txt"); if (file) add({ name: file.name.replace(/\.\w+$/, ""), code: await file.text() }); }}>Open…</button>
          {cur && <button onClick={() => download(`${cur.name.replace(/[^\w.-]+/g, "_")}.js`, cur.code, "text/javascript")}>Save file</button>}
          {cur && <button className="link danger" onClick={() => { s.patch({ scripts: list.filter((x) => x !== cur) }); set({ i: 0 }); }}>Remove</button>}
        </div>
        {cur && (
          <>
            {list.length > 1 && <Pick value={String(list.indexOf(cur))} label="Script" options={list.map((x, k) => ({ id: String(k), name: x.name }))} onChange={(v) => set({ i: +v })} />}
            <input className="num" value={cur.name} aria-label="Script name" onChange={(e) => up({ name: e.target.value })} />
            <textarea className="code" value={cur.code} spellCheck={false} aria-label="Script code" onChange={(e) => up({ code: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void run(); } }} />
            <button className="primary full" disabled={busy || !cur.code.trim()} onClick={run}>{busy ? "Running…" : "Run (Ctrl+Enter)"}</button>
          </>
        )}
        <Hint>Scripts are JavaScript. They work on copies of the curves, have no network access and stop after 20 seconds. A script saved in a project never runs until you press Run. Read a script from someone else before you run it.</Hint>
      </Section>
      <Section title="What a script can use" open={false}>
        <table className="tbl kv"><tbody>
          {[["depth", "depths in feet, one per sample"], ['curve("GR")', "a copy of a curve on that depth grid"], ["names", "every curve name"], ["map((i, d) => …)", "a new curve from a formula per sample"], ['add("NAME", values, "unit", "note")', "puts a curve on the well"], ["zones", "list of name, top and base"], ["params", "the interpretation parameters"], ["print(…)", "writes to the output"], ["mean(v), percentile(v, 50)", "statistics that skip gaps"]].map(([a, b]) => <tr key={a}><td className="mono">{a}</td><td>{b}</td></tr>)}
        </tbody></table>
      </Section>
    </>
  );
}
export function ScriptPlot() {
  const s = useWork();
  const { i } = useSc();
  const cur = s.scripts[Math.min(i, s.scripts.length - 1)];
  if (!cur?.result) return <div className="empty">Output from your script appears here. New curves go on the tracks.</div>;
  return <div className="pad"><h4>{cur.name}</h4><pre className={cur.result.ok ? "" : "err"}>{cur.result.log.join("\n") || "Finished with no printed output."}</pre><Hint>{cur.result.ms.toFixed(0)} ms</Hint></div>;
}
