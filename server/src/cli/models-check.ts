import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, loadDotEnv, readEnv } from "../config";
import { checkModelIds } from "../providers/models-check";

/**
 * `npm run models:check`: ask each cloud provider with a key in `.env` for its model list, and
 * say which model ids in config/towers.json and config/judges.json it no longer lists. Writes
 * the result, with the date, to data/models-check.json.
 *
 * UNVERIFIED: the list endpoints have only met the test's scripted answers (research 36, item 4).
 * One GET per provider; no model is called and nothing is counted.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const env = readEnv();
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  if (env.realProvidersOff) {
    out("Real providers are switched off (AGENT_CITY_REAL_PROVIDERS=off), so no provider was asked.");
    return;
  }
  const report = await checkModelIds({ config: loadConfig(), keys: process.env, now: () => Date.now() });
  out("Not checked against the real services yet: the first run with keys may need corrections.");
  for (const p of report.providers) {
    out(`${p.name}: ${p.message}`);
    if (p.status !== "checked") continue;
    for (const id of p.ids)
      if (id.listed === false) out(`  not listed: ${id.model} (used by ${id.usedBy.join(", ")})`);
  }
  mkdirSync(env.dataDir, { recursive: true });
  const file = path.join(env.dataDir, "models-check.json");
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  out(`Written to ${path.relative(process.cwd(), file) || file}.`);
}

main().catch((err: unknown) => {
  process.stderr.write(`The check stopped. ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
