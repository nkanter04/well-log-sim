import { useHover, useStore } from "../model/store";
import { bedIndexAt } from "../physics/live";

/** Value at depth z by linear interpolation on monotonic depths (either direction). */
export function sampleAt(depths: ArrayLike<number>, values: ArrayLike<number>, z: number): number {
  const n = depths.length;
  if (n < 2) return NaN;
  const asc = depths[n - 1] >= depths[0];
  let lo = 0;
  let hi = n - 1;
  const lt = (a: number, b: number) => (asc ? a < b : a > b);
  if (lt(z, depths[0]) || lt(depths[n - 1], z)) return NaN;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lt(z, depths[mid])) hi = mid;
    else lo = mid;
  }
  const a = values[lo];
  const b = values[hi];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.isFinite(a) ? a : b;
  const t = (z - depths[lo]) / (depths[hi] - depths[lo] || 1);
  return a + (b - a) * t;
}

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toPrecision(3);
}

export function Readout() {
  const depth = useHover((s) => s.depth);
  const field = useStore((s) => s.field);
  const display = useStore((s) => s.display);
  const sim = useStore((s) => s.sim);
  const tools = useStore((s) => s.tools);
  const model = useStore((s) => s.model);

  if (depth == null) {
    return <div className="readout dim">Hover over the tracks to read values · drag to pan · Ctrl+wheel to zoom</div>;
  }
  const items: Array<{ k: string; label: string; v: number; color: string }> = [];
  const bi = bedIndexAt(model.boundaries, depth);
  const bed = model.beds[bi];
  items.push({ k: "bed", label: `Bed ${bi + 1} Rt`, v: bed.rt, color: display["m:rt"]?.color ?? "#3b6cf0" });
  if (bed.ri > model.borehole.diameter / 2) items.push({ k: "rxo", label: "Rxo", v: bed.rxo, color: display["m:rxo"]?.color ?? "#f05a5a" });
  if (sim) {
    for (const t of tools) {
      const c = sim.curves[t.id];
      if (c && t.enabled && display[`s:${t.id}`]?.track) items.push({ k: t.id, label: t.label, v: sampleAt(sim.depths, c, depth), color: t.color });
    }
  }
  for (const f of field?.curves ?? []) {
    const d = display[`f:${f.mnemonic}`];
    if (d?.track) items.push({ k: f.mnemonic, label: f.mnemonic, v: sampleAt(f.depths, f.values, depth), color: d.color });
  }
  return (
    <div className="readout">
      <b className="mono">{depth.toFixed(2)} ft</b>
      {items.map((it) => (
        <span key={it.k} className="ro-item">
          <i style={{ background: it.color }} />
          {it.label} <span className="mono">{fmt(it.v)}</span>
        </span>
      ))}
    </div>
  );
}
