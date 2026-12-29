import { describe, expect, it } from "vitest";
import { couplings, j0, j1x, propagation, rhRvUniform, skinCorrected, uniformAxial, type Layers } from "./em1d";
import { simulateInduction } from "./live";
import ref from "./em1d.reference.json";

const uni = (sh: number, sv = sh): Layers => ({ z: [], sh: [sh], sv: [sv] });
const IN = 0.0254;

describe("exact 1D EM", () => {
  it("Bessel functions", () => {
    expect(j0(1)).toBeCloseTo(0.7651976866, 6);
    expect(j0(10)).toBeCloseTo(-0.2459357645, 6);
    expect(j1x(1)).toBeCloseTo(0.4400505857, 6);
    expect(j1x(10) * 10).toBeCloseTo(0.0434727462, 6);
  });
  it("uniform medium matches the closed form at any dip and frequency", () => {
    for (const [s, f, L] of [[1, 2e4, 1], [0.2, 2e6, 0.7], [2, 4e5, 1]] as const) {
      const a = uniformAxial(s, L, f);
      for (const dip of [0, 30, 60, 80]) {
        const h = couplings(uni(s), [0], L, f, (dip * Math.PI) / 180)[0].axial;
        expect(Math.hypot(h.re - a.re, h.im - a.im)).toBeLessThan(1e-3);
      }
    }
  });
  it("fake boundaries inside a uniform medium change nothing, crossing or not", () => {
    const L: Layers = { z: [-0.6, -0.1, 0.3, 2], sh: [0.5, 0.5, 0.5, 0.5, 0.5], sv: [0.1, 0.1, 0.1, 0.1, 0.1] };
    for (const dip of [0, 0.6, 1.2]) for (const z of [-1, -0.2, 0.1, 1.8]) {
      const a = couplings(L, [z], 1, 2e6, dip, true)[0];
      const b = couplings(uni(0.5, 0.1), [z], 1, 2e6, dip, true)[0];
      expect(Math.hypot(a.axial.re - b.axial.re, a.axial.im - b.axial.im)).toBeLessThan(1e-6);
      expect(Math.hypot(a.cross.re - b.cross.re, a.cross.im - b.cross.im)).toBeLessThan(1e-6);
    }
  });
  it("TI medium: axial reading at dip θ follows Moran-Gianzero", () => {
    // Low-frequency apparent conductivity σh·√(cos²θ + sin²θ·σv/σh).
    const sh = 0.5, sv = 0.1, f = 1000, L = 1;
    for (const deg of [0, 45, 75]) {
      const t = (deg * Math.PI) / 180;
      const h = couplings(uni(sh, sv), [0], L, f, t)[0].axial;
      expect(skinCorrected(h, L, f) / (sh * Math.sqrt(Math.cos(t) ** 2 + (Math.sin(t) ** 2 * sv) / sh))).toBeCloseTo(1, 1);
    }
  });
  it("reciprocity: swapping transmitter and receiver leaves the reading unchanged", () => {
    const L: Layers = { z: [0, 0.8], sh: [1, 0.05, 0.4], sv: [0.3, 0.02, 0.4] };
    for (const z of [-0.3, 0.2, 0.9]) {
      const a = couplings(L, [z], 1, 2e6, 0.7)[0].axial;
      const b = couplings(L, [z], -1, 2e6, 0.7)[0].axial;
      expect(Math.hypot(a.re - b.re, a.im - b.im)).toBeLessThan(1e-6);
    }
  });
  it("agrees with the independent geometric-factor simulator at low frequency", () => {
    const Lm: Layers = { z: [0, 10 * 0.3048], sh: [0.5, 0.05, 1], sv: [0.5, 0.05, 1] };
    const model = {
      beds: [2, 20, 1].map((r, i) => ({ id: String(i), rt: r, rxo: r, ri: 0 })),
      boundaries: [0, 10], borehole: { rm: 1e6, diameter: 0.01 },
    };
    const d = Float64Array.from([-3, 1, 5, 9, 13]);
    const doll = simulateInduction(model, 40, d);
    const h = couplings(Lm, d.map((x) => x * 0.3048), 40 * IN, 2);
    h.forEach((x, i) => expect(skinCorrected(x.axial, 40 * IN, 2) / doll[i]).toBeCloseTo(1, 1.5));
  });
  it("propagation resistivity reads a uniform formation", () => {
    for (const r of [0.5, 10, 50]) {
      const p = propagation(uni(1 / r), [0], 28 * IN, 6 * IN, 2e6, 0.5)[0];
      expect(p.rps / r).toBeCloseTo(1, 1);
      expect(p.rad / r).toBeCloseTo(1, 1);
    }
  });
  it("Rv comes back from the coplanar coils", () => {
    const h = couplings(uni(0.5, 0.1), [0], 1, 2e4, 0, true)[0];
    expect(rhRvUniform(skinCorrected(h.axial, 1, 2e4), h.cross, 1, 2e4)).toBeCloseTo(10, 0);
  });
  it("matches an independent open-source solver in dipping anisotropic layers", () => {
    // Values from empymod: five layers, 20 kHz to 2 MHz, up to 75 degrees.
    for (const c of ref.cases) couplings(ref.layers, c.z, c.spacing, c.freq, (c.dip * Math.PI) / 180, true).forEach((h, i) => {
      // The imaginary part carries the formation signal.
      for (const [a, b] of [[h.axial, c.axial[i]], [h.cross, c.cross[i]]] as const) {
        expect(Math.abs(a.re - b[0])).toBeLessThan(5e-4);
        expect(Math.abs(a.im - b[1])).toBeLessThan(2e-4);
      }
    });
  });
});
