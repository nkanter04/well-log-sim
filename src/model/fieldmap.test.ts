import { describe, expect, it } from "vitest";
import { EXAMPLE_FIELD, EXAMPLE_FWL } from "./example";
import { buildLayer, gridFor, place, type Site } from "./fieldmap";
import { applyInterp } from "./interp";
import { headFrom } from "./attach";
import { sample } from "../petro/surface";
import { exampleData, useStore } from "./store";

const h = (mnemonic: string, value: string, unit = "") => ({ mnemonic, value, unit, description: "" });
describe("field model", () => {
  const sites = (): Site[] => {
    const st = useStore.getState();
    EXAMPLE_FIELD.forEach((_, i) => { useStore.getState().newWell(exampleData(i, st.tools)); applyInterp(); });
    return useStore.getState().allWells().filter((w) => w.data.head).map((w) => ({ id: w.id, name: w.data.name, x: w.data.head!.x, y: w.data.head!.y, data: w.data }));
  };
  it("layers honor the wells, and volumes follow the contact", () => {
    const s = sites();
    expect(s).toHaveLength(6);
    const at = s.map((x) => place(x.data, x.data.zones[2].top));
    const spec = gridFor(at, 2000), o = { model: "spherical", range: 8000, trend: true } as const;
    const fwl = EXAMPLE_FWL - EXAMPLE_FIELD[0].kb;
    const l = buildLayer(s, "Lower", spec, o, fwl, 2500)!;
    // Kriging is exact at the wells; linear interpolation in a cell adds a little.
    for (const p of l.points) expect(Math.abs(sample(l.maps.top, p.x, p.y) - p.top)).toBeLessThan(1);
    expect(new Set(l.points.map((p) => Math.round(p.top))).size).toBeGreaterThan(3);
    // Hydrocarbon thickness mapped from its parts agrees with net pay in the wells.
    for (const p of l.points) if (p.hpt > 1) expect(sample(l.maps.hpt, p.x, p.y) / p.hpt).toBeCloseTo(1, 1);
    const higher = buildLayer(s, "Lower", spec, o, fwl - 40, 2500)!;
    expect(higher.volume!.bulk).toBeLessThan(l.volume!.bulk);
    expect(l.volume!.hcpv).toBeGreaterThan(0);
    // The deviated well is mapped where it meets the zone, not at its head.
    expect(Math.hypot(l.points[0].x - EXAMPLE_FIELD[0].x, l.points[0].y - EXAMPLE_FIELD[0].y)).toBeGreaterThan(500);
  });
  it("well heads from file headers", () => {
    expect(headFrom([h("XCOORD", "500000", "M"), h("YCOORD", "4000000", "M"), h("EKB", "25", "M")])).toEqual({ x: 500000 * 3.28084, y: 4000000 * 3.28084, kb: 25 * 3.28084 });
    const u = headFrom([h("LATI", "43 38' 33.24\" N"), h("LONG", "079 23' 13.7\" W"), h("KB", "300", "F")])!;
    expect(u.x / 3.28084).toBeCloseTo(630084, -1.5);
    expect(u.y / 3.28084).toBeCloseTo(4833438, -1.5);
    expect(headFrom([h("COMP", "Nobody 12")])).toBeNull();
  });
});
