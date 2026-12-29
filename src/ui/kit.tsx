import { useEffect, useState, type ReactNode } from "react";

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
/** Collapsible section; closed content is not mounted. */
export function Section(p: { title: ReactNode; note?: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(p.open ?? true);
  return (
    <details className="sec" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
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
export function download(name: string, data: string | Blob, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type }) : data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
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
