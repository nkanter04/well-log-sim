// What a file holds, whatever its format: sets of curves, or tables of text.
import type { LasFile } from "../las/las";
import { readDlis } from "../las/dlis";
import { readWorkbook, sheetText } from "../las/xlsx";
import { readCurves } from "./imports";

export const LOG_FILES = ".las,.dlis,.dls,.xlsx,.xlsm,.csv,.txt";
export const TABLE_FILES = ".xlsx,.xlsm,.csv,.txt,.tsv";
export interface Named<T> { name: string; note: string; value: T; /** Parts with the same number belong to one well. */ well?: number }
interface Src { name: string; arrayBuffer: () => Promise<ArrayBuffer>; text: () => Promise<string> }
const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const isBook = (n: string) => /\.xls[xm]$/i.test(n);

/** Every sheet, or the whole file, that a reader accepts. */
export async function readTables<T>(f: Src, read: (text: string) => T, count: (t: T) => number): Promise<Array<Named<T>>> {
  if (/\.xls$/i.test(f.name)) throw new Error("this is the old .xls format. Save it as .xlsx in Excel first");
  if (!isBook(f.name)) {
    const value = read(await f.text());
    if (!count(value)) throw new Error("no usable rows found");
    return [{ name: f.name, note: many(count(value), "row"), value }];
  }
  const out: Array<Named<T>> = [], why: string[] = [];
  for (const s of await readWorkbook(await f.arrayBuffer())) {
    try {
      const t = sheetText(s);
      if (!t) continue;
      const value = read(t);
      if (!count(value)) throw new Error("no usable rows");
      out.push({ name: s.name, note: many(count(value), "row"), value });
    } catch (e) { why.push(`${s.name}: ${e instanceof Error ? e.message : e}`); }
  }
  if (!out.length) throw new Error(why[0] ?? "the workbook is empty");
  return out;
}

export async function readLogs(f: Src): Promise<Array<Named<LasFile>>> {
  if (/\.(dlis|dls)$/i.test(f.name)) {
    const fr = readDlis(await f.arrayBuffer());
    const several = new Set(fr.map((x) => x.file)).size > 1;
    return fr.map((x) => {
      const well = x.las.well.find((h) => h.mnemonic === "WELL")?.value;
      return {
        name: `${several ? `${well ?? "File"} (${x.file}) ` : ""}${x.name}`, value: x.las, well: x.file,
        note: `${many(x.las.curves.length - 1, "curve")}, ${x.top.toFixed(0)} to ${x.base.toFixed(0)} ft${x.skipped.length ? `. Left out ${many(x.skipped.length, "image or waveform channel")}` : ""}`,
      };
    });
  }
  const r = await readTables(f, (t) => readCurves(isBook(f.name) ? "sheet.csv" : f.name, t), (l) => l.curves[0].data.length);
  return r.map((x) => ({ ...x, note: `${many(x.value.curves.length - 1, "curve")}, ${x.value.curves[0].data.length} depths` }));
}
