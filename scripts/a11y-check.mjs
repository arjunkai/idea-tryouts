// The accessibility rules a machine can check (axe-core, WCAG 2.2 A and AA), on every page in both looks.
//
//   node scripts/a11y-check.mjs [address] [look]      default http://127.0.0.1:5173 in light and dark
//
// Start the app first (npm run dev:mock). It finds missing names, labels, roles and faint text; it can't
// say whether a page makes sense, so a clean run is a start. Exit code 1 when a rule is broken.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (process.argv[2] ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const PAGES =
  "round round/seasons briefs agents agents/graded board myideas myideas/compare lab lab/tests how usage usage/calls settings settings/about settings/ai settings/rounds settings/judges settings/privacy settings/phone settings/updates".split(
    " ",
  );
// One of each thing that has a page of its own: a person, a round, an idea still to rate and one that is rated.
const { state } = await (await fetch(`${at}/api/state`)).json();
const ideas = Object.values(state.ideas).filter((i) => i.mergedInto === null);
const waits = (i) => state.rounds[i.roundId]?.gradesHidden === true;
for (const [page, thing] of [
  ["agents", Object.values(state.agents).find((a) => a.active)?.id],
  ["round", state.roundOrder.at(-1)],
  ["board", ideas.findLast((i) => i.score && !waits(i))?.id],
  ["board", ideas.findLast(waits)?.id],
  // Yes and No beside the grades, and the report of a round.
  ["round", Object.values(state.rounds).findLast((r) => r.shownEarly)?.id],
  ["round", state.reports.find((r) => r.kind === "weekly")?.reportId.replace(/^/, "report:")],
])
  if (thing) PAGES.push(`${page}/${thing}`);
const steps = [];
const LOOKS = process.argv[3] ? [process.argv[3]] : ["light", "dark"];
for (const look of LOOKS) {
  steps.push({ goto: `${at}/#/round`, settle: 1500 });
  steps.push({ eval: `localStorage.setItem("agent-city.theme", "${look}")` });
  for (const page of PAGES) {
    steps.push(
      { goto: `${at}/?${look}#/${page}`, settle: 200 },
      { eval: "location.reload()" },
      { wait: 1300 },
    );
    // From its top: an address that leads down the page can leave a row half under the bar, and its buttons "too small".
    steps.push({ eval: "scrollTo(0, 0)" }, { wait: 200 });
    steps.push({ axe: `${page}, ${look}` });
  }
}
const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-a11y-"));
const file = path.join(dir, "steps.json");
writeFileSync(file, JSON.stringify(steps));
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "browser-check.mjs");
const run = spawnSync(process.execPath, [script, "1280", "800", file], {
  encoding: "utf8",
  env: { ...process.env },
});
rmSync(dir, { recursive: true, force: true });
const lines = run.stdout.split("\n").filter((l) => l.startsWith("axe:"));
console.log(
  lines.length === 0 && run.status === 0
    ? `No rule broken on ${PAGES.length} pages in ${LOOKS.join(" and ")}.`
    : lines.join("\n"),
);
if (run.stderr) console.error(run.stderr.trim());
process.exitCode = run.status ?? 1;
