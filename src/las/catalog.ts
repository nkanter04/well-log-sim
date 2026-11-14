// Recognise common log curves from mnemonic + unit and give each a family,
// a conventional display scale, a color and a default track.

export type Family =
  | "resDeep"
  | "resMedium"
  | "resShallow"
  | "resOther"
  | "conductivity"
  | "gr"
  | "sp"
  | "caliper"
  | "density"
  | "densityCorr"
  | "neutron"
  | "pe"
  | "sonic"
  | "spectral"
  | "other";

export type TrackId = "corr" | "model" | "ind" | "shallow" | "por" | "sonic" | "spectral";

export interface CurveStyle {
  family: Family;
  min: number;
  max: number;
  log: boolean;
  color: string;
  /** Default track, or null = hidden until the user assigns it. */
  track: TrackId | null;
}

const has = (re: RegExp, s: string) => re.test(s);

export function classify(mnemonic: string, unit: string, description = ""): Family {
  const m = mnemonic.toUpperCase().trim();
  const u = unit.toUpperCase().replace(/[^A-Z0-9/%]/g, "");
  const d = description.toUpperCase();

  if (has(/^RWA/, m) || d.includes("RWA")) return "resOther";
  if (u.includes("OHM")) {
    // Exact mnemonics (prefix matching misfiles e.g. RTBR as RT).
    if (has(/^(RIPD|ILD|RILD|RD|LLD|RLLD|RT|AT90|AHT90|AF90|AO90|M2R9|M2RX|RDEP|RLA5|HDRS|RIDPH|IDPH|ILD1|RLLD1)$/, m) || d.includes("DEEP"))
      return "resDeep";
    if (has(/^(RIPM|ILM|RILM|RM|AT60|AT30|AHT60|AHT30|AF60|AF30|M2R6|M2R3|RMED|RLA3|HMRS|RIMPH|IMPH)$/, m) || d.includes("MEDIUM"))
      return "resMedium";
    if (
      has(/^(RSFL|SFL|SFLU|MSFL|LLS|RLLS|RXO|RXOZ|RXO8|AT10|AT20|AHT10|AHT20|M2R1|M2R2|MLL|RSHAL|RLA1)$/, m) ||
      d.includes("SHALLOW") ||
      d.includes("FLUSHED") ||
      d.includes("SPHERICALLY") ||
      d.includes("MICRO")
    )
      return "resShallow";
    return "resOther";
  }
  if (u.includes("MMHO") || u.includes("MS/M") || has(/^(CIPD|CILD|CIPM|CILM|COND)/, m)) return "conductivity";
  if (has(/^(GR|SGR|CGR|GRC|HSGR|HCGR|GRD|GRS|ECGR)$/, m) || (u === "API" && has(/^GR/, m))) return "gr";
  if (has(/^(KTH|POTA|THOR|URAN|^K$|TH$|U$|RTHK|RTHU|RUK)/, m) || m === "K" || m === "TH" || m === "U") return "spectral";
  if (has(/^SP/, m) && (u === "MV" || u === "")) return "sp";
  if (has(/^(CAL|CALI|HCAL|C13|C24|CALX|CALY|BS)/, m) || (u === "IN" && has(/^C/, m))) return "caliper";
  if (has(/^(ZCOR|DRHO|HDRA|DCOR)/, m)) return "densityCorr";
  if (has(/^(RHOB|ZDEN|DEN|RHOZ|ZDNC|DENS|RHO8|BDEL)/, m) || u === "G/C3" || u === "G/CC" || u === "GCC" || u === "K/M3")
    return "density";
  if (has(/^(NPHI|CNCF|CNC|CN|NPOR|TNPH|NPHS|NPLS|NPSS|APLC|PHIN|CNPOR|CNLS|NPHIL)/, m)) return "neutron";
  if (has(/^(PE|PEF|PEFZ|PEFL|PDPE)$/, m) || u === "BARN" || u === "B/E") return "pe";
  // Sonic needs a slowness unit or a sonic-like description (DT24 here is a temperature).
  const sonicDesc = /SONIC|SLOWNESS|TRANSIT|COMPRESSIONAL|SHEAR|ACOUSTIC/.test(d);
  if (has(/^(DT|DTC|DTCO|AC|DTSM|DTS|DT4P|DT4S)$/, m) && (u.includes("US") || sonicDesc) && !d.includes("TEMP")) return "sonic";
  if ((u === "US/F" || u === "US/FT" || u === "US/M") && !d.includes("TEMP")) return "sonic";
  return "other";
}

const STYLE: Record<Family, Omit<CurveStyle, "family">> = {
  resDeep: { min: 0.2, max: 2000, log: true, color: "#ef4444", track: "ind" },
  resMedium: { min: 0.2, max: 2000, log: true, color: "#f59e0b", track: "ind" },
  resShallow: { min: 0.2, max: 2000, log: true, color: "#22c55e", track: "shallow" },
  resOther: { min: 0.01, max: 10, log: true, color: "#a8a29e", track: null },
  conductivity: { min: 0, max: 2000, log: false, color: "#a8a29e", track: null },
  gr: { min: 0, max: 150, log: false, color: "#16a34a", track: "corr" },
  sp: { min: -100, max: 20, log: false, color: "#3b82f6", track: "corr" },
  caliper: { min: 6, max: 16, log: false, color: "#a8a29e", track: "corr" },
  density: { min: 1.95, max: 2.95, log: false, color: "#ef4444", track: "por" },
  densityCorr: { min: -0.25, max: 0.25, log: false, color: "#fda4af", track: null },
  neutron: { min: 0.45, max: -0.15, log: false, color: "#3b82f6", track: "por" },
  pe: { min: 0, max: 10, log: false, color: "#d946ef", track: "por" },
  sonic: { min: 140, max: 40, log: false, color: "#a855f7", track: "sonic" },
  spectral: { min: 0, max: 20, log: false, color: "#84cc16", track: null },
  other: { min: 0, max: 100, log: false, color: "#94a3b8", track: null },
};

/** Robust 1st–99th percentile range of finite values. */
export function robustRange(values: ArrayLike<number>, lo = 0.01, hi = 0.99): [number, number] | null {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  if (v.length < 2) return null;
  v.sort((a, b) => a - b);
  const a = v[Math.floor(lo * (v.length - 1))];
  const b = v[Math.ceil(hi * (v.length - 1))];
  return a === b ? [a - 1, b + 1] : [a, b];
}

function niceRound(x: number, up: boolean): number {
  if (x === 0) return 0;
  const e = Math.pow(10, Math.floor(Math.log10(Math.abs(x))) - 1);
  return (up ? Math.ceil(x / e) : Math.floor(x / e)) * e;
}

/**
 * Display style for a curve. Neutron in percent (PU) or density in kg/m³ get
 * rescaled limits; SP and unknown curves get a data-driven range.
 */
export function styleFor(mnemonic: string, unit: string, description: string, values: ArrayLike<number>): CurveStyle {
  const family = classify(mnemonic, unit, description);
  const s = { family, ...STYLE[family] };
  const u = unit.toUpperCase();
  if (family === "neutron" && (u.includes("PU") || u.includes("%"))) {
    s.min = 45;
    s.max = -15;
  }
  if (family === "density" && u.includes("K/M3")) {
    s.min = 1950;
    s.max = 2950;
  }
  if (family === "sp" || family === "other" || family === "spectral" || family === "conductivity") {
    const r = robustRange(values);
    if (r) {
      s.min = niceRound(r[0], false);
      s.max = niceRound(r[1], true);
      if (s.min === s.max) s.max = s.min + 1;
    }
  }
  return s;
}

export const TRACK_TITLES: Record<TrackId, string> = {
  corr: "GR · SP · Caliper",
  model: "Model",
  ind: "Deep / medium",
  shallow: "Shallow",
  por: "Density · Neutron",
  sonic: "Sonic",
  spectral: "Spectral GR",
};
