import { useStore } from "../model/store";
import { bedSpan } from "../model/types";

function NumField(props: {
  value: number;
  onLive: (v: number) => void;
  onStart: () => void;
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

/** Log-scale slider for resistivity-like values. */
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
        onChange={(e) => {
          const v = Math.pow(10, lo + (Number(e.target.value) / 1000) * (hi - lo));
          props.onLive(+v.toPrecision(3));
        }}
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

export function SidePanel() {
  const model = useStore((s) => s.model);
  const tools = useStore((s) => s.tools);
  const field = useStore((s) => s.field);
  const selected = useStore((s) => s.selectedBed);
  const skin = useStore((s) => s.skinEffect);
  const st = useStore.getState;
  const rb = model.borehole.diameter / 2;
  const sel = selected != null && selected < model.beds.length ? selected : null;

  return (
    <aside className="side">
      <section>
        <h3>Borehole</h3>
        <div className="grid2">
          <label>
            Rm (Ω·m)
            <NumField value={model.borehole.rm} min={0.01} onStart={() => st().checkpoint()} onLive={(v) => v > 0 && useStore.setState((s) => ({ model: { ...s.model, borehole: { ...s.model.borehole, rm: v } } }))} />
          </label>
          <label>
            Diameter (in)
            <NumField value={model.borehole.diameter} min={1} onStart={() => st().checkpoint()} onLive={(v) => v > 0 && useStore.setState((s) => ({ model: { ...s.model, borehole: { ...s.model.borehole, diameter: v } } }))} />
          </label>
        </div>
      </section>

      {sel != null && (
        <section className="selected">
          <h3>
            Bed {sel + 1}
            <span className="dim">
              {" "}
              {fmtSpan(bedSpan(model, sel))}
            </span>
            <button className="link danger" onClick={() => st().removeBed(sel)} disabled={model.beds.length <= 1}>
              Delete
            </button>
          </h3>
          <LogSlider label="Rt" unit="Ω·m" min={0.1} max={2000} value={model.beds[sel].rt} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { rt: v }, false)} />
          <LogSlider label="Rxo" unit="Ω·m" min={0.1} max={2000} value={model.beds[sel].rxo} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { rxo: v }, false)} />
          <LinSlider label="ri" unit="in" min={0} max={120} step={0.5} value={model.beds[sel].ri} onStart={() => st().checkpoint()} onLive={(v) => st().updateBed(sel, { ri: v }, false)} />
          {model.beds[sel].ri <= rb && <p className="hint">ri ≤ borehole radius ({rb.toFixed(2)} in): no invasion.</p>}
        </section>
      )}

      <section>
        <h3>
          Beds <span className="dim">double-click the Model track to split</span>
        </h3>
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
              <tr key={b.id} className={i === sel ? "sel" : undefined} onClick={() => st().selectBed(i)}>
                <td>{i + 1}</td>
                <td>
                  {i === 0 ? (
                    <span className="dim">−∞</span>
                  ) : (
                    <NumField value={model.boundaries[i - 1]} onStart={() => st().checkpoint()} onLive={(v) => st().moveBoundary(i - 1, v)} />
                  )}
                </td>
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
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3>Tools</h3>
        <ul className="tools">
          {tools.map((t) => (
            <li key={t.id}>
              <label>
                <input type="checkbox" checked={t.enabled} onChange={() => st().toggleTool(t.id)} />
                <i className="swatch" style={{ background: t.color }} />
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
      </section>

      {field && (
        <section>
          <h3>
            Field data <span className="dim">{field.name}</span>
          </h3>
          <ul className="tools">
            {field.curves.map((c) => (
              <li key={c.mnemonic}>
                <label>
                  <input type="checkbox" checked={c.show} onChange={() => st().toggleField(c.mnemonic)} />
                  <i className="swatch" style={{ background: c.color }} />
                  {c.mnemonic}
                  <span className="dim">{c.unit}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="notes">
        <h3>About the live tier</h3>
        <p>
          Array induction curves are software-focused combinations of Doll (Born) two-coil responses, with borehole correction and
          2-ft vertical filters. Laterolog uses radial pseudo-geometric factors. These are fast approximations; the rigorous 1D/2D
          solvers come next.
        </p>
      </section>
    </aside>
  );
}

function fmtSpan([a, b]: [number, number]): string {
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : x > 0 ? "∞" : "−∞");
  return `${f(a)} – ${f(b)} ft`;
}
