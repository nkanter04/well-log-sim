import { expect, it } from "vitest";
import { simulateAll } from "./live";
import { DEFAULT_TOOLS, defaultModel } from "../model/types";

// Guards the live tier's speed budget: a realistic view must re-simulate well
// inside one 60 fps frame budget × a few (worker-side, off the UI thread).
it("live tier re-simulates 2000 samples quickly", () => {
  const m = defaultModel();
  const depths = new Float64Array(2001).map((_, i) => 970 + i * 0.0875);
  simulateAll(m, DEFAULT_TOOLS, depths); // warm caches + filter design
  const t0 = performance.now();
  const N = 20;
  for (let r = 0; r < N; r++) {
    m.boundaries[1] = 1040 + r * 0.25; // drag-like edit
    simulateAll(m, DEFAULT_TOOLS, depths);
  }
  const ms = (performance.now() - t0) / N;
  console.log(`live tier: ${ms.toFixed(2)} ms per update`);
  // Shared CI runners are slower and noisier than a laptop.
  expect(ms).toBeLessThan(process.env.CI ? 150 : 30);
}, 60000);
