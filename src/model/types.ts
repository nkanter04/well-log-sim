// Earth model + tool definitions. Depth in ft, radial distances in inches,
// resistivity in ohm·m.

import type { Composition, Environment, RockClass } from "../petro/compose";

export interface Bed {
  id: string;
  /** Virgin-zone (true) resistivity. */
  rt: number;
  /** Flushed-zone resistivity. */
  rxo: number;
  /** Invasion radius from the borehole axis (in). <= borehole radius means no invasion. */
  ri: number;
  /** Vertical resistivity (across bedding). Missing = isotropic. */
  rv?: number;
  /** Makeup of the bed. When present, rt, rv and rxo are calculated from it. */
  comp?: Composition;
  /** Rock class id (resistivity model and parameters). */
  cls?: string;
}

export interface Borehole {
  /** Mud resistivity. */
  rm: number;
  /** Borehole diameter (in). */
  diameter: number;
}

export interface EarthModel {
  /** beds[i] spans boundaries[i-1] .. boundaries[i]; first/last beds extend to ±infinity. */
  beds: Bed[];
  /** Sorted bed boundaries (ft); length = beds.length - 1. */
  boundaries: number[];
  borehole: Borehole;
  /** Angle between the well and the bedding normal (degrees). */
  dip?: number;
  env?: Environment;
  classes?: RockClass[];
}

export type ToolSpec =
  | {
      id: string;
      kind: "arrayInduction";
      label: string;
      /** Nominal median radial depth of investigation (in). */
      doi: number;
      color: string;
      enabled: boolean;
    }
  | {
      id: string;
      kind: "induction";
      label: string;
      /** Transmitter-receiver spacing (in), two-coil Doll sonde. */
      spacing: number;
      color: string;
      enabled: boolean;
    }
  | {
      id: string;
      kind: "laterolog";
      label: string;
      /** Radial pseudo-geometric-factor length scale (in). Larger = deeper. */
      radialScale: number;
      /** Vertical resolution, full width at half maximum (ft). */
      verticalRes: number;
      color: string;
      enabled: boolean;
    };

export interface DepthGrid {
  top: number;
  bottom: number;
  step: number;
}

export function makeDepths(g: DepthGrid): Float64Array {
  const n = Math.max(2, Math.floor((g.bottom - g.top) / g.step) + 1);
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = g.top + i * g.step;
  return d;
}

/** Top/bottom depth of bed i, ±Infinity at the ends. */
export function bedSpan(m: EarthModel, i: number): [number, number] {
  const top = i === 0 ? -Infinity : m.boundaries[i - 1];
  const bot = i === m.beds.length - 1 ? Infinity : m.boundaries[i];
  return [top, bot];
}

export const DEFAULT_TOOLS: ToolSpec[] = [
  { id: "a10", kind: "arrayInduction", label: "AI 10in", doi: 10, color: "#e8a33d", enabled: true },
  { id: "a20", kind: "arrayInduction", label: "AI 20in", doi: 20, color: "#d1603d", enabled: true },
  { id: "a30", kind: "arrayInduction", label: "AI 30in", doi: 30, color: "#b03a8c", enabled: false },
  { id: "a60", kind: "arrayInduction", label: "AI 60in", doi: 60, color: "#5b5bd6", enabled: true },
  { id: "a90", kind: "arrayInduction", label: "AI 90in", doi: 90, color: "#1f8fc9", enabled: true },
  { id: "c40", kind: "induction", label: "2-coil 40in", spacing: 40, color: "#8a8f98", enabled: false },
  { id: "lld", kind: "laterolog", label: "LL deep", radialScale: 60, verticalRes: 2, color: "#2f9e6e", enabled: true },
  { id: "lls", kind: "laterolog", label: "LL shallow", radialScale: 14, verticalRes: 2, color: "#9bbf3a", enabled: true },
];

let nextId = 1;
export function newBedId(): string {
  return `b${Date.now().toString(36)}${(nextId++).toString(36)}`;
}

/** A thin-bed sequence with invaded sands and conductive shales. */
export function defaultModel(): EarthModel {
  const mk = (rt: number, rxo: number, ri: number): Bed => ({ id: newBedId(), rt, rxo, ri });
  return {
    beds: [
      mk(2, 2, 0), // shale
      mk(20, 4, 24), // invaded oil sand
      mk(1.5, 1.5, 0), // shale
      mk(50, 6, 30), // thin resistive sand
      mk(3, 3, 0),
      mk(0.8, 3, 20), // water sand (resistivity annulus inverted: Rxo > Rt)
      mk(2.5, 2.5, 0),
    ],
    boundaries: [1020, 1045, 1052, 1056, 1075, 1095],
    borehole: { rm: 0.5, diameter: 8.5 },
  };
}
