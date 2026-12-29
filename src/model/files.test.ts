import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decode, readDlis } from "../las/dlis";
import { readWorkbook, sheetText } from "../las/xlsx";
import { readLogs, readTables } from "./files";
import { readCore, readTops } from "./imports";

// Both files are made-up data written by other libraries (dliswriter, openpyxl).
const load = (n: string) => {
  const b = readFileSync(`src/las/fixtures/${n}`);
  const a = b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
  return { name: n, arrayBuffer: async () => a, text: async () => b.toString() };
};

describe("DLIS", () => {
  it("number codes match the worked values of the standard", () => {
    expect(decode(1, [0x4c, 0x88])).toBe(153);
    expect(decode(1, [0xb3, 0x88])).toBe(-153);
    expect(decode(2, [0x43, 0x19, 0, 0])).toBe(153);
    expect(decode(5, [0x42, 0x99, 0, 0])).toBe(153);
    expect(decode(5, [0xc2, 0x99, 0, 0])).toBe(-153);
    expect(decode(6, [0x19, 0x44, 0, 0])).toBe(153);
    expect(decode(7, [0x40, 0x63, 0x20, 0, 0, 0, 0, 0])).toBe(153);
    expect(decode(18, [0x7f])).toBe(127);
    expect(decode(18, [0x81, 0x00])).toBe(256);
    expect(decode(18, [0xc0, 0x01, 0x00, 0x00])).toBe(65536);
  });
  it("reads every logical file and frame", async () => {
    const fr = readDlis(await load("synthetic.dlis").arrayBuffer());
    expect(fr.map((f) => [f.file, f.name, f.samples, f.las.curves.length])).toEqual([[1, "MAIN", 60, 4], [1, "SLOW", 20, 2], [2, "MAIN", 60, 4]]);
    const [d, gr, rt, flag] = fr[0].las.curves;
    // Recorded bottom to top; delivered top to bottom in feet.
    expect(d.data[0]).toBeCloseTo(2000 * 3.28084, 6);
    expect(d.data[59]).toBeCloseTo((2000 + 59 * 0.1524) * 3.28084, 6);
    expect(gr.data[59]).toBeCloseTo(60, 5);
    expect(rt.data[59]).toBeCloseTo(Math.exp(1), 12);
    expect(rt.data[56]).toBeNaN();
    expect(flag.data[59]).toBe(-3);
    expect(gr.unit).toBe("gAPI");
    expect(fr[0].skipped).toEqual(["IMG"]);
    expect(fr[0].las.well.find((h) => h.mnemonic === "WELL")!.value).toBe("Synthetic A");
    // Tenths of an inch.
    expect(fr[1].las.curves[0].data[0]).toBeCloseTo(2000 * 3.28084, 2);
  });
  it("keeps the good part of a cut-off file and refuses other files", async () => {
    const a = await load("synthetic.dlis").arrayBuffer();
    const n = readDlis(a.slice(0, 5000))[0].samples;
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThan(60);
    expect(() => readDlis(new TextEncoder().encode("~Version information, not a DLIS file at all").buffer as ArrayBuffer)).toThrow(/not a DLIS/);
  });
});
describe("Excel", () => {
  it("finds the table under a title, joins the unit row and keeps gaps", async () => {
    const s = await readWorkbook(await load("synthetic.xlsx").arrayBuffer());
    expect(s.map((x) => x.name)).toEqual(["Notes", "Core", "Tops", "Logs"]);
    expect(sheetText(s[1]).split("\n")[0]).toBe("Depth (m)\tPorosity (%)\tPermeability (mD)\tSample");
    const [c] = await readTables(load("synthetic.xlsx"), readCore, (x) => x.length);
    expect(c.name).toBe("Core");
    expect(c.value[0]).toMatchObject({ phi: 0.18, k: 10 });
    expect(c.value[0].depth).toBeCloseTo(2500 * 3.28084, 6);
    expect(c.value[4].k).toBeNaN();
  });
  it("offers each sheet a reader accepts", async () => {
    const t = await readTables(load("synthetic.xlsx"), (x) => readTops(x, 9000), (x) => x.length);
    expect(t.find((x) => x.name === "Tops")!.value.map((z) => [z.name, z.top, z.base])).toEqual([["Upper sandstone", 8210, 8230], ["Lower sandstone", 8240, 8260]]);
    const l = await readLogs(load("synthetic.xlsx"));
    const g = l.find((x) => x.name === "Logs")!.value.curves;
    expect(g.map((c) => c.mnemonic)).toEqual(["DEPT", "GR", "RHOB"]);
    expect(g[2].data[29]).toBeCloseTo(2.29, 10);
  });
});
