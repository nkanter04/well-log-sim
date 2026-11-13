import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { designWeights, weightKey } from "./arrayInduction";
import precomputed from "./weights.json";

export const DEFAULT_DOIS = [10, 20, 30, 60, 90];

// `npm run gen:weights` sets GEN_WEIGHTS=1 to regenerate weights.json.
it("precomputed focusing weights match a fresh design", () => {
  const fresh: Record<string, number[]> = {};
  for (const doi of DEFAULT_DOIS) fresh[weightKey(doi)] = Array.from(designWeights(doi, undefined, undefined, undefined, false).w);
  if (process.env.GEN_WEIGHTS) {
    const path = fileURLToPath(new URL("./weights.json", import.meta.url));
    writeFileSync(path, JSON.stringify(fresh) + "\n");
    return;
  }
  const pre = precomputed as Record<string, number[]>;
  for (const [k, w] of Object.entries(fresh)) {
    expect(pre[k], `missing ${k} — run npm run gen:weights`).toBeDefined();
    pre[k].forEach((v, i) => expect(v).toBeCloseTo(w[i], 6));
  }
}, 60000);
