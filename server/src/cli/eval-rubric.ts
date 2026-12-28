import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { createApp } from "../app";
import type { AbJudge } from "../check/ideas-ab";
import {
  compareWays,
  GRADING_WAYS,
  type GradingWay,
  measurePeerCopying,
  runRubricAb,
  type StoredPair,
  StoredReport,
  storedJudges,
  storedPairs,
  summariseWay,
  WAY_QUESTIONS,
  type WayComparison,
  type WaySummary,
} from "../check/rubric-ab";
import { fixedClock } from "../clock";
import { loadDotEnv, readEnv } from "../config";
import { CloudProvider } from "../providers/cloud";

/**
 * Before and after for a change to how ideas are graded (decisions 206 and 207).
 *
 *   npm run eval:rubric -- --wiring --from step2-36            practice judge, no evidence
 *   npm run eval:rubric -- --run r1 --from step1-36,step2-36   the local judge (and held-out ones with keys)
 *   npm run eval:rubric -- --run r308 --from diverge-24c --against held-groq --no-held-out
 *                                                              the local judge, read against Groq's verdicts
 *
 * It grades the pairs stored by `npm run eval:ideas` runs once per way of grading, and reports each
 * way's agreement with those runs' head-to-head picks and held-out grades, its halo and its use of
 * the scale. The same run name carries on where it stopped. Stop `npm run dev` first.
 */

const HELP = `Before and after for how ideas are graded.

  npm run eval:rubric -- [options]

  --from <runs>     eval:ideas runs whose stored pairs are graded, comma-separated. Default: step2-36
  --ways <list>     Ways of grading to compare, comma-separated: ${GRADING_WAYS.join(", ")}. Default: all
  --run <name>      A name for this run. The same name carries on where it stopped. Default: first
  --pairs <n>       Grade only the first n pairs of each run
  --against <id>    Whose stored verdicts to agree with, such as held-groq. Default: the judge that answered most
  --no-held-out     Seat no held-out cloud judge as a grader (their day stays for other work)
  --copying         Also seat the local model the agents run on, of the writer's own family: read its copying, not its agreement
  --peers <n>       Only this: the agents' own form, n ideas at once, and how many sample reasons they hand back
  --wiring          The practice judge. A minute, no model, no evidence
  --no-local        Leave out the local judge
  --help            Show this help
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      from: { type: "string", default: "step2-36" },
      ways: { type: "string", default: GRADING_WAYS.join(",") },
      run: { type: "string", default: "first" },
      pairs: { type: "string" },
      wiring: { type: "boolean", default: false },
      "no-local": { type: "boolean", default: false },
      "no-held-out": { type: "boolean", default: false },
      copying: { type: "boolean", default: false },
      peers: { type: "string" },
      against: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const out = (line = ""): void => {
    process.stdout.write(`${line}\n`);
  };
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const ways = (values.ways as string).split(",").map((w) => w.trim());
  const unknown = ways.filter((w) => !(GRADING_WAYS as readonly string[]).includes(w));
  if (unknown.length > 0 || ways.length === 0) {
    out(`--ways takes ${GRADING_WAYS.join(", ")}. Not known: ${unknown.join(", ") || "none given"}.`);
    process.exitCode = 1;
    return;
  }
  const limit = values.pairs === undefined ? Number.POSITIVE_INFINITY : Number(values.pairs);
  if (!(limit >= 1)) {
    out("--pairs takes a whole number of 1 or more.");
    process.exitCode = 1;
    return;
  }
  loadDotEnv();
  const dataDir = readEnv().dataDir;
  const reports = path.join(dataDir, "reports");
  const dir = path.join(dataDir, "ideas-ab");
  mkdirSync(dir, { recursive: true });

  const pairs: StoredPair[] = [];
  const families = new Set<string>();
  const references = new Set<string>();
  for (const source of (values.from as string).split(",").map((s) => s.trim())) {
    const file = path.join(reports, `ideas-ab-${source}.json`);
    if (!existsSync(file)) {
      out(`No report at ${file}. Run npm run eval:ideas -- --run ${source} first.`);
      process.exitCode = 1;
      return;
    }
    const report = StoredReport.parse(JSON.parse(readFileSync(file, "utf8")));
    families.add(report.run.writer.family);
    const against = values.against as string | undefined;
    if (against && !storedJudges(report).some((j) => j.judgeId === against)) {
      out(
        `Run ${source} has no verdicts from ${against}. It has: ${storedJudges(report)
          .map((j) => `${j.judgeId} (${j.answered} answered)`)
          .join(", ")}.`,
      );
      process.exitCode = 1;
      return;
    }
    const taken = storedPairs(report, against).slice(0, limit);
    for (const p of taken) if (p.reference) references.add(p.reference);
    pairs.push(...taken);
  }
  if (families.size !== 1) {
    out("The runs were written by different families; grade them in separate runs.");
    process.exitCode = 1;
    return;
  }
  const writerFamily = [...families][0] as string;
  const runId = values.wiring ? `wiring-${values.run}` : (values.run as string);
  const app = createApp({
    newTown: {},
    dbFile: values.wiring ? ":memory:" : path.join(dir, `rubric-${runId}.sqlite`),
    clock: values.wiring ? fixedClock() : undefined,
    env: { worldSeed: `rubric-ab-${runId}`, realProvidersOff: Boolean(values.wiring) },
    cloudKeys: values.wiring ? {} : process.env,
    // The wiring check must never reach the real Ollama on this machine.
    ollamaBaseUrl: values.wiring ? "http://127.0.0.1:1" : undefined,
  });
  try {
    await app.game.settle();
    const judges: AbJudge[] = [];
    if (values.wiring) {
      for (const j of app.config.judges.filter((x) => x.providerId === "mock"))
        judges.push({ ...j, kind: "local" });
    } else {
      for (const j of values["no-held-out"]
        ? []
        : app.config.heldoutJudges.filter((x) => x.league === "real")) {
        const provider = app.providers.get(j.providerId);
        if (provider instanceof CloudProvider && provider.configured) judges.push({ ...j, kind: "held-out" });
      }
      if (!values["no-local"]) {
        const gemma = app.config.headToHeadJudges.find((x) => x.id === "h2h-gemma");
        if (gemma) judges.push({ ...gemma, kind: "local" });
      }
      if (values.copying) {
        const own = app.config.judges.find((x) => x.providerId === "ollama" && x.family === writerFamily);
        if (own) judges.push({ ...own, kind: "local" });
      }
    }
    if (values.peers !== undefined) {
      const judge = values.wiring
        ? judges[0]
        : app.config.judges
            .filter((x) => x.providerId === "ollama" && x.family === writerFamily)
            .map((x): AbJudge => ({ ...x, kind: "local" }))[0];
      if (!judge) throw new Error("No local judge of the writer's family is in config/judges.json.");
      const batch = Math.max(2, Number(values.peers) || 6);
      const found = await measurePeerCopying(app, {
        runId,
        pairs,
        judge,
        styles: ["samples", "own"],
        batch,
        log: out,
      });
      for (const f of found)
        out(
          `PEERS ${judge.model} ${f.style}: ${f.copied} of ${f.reasons} reasons copied; ${f.aboutIdea} name the idea; spread ${f.spread.toFixed(2)}; A's ${pct(f.shareA)}; ${f.failed} of ${f.batches} batches failed.`,
        );
      return;
    }
    const seated = judges.filter((j) => values.copying || j.family !== writerFamily);
    out(
      `Grading ${pairs.length} stored pairs ${ways.length} ways; judges: ${seated.map((j) => j.id).join(", ") || "none"}.`,
    );
    const started = Date.now();
    const grades = await runRubricAb(app, {
      runId,
      pairs,
      judges: seated,
      ways: ways as GradingWay[],
      writerFamily,
      ownFamily: values.copying,
      log: out,
    });
    const summaries = seated.flatMap((j) =>
      (ways as GradingWay[]).map((w) => summariseWay(grades, pairs, w, j.id, runId)),
    );
    const comparisons = seated.flatMap((j) =>
      WAY_QUESTIONS.filter((q) => ways.includes(q.way) && ways.includes(q.against)).map((q) =>
        compareWays(grades, pairs, q.way, q.against, j.id, runId),
      ),
    );
    const md = render(
      runId,
      values.from as string,
      [...references],
      seated.map((j) => j.id),
      summaries,
      comparisons,
      Math.round((Date.now() - started) / 60000),
    );
    writeFileSync(
      path.join(reports, `rubric-${runId}.json`),
      `${JSON.stringify({ references: [...references], summaries, comparisons, grades }, null, 2)}\n`,
    );
    writeFileSync(path.join(reports, `rubric-${runId}.md`), md);
    out("");
    out(md);
    out(`Report: ${path.join(reports, `rubric-${runId}.md`)}`);
  } finally {
    await app.close();
  }
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const signed = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;

function render(
  runId: string,
  from: string,
  references: string[],
  graders: string[],
  summaries: WaySummary[],
  comparisons: WayComparison[],
  minutes: number,
): string {
  const selfReference = references.some((r) => graders.includes(r) || r.startsWith("h2h-") || r === "local");
  const whole = (x: number): string => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x * 100))}`;
  const pts = (i: WayComparison["headToHead"]) =>
    i ? `${whole(i.mean)} points (${whole(i.low)} to ${whole(i.high)}, ${i.n} pairs)` : "too few";
  const questionOf = (c: WayComparison) =>
    WAY_QUESTIONS.find((q) => q.way === c.way && q.against === c.against)?.question ??
    `${c.way} against ${c.against}`;
  const share = (i: WaySummary["agreeHeadToHead"]) =>
    i ? `${pct(i.mean)} (${pct(i.low)} to ${pct(i.high)}, ${i.n})` : "too few";
  const diff = (i: WaySummary["afterMinusBefore"]) =>
    i ? `${signed(i.mean)} (${signed(i.low)} to ${signed(i.high)})` : "too few";
  const ofAll = (s: WaySummary, what: "copied" | "aboutIdea") =>
    s.counts.reasons === 0
      ? "n/a"
      : `${s.counts[what]} of ${s.counts.reasons} (${pct(s.counts[what] / s.counts.reasons)})`;
  const corr = (c: WaySummary["originalityUsefulness"]) =>
    c ? `${signed(c.r)} (${signed(c.low)} to ${signed(c.high)}, ${c.n} ideas)` : "too few";
  return [
    `# How ideas are graded, before and after (run ${runId})`,
    "",
    `Stored pairs from: ${from}. Agreement is with the verdicts of: ${references.join(", ") || "no judge"}. ${minutes} minutes. Intervals are 90%, by bootstrap over pairs or ideas.`,
    "",
    "| Judge | Way | Pairs | Agrees with the head-to-head | Agrees with held-out H | Originality against usefulness | Mean between lines | Spread | A's | After minus before | Copied reasons | Name the idea |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...summaries.map(
      (s) =>
        `| ${s.judgeId} | ${s.way} | ${s.pairs} | ${share(s.agreeHeadToHead)} | ${share(s.agreeHeldout)} | ${corr(s.originalityUsefulness)} | ${s.meanInterLine === null ? "n/a" : signed(s.meanInterLine)} | ${s.spread.toFixed(2)} | ${pct(s.shareA)} | ${diff(s.afterMinusBefore)} | ${ofAll(s, "copied")} | ${ofAll(s, "aboutIdea")} |`,
    ),
    "",
    ...(comparisons.length > 0
      ? [
          "## One way against another, pair by pair",
          "",
          "The way's agreement minus the other's, on the same pairs and the same judge. Zero inside the interval: no difference shown.",
          "",
          "| Judge | Question | With the head-to-head | With the held-out grades |",
          "|---|---|---|---|",
          ...comparisons.map(
            (c) => `| ${c.judgeId} | ${questionOf(c)} | ${pts(c.headToHead)} | ${pts(c.heldout)} |`,
          ),
          "",
        ]
      : []),
    `Reading it: agreement of 50% is chance; experts agree with each other on such picks about 56% of the time (Si et al. 2024). ${
      selfReference
        ? "The head-to-head and the held-out grades here came from the same local judge, so agreement is partly a judge agreeing with itself."
        : "The head-to-head and the held-out grades here came from another model than the one grading, so agreement is not a judge agreeing with itself; it is still one judge's view, not people's."
    } People rate originality and usefulness at about -0.5 (Diedrich et al. 2015); a value near +1 means one line lifts the others (halo).`,
    "",
  ].join("\n");
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
