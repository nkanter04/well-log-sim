// Shaly-sandstone resistivity models. Each model is written once as a forward
// conductivity; saturation comes from solving that same function, so a simulated
// resistivity always inverts back to the saturation that made it.

export type SwModel = "archie" | "laminated" | "simandoux" | "modSimandoux" | "indonesia" | "waxmanSmits" | "dualWater" | "juhasz";

export const SW_MODELS: Array<{ id: SwModel; name: string; use: string }> = [
  { id: "archie", name: "Archie", use: "Clean rock" },
  { id: "laminated", name: "Laminated (Poupon)", use: "Thin shale beds in parallel with sandstone; use horizontal resistivity" },
  { id: "simandoux", name: "Simandoux", use: "Dispersed shale, salty water" },
  { id: "modSimandoux", name: "Modified Simandoux", use: "Dispersed shale, higher shale content" },
  { id: "indonesia", name: "Indonesia (Poupon-Leveaux)", use: "Fresh water and high shale content" },
  { id: "waxmanSmits", name: "Waxman-Smits", use: "Dispersed clay with core CEC or Qv" },
  { id: "dualWater", name: "Dual water", use: "Dispersed clay, bound-water resistivity known" },
  { id: "juhasz", name: "Juhasz (normalized Qv)", use: "Dispersed clay without core CEC" },
];

export interface SwParams {
  a: number;
  m: number;
  n: number;
  /** Formation water resistivity at formation temperature (Ω·m). */
  rw: number;
  /** Shale resistivity (Ω·m), horizontal. */
  rsh: number;
  /** Shale vertical resistivity (Ω·m); defaults to rsh. */
  rshv?: number;
  /** Shale total porosity (v/v). */
  phish: number;
  /** Bound-water resistivity (Ω·m), dual water only. */
  rwb: number;
  /** Counter-ions per pore volume (meq/cc), Waxman-Smits only. Shale value; scaled by shale content. */
  qvsh: number;
  /** Temperature (°F) for the Waxman-Smits B term. */
  tempF: number;
}

export const DEFAULT_SW: SwParams = { a: 1, m: 2, n: 2, rw: 0.05, rsh: 2, phish: 0.1, rwb: 0.1, qvsh: 1.5, tempF: 180 };

/** Equivalent counter-ion conductance B (S/m per meq/cc), Juhasz (1981) fit. */
export function counterIonB(tempF: number, rw: number): number {
  const T = ((tempF - 32) * 5) / 9;
  return (-1.28 + 0.225 * T - 0.0004059 * T * T) / (1 + Math.pow(rw, 1.23) * (0.045 * T - 0.27));
}

export interface RockState {
  /** Porosity of the non-shale pores as a fraction of bulk volume. */
  phie: number;
  /** Shale volume (v/v of bulk). */
  csh: number;
}

export const totalPhi = (r: RockState, phish: number) => r.phie + r.csh * phish;
/** Shale-bound water as a fraction of total porosity. */
export function boundWater(r: RockState, phish: number): number {
  const pt = totalPhi(r, phish);
  return pt > 0 ? (r.csh * phish) / pt : 0;
}
export const swTotal = (swe: number, r: RockState, phish: number) => {
  const b = boundWater(r, phish);
  return b + (1 - b) * swe;
};

/**
 * Horizontal conductivity (S/m) for water saturation sw of the non-shale pores.
 * Total-porosity models convert sw internally by adding the shale-bound water.
 */
export function conductivity(model: SwModel, r: RockState, sw: number, p: SwParams): number {
  const cw = 1 / p.rw;
  const { phie } = r;
  const csh = Math.min(1, Math.max(0, r.csh));
  switch (model) {
    case "archie":
      return (Math.pow(phie, p.m) * Math.pow(sw, p.n) * cw) / p.a;
    case "laminated": {
      if (csh >= 0.999) return 1 / p.rsh;
      const phis = phie / (1 - csh);
      return csh / p.rsh + ((1 - csh) * Math.pow(phis, p.m) * Math.pow(sw, p.n) * cw) / p.a;
    }
    case "simandoux":
      return (Math.pow(phie, p.m) * Math.pow(sw, p.n) * cw) / p.a + (csh * sw) / p.rsh;
    case "modSimandoux":
      return (Math.pow(phie, p.m) * Math.pow(sw, p.n) * cw) / (p.a * Math.max(1e-3, 1 - csh)) + (csh * sw) / p.rsh;
    case "indonesia": {
      const s = (csh > 0 ? Math.pow(csh, 1 - csh / 2) / Math.sqrt(p.rsh) : 0) + Math.sqrt((Math.pow(phie, p.m) * cw) / p.a);
      return s * s * Math.pow(sw, p.n);
    }
    default: {
      const pt = totalPhi(r, p.phish);
      if (pt <= 0) return 0;
      const swb = boundWater(r, p.phish);
      const swt = Math.max(1e-6, swb + (1 - swb) * sw);
      const g = (Math.pow(pt, p.m) * Math.pow(swt, p.n)) / p.a;
      if (model === "waxmanSmits") return g * (cw + (counterIonB(p.tempF, p.rw) * p.qvsh * swb) / swt);
      const cwb = model === "dualWater" ? 1 / p.rwb : p.a / (p.rsh * Math.pow(p.phish, p.m));
      return g * (cw + (swb / swt) * (cwb - cw));
    }
  }
}

/** Vertical conductivity: series for laminated shale, equal to horizontal otherwise. */
export function conductivityV(model: SwModel, r: RockState, sw: number, p: SwParams): number {
  if (model !== "laminated") return conductivity(model, r, sw, p);
  const rshv = p.rshv ?? p.rsh;
  if (r.csh >= 0.999) return 1 / rshv;
  const cs = conductivity("archie", { phie: r.phie / (1 - r.csh), csh: 0 }, sw, p);
  return 1 / (r.csh * rshv + (1 - r.csh) / Math.max(cs, 1e-9));
}

/**
 * Water saturation of the non-shale pores from horizontal resistivity.
 * Returns the unclipped answer up to 2 so water zones above 1 stay visible, and
 * NaN where no solution exists (shale alone already conducts more than the log).
 */
export function solveSw(model: SwModel, r: RockState, rt: number, p: SwParams): number {
  if (!(rt > 0) || !(r.phie > 1e-4) || !Number.isFinite(r.csh)) return NaN;
  const ct = 1 / rt;
  let lo = 1e-5;
  let hi = 2;
  if (conductivity(model, r, lo, p) > ct) return NaN;
  if (conductivity(model, r, hi, p) < ct) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (conductivity(model, r, mid, p) < ct) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Sandstone resistivity and laminated shale content from Rh and Rv:
 *   1/Rh = C/Rsh + (1-C)/Rss    Rv = C·Rshv + (1-C)·Rss
 * Shale is itself anisotropic, so it has its own vertical resistivity. Removing C
 * leaves a quadratic in Rss that can have two valid answers. The one closest to
 * `hint` (another shale estimate) is used, or the one with less shale without it.
 * Readings no mixture can make keep Rh exact and match Rv as closely as possible.
 */
export function laminatedFromRhRv(rh: number, rv: number, rsh: number, rshv = rsh, hint = NaN): { rss: number; csh: number } {
  if (!(rh > 0) || !(rv > 0)) return { rss: NaN, csh: NaN };
  const ok: Array<{ rss: number; csh: number }> = [];
  const a = 1 / rsh - 1 / rh, b = rshv / rh - rv / rsh, c = rv - rshv;
  const roots = Math.abs(a) < 1e-12 ? [-c / b] : [-1, 1].map((k) => (-b + k * Math.sqrt(b * b - 4 * a * c)) / (2 * a));
  for (const rss of roots) {
    // With isotropic shale one root is the shale itself and says nothing about C.
    if (!(rss > 0) || Math.abs(rss - rshv) < 1e-9 * rshv) continue;
    const csh = (rv - rss) / (rshv - rss);
    if (csh >= -1e-9 && csh <= 1 + 1e-9) ok.push({ rss, csh: Math.min(1, Math.max(0, csh)) });
  }
  if (ok.length) return ok.reduce((p, q) => ((Number.isFinite(hint) ? Math.abs(q.csh - hint) < Math.abs(p.csh - hint) : q.csh < p.csh) ? q : p));
  let best = { rss: NaN, csh: NaN }, miss = Infinity;
  for (let k = 0; k <= 200; k++) {
    const csh = k / 200, g = 1 / rh - csh / rsh;
    if (csh < 1 && !(g > 0)) break;
    const rss = csh < 1 ? (1 - csh) / g : NaN;
    const e = Math.abs(Math.log((csh < 1 ? csh * rshv + (1 - csh) * rss : rshv) / rv));
    if (e < miss) { miss = e; best = { rss, csh }; }
  }
  return best;
}
