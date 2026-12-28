import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { BUILDABLE_LINES, type Headline, HeadlinePoolSchema } from "@agent-city/shared";
import { createApp } from "../app";
import { type CheckIdea, parseCheckArgs, runSeed, type SeedRun, summarise } from "../check/focus-check";
import {
  fetchHeadlines,
  fetchProblems,
  loadMarks,
  markSheet,
  marksKeyFile,
  marksKeyText,
  marksPage,
  readMarks,
  renderReport,
  WIRING_POOL,
} from "../check/report";
import { fixedClock } from "../clock";
import { loadDotEnv, readEnv } from "../config";

/**
 * The six-cell check: does the idea focus, and would a morning paper, change
 * how alike the town's ideas are?
 *
 *   npm run check:focus -- --wiring              the practice tower: shows the wiring works, and no effect
 *   npm run check:focus -- --fetch               save a snapshot of real titles (three requests, no key)
 *   npm run check:focus -- --fetch-problems      save mined problems: HN comments and GitHub requests (five requests, no key)
 *   npm run check:focus -- --run p1 --pool problems   the six cells with mined problems as the paper
 *   npm run check:focus -- --run first           the six cells on the local tower; the same name resumes
 *   npm run check:focus -- --run first --marks data/focus-check/marks-first.json
 *
 * A real run uses the local models for a long time. Stop `npm run dev` first.
 */

const HELP = `The six-cell check of the idea focus and the morning paper.

  npm run check:focus -- [options]

  --wiring           Use the practice tower and a scripted pool. Minutes, no model
  --fetch            Save real titles to data/focus-check/headlines.json and stop
  --fetch-problems   Save mined problems to data/focus-check/problems.json and stop
  --pool <name>      The paper: headlines or problems. Default: headlines
  --run <name>       A name for the run. The same name carries on where it stopped. Default: first
  --tower <id>       The tower that drafts. Default: ollama
  --seeds <a,b,c>    World seeds. Default: check-1,check-2,check-3
  --rounds <n>       Rounds a seed in each cell, 1 to 50. Default: 4 (four agents: 48 ideas a cell)
  --no-grade         Skip the other-family judge
  --marks <file>     Read the marks saved from the marks page, and report the buildable share
  --help             Show this help
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      wiring: { type: "boolean", default: false },
      fetch: { type: "boolean", default: false },
      "fetch-problems": { type: "boolean", default: false },
      pool: { type: "string", default: "headlines" },
      run: { type: "string", default: "first" },
      tower: { type: "string", default: "ollama" },
      seeds: { type: "string", default: "check-1,check-2,check-3" },
      rounds: { type: "string", default: "4" },
      "no-grade": { type: "boolean", default: false },
      marks: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const out = (line = ""): void => {
    process.stdout.write(`${line}\n`);
  };
  const args = parseCheckArgs({ rounds: values.rounds, seeds: values.seeds, run: values.run });
  if (!args.ok) {
    out(args.message);
    process.exitCode = 1;
    return;
  }
  loadDotEnv();
  const dataDir = readEnv().dataDir;
  const dir = path.join(dataDir, "focus-check");
  const reports = path.join(dataDir, "reports");
  mkdirSync(dir, { recursive: true });
  mkdirSync(reports, { recursive: true });
  if (values.pool !== "headlines" && values.pool !== "problems") {
    out(`The pool is headlines or problems, not "${values.pool}". Pick one, then try again.`);
    process.exitCode = 1;
    return;
  }
  const poolFile = path.join(dir, `${values.pool}.json`);
  const fetchFlag = values.pool === "problems" ? "--fetch-problems" : "--fetch";

  if (values["fetch-problems"]) {
    const problems = await fetchProblems();
    const file = path.join(dir, "problems.json");
    writeFileSync(file, `${JSON.stringify(problems, null, 2)}\n`, "utf8");
    const bySource = new Map<string, number>();
    for (const p of problems) bySource.set(p.source, (bySource.get(p.source) ?? 0) + 1);
    out(`Saved ${problems.length} problems to ${file}`);
    for (const [source, count] of bySource) out(`  ${source}: ${count}`);
    out(`  Said by two people or more: ${problems.filter((p) => p.people >= 2).length}`);
    return;
  }
  const runId = values.wiring ? `wiring-${args.run}` : args.run;

  if (values.fetch) {
    const headlines = await fetchHeadlines();
    writeFileSync(poolFile, `${JSON.stringify(headlines, null, 2)}\n`, "utf8");
    const bySource = new Map<string, number>();
    for (const h of headlines) bySource.set(h.source, (bySource.get(h.source) ?? 0) + 1);
    out(`Saved ${headlines.length} titles to ${poolFile}`);
    for (const [source, count] of bySource) out(`  ${source}: ${count}`);
    return;
  }

  if (values.marks) {
    if (!existsSync(values.marks)) {
      out(
        `There is no file at ${values.marks}. Save the marks from the page, move the file there, then try again.`,
      );
      process.exitCode = 1;
      return;
    }
    const loaded = loadMarks(readFileSync(values.marks, "utf8"), runId, (name) => {
      const file = path.join(dir, name);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    });
    if (!loaded.ok) {
      out(loaded.message);
      process.exitCode = 1;
      return;
    }
    if (loaded.note) out(loaded.note);
    const result = readMarks(loaded.marks, loaded.key, runId);
    out("Share of ideas the user marked true on all eight lines:");
    for (const c of result.cells) {
      out(`  ${c.cell}: ${Math.round(c.allEight * 100)}% of ${c.ideas}`);
      BUILDABLE_LINES.forEach((line, l) => {
        out(`    ${Math.round((c.byLine[l] ?? 0) * 100)}%  ${line.slice(0, 70)}`);
      });
    }
    const d = result.difference;
    out(
      d
        ? `The AI focus against anything: ${d.diff >= 0 ? "+" : ""}${Math.round(d.diff * 100)} points (90% interval ${Math.round(d.low * 100)} to ${Math.round(d.high * 100)}).`
        : "Too few marks to compare the two.",
    );
    writeFileSync(
      path.join(reports, `focus-check-${runId}-marks.json`),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    return;
  }

  const towerId = values.wiring ? "mock" : values.tower;
  const { seeds, rounds } = args;
  let pool: readonly Headline[] = WIRING_POOL;
  if (!values.wiring) {
    if (!existsSync(poolFile)) {
      out(`There are no titles yet. Run "npm run check:focus -- ${fetchFlag}" first, then try again.`);
      process.exitCode = 1;
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(poolFile, "utf8"));
    } catch {
      raw = undefined;
    }
    const parsed = HeadlinePoolSchema.safeParse(raw);
    if (!parsed.success) {
      out(
        `${poolFile} is not a list of titles. Fetch it again with "npm run check:focus -- ${fetchFlag}", then try again.`,
      );
      process.exitCode = 1;
      return;
    }
    pool = parsed.data;
  }

  const started = Date.now();
  const runs: SeedRun[] = [];
  let thresholds = { merge: 0.9, middle: 0.62 };
  for (const seed of seeds) {
    out(`Seed ${seed}: six cells, ${rounds} rounds each, on ${towerId}.`);
    const app = createApp({
      newTown: {},
      // A file for a real run, so a run that stops can carry on from the calls already answered.
      dbFile: values.wiring ? ":memory:" : path.join(dir, `${runId}-${seed}.sqlite`),
      clock: values.wiring ? fixedClock() : undefined,
      env: { worldSeed: seed, realProvidersOff: true },
      cloudKeys: {},
      // The wiring check must never reach the real Ollama on this machine.
      ollamaBaseUrl: values.wiring ? "http://127.0.0.1:1" : undefined,
    });
    try {
      await app.game.settle();
      const run = await runSeed(app, {
        runId,
        towerId,
        seed,
        rounds,
        pool,
        grade: !values["no-grade"],
        log: out,
      });
      runs.push(run);
      thresholds = app.config.embedders[run.embedder] ?? thresholds;
    } finally {
      await app.close();
    }
  }

  const ideas: CheckIdea[] = runs.flatMap((r) => r.ideas);
  if (ideas.length === 0) {
    // Nothing is written: an empty run must not replace the last run's report, ideas or page.
    out("The run drafted no ideas, so nothing was written. Check that the tower answers, then try again.");
    process.exitCode = 1;
    return;
  }
  const report = summarise(runs, { runId, towerId, seeds, rounds, ...thresholds });
  const text = renderReport(report, {
    minutes: Math.round((Date.now() - started) / 60_000),
    date: new Date().toISOString().slice(0, 10),
  });
  writeFileSync(path.join(reports, `focus-check-${runId}.json`), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(path.join(reports, `focus-check-${runId}.md`), text);
  writeFileSync(path.join(dir, `${runId}-ideas.json`), `${JSON.stringify(ideas, null, 2)}\n`);
  const sheet = markSheet(ideas, runId);
  // The key is named by the sheet's hash, so a later run under this name never replaces the key of
  // a page somebody may be marking. The page is replaced; marks saved from the old one still read.
  writeFileSync(path.join(dir, marksKeyFile(runId, sheet.hash)), marksKeyText(sheet, runId));
  writeFileSync(path.join(dir, `${runId}-marks.html`), marksPage(sheet, runId));
  out();
  out(text);
  out(`Report: ${path.join(reports, `focus-check-${runId}.md`)}`);
  out(`Ideas: ${path.join(dir, `${runId}-ideas.json`)}`);
  out(
    `To mark ${sheet.items.length} ideas on the eight lines, open ${path.join(dir, `${runId}-marks.html`)}`,
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
