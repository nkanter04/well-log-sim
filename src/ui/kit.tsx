import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { readTables, TABLE_FILES, type Named } from "../model/files";
import { useStore } from "../model/store";
export { download } from "../model/download";

export function Num(p: { value: number | null | undefined; onChange: (v: number) => void; onStart?: () => void; step?: number; min?: number; max?: number; digits?: number; title?: string; disabled?: boolean; label?: string }) {
  const show = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "" : String(+v.toPrecision(p.digits ?? 5)));
  // Keep what is being typed; only finished, valid numbers reach the model.
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText((t) => (t !== null && parseFloat(t) === p.value ? t : null)), [p.value]);
  return (
    <input
      className="num" type="number" step={p.step ?? "any"} title={p.title} disabled={p.disabled} aria-label={p.label ?? p.title}
      value={text ?? show(p.value)}
      onFocus={p.onStart}
      onBlur={() => setText(null)}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v) && (p.min === undefined || v >= p.min) && (p.max === undefined || v <= p.max)) p.onChange(v);
      }}
    />
  );
}
export function Field(p: { label: ReactNode; unit?: string; title?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${p.wide ? "wide" : ""}`} title={p.title}>
      <span>{p.label}{p.unit && <em> {p.unit}</em>}</span>
      {p.children}
    </label>
  );
}
export function NumField(p: { label: ReactNode; unit?: string; title?: string } & Omit<Parameters<typeof Num>[0], "label">) {
  const { label, unit, title, ...n } = p;
  return <Field label={label} unit={unit} title={title}><Num {...n} label={typeof label === "string" ? label : title} /></Field>;
}
export type Opt = { id: string; name: string } | string;
export function Pick(p: { value: string | null | undefined; options: Opt[]; onChange: (v: string) => void; empty?: string; label?: string }) {
  const has = p.options.some((o) => (typeof o === "string" ? o : o.id) === p.value);
  return (
    <select value={has ? p.value! : ""} aria-label={p.label} onChange={(e) => p.onChange(e.target.value)}>
      {(p.empty !== undefined || !has) && <option value="">{p.empty ?? "Choose…"}</option>}
      {p.options.map((o) => (typeof o === "string" ? <option key={o}>{o}</option> : <option key={o.id} value={o.id}>{o.name}</option>))}
    </select>
  );
}
export function PickField(p: { label: string; title?: string; wide?: boolean } & Omit<Parameters<typeof Pick>[0], "label">) {
  return <Field label={p.label} title={p.title} wide={p.wide}><Pick {...p} /></Field>;
}
export const Grid = (p: { children: ReactNode; cols?: number }) => <div className="grid" style={{ gridTemplateColumns: `repeat(${p.cols ?? 2}, minmax(0, 1fr))` }}>{p.children}</div>;
export const Hint = (p: { children: ReactNode }) => <p className="hint">{p.children}</p>;
export const Check = (p: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; title?: string }) => (
  <label className="check" title={p.title}><input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} />{p.label}</label>
);
export function Slider(p: { label: ReactNode; value: number; min: number; max: number; log?: boolean; unit?: string; digits?: number; onStart?: () => void; onChange: (v: number) => void }) {
  const f = p.log ? Math.log10 : (x: number) => x;
  const lo = f(p.min), hi = f(p.max);
  const pos = ((f(Math.min(p.max, Math.max(p.min, p.value))) - lo) / (hi - lo)) * 1000;
  return (
    <div className="slider">
      <span className="slider-label">{p.label}</span>
      <input type="range" min={0} max={1000} value={pos} aria-label={typeof p.label === "string" ? p.label : undefined} onPointerDown={p.onStart} onKeyDown={(e) => e.key.startsWith("Arrow") && !e.repeat && p.onStart?.()}
        onChange={(e) => {
          const x = lo + (Number(e.target.value) / 1000) * (hi - lo);
          p.onChange(+(p.log ? 10 ** x : x).toPrecision(p.digits ?? 3));
        }} />
      <Num value={p.value} digits={p.digits ?? 3} onStart={p.onStart} onChange={p.onChange} label={typeof p.label === "string" ? p.label : undefined} />
      <em>{p.unit}</em>
    </div>
  );
}
const openState = new Map<string, boolean>();
const useReveal = create<{ title: string; n: number }>(() => ({ title: "", n: 0 }));
/** Unfolds a section and brings it into view, also in a window that is about to open. */
export function reveal(title: string) {
  openState.set(title, true);
  useReveal.setState((s) => ({ title, n: s.n + 1 }));
}
/** Collapsible section; closed content is not mounted. Stays as the user left it when they come back. */
export function Section(p: { title: ReactNode; note?: ReactNode; open?: boolean; children: ReactNode }) {
  const key = typeof p.title === "string" ? p.title : "";
  const [open, setOpen] = useState(openState.get(key) ?? p.open ?? true);
  // A step that becomes possible while on screen unfolds.
  const [was, setWas] = useState(p.open);
  if (p.open !== was) { setWas(p.open); if (p.open) setOpen(true); }
  const box = useRef<HTMLDetailsElement>(null);
  const call = useReveal((s) => (key && s.title === key ? s.n : 0));
  useEffect(() => {
    if (!call) return;
    setOpen(true);
    box.current?.scrollIntoView({ block: "start" });
    // Answered: opening the window again later must not jump here.
    useReveal.setState({ title: "" });
  }, [call]);
  return (
    <details className="sec" ref={box} open={open} onToggle={(e) => {
      const v = (e.currentTarget as HTMLDetailsElement).open;
      if (v !== open && key) openState.set(key, v);
      setOpen(v);
    }}>
      <summary>{p.title}{p.note !== undefined && <span className="dim">{p.note}</span>}</summary>
      {open && <div className="sec-body">{p.children}</div>}
    </details>
  );
}
export function Tabs<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {p.options.map(([id, n]) => <button key={id} role="tab" aria-selected={id === p.value} className={id === p.value ? "on" : ""} onClick={() => p.onChange(id)}>{n}</button>)}
    </div>
  );
}
export function openFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((ok) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = accept;
    i.multiple = multiple;
    i.onchange = () => ok(Array.from(i.files ?? []));
    i.click();
  });
}
export const f = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
export const sig = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? "–" : Math.abs(x) >= 10 ** d ? x.toFixed(0) : String(+x.toPrecision(d)));
export const toCsv = (rows: Array<Array<string | number | null>>) => rows.map((r) => r.map((c) => (typeof c === "string" && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c ?? "")).join(",")).join("\n") + "\n";

// ---- Choosing among the sheets or frames of one file ----
interface Ask { title: string; options: Array<{ name: string; note: string }>; multiple: boolean; done: (i: number[]) => void }
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));
/** Lets the user choose when a file holds more than one usable part. Empty when cancelled. */
export function choose<T extends { name: string; note: string }>(title: string, options: T[], multiple = false): Promise<T[]> {
  if (options.length < 2) return Promise.resolve(options);
  return new Promise((ok) => useAsk.setState({ ask: { title, options, multiple, done: (i) => { useAsk.setState({ ask: null }); ok(i.map((k) => options[k])); } } }));
}
export function Chooser() {
  const ask = useAsk((s) => s.ask);
  const [on, setOn] = useState<number[]>([]);
  useEffect(() => setOn([]), [ask]);
  if (!ask) return null;
  return (
    <div className="ask" role="dialog" aria-modal="true" aria-label={ask.title} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") ask.done([]); }}>
      <div>
        <h2>{ask.title}</h2>
        <ul>
          {ask.options.map((o, i) => (
            <li key={i}>{ask.multiple
              ? <Check label={<><b>{o.name}</b><span className="dim">{o.note}</span></>} checked={on.includes(i)} onChange={(v) => setOn(v ? [...on, i].sort((a, b) => a - b) : on.filter((x) => x !== i))} />
              : <button autoFocus={i === 0} onClick={() => ask.done([i])}><b>{o.name}</b><span className="dim">{o.note}</span></button>}</li>
          ))}
        </ul>
        <div className="row">
          {ask.multiple && <><button className="primary" disabled={!on.length} onClick={() => ask.done(on)}>Open selected</button><button autoFocus onClick={() => ask.done(ask.options.map((_, i) => i))}>Open all</button></>}
          <span className="grow" /><button onClick={() => ask.done([])}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
/** Asks for a table file, lets the user pick a sheet, and reports problems in the status line. */
export async function loadTable<T>(what: string, read: (text: string) => T, count: (t: T) => number): Promise<{ value: T; from: string } | null> {
  const [x] = await openFile(TABLE_FILES);
  if (!x) return null;
  try {
    const [r] = await choose<Named<T>>(`Which sheet holds the ${what}?`, await readTables(x, read, count));
    return r ? { value: r.value, from: r.name === x.name ? x.name : `${x.name}, sheet ${r.name}` } : null;
  } catch (e) {
    useStore.getState().setStatus(`Could not read ${x.name}: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}
