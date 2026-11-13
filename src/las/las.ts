// LAS 2.0 reader/writer (Canadian Well Logging Society ASCII standard).
// Handles ~V ~W ~C ~P ~O ~A sections, WRAP YES/NO, NULL values (-> NaN).

export interface LasHeaderItem {
  mnemonic: string;
  unit: string;
  value: string;
  description: string;
}

export interface LasCurve {
  mnemonic: string;
  unit: string;
  description: string;
  data: Float64Array;
}

export interface LasFile {
  version: LasHeaderItem[];
  well: LasHeaderItem[];
  params: LasHeaderItem[];
  other: string;
  curves: LasCurve[];
  nullValue: number;
  wrap: boolean;
}

/** Parse one header line: `MNEM.UNIT  VALUE : DESCRIPTION`. */
export function parseHeaderLine(line: string): LasHeaderItem | null {
  const dot = line.indexOf(".");
  if (dot < 0) return null;
  const mnemonic = line.slice(0, dot).trim();
  const rest = line.slice(dot + 1);
  // Unit runs from just after the dot to the first whitespace.
  const unitMatch = /^(\S*)/.exec(rest);
  const unit = unitMatch ? unitMatch[1] : "";
  const afterUnit = rest.slice(unit.length);
  const colon = afterUnit.lastIndexOf(":");
  const value = (colon >= 0 ? afterUnit.slice(0, colon) : afterUnit).trim();
  const description = colon >= 0 ? afterUnit.slice(colon + 1).trim() : "";
  if (!mnemonic) return null;
  return { mnemonic, unit, value, description };
}

export function parseLas(text: string): LasFile {
  const lines = text.split(/\r?\n/);
  const out: LasFile = {
    version: [],
    well: [],
    params: [],
    other: "",
    curves: [],
    nullValue: -999.25,
    wrap: false,
  };
  const curveDefs: LasHeaderItem[] = [];
  const otherLines: string[] = [];
  const values: number[] = [];
  let section = "";

  for (const raw of lines) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("~")) {
      section = trimmed.charAt(1).toUpperCase();
      continue;
    }
    if (section !== "A" && section !== "O" && trimmed.startsWith("#")) continue;
    switch (section) {
      case "V":
      case "W":
      case "C":
      case "P": {
        const item = parseHeaderLine(trimmed);
        if (!item) break;
        if (section === "V") out.version.push(item);
        else if (section === "W") out.well.push(item);
        else if (section === "C") curveDefs.push(item);
        else out.params.push(item);
        break;
      }
      case "O":
        otherLines.push(line);
        break;
      case "A": {
        if (trimmed.startsWith("#")) break;
        for (const tok of trimmed.split(/[\s,]+/)) {
          if (tok) values.push(Number(tok));
        }
        break;
      }
    }
  }

  const wrapItem = out.version.find((v) => v.mnemonic.toUpperCase() === "WRAP");
  out.wrap = !!wrapItem && wrapItem.value.toUpperCase().startsWith("Y");
  const nullItem = out.well.find((v) => v.mnemonic.toUpperCase() === "NULL");
  if (nullItem && nullItem.value !== "" && Number.isFinite(Number(nullItem.value))) {
    out.nullValue = Number(nullItem.value);
  }
  out.other = otherLines.join("\n");

  const nc = curveDefs.length;
  if (nc === 0) return out;
  const nRows = Math.floor(values.length / nc);
  const nullV = out.nullValue;
  out.curves = curveDefs.map((def, j) => {
    const data = new Float64Array(nRows);
    for (let i = 0; i < nRows; i++) {
      const v = values[i * nc + j];
      data[i] = !Number.isFinite(v) || Math.abs(v - nullV) < 1e-9 ? NaN : v;
    }
    return { mnemonic: def.mnemonic, unit: def.unit, description: def.description, data };
  });
  return out;
}

function headerLine(item: LasHeaderItem): string {
  const left = `${item.mnemonic}.${item.unit}`.padEnd(16);
  const val = item.value.padEnd(24);
  return ` ${left} ${val}: ${item.description}`;
}

function fmt(v: number, nullValue: number): string {
  if (!Number.isFinite(v)) v = nullValue;
  return v.toFixed(4).padStart(14);
}

export interface WriteLasOptions {
  wellName?: string;
  depthUnit?: string;
  nullValue?: number;
}

/** Write curves (first curve must be depth) to a LAS 2.0 string, unwrapped. */
export function writeLas(curves: LasCurve[], opts: WriteLasOptions = {}): string {
  if (curves.length === 0) throw new Error("writeLas: no curves");
  const nullValue = opts.nullValue ?? -999.25;
  const depth = curves[0].data;
  const n = depth.length;
  const unit = opts.depthUnit ?? curves[0].unit ?? "F";
  const step = n > 1 ? depth[1] - depth[0] : 0;
  const lines: string[] = [];
  lines.push("~VERSION INFORMATION");
  lines.push(headerLine({ mnemonic: "VERS", unit: "", value: "2.0", description: "CWLS LOG ASCII STANDARD - VERSION 2.0" }));
  lines.push(headerLine({ mnemonic: "WRAP", unit: "", value: "NO", description: "ONE LINE PER DEPTH STEP" }));
  lines.push("~WELL INFORMATION");
  lines.push(headerLine({ mnemonic: "STRT", unit, value: n ? depth[0].toFixed(4) : "0", description: "START DEPTH" }));
  lines.push(headerLine({ mnemonic: "STOP", unit, value: n ? depth[n - 1].toFixed(4) : "0", description: "STOP DEPTH" }));
  lines.push(headerLine({ mnemonic: "STEP", unit, value: step.toFixed(4), description: "STEP" }));
  lines.push(headerLine({ mnemonic: "NULL", unit: "", value: String(nullValue), description: "NULL VALUE" }));
  lines.push(headerLine({ mnemonic: "WELL", unit: "", value: opts.wellName ?? "SYNTHETIC", description: "WELL" }));
  lines.push("~CURVE INFORMATION");
  for (const c of curves) {
    lines.push(headerLine({ mnemonic: c.mnemonic, unit: c.unit, value: "", description: c.description }));
  }
  lines.push("~A  " + curves.map((c) => c.mnemonic).join("  "));
  for (let i = 0; i < n; i++) {
    let row = "";
    for (const c of curves) row += fmt(c.data[i], nullValue);
    lines.push(row);
  }
  return lines.join("\n") + "\n";
}

/** Index of the depth curve (first curve by convention). */
export function depthCurve(las: LasFile): LasCurve | undefined {
  return las.curves[0];
}
