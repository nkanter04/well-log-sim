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

/** Mnemonic without the endings that files add to tell repeats and versions apart: "DTCO:2", "RHOZ_1", "GR.1". */
export const baseName = (mnemonic: string) => mnemonic.toUpperCase().trim().replace(/\s+/g, "_").replace(/([A-Z0-9])(?:[:.]\d+|_(?:\d|COR|CORR|FINAL|FIN|ED|EDIT|EDITED|RAW|DS|SPL|SPLICED))$/, "$1");

// Names used by the main logging companies, wireline and while drilling. Whole names only:
// matching on beginnings puts, for example, RTBR with RT and RHOMAA with RHOB.
const DEEP = /^(RIPD|I?LD|IL_?D|RILD|RD|R_?DEEP|RES_?D(EE)?P?|DEEP_?RES|LLD|LLHD|HLLD|HDLL|RLLD|RLLD1|RT|RT_HRLT|RTRUE|HRLT|HRLD|HDRS|HDRS?L|M2R9|M2RX|M4R[9X]|RDEP|RLA5|RIDPH|IDPH|IDL|ILD1|[AP]40H|A40L|P34H|RACE(L|H)M|RACECLM|RACELM|RPCE(L|H)M|RPCECHM|RPCEHM|SEDP|DDLL|LN|LAT)$/;
const MEDIUM = /^(RIPM|ILM|IL_?M|RILM|RM|RMED|RES_?MED|RLA[34]|HMRS|HMRSL?|RIMPH|IMPH|M2R6|M2R3|M4R[36]|[AP]28H|[AP]22H|SEMP|IMER)$/;
const SHALLOW = /^(RSFL|SFLU?|SFL[AC]|MSFL|MSFC|LLS|LLHS|HLLS|RLLS|RXO|RXOZ|RXO8|RXOI|M2R1|M2R2|M4R[12]|MLL|MCFL|RSHAL|R_?SHAL(LOW)?|RS|RES_?S(HAL(LOW)?)?|RLA[12]|LL3|LL8|SN|[AP]1[06]H|RPCESHM|SESP|SEXP|MINV|MNOR|PROX)$/;
/** Array induction curves carry their depth of investigation in inches. */
const ARRAY = /^(?:A(?:T|HT|E|F|O|HO|HF|HE|IT)?|R(?:T|O|F))_?(10|20|30|60|90)$/;

export function classify(mnemonic: string, unit: string, description = ""): Family {
  const m = baseName(mnemonic);
  const u = unit.toUpperCase().replace(/[^A-Z0-9/%]/g, "");
  const d = description.toUpperCase();
  const bare = u === "" || /^(NONE|UNKNOWN|N\/A|UNITLESS)$/.test(u);

  if (has(/^RWA/, m) || d.includes("RWA")) return "resOther";
  const ohm = u.includes("OHM") || /[Ωω]/i.test(unit);
  if (ohm || bare) {
    const arr = ARRAY.exec(m);
    if (arr) return +arr[1] >= 90 ? "resDeep" : +arr[1] >= 30 ? "resMedium" : "resShallow";
    if (has(DEEP, m) || (ohm && has(/\bDEEP\b|\bTRUE\b/, d))) return "resDeep";
    if (has(MEDIUM, m) || (ohm && d.includes("MEDIUM"))) return "resMedium";
    if (has(SHALLOW, m) || (ohm && has(/SHALLOW|FLUSHED|SPHERICALLY|MICRO/, d))) return "resShallow";
  }
  if (ohm) return "resOther";
  if (u.includes("MMHO") || u.includes("MS/M") || has(/^(CIPD|CILD|CIPM|CILM|COND)/, m)) return "conductivity";
  if (has(/^(E?GR|SGR|CGR|GRC|HSGR|HCGR|GRD|GRS|ECGR|GRGC|HGR|NGT|GAM(MA)?(_?RAY)?|GRAFM|DGRCC?|SGRC|GRMA?|GR_?EDTC|EHGR|GRCO)$/, m) || (has(/^G?API$/, u) && has(/^GR|GR$/, m))) return "gr";
  if (has(/^(KTH|POTA|THOR|URAN|^K$|TH$|U$|RTHK|RTHU|RUK)/, m) || m === "K" || m === "TH" || m === "U") return "spectral";
  if (has(/^S?SP/, m) && (u === "MV" || u === "")) return "sp";
  if (has(/^(CAL|CALI|HCAL|LCAL|C13|C24|CALX|CALY|BS$|BIT)/, m) || (u === "IN" && has(/^C/, m))) return "caliper";
  if (has(/^(ZCOR|DRHO|DRHB|DRH|HDRA|DCOR|DENC|DCORR)/, m)) return "densityCorr";
  const gcc = has(/^(G|GM|GR|GRAMS?)\/(C3|CC|CM3)$|^GCC$|^KG?\/M3$/, u);
  // Grain, matrix, fluid and mud densities share the unit but are not the bulk density log.
  const notBulk = has(/^(RHOM|RHOG|RHGA|RGA|UMA|RHOF|RHF|RHOH|RHOW|MUD|MW|ECD|CGD|GD$|GRAIN)/, m);
  if (!notBulk && (has(/^(RHOB|ZDEN|DEN|RHOZ|ZDNC|RHO8|BDEL|ROBB|NRHB|SBD2|SBDC|BDC[MX]?$|RHO$)/, m) || (gcc && !has(/GRAIN|MATRIX|FLUID|MUD/, d)))) return "density";
  if (has(/^(NPHI|CNCF|CNC|CN|NPOR|TNPH|NPHS|NPLS|NPSS|APLC|PHIN|CNPOR|CNLS|CNSS|TNP[LSDB]|NPR[LSD]|HNPO|NPHZ|NEU(T|TRON)?(_?POR)?$|BPHI|TNPR)/, m)) return "neutron";
  if (has(/^(PE|PEF|PEF[ZL8ABS]|PDPE|PEB|DPEF?|SPEF)$/, m) || u === "BARN" || u === "B/E" || u === "BARNS/ELECTRON") return "pe";
  // Sonic needs a slowness unit or a sonic-like description (DT24 here is a temperature).
  const sonicDesc = /SONIC|SLOWNESS|TRANSIT|COMPRESSIONAL|SHEAR|ACOUSTIC/.test(d);
  const slow = has(/^(US|USEC|S|MICS|MSEC)\/(F|FT|M)$/, u);
  if (has(/^(DT|DTC|DTCO|AC|DTSM|DTS|DT4P|DT4S|DTL[NF]|DTP|DTCR|BDTC|DTCOMP|DTSH|MSTT)$/, m) && (slow || u.includes("US") || bare || sonicDesc) && !d.includes("TEMP")) return "sonic";
  if (slow && !d.includes("TEMP")) return "sonic";
  return "other";
}

/** Matrix the neutron curve was scaled in, when its name or description says so. */
export function neutronMatrix(mnemonic: string, description = ""): "sandstone" | "limestone" | "dolomite" | null {
  const m = mnemonic.toUpperCase(), d = description.toUpperCase();
  if (/^(NPSS|CNSS|TNPS|NPRS|NPHS)/.test(m) || /_(SS|SAND|SST)$/.test(m) || /SANDSTONE|\bSAND\b/.test(d)) return "sandstone";
  if (/^(NPDO|TNPD|NPRD)/.test(m) || /_(DOL|DOLO)$/.test(m) || /DOLOMITE/.test(d)) return "dolomite";
  if (/^(NPLS|CNLS|TNPL|NPRL|NPHL)/.test(m) || /_(LS|LIME|LIM)$/.test(m) || /LIMESTONE|\bLIME\b/.test(d)) return "limestone";
  return null;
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
  const u = unit.toUpperCase().replace(/\s/g, "");
  const mid = () => robustRange(values, 0.5, 0.5)?.[0] ?? 0;
  if (family === "neutron" && (u.includes("PU") || u.includes("%") || mid() > 1.5)) {
    s.min = 45;
    s.max = -15;
  }
  if (family === "density" && (/KG?\/M3/.test(u) || mid() > 100)) {
    s.min = 1950;
    s.max = 2950;
  }
  if (family === "sonic" && /\/M$/.test(u)) {
    s.min = 460;
    s.max = 130;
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

/** Standard look of a family, for a curve whose own name says nothing. */
export const familyStyle = (family: Family): CurveStyle => ({ family, ...STYLE[family] });

export const TRACK_TITLES: Record<TrackId, string> = {
  corr: "GR · SP · Caliper",
  model: "Model",
  ind: "Deep / medium",
  shallow: "Shallow",
  por: "Density · Neutron",
  sonic: "Sonic",
  spectral: "Spectral GR",
};
