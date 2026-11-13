import { describe, expect, it } from "vitest";
import { parseHeaderLine, parseLas, writeLas } from "./las";

const SAMPLE = `~Version Information
 VERS.                  2.0 :   CWLS LOG ASCII STANDARD -VERSION 2.0
 WRAP.                  NO  :   ONE LINE PER DEPTH STEP
~Well Information
 STRT.F              1000.0 : START DEPTH
 STOP.F              1001.0 : STOP DEPTH
 STEP.F                 0.5 : STEP
 NULL.              -999.25 : NULL VALUE
 WELL.      TEST WELL #1    : WELL
~Curve Information
 DEPT.F                     : 1  DEPTH
 RT  .OHMM                  : 2  DEEP RESISTIVITY
 GR  .GAPI                  : 3  GAMMA RAY
~Parameter
 RMF .OHMM            0.05 : MUD FILTRATE
~A  DEPTH  RT  GR
 1000.0   10.0   45.0
 1000.5  -999.25 50.0
 1001.0   12.5   55.5
`;

describe("parseHeaderLine", () => {
  it("splits mnemonic, unit, value and description", () => {
    expect(parseHeaderLine(" STRT.F   1000.0 : START DEPTH")).toEqual({
      mnemonic: "STRT",
      unit: "F",
      value: "1000.0",
      description: "START DEPTH",
    });
  });
  it("keeps colons inside the value (time-like values)", () => {
    const item = parseHeaderLine(" DATE.   12:30:00 : LOG DATE");
    expect(item?.value).toBe("12:30:00");
    expect(item?.description).toBe("LOG DATE");
  });
});

describe("parseLas", () => {
  it("reads curves, nulls and params", () => {
    const las = parseLas(SAMPLE);
    expect(las.curves.map((c) => c.mnemonic)).toEqual(["DEPT", "RT", "GR"]);
    expect(las.curves[1].unit).toBe("OHMM");
    expect(Array.from(las.curves[0].data)).toEqual([1000, 1000.5, 1001]);
    expect(Number.isNaN(las.curves[1].data[1])).toBe(true);
    expect(las.curves[2].data[2]).toBeCloseTo(55.5);
    expect(las.params[0].mnemonic).toBe("RMF");
    expect(las.wrap).toBe(false);
  });

  it("handles wrapped data", () => {
    const wrapped = SAMPLE.replace("WRAP.                  NO ", "WRAP.                  YES").replace(
      /~A[\s\S]*$/,
      "~A\n 1000.0\n 10.0 45.0\n 1000.5\n 11.0 50.0\n",
    );
    const las = parseLas(wrapped);
    expect(las.wrap).toBe(true);
    expect(Array.from(las.curves[1].data)).toEqual([10, 11]);
  });
});

describe("writeLas", () => {
  it("round-trips through parseLas", () => {
    const las = parseLas(SAMPLE);
    const text = writeLas(las.curves, { wellName: "RT" });
    const back = parseLas(text);
    expect(back.curves.length).toBe(3);
    for (let j = 0; j < 3; j++) {
      const a = las.curves[j].data;
      const b = back.curves[j].data;
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) {
        if (Number.isNaN(a[i])) expect(Number.isNaN(b[i])).toBe(true);
        else expect(b[i]).toBeCloseTo(a[i], 4);
      }
    }
  });
});
