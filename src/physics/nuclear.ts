// Nuclear, sonic and SP logs from the layered model.
//
// Each tool reading is the property the tool is linear in (electron density, U,
// neutron porosity, activity, slowness) weighted by a vertical response and by an
// exponential radial response between flushed and virgin zones. These are smooth
// approximations of spatial flux sensitivity functions; widths are typical
// published values for wireline tools and can be edited.
import { bedSpan, type EarthModel } from "../model/types";
import { DEFAULT_CLASSES, DEFAULT_ENV, rockProps, type RockProps } from "../petro/compose";
import { logDensity } from "../petro/materials";
import { rwFromSalinity } from "../petro/fluids";
import { bedIndexAt } from "./live";

export interface ToolResponse {
  /** Vertical resolution, full width at half maximum (ft). */
  vres: number;
  /** Radial e-folding length past the borehole wall (in). */
  radial: number;
}
export const NUC_TOOLS = {
  gr: { vres: 1.5, radial: 4.5 },
  rhob: { vres: 1.2, radial: 1.8 },
  pef: { vres: 0.5, radial: 0.8 },
  nphi: { vres: 1.8, radial: 4.2 },
  dt: { vres: 2, radial: 6 },
} satisfies Record<string, ToolResponse>;

export type NucCurve = "gr" | "rhob" | "pef" | "nphi" | "dtc" | "dts" | "sp" | "sigma";
export const NUC_CURVES: Array<{ id: NucCurve; mnemonic: string; unit: string; name: string }> = [
  { id: "gr", mnemonic: "GR_SIM", unit: "GAPI", name: "Gamma ray" },
  { id: "rhob", mnemonic: "RHOB_SIM", unit: "G/C3", name: "Bulk density" },
  { id: "nphi", mnemonic: "NPHI_SIM", unit: "V/V", name: "Neutron porosity (limestone)" },
  { id: "pef", mnemonic: "PEF_SIM", unit: "B/E", name: "Photoelectric factor" },
  { id: "dtc", mnemonic: "DTC_SIM", unit: "US/F", name: "Compressional slowness" },
  { id: "dts", mnemonic: "DTS_SIM", unit: "US/F", name: "Shear slowness" },
  { id: "sp", mnemonic: "SP_SIM", unit: "MV", name: "Spontaneous potential" },
];

const props = new WeakMap<object, { env: unknown; cls: unknown; p: RockProps }>();
/** Rock properties of every composed bed (cached per composition object). */
export function bedProps(m: EarthModel): Array<RockProps | null> {
  const env = m.env ?? DEFAULT_ENV;
  const classes = m.classes ?? DEFAULT_CLASSES;
  return m.beds.map((b) => {
    if (!b.comp) return null;
    const cls = classes.find((c) => c.id === b.cls) ?? classes[0];
    const hit = props.get(b.comp);
    if (hit && hit.env === env && hit.cls === cls) return hit.p;
    const p = rockProps(b.comp, cls, env);
    props.set(b.comp, { env, cls, p });
    return p;
  });
}

/** Copy of the model with resistivities recalculated from composition. */
export function applyComposition(m: EarthModel): EarthModel {
  const ps = bedProps(m);
  if (!ps.some(Boolean)) return m;
  return {
    ...m,
    beds: m.beds.map((b, i) => {
      const p = ps[i];
      if (!p) return b;
      return { ...b, rt: p.virgin.rh, rv: p.virgin.rv, rxo: p.flushed.rh };
    }),
  };
}

/** Standard normal CDF (Numerical Recipes erfc fit, |error| < 1.2e-7). */
export function ncdf(x: number): number {
  if (x === Infinity) return 1;
  if (x === -Infinity) return 0;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const c =
    t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? 1 - 0.5 * c : 0.5 * c;
}

/** Gaussian-weighted vertical average of a per-bed value; null beds are left out. */
export function layerAverage(m: EarthModel, val: ArrayLike<number>, vres: number, depths: ArrayLike<number>): Float64Array {
  const s = vres / 2.3548;
  const out = new Float64Array(depths.length);
  for (let i = 0; i < depths.length; i++) {
    const z = depths[i];
    const a = bedIndexAt(m.boundaries, z - 5 * s);
    const b = bedIndexAt(m.boundaries, z + 5 * s);
    let sum = 0;
    let w = 0;
    for (let j = a; j <= b; j++) {
      if (!Number.isFinite(val[j])) continue;
      const [t, q] = bedSpan(m, j);
      const f = ncdf((q - z) / s) - ncdf((t - z) / s);
      sum += f * val[j];
      w += f;
    }
    out[i] = w > 1e-3 ? sum / w : NaN;
  }
  return out;
}

/** Fraction of a radial response that comes from inside the invaded zone. */
export const radialJ = (ri: number, rb: number, scale: number) => (ri <= rb ? 0 : 1 - Math.exp(-(ri - rb) / scale));

/** Static SP (mV): positive Csh reduces it; sign follows Rmf/Rw. */
export function staticSp(rmfe: number, rwe: number, tF: number): number {
  return -(61 + 0.133 * tF) * Math.log10(rmfe / rwe);
}

export function simulateNuclear(m: EarthModel, which: NucCurve[], depths: ArrayLike<number>): Partial<Record<NucCurve, Float64Array>> {
  const ps = bedProps(m);
  const rb = m.borehole.diameter / 2;
  const env = m.env ?? DEFAULT_ENV;
  const mixIn = (scale: number, f: (z: RockProps["virgin"]) => number) =>
    ps.map((p, i) => {
      if (!p) return NaN;
      const J = radialJ(m.beds[i].ri, rb, scale);
      return J * f(p.flushed) + (1 - J) * f(p.virgin);
    });
  const out: Partial<Record<NucCurve, Float64Array>> = {};
  const T = NUC_TOOLS;
  for (const c of which) {
    if (c === "gr") out.gr = layerAverage(m, ps.map((p) => p?.gr ?? NaN), T.gr.vres, depths);
    else if (c === "rhob") out.rhob = layerAverage(m, mixIn(T.rhob.radial, (z) => z.rhoe), T.rhob.vres, depths).map(logDensity);
    else if (c === "nphi") out.nphi = layerAverage(m, mixIn(T.nphi.radial, (z) => z.nphi), T.nphi.vres, depths);
    else if (c === "sigma") out.sigma = layerAverage(m, mixIn(T.nphi.radial, (z) => z.sigma), T.nphi.vres, depths);
    else if (c === "pef") {
      const u = layerAverage(m, mixIn(T.pef.radial, (z) => z.u), T.pef.vres, depths);
      const e = layerAverage(m, mixIn(T.pef.radial, (z) => z.rhoe), T.pef.vres, depths);
      out.pef = u.map((x, i) => x / e[i]);
    } else if (c === "dtc" || c === "dts") out[c] = layerAverage(m, mixIn(T.dt.radial, (z) => z[c]), T.dt.vres, depths);
    else if (c === "sp") {
      const ssp = env.mud === "OBM" ? NaN : staticSp(rwFromSalinity(env.mfSalinity, env.tempF), rwFromSalinity(env.salinity, env.tempF), env.tempF);
      // Deflection shrinks with shale content and in thin, resistive beds.
      out.sp = layerAverage(m, ps.map((p) => (p ? ssp * Math.max(0, 1 - p.csh) : NaN)), 4, depths);
    }
  }
  return out;
}
