// Data attached to a well besides its curves.
import type { Cutoffs, InterpretParams, Uncertainty } from "../petro/logcalc";

export interface CoreSample { depth: number; phi: number; k: number; sw: number | null; rhog: number | null; cls?: number }
/** Formation pressure: measured depth (ft), psi, and the fluid line it belongs to. */
export interface PressurePoint { depth: number; p: number; fluid: "gas" | "hc" | "water" | "skip" }
/** Well-head position east and north, and the height of the depth reference above sea level (ft). */
export interface WellHead { x: number; y: number; kb: number }
export interface Zone { id: string; name: string; top: number; base: number }

export type InputRole = "gr" | "rhob" | "nphi" | "dt" | "dts" | "pef" | "rt" | "rv" | "rxo" | "cali" | "csh";
export const ROLES: Array<{ id: InputRole; name: string }> = [
  { id: "gr", name: "Gamma ray" }, { id: "rhob", name: "Density" }, { id: "nphi", name: "Neutron" }, { id: "pef", name: "Photoelectric" },
  { id: "dt", name: "Compressional sonic" }, { id: "dts", name: "Shear sonic" }, { id: "rt", name: "Deep / horizontal R" },
  { id: "rv", name: "Vertical R" }, { id: "rxo", name: "Shallow R" }, { id: "cali", name: "Caliper" }, { id: "csh", name: "Shale volume input" },
];
export interface InterpState {
  /** Curve mnemonic for each input. */
  roles: Partial<Record<InputRole, string>>;
  base: InterpretParams;
  /** Full parameter sets for zones that differ from the base. */
  byZone: Record<string, InterpretParams>;
  cut: Cutoffs;
  unc: Uncertainty;
  /** Recalculate results as parameters change. */
  live: boolean;
}
