import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../config";
import { buildFixture, FIXTURE_NAMES, stateDigest } from "../game/fixtures";

/**
 * Regenerate the recorded event logs in `fixtures/events/`.
 *
 *   npm run fixtures
 *
 * Practice and scripted models only; no real provider is called and nothing
 * is written to a real world. The same script always writes the same files,
 * so a diff after running this shows what a code change did to the events.
 */
async function main(): Promise<void> {
  const dir = path.join(REPO_ROOT, "fixtures", "events");
  mkdirSync(dir, { recursive: true });
  const index: Array<Record<string, unknown>> = [];
  for (const name of FIXTURE_NAMES) {
    const fixture = await buildFixture(name);
    const file = `${name}.jsonl`;
    writeFileSync(
      path.join(dir, file),
      `${fixture.events.map((e) => JSON.stringify(e)).join("\n")}\n`,
      "utf8",
    );
    const first = fixture.events[0];
    const last = fixture.events[fixture.events.length - 1];
    index.push({
      name,
      file,
      about: fixture.about,
      events: fixture.events.length,
      rounds: fixture.state.roundOrder.length,
      towers: fixture.state.towerOrder,
      // Town time the log covers, from the first event to the last.
      minutes: first && last ? Math.round((last.ts - first.ts) / 60_000) : 0,
      // The state the script ended in. Replaying the file must give this fingerprint.
      stateDigest: stateDigest(fixture.state),
    });
    process.stdout.write(
      `${file}: ${fixture.events.length} events, ${fixture.state.roundOrder.length} rounds\n`,
    );
  }
  writeFileSync(path.join(dir, "index.json"), `${JSON.stringify(index, null, 2)}\n`, "utf8");
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
