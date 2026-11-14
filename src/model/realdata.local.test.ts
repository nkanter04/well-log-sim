import { readFileSync, existsSync } from "node:fs";
import { it } from "vitest";
import { parseLas } from "../las/las";
import { buildModelFromLogs } from "./autoModel";
import { simulateAll } from "../physics/live";
import { DEFAULT_TOOLS } from "./types";

const PATH = process.env.HA2_LAS ?? "";

it.skipIf(!PATH || !existsSync(PATH))("auto-model on HA_2", () => {
  const las = parseLas(readFileSync(PATH, "utf8"));
  const c = (m: string) => las.curves.find((x) => x.mnemonic === m)!.data;
  const d = las.curves[0].data;
  for (const [h, k] of [[2, 0.08], [3, 0.1], [5, 0.15]]) {
    const t0 = performance.now();
    const model = buildModelFromLogs(d, c("RIPD"), c("RSFL"), { rm: 0.5, diameter: 8.5 }, { minThickness: h, minContrast: k });
    const tb = performance.now() - t0;
    const depths = new Float64Array(2001).map((_, i) => 3984 + i * ((6377.5 - 3984) / 2000));
    simulateAll(model, DEFAULT_TOOLS, depths);
    const t1 = performance.now();
    simulateAll(model, DEFAULT_TOOLS, depths);
    const zoom = new Float64Array(2001).map((_, i) => 5000 + i * 0.075);
    const t2 = performance.now();
    simulateAll(model, DEFAULT_TOOLS, zoom);
    console.log(`h=${h} k=${k}: ${model.beds.length} beds, build ${tb.toFixed(0)} ms, full-well sim ${(t2 - t1).toFixed(0)} ms, 150-ft sim ${(performance.now() - t2).toFixed(0)} ms`);
  }
}, 120000);
