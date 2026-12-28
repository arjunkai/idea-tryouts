import path from "node:path";
import { backupDirIn, eventsIn, listCopies, restoreWorld } from "../backup";
import { loadDotEnv, readEnv } from "../config";
import { refuseIfOpen } from "../running";
import { troubleKind } from "../trouble";

/**
 * `npm run world:restore`: the copies there are of the world. With a copy's name after `--`, put
 * that one back; the world it replaces is kept beside it. Stop the app first.
 *
 *   npm run world:restore
 *   npm run world:restore -- 2026-12-22-1605
 */
/** One damaged copy must not hide the others: the list ended at it. */
function held(file: string): string {
  try {
    return `${eventsIn(file, true).toLocaleString("en-US")} events`;
  } catch {
    return "damaged, so it can't be put back";
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const env = readEnv();
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  const dir = backupDirIn(env.dataDir);
  const copies = listCopies(dir);
  const wanted = process.argv[2];
  if (copies.length === 0) {
    out(`No copy of the world in ${dir} yet. The app makes one a day while it runs.`);
    return;
  }
  if (!wanted) {
    out(`Copies of the world in ${dir}, newest first:`);
    for (const c of copies) out(`  ${c.stamp}   ${(c.bytes / 1e6).toFixed(1)} MB, ${held(c.file)}`);
    out("To put one back, stop Idea Tryouts, then: npm run world:restore -- <name>");
    return;
  }
  const copy = copies.find((c) => c.stamp === wanted);
  if (!copy) {
    out(`There is no copy called ${wanted}. Run npm run world:restore to see them.`);
    process.exitCode = 1;
    return;
  }
  // A running app keeps the world in memory and would go on writing over what is put back.
  await refuseIfOpen(env.dataDir);
  const running = await fetch(`http://127.0.0.1:${env.port}/api/config`).then(
    () => true,
    () => false,
  );
  if (running) {
    out(`Idea Tryouts is running on port ${env.port}. Stop it, then try again. Nothing was changed.`);
    process.exitCode = 1;
    return;
  }
  const done = await restoreWorld({ dataDir: env.dataDir, copy, now: Date.now() });
  out(`The world of ${copy.stamp} is back, with ${done.events.toLocaleString("en-US")} events.`);
  if (done.keptAs) out(`The one it replaced is kept as ${path.basename(done.keptAs)}.`);
}

main().catch((err: unknown) => {
  const kind = troubleKind(err);
  const why =
    kind === "damaged"
      ? "That copy is damaged. Pick another: npm run world:restore lists them."
      : kind === "full"
        ? "The disk is full. Free some space, then try again."
        : err instanceof Error
          ? err.message
          : String(err);
  process.stderr.write(`Nothing was restored. ${why}\n`);
  process.exitCode = 1;
});
