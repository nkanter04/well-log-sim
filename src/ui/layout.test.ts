// Window order, the interval of operation, templates and the numbers in Quick Info.
import { beforeEach, describe, expect, it } from "vitest";
import { useStore, type CurveDisplay } from "../model/store";
import { inInterval, limitsOf } from "../model/additions";
import { openExample } from "../model/interp";
import { depthTicks } from "./LogTrack";
import { statsOf } from "./Side";
import { layoutFrom, type Template } from "./templates";
import { MENUS, TOOLBAR } from "./commands";

const S = () => useStore.getState();
const show = (track: string | null, color = "#123456") => ({ track, color, min: 0, max: 1, log: false }) as unknown as CurveDisplay;

describe("task windows", () => {
  beforeEach(() => S().patch({ windows: [] }));
  it("opens each once and raises it when asked again", () => {
    S().setModule("data"); S().setModule("plots"); S().setModule("data");
    expect(S().windows).toEqual(["plots", "data"]);
  });
  it("goes back to the one behind on closing", () => {
    S().setModule("data"); S().setModule("plots"); S().closeWindow("plots");
    expect(S().windows).toEqual(["data"]);
    expect(S().module).toBe("data");
  });
});

describe("interval of operation", () => {
  it("limits what it is chosen for, and nothing when unset", () => {
    openExample();
    S().patch({ ioo: [8700, 8750] });
    expect(limitsOf(S(), "ioo")).toEqual({ top: 8700, base: 8750 });
    const f = inInterval(S(), "ioo");
    expect([8699.9, 8700, 8749.9, 8750].map(f)).toEqual([false, true, true, false]);
    S().patch({ ioo: null });
    expect(inInterval(S(), "ioo")(1)).toBe(true);
  });
  it("can be undone and belongs to its own well", () => {
    openExample();
    S().checkpoint();
    S().patch({ ioo: [8700, 8750] });
    S().undo();
    expect(S().ioo).toBeNull();
  });
});

describe("templates", () => {
  const t: Template = { name: "t", tracks: [], display: { "f:GR": show("gr", "#00aa00") }, roles: { gr: show("gr", "#00aa00") } };
  it("match by name, then by what the curve is used for, and hide the rest", () => {
    const out = layoutFrom(t, { "f:GR": show("x"), "f:CALI": show("x") }, {});
    expect(out["f:GR"].track).toBe("gr");
    expect(out["f:CALI"].track).toBeNull();
    expect(layoutFrom(t, { "f:SGR": show("x") }, { gr: "SGR" })["f:SGR"]).toMatchObject({ track: "gr", color: "#00aa00" });
  });
});

describe("numbers on screen", () => {
  it("statistics skip blanks and keep to the interval", () => {
    const d = [1, 2, 3, 4, 5, 6], v = [10, NaN, 30, 40, 50, 1000];
    expect(statsOf(d, v, [1, 5])).toMatchObject({ n: 4, min: 10, max: 50, mean: 32.5, p50: 35 });
    expect(statsOf(d, v, [7, 8])).toBeNull();
  });
  it("depth marks are round in the unit shown", () => {
    const m = depthTicks({ top: 1000, bottom: 1400 }, true).filter((x) => x.major);
    expect(m.length).toBeGreaterThan(3);
    for (const x of m) expect(Math.abs((x.d * 0.3048) / 10 - Math.round((x.d * 0.3048) / 10))).toBeLessThan(1e-6);
  });
});

it("every command in the menus has its own name, and every tool button an icon", () => {
  for (const [, items] of MENUS) { const n = items().flatMap((c) => (c === "-" ? [] : [c.name])); expect(new Set(n).size).toBe(n.length); }
  for (const c of TOOLBAR) if (c !== "-") expect(c.icon).toBeTruthy();
});
