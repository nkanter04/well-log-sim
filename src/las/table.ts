// Delimited text: core, pressure, survey and curve tables.
export interface Table { head: string[]; rows: number[][] }

/** Comma, tab, semicolon or space separated numbers with an optional header line. */
export function parseTable(text: string): Table {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!lines.length) return { head: [], rows: [] };
  const sep = lines[0].includes("\t") ? /\t/ : lines[0].includes(";") ? /;/ : lines[0].includes(",") ? /,/ : /\s+/;
  const cells = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, "")));
  const num = (c: string) => (c === "" ? NaN : Number(c));
  const isHead = cells[0].some((c) => c !== "" && Number.isNaN(num(c)));
  const head = isHead ? cells[0] : cells[0].map((_, i) => `COL${i + 1}`);
  const rows = cells.slice(isHead ? 1 : 0).map((r) => head.map((_, i) => {
    const v = num(r[i] ?? "");
    return v === -999.25 || v === -999 || v === -9999 ? NaN : v;
  })).filter((r) => r.some(Number.isFinite));
  return { head, rows };
}
/** Column whose name matches the first pattern that hits. */
export function findCol(t: Table, ...res: RegExp[]): number {
  for (const re of res) {
    const i = t.head.findIndex((h) => re.test(h));
    if (i >= 0) return i;
  }
  return -1;
}
/** Depth factor to feet from a header such as "Depth (m)". */
export const depthUnit = (h: string) => (/\(\s*m\s*\)|_m$|\bmeters?\b|\bmetres?\b|\[m\]/i.test(h) ? 3.28084 : 1);
