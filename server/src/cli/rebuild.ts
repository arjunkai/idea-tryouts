import { reduceEvents } from "@agent-city/shared";
import { createApp } from "../app";
import { readEnv } from "../config";
import { refuseIfOpen } from "../running";

/**
 * Rebuild the SQL read models from the event log.
 *
 *   npm run rebuild
 *
 * The log is the source of truth; everything else can be thrown away and
 * made again. Stop the dev server first: a running server holds the
 * database file on Windows.
 */
async function main(): Promise<void> {
  await refuseIfOpen(readEnv().dataDir);
  const app = createApp();
  const before = JSON.stringify(app.store.dumpProjections());
  const { events } = app.store.rebuildProjections();
  const after = JSON.stringify(app.store.dumpProjections());
  const replayed = reduceEvents(app.store.all());
  const sameState = JSON.stringify(replayed) === JSON.stringify(app.store.state);
  process.stdout.write(`Replayed ${events} events.\n`);
  process.stdout.write(
    before === after
      ? "Read models matched the log already.\n"
      : "Read models were out of date and have been rebuilt.\n",
  );
  process.stdout.write(
    sameState
      ? "World state matches a fresh replay.\n"
      : "World state differs from a fresh replay. That is a bug; please report it.\n",
  );
  await app.close();
  if (!sameState) process.exitCode = 1;
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
