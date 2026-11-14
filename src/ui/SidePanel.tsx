import { memo, useState } from "react";
import { useStore, type CurveDisplay } from "../model/store";
import { bedSpan, type Bed } from "../model/types";

function NumField(props: {
  value: number;
  onLive: (v: number) => void;
  onStart?: () => void;
  step?: number;
  min?: number;
  digits?: number;
  title?: string;
}) {
  const shown = Number.isFinite(props.value) ? +props.value.toFixed(props.digits ?? 2) : "";
  return (
    <input
      className="num"
      type="number"
      title={props.title}
      step={props.step ?? "any"}
      min={props.min}
      value={shown}
      onFocus={props.onStart}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) props.onLive(v);
      }}
    />
  );
}

function LogSlider(props: { value: number; min: number; max: number; onStart: () => void; onLive: (v: number) => void; label: string; unit: string }) {
  const lo = Math.log10(props.min);
  const hi = Math.log10(props.max);
  const pos = ((Math.log10(Math.max(props.min, props.value)) - lo) / (hi - lo)) * 1000;
  return (
    <label className="slider">
      <span className="slider-label">{props.label}</span>
      <input
        type="range"
        min={0}
        max={1000}
        value={pos}
        onPointerDown={props.onStart}
        onKeyDown={props.onStart}
        onChange={(e) => props.onLive(+Math.pow(10, lo + (Number(e.target.value) / 1000) * (hi - lo)).toPrecision(3))}
      />
      <span className="slider-value">
        {props.value.toPrecision(3)} {props.unit}
      </span>
    </label>
  );
}

function LinSlider(props: { value: number; min: number; max: number; step: number; onStart: () => void; onLive: (v: number) => void; label: string; unit: string }) {
  return (
    <label className="slider">
      <span className="slider-label">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onPointerDown={props.onStart}
        onKeyDown={props.onStart}
        onChange={(e) => props.onLive(Number(e.target.value))}
      />
      <span className="slider-value">
        {props.value.toFixed(1)} {props.unit}
      </span>
    </label>
  );
}

/** Collapsible section; children are only mounted while open (keeps big tables cheap). */
function Section(props: { title: React.ReactNode; open?: boolean; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(!!props.open);
  return (
    <details className={`sec ${props.className ?? ""}`} open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{props.title}</summary>
      {open && <div className="sec-body">{props.children}</div>}
    </details>
  );
}

export function SidePanel() {
  const model = useStore((s) => s.model);
  const tools = useStore((s) => s.tools);
  const field = useStore((s) => s.field);
  const selected = useStore((s) => s.selectedBed);
  const skin = useStore((s) => s.skinEffect);
  const auto = useStore((s) => s.auto);
  const st = useStore.getState;
  const rb = model.borehole.diameter / 2;
  const sel = selected != null && selected < model.beds.length ? selected : null;
  const resCurves = field?.curves.filter((c) => c.family.startsWith("res")) ?? [];

  return (
    <aside className="side">
      {field && (
        <Section title={<>Build model from logs <span className="dim">{model.beds.length} beds</span></>} open>
          <div className="grid2">
            <label>
              Rt from
              <select value={auto.rtCurve ?? ""} onChange={(e) => st().setAuto({ rtCurve: e.target.value || null })}>
                {resCurves.map((c) => (
                  <option key={c.mnemonic} value={c.mnemonic}>
                    {c.mnemonic} — {c.description || c.unit}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Rxo from
              <select value={auto.rxoCurve ?? ""} onChange={(e) => st().setAuto({ rxoCurve: e.target.value || null })}>
                <option value="">(none: Rxo = Rt)</option>
                {resCurves.map((c) => (
                  <option key={c.mnemonic} value={c.mnemonic}>
                    {c.mnemonic} — {c.description || c.unit}
                  </option>
                ))}
              </select>
            </label>
            <label title="Thinnest bed the picker will create">
              Min bed (ft)
              <NumField value={auto.minThickness} min={0.5} step={0.5} onLive={(v) => v >= 0.5 && st().setAuto({ minThickness: v })} />
            </label>
            <label title="Smallest resistivity change (decades of log10 R) that starts a new bed">
              Min contrast (dec)
              <NumField value={auto.minContrast} min={0.01} step={0.01} onLive={(v) => v > 0 && st().setAuto({ minContrast: v })} />
            </label>
          </div>
          <button className="primary full" onClick={() => st().buildModelFromField()} disabled={!auto.rtCurve}>
            Rebuild model
          </button>
          <p className="hint">Beds are picked by squaring the Rt log. Undo restores the previous model.</p>
        </Section>
      )}

      {sel != null && (
        <Section
          className="selected"
          open
          title={
            <>
              Bed {sel + 1} <span className="dim">{fmtSpan(bedSpan(model, sel))}</span>
            </>
          }
        >
          <LogSlider label="Rt" unit="Ω·m" min={0.1} max={2000} value={model.beds[sel].rt} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { rt: v }, false)} />
          <LogSlider label="Rxo" unit="Ω·m" min={0.1} max={2000} value={model.beds[sel].rxo} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { rxo: v }, false)} />
          <LinSlider label="ri" unit="in" min={0} max={120} step={0.5} value={model.beds[sel].ri} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { ri: v }, false)} />
          {model.beds[sel].ri <= rb && <p className="hint">ri ≤ borehole radius ({rb.toFixed(2)} in): no invasion.</p>}
          <button className="link danger" onClick={() => st().removeBed(sel)} disabled={model.beds.length <= 1}>
            Delete bed
          </button>
        </Section>
      )}

      <Section title="Borehole" open={!field}>
        <div className="grid2">
          <label>
            Rm (Ω·m)
            <NumField value={model.borehole.rm} min={0.01} onStart={() => st().checkpoint()} onLive={(v) => v > 0 && st().setBorehole({ rm: v }, false)} />
          </label>
          <label>
            Diameter (in)
            <NumField value={model.borehole.diameter} min={1} onStart={() => st().checkpoint()} onLive={(v) => v > 0 && st().setBorehole({ diameter: v }, false)} />
          </label>
        </div>
      </Section>

      <Section title={<>Beds <span className="dim">double-click Model track to split</span></>} open={model.beds.length <= 20}>
        <BedTable />
      </Section>

      <Section title="Tools" open>
        <ul className="tools">
          {tools.map((t) => (
            <li key={t.id}>
              <label>
                <input type="checkbox" checked={t.enabled} onChange={() => st().toggleTool(t.id)} />
                <i className="swatch" style={{ background: useStore.getState().display[`s:${t.id}`]?.color ?? t.color }} />
                {t.label}
                <span className="dim">{t.kind === "arrayInduction" ? "focused array" : t.kind === "induction" ? "unfocused" : "laterolog"}</span>
              </label>
            </li>
          ))}
        </ul>
        <label className="check">
          <input type="checkbox" checked={skin} onChange={(e) => st().setSkinEffect(e.target.checked)} />
          Skin effect on 2-coil tool (20 kHz)
        </label>
      </Section>

      <Section title="Curves & tracks" open={!!field}>
        <CurveTable />
      </Section>

      <Section title="About the live tier">
        <p className="hint">
          Array induction curves are software-focused combinations of Doll (Born) two-coil responses, with borehole correction and
          2-ft vertical filters. Laterolog uses radial pseudo-geometric factors. These are fast approximations; rigorous 1D/2D solvers
          come next.
        </p>
      </Section>
    </aside>
  );
}

function BedTable() {
  const model = useStore((s) => s.model);
  const selected = useStore((s) => s.selectedBed);
  return (
    <table className="beds">
      <thead>
        <tr>
          <th>#</th>
          <th>Top (ft)</th>
          <th>Rt</th>
          <th>Rxo</th>
          <th>ri (in)</th>
        </tr>
      </thead>
      <tbody>
        {model.beds.map((b, i) => (
          <BedRow key={b.id} i={i} bed={b} top={i === 0 ? null : model.boundaries[i - 1]} selected={i === selected} />
        ))}
      </tbody>
    </table>
  );
}

/** Memoised: a boundary drag re-renders only the rows whose values changed. */
const BedRow = memo(function BedRow({ i, bed: b, top, selected }: { i: number; bed: Bed; top: number | null; selected: boolean }) {
  const st = useStore.getState;
  return (
    <tr
      className={selected ? "sel" : undefined}
      onClick={() => {
        st().selectBed(i);
        // Bring the bed into view.
        const [a, z] = bedSpan(st().model, i);
        const v = st().view;
        const span = v.bottom - v.top;
        const mid = Number.isFinite(a) && Number.isFinite(z) ? (a + z) / 2 : Number.isFinite(a) ? a : z;
        if (Number.isFinite(mid) && (mid < v.top || mid > v.bottom)) st().setView({ top: mid - span / 2, bottom: mid + span / 2 });
      }}
    >
      <td>{i + 1}</td>
      <td>{top == null ? <span className="dim">−∞</span> : <NumField value={top} onStart={() => st().checkpoint()} onLive={(v) => st().moveBoundary(i - 1, v)} />}</td>
      <td>
        <NumField value={b.rt} min={0.01} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(i, { rt: v }, false)} />
      </td>
      <td>
        <NumField value={b.rxo} min={0.01} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(i, { rxo: v }, false)} />
      </td>
      <td>
        <NumField value={b.ri} min={0} digits={1} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(i, { ri: v }, false)} />
      </td>
    </tr>
  );
});

const CurveTable = memo(function CurveTable() {
  const field = useStore((s) => s.field);
  const display = useStore((s) => s.display);
  const tracks = useStore((s) => s.tracks);
  const tools = useStore((s) => s.tools);
  const [showHidden, setShowHidden] = useState(false);
  const st = useStore.getState;

  const rows: Array<{ key: string; label: string; unit: string; hint: string }> = [
    { key: "m:rt", label: "Rt", unit: "Ω·m", hint: "model" },
    { key: "m:rxo", label: "Rxo", unit: "Ω·m", hint: "model" },
    ...tools.filter((t) => t.enabled).map((t) => ({ key: `s:${t.id}`, label: t.label, unit: "Ω·m", hint: "simulated" })),
    ...(field?.curves ?? []).map((c) => ({ key: `f:${c.mnemonic}`, label: c.mnemonic, unit: c.unit, hint: c.description })),
  ];
  const visible = rows.filter((r) => showHidden || display[r.key]?.track);
  const hiddenCount = rows.length - rows.filter((r) => display[r.key]?.track).length;

  const set = (key: string, patch: Partial<CurveDisplay>) => st().setDisplay(key, patch);

  return (
    <>
      <table className="curves">
        <thead>
          <tr>
            <th />
            <th>Curve</th>
            <th>Track</th>
            <th>Left</th>
            <th>Right</th>
            <th title="Logarithmic scale">Log</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => {
            const d = display[r.key];
            if (!d) return null;
            return (
              <tr key={r.key} className={d.track ? undefined : "off"} title={`${r.label} — ${r.hint} (${r.unit})`}>
                <td>
                  <input type="color" value={d.color} onChange={(e) => set(r.key, { color: e.target.value })} aria-label={`${r.label} color`} />
                </td>
                <td className="cname">{r.label}</td>
                <td>
                  <select
                    value={d.track ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__new") {
                        const id = st().addTrack(r.label);
                        set(r.key, { track: id });
                      } else set(r.key, { track: v || null });
                    }}
                  >
                    <option value="">hidden</option>
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                    <option value="__new">+ new track</option>
                  </select>
                </td>
                <td>
                  <NumField value={d.min} onLive={(v) => set(r.key, { min: v })} />
                </td>
                <td>
                  <NumField value={d.max} onLive={(v) => set(r.key, { max: v })} />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={d.log}
                    onChange={(e) => {
                      const log = e.target.checked;
                      // Log scales need positive limits.
                      set(r.key, log && (d.min <= 0 || d.max <= 0) ? { log, min: 0.2, max: 2000 } : { log });
                    }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hiddenCount > 0 && (
        <button className="link" onClick={() => setShowHidden((v) => !v)}>
          {showHidden ? "Hide unused curves" : `Show ${hiddenCount} hidden curves`}
        </button>
      )}
      <TrackNames />
    </>
  );
});

function TrackNames() {
  const tracks = useStore((s) => s.tracks);
  return (
    <details className="sub">
      <summary>Rename tracks</summary>
      {tracks.map((t) => (
        <input key={t.id} className="num" value={t.title} onChange={(e) => useStore.getState().renameTrack(t.id, e.target.value)} />
      ))}
    </details>
  );
}

function fmtSpan([a, b]: [number, number]): string {
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : x > 0 ? "∞" : "−∞");
  return `${f(a)} – ${f(b)} ft`;
}
