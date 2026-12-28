import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { WorldState } from "@agent-city/shared";
import { createApp } from "../app";
import {
  type CritiquePair,
  type CritiqueSummary,
  critiquePairs,
  judgeMaySee,
  summariseCritique,
} from "../check/critique-ab";
import { AB_BRIEFS, type AbJudge, type AbVerdict, judgePair } from "../check/ideas-ab";
import { loadDotEnv, readEnv } from "../config";
import { CloudProvider } from "../providers/cloud";
import { RoundRunner } from "../round/run";

/**
 * The critique A/B (decision 56; research 69, step 3; decision 310).
 *
 *   npm run eval:critique -- --world night-1 --rounds 40 --until 07:30   local rounds, then judge
 *   npm run eval:critique -- --world night-1 --owner                     judge again, with the owner's rounds too
 *
 * Rounds are played in a world of their own (`data/critique-ab/<world>.sqlite`), never the owner's,
 * on local towers only and without the evidence stages. Each real idea whose revision stayed in play
 * is a pair: the draft against the revision. Judges of neither the writer's family pick blind in both
 * orders. The same world name carries on: rounds already played count, and judged pairs come from the
 * cache. A round that fails is tried again after a wait; the run stops starting rounds at --until.
 */

const HELP = `The critique A/B: is a revised idea better than its draft?

  npm run eval:critique -- [options]

  --world <name>    The world the rounds are played in. The same name carries on. Default: first
  --rounds <n>      Real rounds the world should hold before judging. Default: 0 (judge only)
  --towers <a,b>    Towers that play the rounds. Default: ollama
  --until <HH:MM>   Start no round after this time of day (local). Judging still runs
  --owner           Also judge the owner's rounds, read from the app (--owner-url)
  --owner-url <u>   Default: http://127.0.0.1:8790
  --no-local        Leave out the local judge
  --no-held-out     Leave out the cloud back-room judges
  --judges <ids>    Only these judges, comma-separated, such as held-groq
  --whole-only      Cloud judges judge only the whole idea in both orders: two calls a pair, not five
  --help            Show this help
`;

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const signed = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      world: { type: "string", default: "first" },
      rounds: { type: "string", default: "0" },
      towers: { type: "string", default: "ollama" },
      until: { type: "string" },
      owner: { type: "boolean", default: false },
      "owner-url": { type: "string", default: "http://127.0.0.1:8790" },
      "no-local": { type: "boolean", default: false },
      "no-held-out": { type: "boolean", default: false },
      "whole-only": { type: "boolean", default: false },
      judges: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const out = (line = ""): void => {
    process.stdout.write(`${new Date().toTimeString().slice(0, 5)} ${line}\n`);
  };
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const wanted = Number(values.rounds);
  if (!Number.isInteger(wanted) || wanted < 0) {
    out("--rounds takes a whole number of 0 or more.");
    process.exitCode = 1;
    return;
  }
  let stopAt: number | null = null;
  if (values.until) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(values.until);
    if (!m) {
      out("--until takes a time of day such as 07:30.");
      process.exitCode = 1;
      return;
    }
    const at = new Date();
    at.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
    stopAt = at.getTime();
  }
  loadDotEnv();
  const dataDir = readEnv().dataDir;
  const dir = path.join(dataDir, "critique-ab");
  const reports = path.join(dataDir, "reports");
  mkdirSync(dir, { recursive: true });
  mkdirSync(reports, { recursive: true });
  const world = values.world as string;
  const dbFile = path.join(dir, `${world}.sqlite`);
  const towers = (values.towers as string).split(",").map((t) => t.trim());

  // 1. Rounds, local towers only: no cloud key reaches this app.
  if (wanted > 0) {
    const app = createApp({ newTown: {}, dbFile, env: { worldSeed: `critique-ab-${world}` }, cloudKeys: {} });
    try {
      await app.game.settle();
      const runner = new RoundRunner(app);
      const played = (): number =>
        app.store.state.roundOrder.filter((id) => {
          const r = app.store.state.rounds[id];
          return r?.status === "finished" && r.roster.some((x) => !x.mock);
        }).length;
      let failures = 0;
      while (played() < wanted) {
        if (stopAt !== null && Date.now() >= stopAt) {
          out(`It is past ${values.until}: no more rounds (${played()} of ${wanted}).`);
          break;
        }
        const brief = AB_BRIEFS[played() % AB_BRIEFS.length] as string;
        const started = Date.now();
        let ok = false;
        try {
          const outcome = await runner.run({ brief, towers, evidence: false });
          ok = outcome.ok;
          if (outcome.ok)
            out(
              `Round ${played()} of ${wanted} (${brief}): ${Math.round((Date.now() - started) / 60000)} min.`,
            );
          else
            out(
              `A round didn't run: ${outcome.reason} ${outcome.skipped.map((s) => `${s.towerId}: ${s.reason}`).join("; ")}`,
            );
        } catch (error) {
          out(`A round failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (ok) {
          failures = 0;
          continue;
        }
        failures++;
        if (failures >= 30) {
          out("Thirty tries in a row failed: stopping the rounds.");
          break;
        }
        // Ollama restarting, a model loading, the card busy: wait longer each time, up to ten minutes.
        const wait = Math.min(10, 2 * failures);
        out(`Trying again in ${wait} minutes.`);
        await new Promise((resolve) => setTimeout(resolve, wait * 60_000));
      }
    } finally {
      await app.close();
    }
  }

  // 2. Judging, in the same world file (its cache), with the cloud keys unless left out.
  const app = createApp({
    newTown: {},
    dbFile,
    env: { worldSeed: `critique-ab-${world}` },
    cloudKeys: values["no-held-out"] ? {} : process.env,
  });
  try {
    await app.game.settle();
    const sources: Array<{ source: string; pairs: CritiquePair[]; reverted: number; unrevised: number }> = [];
    const own = critiquePairs(app.store.state);
    sources.push({ source: world, ...own });
    if (values.owner) {
      try {
        const res = await fetch(`${values["owner-url"]}/api/state`);
        const body = (await res.json()) as { state: WorldState };
        sources.push({ source: "owner", ...critiquePairs(body.state) });
      } catch (error) {
        out(
          `The owner's app didn't answer at ${values["owner-url"]}: ${error instanceof Error ? error.message : String(error)}. Judging this world only.`,
        );
      }
    }
    const judges: AbJudge[] = [];
    if (!values["no-held-out"])
      for (const j of app.config.heldoutJudges.filter((x) => x.league === "real")) {
        const provider = app.providers.get(j.providerId);
        if (provider instanceof CloudProvider && provider.configured) judges.push({ ...j, kind: "held-out" });
      }
    if (!values["no-local"]) {
      const gemma = app.config.headToHeadJudges.find((x) => x.id === "h2h-gemma");
      if (gemma) judges.push({ ...gemma, kind: "local" });
    }
    if (values.judges) {
      const only = (values.judges as string).split(",").map((x) => x.trim());
      for (let i = judges.length - 1; i >= 0; i--)
        if (!only.includes((judges[i] as AbJudge).id)) judges.splice(i, 1);
    }
    out(
      `Pairs: ${sources.map((s) => `${s.source} ${s.pairs.length} (${s.reverted} put back, ${s.unrevised} unrevised)`).join(", ")}. Judges: ${judges.map((j) => j.id).join(", ") || "none"}.`,
    );
    const signal = new AbortController().signal;
    const results: Array<{
      source: string;
      judge: AbJudge;
      summary: CritiqueSummary;
      verdicts: AbVerdict[];
    }> = [];
    for (const { source, pairs } of sources) {
      for (const judge of judges) {
        const verdicts: AbVerdict[] = [];
        let failedInARow = 0;
        for (const pair of pairs) {
          if (!judgeMaySee(pair, judge)) continue;
          const v = await judgePair(app, judge, pair, `critique|${world}|${source}`, signal, {
            // The local judge always judges in full: its calls cost nothing but time.
            wholeOnly: Boolean(values["whole-only"]) && judge.kind === "held-out",
          });
          verdicts.push(v);
          // A judge whose day ran out fails fast; after ten in a row, the rest are left for another run.
          failedInARow = v.wholeWins === null && v.grades === null ? failedInARow + 1 : 0;
          if (failedInARow >= 10) {
            out(
              `  ${judge.id} failed ten pairs in a row on ${source}: leaving its other pairs for another run.`,
            );
            break;
          }
          if (verdicts.length % 10 === 0) out(`  ${judge.id}, ${source}: ${verdicts.length} pairs judged.`);
        }
        results.push({
          source,
          judge,
          verdicts,
          summary: summariseCritique(pairs, verdicts, judge.id, `critique|${world}|${source}`),
        });
      }
    }
    const md = render(world, sources, results);
    writeFileSync(
      path.join(reports, `critique-${world}.json`),
      `${JSON.stringify({ world, sources, results }, null, 2)}\n`,
    );
    writeFileSync(path.join(reports, `critique-${world}.md`), md);
    process.stdout.write(`\n${md}\nReport: ${path.join(reports, `critique-${world}.md`)}\n`);
  } finally {
    await app.close();
  }
}

function render(
  world: string,
  sources: Array<{ source: string; pairs: CritiquePair[]; reverted: number; unrevised: number }>,
  results: Array<{ source: string; judge: AbJudge; summary: CritiqueSummary }>,
): string {
  const share = (i: CritiqueSummary["revisedWins"]) =>
    i ? `${pct(i.mean)} (${pct(i.low)} to ${pct(i.high)}, ${i.n})` : "too few";
  const diff = (i: CritiqueSummary["gradeDiff"]) =>
    i ? `${signed(i.mean)} (${signed(i.low)} to ${signed(i.high)})` : "too few";
  const models = [...new Set(sources.flatMap((s) => s.pairs.map((p) => `${p.model} (${p.family})`)))];
  return [
    `# The critique A/B (world ${world})`,
    "",
    `Each pair is one idea as drafted and as revised after a critic's notes, from real rounds. Writers: ${models.join(", ") || "none"}. ${sources.map((s) => `${s.source}: ${s.pairs.length} pairs, ${s.reverted} revisions put back by the round, ${s.unrevised} ideas not revised`).join("; ")}. Intervals are 90%, by bootstrap over pairs.`,
    "",
    "| Source | Judge | Pairs | Revision picked, whole | Revision picked, core only | Same pick both orders | Grade, revision minus draft | Words, revision minus draft |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map(
      ({ source, judge, summary: s }) =>
        `| ${source} | ${judge.id} (${judge.family}) | ${s.pairs} | ${share(s.revisedWins)} | ${share(s.revisedWinsCore)} | ${s.consistent === null ? "n/a" : pct(s.consistent)} | ${diff(s.gradeDiff)} | ${s.lengthDiff ? `${signed(s.lengthDiff.mean)} (${signed(s.lengthDiff.low)} to ${signed(s.lengthDiff.high)})` : "too few"} |`,
    ),
    "",
    "Reading it: 50% picked is no difference. Core only cuts both the draft and the revision to their core, without the problem-first parts (the occasion, today's fix, the pass and stop lines), so a win there comes from the idea itself. A longer revision can win for its length alone (judges favour longer answers); read the words column beside it. A 2B local judge is weak evidence; a cloud judge of another family is better, people's picks better still.",
    "",
  ].join("\n");
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
