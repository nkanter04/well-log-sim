// Composition → physical properties. One function turns the makeup of a bed
// (shale structure, minerals, porosity, fluids) into every property a logging
// tool responds to, for both the virgin and the flushed zone.
import { brine, brineNuclear, arps, hcNuclear, hiBrine, hiHydrocarbon, hydrocarbon, rwFromSalinity } from "./fluids";
import { gassmann, hill, krief, slowness, wood } from "./elastic";
import { logDensity, MINERAL, mineralNuclear, neutronFromPhi, normalize, type Mix } from "./materials";
import { conductivity, conductivityV, DEFAULT_SW, swTotal, totalPhi, type SwModel, type SwParams } from "./saturation";

export type ShaleStructure = "laminated" | "dispersed" | "structural";

export interface Composition {
  structure: ShaleStructure;
  /** Porosity of the clean sandstone before any shale is added (v/v). */
  phis: number;
  /** Shale volume (v/v of bulk). */
  csh: number;
  /** Total porosity of the shale (v/v). */
  phish: number;
  /** Non-shale solids. */
  matrix: Mix;
  /** Shale solids. */
  shale: Mix;
  /** Water saturation of the non-shale pores, virgin and flushed. */
  sw: number;
  sxo: number;
}

export interface RockClass {
  id: string;
  name: string;
  color: string;
  model: SwModel;
  a: number;
  m: number;
  n: number;
  rsh: number;
  rshv: number;
  rwb: number;
  qvsh: number;
}

export interface Environment {
  tempF: number;
  psi: number;
  /** Formation water salinity (ppm NaCl). */
  salinity: number;
  mud: "WBM" | "OBM";
  /** Filtrate salinity (ppm), water-based mud. */
  mfSalinity: number;
  /** Oil-base filtrate density (g/cc). */
  obmRho: number;
  /** In-situ hydrocarbon density (g/cc). */
  hcRho: number;
}

export const DEFAULT_ENV: Environment = { tempF: 180, psi: 4000, salinity: 80000, mud: "WBM", mfSalinity: 10000, obmRho: 0.8, hcRho: 0.75 };

export const DEFAULT_CLASSES: RockClass[] = [
  { id: "ss", name: "Sandstone", color: "#f4d35e", model: "laminated", a: 1, m: 2, n: 2, rsh: 1.5, rshv: 3, rwb: 0.1, qvsh: 1.5 },
  { id: "sh", name: "Shale", color: "#8a9a5b", model: "laminated", a: 1, m: 2, n: 2, rsh: 1.5, rshv: 3, rwb: 0.1, qvsh: 1.5 },
];

export const DEFAULT_COMP: Composition = {
  structure: "laminated",
  phis: 0.25,
  csh: 0.1,
  phish: 0.1,
  matrix: { quartz: 1 },
  shale: { illite: 0.45, kaolinite: 0.2, quartz: 0.35 },
  sw: 1,
  sxo: 1,
};

/** Largest shale volume the structure allows for a given clean porosity. */
export function maxCsh(s: ShaleStructure, phis: number): number {
  return s === "laminated" ? 1 : s === "dispersed" ? phis : 1 - phis;
}

/** Bulk-volume fractions: non-shale pores, non-shale solids, total porosity. */
export function volumes(c: Pick<Composition, "structure" | "phis" | "csh" | "phish">) {
  const csh = Math.min(maxCsh(c.structure, c.phis), Math.max(0, c.csh));
  const phie = c.structure === "laminated" ? c.phis * (1 - csh) : c.structure === "dispersed" ? Math.max(0, c.phis - csh) : c.phis;
  const matrix = Math.max(0, 1 - phie - csh);
  return { csh, phie, matrix, phit: phie + csh * c.phish };
}

export interface ZoneProps {
  sw: number;
  swt: number;
  /** Horizontal and vertical resistivity (Ω·m). */
  rh: number;
  rv: number;
  rhob: number;
  /** Electron density index and volumetric photoelectric factor. */
  rhoe: number;
  u: number;
  pef: number;
  /** Neutron porosity, limestone units (v/v). */
  nphi: number;
  sigma: number;
  dtc: number;
  dts: number;
}
export interface RockProps {
  csh: number;
  phie: number;
  phit: number;
  gr: number;
  virgin: ZoneProps;
  flushed: ZoneProps;
}

export const swParams = (k: RockClass, env: Environment, phish: number, rw: number): SwParams => ({
  ...DEFAULT_SW, a: k.a, m: k.m, n: k.n, rw, rsh: k.rsh, rshv: k.rshv, rwb: k.rwb, qvsh: k.qvsh, phish, tempF: env.tempF,
});

const RT_MAX = 5000;

export function rockProps(c: Composition, k: RockClass, env: Environment): RockProps {
  const v = volumes(c);
  const mat = normalize(c.matrix);
  const sh = normalize(c.shale);
  const vSh = v.csh * (1 - c.phish);
  const vol: Mix = {};
  for (const [id, f] of Object.entries(mat)) vol[id] = (vol[id] ?? 0) + f * v.matrix;
  for (const [id, f] of Object.entries(sh)) vol[id] = (vol[id] ?? 0) + f * vSh;

  let rhoS = 0, rhoeS = 0, uS = 0, sigS = 0, grS = 0, clayN = 0, nonClay = 0, vQ = 0, vD = 0, otherN = 0, solid = 0;
  for (const [id, f] of Object.entries(vol)) {
    const m = MINERAL[id];
    const n = mineralNuclear(id);
    solid += f;
    rhoS += f * m.rho;
    rhoeS += f * n.rhoe;
    uS += f * n.u;
    sigS += f * n.sigma;
    grS += f * m.rho * m.gr;
    if (m.clay) clayN += f * m.nphi;
    else {
      nonClay += f;
      if (id === "quartz") vQ += f;
      else if (id === "dolomite") vD += f;
      else otherN += f * m.nphi;
    }
  }
  const rhoMa = solid > 0 ? rhoS / solid : 2.65;
  const solidMix = solid > 0 ? Object.fromEntries(Object.entries(vol).map(([id, f]) => [id, f / solid])) : {};
  const laminar = c.structure === "laminated" && v.csh > 0.001 && v.csh < 0.999;
  const br = brine(env.salinity, env.tempF, env.psi);
  const vb = v.csh * c.phish; // shale-bound water

  const zone = (sw: number, flushed: boolean): ZoneProps => {
    const obm = env.mud === "OBM";
    const ppm = flushed && !obm ? env.mfSalinity : env.salinity;
    const w = flushed ? brine(ppm, env.tempF, env.psi) : br;
    const hcRho = flushed && obm ? env.obmRho : env.hcRho;
    const hc = hydrocarbon(hcRho, env.tempF, env.psi);
    const wn = brineNuclear(ppm, w.rho);
    const bn = brineNuclear(env.salinity, br.rho);
    const hn = hcNuclear(hcRho);
    const vw = v.phie * sw;
    const vh = v.phie * (1 - sw);
    const rhoe = rhoeS + vw * wn.rhoe + vb * bn.rhoe + vh * hn.rhoe;
    const u = uS + vw * wn.u + vb * bn.u + vh * hn.u;
    const sigma = sigS + vw * wn.sigma + vb * bn.sigma + vh * hn.sigma;
    // Neutron: hydrogen content, matrix effect, clay contribution, excavation effect.
    const h = vw * hiBrine(ppm, w.rho) + vb * hiBrine(env.salinity, br.rho) + vh * hiHydrocarbon(hcRho);
    let nphi = h;
    if (nonClay > 0) {
      const rest = nonClay - vQ - vD;
      nphi = (vQ * neutronFromPhi(h, "sandstone") + vD * neutronFromPhi(h, "dolomite") + rest * h + otherN * (1 - h)) / nonClay;
    }
    nphi += clayN;
    const swh = v.phit > 0 ? Math.min(1, h / v.phit) : 1;
    nphi -= (rhoMa / 2.65) ** 2 * (2 * v.phit * v.phit * swh + 0.04 * v.phit) * (1 - swh);
    // Resistivity.
    const p = swParams(k, env, c.phish, rwFromSalinity(ppm, env.tempF));
    const rock = { phie: v.phie, csh: v.csh };
    const rh = Math.min(RT_MAX, 1 / Math.max(1e-9, conductivity(k.model, rock, sw, p)));
    const rv = Math.min(RT_MAX, 1 / Math.max(1e-9, conductivityV(k.model, rock, sw, p)));
    // Elastic.
    const rhob = rhoS + vw * w.rho + vb * br.rho + vh * hcRho;
    const mod = (mix: Mix, phi: number, kf: number) => {
      const s = hill(mix);
      const f = krief(phi);
      return { k: gassmann(s.k * f, s.k, kf, phi), g: s.g * f };
    };
    const kfSand = wood(w, sw, hc);
    let M: number, G: number;
    if (laminar) {
      // Backus average across thin laminae.
      const a = mod(mat, c.phis, kfSand);
      const b = mod(sh, c.phish, br.k);
      M = 1 / ((1 - v.csh) / (a.k + (4 / 3) * a.g) + v.csh / (b.k + (4 / 3) * b.g));
      G = 1 / ((1 - v.csh) / a.g + v.csh / b.g);
    } else {
      const fw = v.phit > 0 ? (vw + vb) / v.phit : 1;
      const a = mod(solidMix, v.phit, wood(w, fw, hc));
      M = a.k + (4 / 3) * a.g;
      G = a.g;
    }
    return {
      sw, swt: swTotal(sw, rock, c.phish), rh, rv, rhob: logDensity(rhoe), rhoe, u, pef: u / rhoe, nphi, sigma,
      dtc: slowness(M, rhob), dts: slowness(G, rhob),
    };
  };
  const virgin = zone(c.sw, false);
  const flushed = zone(c.sxo, true);
  return { csh: v.csh, phie: v.phie, phit: totalPhi({ phie: v.phie, csh: v.csh }, c.phish), gr: grS / (rhoS || 1), virgin, flushed };
}

/** Thomas-Stieber end-member lines: total porosity against shale volume. */
export function thomasStieber(phis: number, phish: number) {
  return {
    laminated: [[0, phis], [1, phish]],
    dispersed: [[0, phis], [phis, phis * phish]],
    dispersedFull: [[phis, phis * phish], [1, phish]],
    structural: [[0, phis], [1 - phis, phis + (1 - phis) * phish]],
  } as Record<string, [number, number][]>;
}
export { arps };
