// Curve names the user has matched by hand, remembered in this browser for the next file.
import { baseName, type Family } from "./catalog";
import type { InputRole } from "../model/well";

const KEY = "well-log-sim:names";
type Names = Record<string, InputRole>;
let memory: Names = {};
const store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function knownNames(): Names {
  try {
    const t = store()?.getItem(KEY);
    if (t) memory = JSON.parse(t) as Names;
  } catch { /* unreadable storage counts as empty */ }
  return memory;
}
const write = (n: Names) => {
  memory = n;
  try { store()?.setItem(KEY, JSON.stringify(n)); } catch { /* kept for this visit only */ }
};
export const rememberName = (mnemonic: string, role: InputRole) => write({ ...knownNames(), [baseName(mnemonic)]: role });
export const forgetNames = () => write({});
export const knownRole = (mnemonic: string): InputRole | undefined => {
  const n = knownNames(), k = baseName(mnemonic);
  return Object.hasOwn(n, k) ? n[k] : undefined;
};

/** Curve family that goes with each use of a curve. */
export const ROLE_FAMILY: Partial<Record<InputRole, Family>> = {
  gr: "gr", rhob: "density", nphi: "neutron", pef: "pe", dt: "sonic", dts: "sonic", rt: "resDeep", rxo: "resShallow", cali: "caliper", sp: "sp", drho: "densityCorr",
};
