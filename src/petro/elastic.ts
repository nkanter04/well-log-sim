// Elastic rock physics: solid mixing, dry frame, Gassmann, slowness.
import { MINERAL, type Mix } from "./materials";
import type { Fluid } from "./fluids";

/** Voigt-Reuss-Hill moduli of a mineral mix (fractions sum to 1). */
export function hill(mix: Mix): { k: number; g: number } {
  let kv = 0, kr = 0, gv = 0, gr = 0;
  for (const [id, f] of Object.entries(mix)) {
    const m = MINERAL[id];
    kv += f * m.k;
    kr += f / m.k;
    gv += f * m.g;
    gr += f / m.g;
  }
  return kv === 0 ? { k: 37, g: 44 } : { k: 0.5 * (kv + 1 / kr), g: 0.5 * (gv + 1 / gr) };
}

/** Wood (Reuss) mix of two fluids. */
export const wood = (a: Fluid, fa: number, b: Fluid) => 1 / (fa / a.k + (1 - fa) / b.k);

/** Krief et al. (1990) dry frame: modulus ratio (1-φ)^(3/(1-φ)). */
export const krief = (phi: number) => (phi >= 0.99 ? 0 : Math.pow(1 - phi, 3 / (1 - phi)));

/** Gassmann (1951) saturated bulk modulus. */
export function gassmann(kdry: number, ks: number, kf: number, phi: number): number {
  if (phi <= 1e-6) return ks;
  const b = 1 - kdry / ks;
  return kdry + (b * b) / (phi / kf + (1 - phi) / ks - kdry / (ks * ks));
}
/** Dry-frame modulus from a saturated modulus (inverse Gassmann). */
export function gassmannDry(ksat: number, ks: number, kf: number, phi: number): number {
  const c = (phi * ks) / kf;
  return (ksat * (c + 1 - phi) - ks) / (c + ksat / ks - 1 - phi);
}

/** Slowness (µs/ft) from modulus (GPa) and density (g/cc). */
export const slowness = (m: number, rho: number) => 304.8 / Math.sqrt(m / rho);
export const velocity = (dt: number) => 304.8 / dt; // km/s

/** Replace the pore fluid of a logged interval sample. Velocities as slowness µs/ft. */
export function substituteFluid(
  o: { dtc: number; dts: number; rho: number; phi: number; ks: number },
  kf1: number, rhof1: number, kf2: number, rhof2: number,
): { dtc: number; dts: number; rho: number } {
  const vp = velocity(o.dtc);
  const vs = velocity(o.dts);
  const g = o.rho * vs * vs;
  const ksat = o.rho * vp * vp - (4 / 3) * g;
  const kd = Math.max(0, gassmannDry(ksat, o.ks, kf1, o.phi));
  const k2 = gassmann(kd, o.ks, kf2, o.phi);
  const rho = o.rho + o.phi * (rhof2 - rhof1);
  return { dtc: slowness(k2 + (4 / 3) * g, rho), dts: slowness(g, rho), rho };
}

/** Dynamic moduli from logs: Young's modulus (GPa) and Poisson's ratio. */
export function dynamicModuli(dtc: number, dts: number, rho: number) {
  const vp = velocity(dtc), vs = velocity(dts);
  const g = rho * vs * vs;
  const k = rho * vp * vp - (4 / 3) * g;
  return { g, k, e: (9 * k * g) / (3 * k + g), nu: (3 * k - 2 * g) / (2 * (3 * k + g)) };
}
