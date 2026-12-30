// Opening files chosen in a dialog or dropped on the window.
import { useStore } from "../model/store";
import { LOG_FILES, readLogs } from "../model/files";
import { openProjectText } from "../model/project";
import type { LasFile } from "../las/las";
import { choose, openFile } from "./kit";

/** Lets the browser draw before a long read blocks it. */
const breathe = () => new Promise((r) => setTimeout(r, 30));
/** An open well that the logs of a file seem to belong to. */
const sameWell = (las: LasFile) => {
  const n = las.well.find((h) => /^WELL$/i.test(h.mnemonic))?.value.trim().toLowerCase();
  return n && !/^unknown$/.test(n) ? useStore.getState().allWells().find((w) => w.data.field && w.data.name.trim().toLowerCase() === n) : undefined;
};
export async function openAny(files: File[]) {
  const say = (t: string, k?: "problem") => useStore.getState().setStatus(t, k);
  const bad: string[] = [], good: string[] = [];
  for (const f of files) {
    try {
      say(`Reading ${f.name}…`);
      await breathe();
      if (/\.(wls|json)$/i.test(f.name)) {
        await openProjectText(await f.text());
        good.push(`Opened project ${f.name}`);
        continue;
      }
      const parts = await choose(`${f.name} holds several sets of logs`, await readLogs(f), true);
      const done = new Set<number>();
      for (const x of parts) {
        // Frames recorded in the same run join the same well.
        if (x.well !== undefined && done.has(x.well)) {
          const added = useStore.getState().mergeLas(x.value, f.name);
          good.push(`Added ${added.join(", ")} from ${x.name}`);
          continue;
        }
        if (x.well !== undefined) done.add(x.well);
        const twin = sameWell(x.value);
        if (twin) {
          const [how] = await choose(`${twin.data.name} is already open`, [
            { name: "Add these curves to it", note: "For another run or service in the same well", join: true }, { name: "Open as a separate well", note: "Keeps the two files apart", join: false }]);
          if (!how) continue;
          if (how.join) {
            useStore.getState().switchWell(twin.id);
            const added = useStore.getState().mergeLas(x.value, f.name);
            good.push(added.length ? `Added ${added.join(", ")} to ${twin.data.name}` : `${f.name} had nothing new`);
            continue;
          }
        }
        useStore.getState().loadField(parts.length > 1 || x.name !== f.name ? `${f.name.replace(/\.[^.]+$/, "")} ${x.name}` : f.name, x.value);
        const s = useStore.getState();
        good.push(`Loaded ${x.name}: ${s.field?.curves.length ?? 0} curves${s.status.startsWith("Built") ? `. ${s.status}` : ""}`);
        // The next thing to do is to check the matched curves.
        s.setModule("data");
      }
    } catch (e) {
      bad.push(`Could not read ${f.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (bad.length) say([...bad, ...good].join(". "), "problem");
  else say(good.length > 2 ? `Opened ${good.length} files` : good.join(". ") || "Cancelled");
}
export const pickFiles = async () => openAny(await openFile(`${LOG_FILES},.wls,.json`, true));
