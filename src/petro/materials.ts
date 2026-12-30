// Minerals. Nuclear properties are computed from the chemical formula, so the
// table only stores what a formula cannot give (density, elastic moduli,
// natural radioactivity and the apparent neutron response of clays).

/** Element data: atomic number Z, atomic mass A, thermal capture cross section (barns). */
const EL: Record<string, [number, number, number]> = {
  H: [1, 1.008, 0.3326],
  B: [5, 10.81, 767],
  C: [6, 12.011, 0.0035],
  O: [8, 15.999, 0.00019],
  Na: [11, 22.99, 0.53],
  Mg: [12, 24.305, 0.063],
  Al: [13, 26.982, 0.231],
  Si: [14, 28.086, 0.171],
  S: [16, 32.06, 0.53],
  Cl: [17, 35.45, 33.5],
  K: [19, 39.098, 2.1],
  Ca: [20, 40.078, 0.43],
  Ti: [22, 47.867, 6.09],
  Fe: [26, 55.845, 2.56],
  Ba: [56, 137.33, 1.2],
};

export type Formula = Record<string, number>;

export interface NuclearProps {
  /** Electron density index 2·ρ·ΣnZ/ΣnA (g/cc equivalent). */
  rhoe: number;
  /** Photoelectric factor (b/e). */
  pe: number;
  /** Volumetric photoelectric factor U = Pe·ρe (b/cc). */
  u: number;
  /** Macroscopic thermal capture cross section (capture units). */
  sigma: number;
  /** Hydrogen index relative to fresh water. */
  hi: number;
}

/** Nuclear properties of a compound of bulk density rho (g/cc). */
export function nuclear(f: Formula, rho: number): NuclearProps {
  let nA = 0;
  let nZ = 0;
  let nAP = 0;
  let nS = 0;
  for (const [el, n] of Object.entries(f)) {
    const [Z, A, s] = EL[el];
    nA += n * A;
    nZ += n * Z;
    nAP += n * A * Math.pow(Z / 10, 3.6);
    nS += n * s;
  }
  const rhoe = (2 * rho * nZ) / nA;
  const pe = nAP / nA;
  const hWater = (2 * 1.0) / 18.015;
  return { rhoe, pe, u: pe * rhoe, sigma: (602.2 * rho * nS) / nA, hi: ((f.H ?? 0) * rho) / nA / hWater };
}

/** Density a gamma-gamma tool reads for a given electron density index. */
export const logDensity = (rhoe: number) => 1.0704 * rhoe - 0.1883;

export interface Mineral {
  id: string;
  name: string;
  rho: number;
  formula: Formula;
  /** Bulk and shear moduli (GPa). */
  k: number;
  g: number;
  /** Natural gamma ray of the pure mineral (API). */
  gr: number;
  /** Apparent thermal neutron porosity of the pure mineral, limestone units (v/v). */
  nphi: number;
  /** Cation exchange capacity (meq/g). */
  cec: number;
  clay?: boolean;
  color: string;
}

const M = (
  id: string,
  name: string,
  rho: number,
  formula: Formula,
  k: number,
  g: number,
  gr: number,
  nphi: number,
  color: string,
  cec = 0,
  clay = false,
): Mineral => ({ id, name, rho, formula, k, g, gr, nphi, color, cec, clay });

export const MINERALS: Mineral[] = [
  M("quartz", "Quartz", 2.654, { Si: 1, O: 2 }, 37, 44, 5, -0.024, "#f4d35e"),
  M("calcite", "Calcite", 2.71, { Ca: 1, C: 1, O: 3 }, 76.8, 32, 8, 0, "#7fb7d6"),
  M("dolomite", "Dolomite", 2.87, { Ca: 1, Mg: 1, C: 2, O: 6 }, 94.9, 45, 8, 0.032, "#b08fd0"),
  M("orthoclase", "K-feldspar", 2.56, { K: 1, Al: 1, Si: 3, O: 8 }, 37.5, 15, 220, -0.02, "#e9967a"),
  M("albite", "Albite", 2.62, { Na: 1, Al: 1, Si: 3, O: 8 }, 75.6, 25.6, 5, -0.01, "#f2b8a0"),
  M("anhydrite", "Anhydrite", 2.96, { Ca: 1, S: 1, O: 4 }, 56, 29, 2, -0.02, "#e59ac0"),
  M("halite", "Halite", 2.165, { Na: 1, Cl: 1 }, 24.8, 14.9, 1, -0.03, "#c9d6df"),
  M("pyrite", "Pyrite", 5.0, { Fe: 1, S: 2 }, 147, 132, 2, -0.03, "#a88f2a"),
  M("siderite", "Siderite", 3.94, { Fe: 1, C: 1, O: 3 }, 124, 51, 5, 0.12, "#a0522d"),
  M("muscovite", "Muscovite", 2.83, { K: 1, Al: 3, Si: 3, O: 12, H: 2 }, 52, 31, 270, 0.2, "#cbbf93", 0.05),
  M("biotite", "Biotite", 3.05, { K: 1, Mg: 1.5, Fe: 1.5, Al: 1, Si: 3, O: 12, H: 2 }, 50, 27, 275, 0.21, "#6b5b4b", 0.05),
  M("illite", "Illite", 2.77, { K: 0.75, Al: 2.6, Si: 3.4, O: 12, H: 2, Mg: 0.15, Fe: 0.15 }, 33, 16, 270, 0.3, "#8a9a5b", 0.25, true),
  M("kaolinite", "Kaolinite", 2.61, { Al: 2, Si: 2, O: 9, H: 4 }, 25, 11, 105, 0.45, "#a3b899", 0.05, true),
  M("chlorite", "Chlorite", 2.88, { Mg: 2.5, Fe: 2, Al: 2.7, Si: 2.8, O: 18, H: 8 }, 55, 25, 60, 0.52, "#4f7942", 0.15, true),
  M("smectite", "Smectite", 2.6, { Na: 0.33, Al: 1.67, Mg: 0.33, Si: 4, O: 12, H: 2 }, 24, 10, 180, 0.3, "#6e7f5e", 1.0, true),
  M("kerogen", "Kerogen", 1.3, { C: 1, H: 1.1, O: 0.08, S: 0.01 }, 5, 3, 500, 0.6, "#3b3b3b"),
];

export const MINERAL: Record<string, Mineral> = Object.fromEntries(MINERALS.map((m) => [m.id, m]));

const cache = new Map<string, NuclearProps>();
export function mineralNuclear(id: string): NuclearProps {
  let p = cache.get(id);
  if (!p) cache.set(id, (p = nuclear(MINERAL[id].formula, MINERAL[id].rho)));
  return p;
}

export type Mix = Record<string, number>;

/** Copy of a mix scaled to sum to 1 (empty mixes stay empty). */
export function normalize(m: Mix): Mix {
  const e = Object.entries(m).filter(([k, v]) => v > 0 && MINERAL[k]);
  const s = e.reduce((a, [, v]) => a + v, 0);
  return s > 0 ? Object.fromEntries(e.map(([k, v]) => [k, v / s])) : {};
}

// Neutron porosity equivalence, thermal neutron, true porosity against the
// limestone-unit reading (v/v). Points read from chart Por-5 to about ±0.005.
const EQ_PHI = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4];
const EQ_SS = [-0.024, 0.0148, 0.0578, 0.1042, 0.1531, 0.2015, 0.2525, 0.3031, 0.3524];
const EQ_DOL = [0.0323, 0.1192, 0.1798, 0.2312, 0.278, 0.3202, 0.3611, 0.3971, 0.433];

function interp(x: number, xs: number[], ys: number[]): number {
  let i = 0;
  while (i < xs.length - 2 && x > xs[i + 1]) i++;
  return ys[i] + ((x - xs[i]) * (ys[i + 1] - ys[i])) / (xs[i + 1] - xs[i]);
}

export type Matrix = "sandstone" | "limestone" | "dolomite";

/** Limestone-unit neutron reading of a clean water-filled rock of porosity phi. */
export function neutronFromPhi(phi: number, m: Matrix): number {
  if (m === "limestone") return phi;
  if (phi > 0.4) {
    // Converge linearly to 1 at 100 % water.
    const y = (m === "sandstone" ? EQ_SS : EQ_DOL)[8];
    return y + ((phi - 0.4) * (1 - y)) / 0.6;
  }
  return interp(phi, EQ_PHI, m === "sandstone" ? EQ_SS : EQ_DOL);
}

/** Porosity in the given matrix from a limestone-unit neutron reading. */
export function phiFromNeutron(nls: number, m: Matrix): number {
  if (m === "limestone") return nls;
  const ys = m === "sandstone" ? EQ_SS : EQ_DOL;
  if (nls > ys[8]) return 0.4 + ((nls - ys[8]) * 0.6) / (1 - ys[8]);
  return interp(nls, ys, EQ_PHI);
}

/**
 * Excavation effect (v/v to add back): replacing water by hydrocarbon also removes
 * the grains a water-filled rock of equal hydrogen content would have. swh is the
 * hydrogen content of the pores relative to water.
 */
export function neutronExcavation(phit: number, swh: number, rhoma: number): number {
  const s = Math.min(1, swh);
  return (rhoma / 2.65) ** 2 * (2 * phit * phit * s + 0.04 * phit) * (1 - s);
}

export const convertNeutron = (v: number, from: Matrix, to: Matrix) => phiFromNeutron(neutronFromPhi(v, from), to);
