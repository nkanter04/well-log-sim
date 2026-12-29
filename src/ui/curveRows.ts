import type { State } from "../model/store";
import { NUC_CURVES } from "../physics/nuclear";

/** Every curve that can go on a track, with its display key. */
export function curveRows(s: Pick<State, "field" | "tools" | "nuc">) {
  return [
    ...(s.field?.curves ?? []).map((c) => ({ key: `f:${c.mnemonic}`, label: c.mnemonic, unit: c.unit, hint: c.description, set: c.set ?? "Input" })),
    { key: "m:rt", label: "Rt model", unit: "Ω·m", hint: "", set: "Model" },
    { key: "m:rxo", label: "Rxo model", unit: "Ω·m", hint: "", set: "Model" },
    ...s.tools.filter((t) => t.enabled).map((t) => ({ key: `s:${t.id}`, label: t.label, unit: "Ω·m", hint: "simulated", set: "Live simulation" })),
    ...NUC_CURVES.filter((c) => s.nuc.includes(c.id)).map((c) => ({ key: `n:${c.id}`, label: `${c.id.toUpperCase()} sim`, unit: c.unit, hint: c.name, set: "Live simulation" })),
  ];
}
