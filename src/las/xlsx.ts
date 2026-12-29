// Excel workbooks (.xlsx, .xlsm): cell values of every sheet. A workbook is a zip
// archive of XML parts, unpacked here with the browser's own inflate.
export type Cell = string | number | null;
export interface Sheet { name: string; rows: Cell[][] }

async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, string>> {
  const v = new DataView(buf), b = new Uint8Array(buf), td = new TextDecoder();
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("this is not an Excel workbook, or the file is damaged");
  let p = v.getUint32(e + 16, true);
  const out = new Map<string, string>();
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("the workbook is damaged");
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true);
    const at = v.getUint32(p + 42, true), name = td.decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!want(name)) continue;
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    const raw = b.slice(from, from + size);
    if (method !== 0 && method !== 8) throw new Error("the workbook uses a compression this app cannot read");
    out.set(name, method === 0 ? td.decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
  }
  return out;
}

const unescape = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, k: string) =>
  k[0] === "#" ? String.fromCodePoint(k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : +k.slice(1)) : ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[k.toLowerCase()]);
const attr = (tag: string, name: string) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(tag); return m ? unescape(m[1]) : undefined; };
/** Text of an <si> or <is> element without phonetic hints. */
const richText = (x: string) => unescape([...x.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(""));
const column = (ref: string) => { let n = 0; for (const c of ref) { const k = c.charCodeAt(0) - 64; if (k < 1 || k > 26) break; n = n * 26 + k; } return n - 1; };

export async function readWorkbook(buf: ArrayBuffer): Promise<Sheet[]> {
  const f = await unzip(buf, (n) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(n));
  const wb = f.get("xl/workbook.xml");
  if (!wb) throw new Error("no worksheets found. Save old .xls files as .xlsx first");
  const rel = new Map([...(f.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], "Id"), attr(m[1], "Target") ?? ""]));
  const shared = [...(f.get("xl/sharedStrings.xml") ?? "").matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => richText(m[1] ?? ""));
  const out: Sheet[] = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    if (/hidden/i.test(attr(m[1], "state") ?? "")) continue;
    const t = rel.get(attr(m[1], "r:id") ?? /\w+:id="([^"]*)"/.exec(m[1])?.[1]) ?? "";
    const xml = f.get(t.startsWith("/") ? t.slice(1) : `xl/${t}`);
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row(\s[^>]*?)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row: Cell[] = [];
      for (const c of r[2].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const a = c[1] ?? "", ref = attr(a, "r"), type = attr(a, "t"), body = c[2] ?? "";
        const j = ref ? column(ref) : row.length;
        while (row.length < j) row.push(null);
        const val = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
        if (type === "inlineStr") row[j] = richText(body);
        else if (val === undefined || type === "e") row[j] = null;
        else if (type === "s") row[j] = shared[+val] ?? null;
        else if (type === "str") row[j] = unescape(val);
        else row[j] = val === "" ? null : Number(val);
      }
      const n = +(attr(r[1] ?? "", "r") ?? rows.length + 1) - 1;
      while (rows.length < n && n < 1048576) rows.push([]);
      rows[n] = row;
    }
    out.push({ name: attr(m[1], "name") ?? `Sheet ${out.length + 1}`, rows });
  }
  return out;
}

const filled = (c: Cell | undefined) => c !== null && c !== undefined && String(c).trim() !== "";
const numeric = (c: Cell | undefined) => filled(c) && Number.isFinite(Number(c));
/**
 * The table inside a sheet as tab-separated text, which every table reader takes.
 * Title lines above the header are dropped, and a separate row of units is joined to the names.
 */
export function sheetText(s: Sheet): string {
  const rows = s.rows.filter((r) => r.some(filled));
  if (!rows.length) return "";
  const nums = (r: Cell[]) => r.filter(numeric).length;
  // Data starts at the first row with a number that is followed by another such row (or ends the sheet).
  let d = rows.findIndex((r, i) => nums(r) > 0 && r.filter(filled).length > 1 && (i + 1 >= rows.length || nums(rows[i + 1]) > 0));
  if (d < 0) d = 0;
  const clean = (c: Cell | undefined) => (filled(c) ? String(c).replace(/[\t\r\n]+/g, " ").trim() : "");
  const w = Math.max(...rows.slice(d).map((r) => r.length));
  const line = (r: Cell[]) => Array.from({ length: w }, (_, i) => clean(r[i]));
  const above = rows.slice(0, d).map(line).filter((r) => r.filter(Boolean).length > 1);
  let head = above.pop();
  const names = above.pop();
  // Two text rows of similar width: names, then units.
  if (head && names && names.filter(Boolean).length >= head.filter(Boolean).length && head.every((u) => u.length <= 10)) head = names.map((n, i) => (n && head![i] ? `${n} (${head![i].replace(/[()[\]]/g, "")})` : n || head![i]));
  const all = [...(head ? [head.map((h, i) => h || `COL${i + 1}`)] : []), ...rows.slice(d).map(line)];
  return all.map((r) => (r[0] === "" || r[0].startsWith("#") ? [` ${r[0]}`, ...r.slice(1)] : r).map((c) => c || " ").join("\t")).join("\n");
}
