import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { DIMENSIONS, type IdeaFields, pitchLines, rngFromString, TRAIT_IDS } from "@agent-city/shared";
import { z } from "zod";
import { createApp } from "../app";
import { type AbJudge, type AbRun, pairedInterval, runAb, sideStats } from "../check/ideas-ab";
import { fixedClock } from "../clock";
import { loadConfig, loadDotEnv, readEnv } from "../config";
import { CloudProvider } from "../providers/cloud";

/**
 * Before and after for the idea's form (decision 198).
 *
 *   npm run eval:ideas -- --wiring                 the practice tower and judges: shows the wiring, no evidence
 *   npm run eval:ideas -- --run first              the local tower drafts both sides; judges from other families
 *   npm run eval:ideas -- --run first --picks data/ideas-ab/picks-first.json     the owner's blind picks
 *   npm run eval:ideas -- --run diverge-24c --pairs 24 --after diverge --judge-only  more cloud verdicts on stored pairs
 *
 * Judges: every held-out judge whose cloud key is in .env, and the local Gemma comparer. A local
 * judge is blind and of another family, but a 2B model is weak evidence; say so beside its numbers.
 * The same run name carries on where it stopped. Stop `npm run dev` first.
 */

const HELP = `Before and after for the idea's form.

  npm run eval:ideas -- [options]

  --wiring          Practice tower and judges. A minute, no model, no evidence
  --run <name>      A name for the run. The same name carries on where it stopped. Default: first
  --tower <id>      The tower that drafts both sides. Default: ollama
  --pairs <n>       Pairs of ideas, 3 to 60. Default: 12
  --before <form>   The old side: draft@3, draft@4, steps, order or diverge. Default: draft@4
  --after <form>    The new side. Default: steps (frame, pick, write); diverge is the
                    card, many titles and the shortlist (decision 264); order is
                    steps with the test written as an order (decision 585):
                    --before steps --after order
  --after-model <id>  A writer trial: the after side drafts with this local model, the before side
                    with the tower's own; --before and --after may then be the same form
  --trait <name>    A trait trial (research 78): both sides the same form and writer, the after
                    side with this trait's line ("Customer Whisperer"), the before side without
  --no-local        Leave out the local judge
  --judge-only      Judge a run's stored pairs again with the cloud judges, drafting nothing: the
                    writer's tower answers from the cache only, and the report is kept if any pair
                    failed to come back
  --picks <file>    Read the owner's blind picks saved from the page, and report them
  --help            Show this help
`;

const Picks = z.object({ run: z.string(), picks: z.record(z.string(), z.enum(["A", "B", "same"])) });

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      wiring: { type: "boolean", default: false },
      run: { type: "string", default: "first" },
      tower: { type: "string", default: "ollama" },
      pairs: { type: "string", default: "12" },
      "no-local": { type: "boolean", default: false },
      "judge-only": { type: "boolean", default: false },
      before: { type: "string", default: "draft@4" },
      after: { type: "string", default: "steps" },
      "after-model": { type: "string" },
      trait: { type: "string" },
      picks: { type: "string" },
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
  const forms = ["draft@3", "draft@4", "steps", "order", "diverge"] as const;
  const before = forms.find((f) => f === values.before);
  const after = forms.find((f) => f === values.after);
  const afterModel = values["after-model"];
  const trait = TRAIT_IDS.find((t) => t === values.trait);
  if (values.trait && !trait) {
    out(`--trait takes one of: ${TRAIT_IDS.join(", ")}.`);
    process.exitCode = 1;
    return;
  }
  if (!before || !after || (before === after && !afterModel && !trait)) {
    out(
      "--before and --after each take draft@3, draft@4, steps, order or diverge, and must differ unless --after-model is given.",
    );
    process.exitCode = 1;
    return;
  }
  const pairs = Number(values.pairs);
  if (!Number.isInteger(pairs) || pairs < 3 || pairs > 60) {
    out("--pairs takes a whole number from 3 to 60.");
    process.exitCode = 1;
    return;
  }
  loadDotEnv();
  const dataDir = readEnv().dataDir;
  const dir = path.join(dataDir, "ideas-ab");
  const reports = path.join(dataDir, "reports");
  mkdirSync(dir, { recursive: true });
  mkdirSync(reports, { recursive: true });
  const runId = values.wiring ? `wiring-${values.run}` : (values.run as string);
  const reportFile = path.join(reports, `ideas-ab-${runId}.json`);

  if (values.picks) {
    if (!existsSync(values.picks) || !existsSync(reportFile)) {
      out(`Need both ${values.picks} and ${reportFile}. Save the picks from the page, then try again.`);
      process.exitCode = 1;
      return;
    }
    const picks = Picks.parse(JSON.parse(readFileSync(values.picks, "utf8")));
    const report = JSON.parse(readFileSync(reportFile, "utf8")) as { key: Record<string, "A" | "B"> };
    const scores: number[] = [];
    for (const [pair, pick] of Object.entries(picks.picks)) {
      const afterIs = report.key[pair];
      if (!afterIs) continue;
      scores.push(pick === "same" ? 0.5 : pick === afterIs ? 1 : 0);
    }
    const ci = pairedInterval(scores, rngFromString(`${runId}|picks`));
    out(
      ci
        ? `The owner picked the new form in ${pct(ci.mean)} of ${ci.n} pairs (90% interval ${pct(ci.low)} to ${pct(ci.high)}; 50% is no difference).`
        : "Too few picks to say anything: three or more are needed.",
    );
    return;
  }

  const judgeOnly = Boolean(values["judge-only"]) && !values.wiring;
  // Pairs with both sides in the stored report: a judge-only run must bring every one back.
  const storedBoth = (file: string): number => {
    const stored = JSON.parse(readFileSync(file, "utf8")) as {
      run?: { pairs?: Array<{ before: unknown; after: unknown }> };
    };
    return (stored.run?.pairs ?? []).filter((p) => p.before && p.after).length;
  };
  if (judgeOnly && !existsSync(reportFile)) {
    out(
      `No report at ${reportFile}: --judge-only judges a run that has been drafted. Run it without the flag first.`,
    );
    process.exitCode = 1;
    return;
  }
  if (judgeOnly && pairs < storedBoth(reportFile)) {
    out(
      `The stored run has ${storedBoth(reportFile)} pairs; judging ${pairs} would rewrite its report with fewer. Pass --pairs ${storedBoth(reportFile)}.`,
    );
    process.exitCode = 1;
    return;
  }
  const usingCloud = !values.wiring;
  const app = createApp({
    newTown: {},
    dbFile: values.wiring ? ":memory:" : path.join(dir, `${runId}.sqlite`),
    clock: values.wiring ? fixedClock() : undefined,
    env: { worldSeed: `ideas-ab-${runId}`, realProvidersOff: !usingCloud },
    cloudKeys: usingCloud ? process.env : {},
    // The wiring check must never reach the real Ollama on this machine.
    ollamaBaseUrl: values.wiring ? "http://127.0.0.1:1" : undefined,
    // A judge-only run must not draft new ideas when a stored draft misses the cache; the diverging
    // form's shortlist still embeds live (embeddings are the same each time and never cached).
    // The gate and the cache know a call by its provider, which can differ from the tower's id.
    cacheOnlyProviders: judgeOnly
      ? [loadConfig().towers.find((t) => t.id === values.tower)?.providerId ?? (values.tower as string)]
      : undefined,
  });
  try {
    await app.game.settle();
    const judges: AbJudge[] = [];
    const config = app.config;
    if (values.wiring) {
      for (const j of config.heldoutJudges.filter((x) => x.league === "mock"))
        judges.push({ ...j, towerId: j.towerId, kind: "held-out" });
    } else {
      for (const j of config.heldoutJudges.filter((x) => x.league === "real")) {
        const provider = app.providers.get(j.providerId);
        if (provider instanceof CloudProvider && provider.configured) judges.push({ ...j, kind: "held-out" });
      }
      if (!values["no-local"] && !judgeOnly) {
        const gemma = config.headToHeadJudges.find((x) => x.id === "h2h-gemma");
        if (gemma) judges.push({ ...gemma, kind: "local" });
      }
    }
    const towerId = values.wiring ? "mock" : (values.tower as string);
    out(`Drafting ${pairs} pairs on ${towerId}; judges: ${judges.map((j) => j.id).join(", ") || "none"}.`);
    if (!judges.some((j) => j.kind === "held-out"))
      out("No held-out judge has a key in .env, so none sits. Add a free Gemini or Groq key to have them.");
    const started = Date.now();
    const run = await runAb(app, {
      runId,
      towerId,
      pairs,
      judges,
      before,
      after,
      afterModel,
      trait,
      log: out,
    });
    if (judgeOnly) {
      const came = run.pairs.filter((p) => p.before && p.after).length;
      const had = storedBoth(reportFile);
      if (came < had) {
        out(
          `Only ${came} of the ${had} stored pairs came back from the cache; the report is kept as it was.`,
        );
        process.exitCode = 1;
        return;
      }
    }
    const summary = summarise(run);
    const key = blindKey(run);
    writeFileSync(reportFile, `${JSON.stringify({ ...summary, key, run }, null, 2)}\n`);
    const md = renderSummary(summary, Math.round((Date.now() - started) / 60000));
    writeFileSync(path.join(reports, `ideas-ab-${runId}.md`), md);
    writeFileSync(path.join(dir, `pairs-${runId}.html`), pairsPage(run, key));
    out("");
    out(md);
    out(`Report: ${path.join(reports, `ideas-ab-${runId}.md`)}`);
    out(`Blind pairs for the owner: ${path.join(dir, `pairs-${runId}.html`)}`);
  } finally {
    await app.close();
  }
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const meanOf = (xs: readonly number[]): number | null =>
  xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const signed = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;

type Interval = ReturnType<typeof pairedInterval>;

interface Summary {
  runId: string;
  forms: AbRun["forms"];
  writer: AbRun["writer"];
  afterWriter?: AbRun["afterWriter"];
  pairs: number;
  failed: AbRun["failed"];
  before: ReturnType<typeof sideStats>;
  after: ReturnType<typeof sideStats>;
  /** Variety within a brief, after minus before, over briefs; and each side's mean. */
  variety: { diff: Interval; before: number | null; after: number | null; briefs: number };
  judges: Array<{
    id: string;
    kind: AbJudge["kind"];
    family: string;
    whole: Interval;
    core: Interval;
    consistent: number | null;
    gradeDiff: Interval;
    byDim: Record<string, Interval>;
  }>;
}

function summarise(run: AbRun): Summary {
  const both = run.pairs.filter((p) => p.before && p.after);
  return {
    runId: run.runId,
    forms: run.forms,
    writer: run.writer,
    afterWriter: run.afterWriter,
    pairs: run.pairs.length,
    failed: run.failed,
    before: sideStats(both.map((p) => p.before as IdeaFields)),
    after: sideStats(both.map((p) => p.after as IdeaFields)),
    variety: {
      diff: pairedInterval(
        (run.variety ?? []).map((v) => v.after - v.before),
        rngFromString(`${run.runId}|variety`),
      ),
      before: meanOf((run.variety ?? []).map((v) => v.before)),
      after: meanOf((run.variety ?? []).map((v) => v.after)),
      briefs: (run.variety ?? []).length,
    },
    judges: run.judges.map((judge) => {
      const mine = run.verdicts.filter((v) => v.judgeId === judge.id);
      const rng = (tag: string) => rngFromString(`${run.runId}|${judge.id}|${tag}`);
      const nums = (xs: Array<number | null>) => xs.filter((x): x is number => x !== null);
      const consistent = mine.map((v) => v.consistent).filter((c): c is boolean => c !== null);
      const graded = mine.filter((v) => v.grades !== null);
      const byDim: Record<string, Interval> = {};
      for (const d of DIMENSIONS)
        byDim[d] = pairedInterval(
          graded.map((v) => (v.grades?.byDim[d].after ?? 0) - (v.grades?.byDim[d].before ?? 0)),
          rng(d),
        );
      return {
        id: judge.id,
        kind: judge.kind,
        family: judge.family,
        whole: pairedInterval(nums(mine.map((v) => v.wholeWins)), rng("whole")),
        core: pairedInterval(nums(mine.map((v) => v.coreWins)), rng("core")),
        consistent: consistent.length > 0 ? consistent.filter(Boolean).length / consistent.length : null,
        gradeDiff: pairedInterval(
          graded.map((v) => (v.grades?.after ?? 0) - (v.grades?.before ?? 0)),
          rng("grades"),
        ),
        byDim,
      };
    }),
  };
}

function renderSummary(s: Summary, minutes: number): string {
  const share = (i: Interval) =>
    i ? `${pct(i.mean)} (90% interval ${pct(i.low)} to ${pct(i.high)}, ${i.n} pairs)` : "too few pairs";
  const diff = (i: Interval) =>
    i
      ? `${signed(i.mean)} (90% interval ${signed(i.low)} to ${signed(i.high)}, ${i.n} pairs)`
      : "too few pairs";
  const old = (n: number): string => (s.forms.before === "draft@3" ? "n/a" : String(n));
  const lines = [
    `# Before and after: the idea's form (run ${s.runId})`,
    "",
    `Writer: ${s.writer.model} (${s.writer.family})${s.afterWriter ? `, after side by ${s.afterWriter.model} (${s.afterWriter.family})` : ""}, ${s.pairs} pairs, ${minutes} minutes. Before: ${s.forms.before}. After: ${s.forms.after}. Drafts that failed: ${s.failed.before} before, ${s.failed.after} after.`,
    "",
    "## What the rules count",
    "",
    "| | Before | After |",
    "|---|---|---|",
    `| Ideas | ${s.before.ideas} | ${s.after.ideas} |`,
    `| Words a grader reads | ${Math.round(s.before.meanWords)} | ${Math.round(s.after.meanWords)} |`,
    `| Numbers in the six old parts, per idea | ${s.before.numbersInCore.toFixed(1)} | ${s.after.numbersInCore.toFixed(1)} |`,
    `| Old parts failing the style check | ${s.before.styleFails} | ${s.after.styleFails} |`,
    // draft@3 has no problem-first parts, so it has nothing for these rules to read.
    `| Test asks only opinions | ${old(s.before.flags.opinion_test)} | ${s.after.flags.opinion_test} |`,
    `| Nothing done today | ${old(s.before.flags.no_current_fix)} | ${s.after.flags.no_current_fix} |`,
    `| Carry on or stop without a number | ${old(s.before.flags.no_test_numbers)} | ${s.after.flags.no_test_numbers} |`,
    `| Test says "I" or "we" | ${s.before.testFaults.person} | ${s.after.testFaults.person} |`,
    `| Test's numbers don't agree | ${s.before.testFaults.numbers} | ${s.after.testFaults.numbers} |`,
    `| More than one condition to pass | ${s.before.testFaults.conditions} | ${s.after.testFaults.conditions} |`,
    `| Names the town's own places | ${s.before.townPlaces} | ${s.after.townPlaces} |`,
    `| Counts against a number the test names | ${s.before.countsMatch} of ${s.before.counted} | ${s.after.countsMatch} of ${s.after.counted} |`,
    `| Variety within a brief (1 minus mean cosine; higher is more varied) | ${s.variety.before?.toFixed(3) ?? "not measured"} | ${s.variety.after?.toFixed(3) ?? "not measured"} |`,
    "",
    `Variety, after minus before, over ${s.variety.briefs} briefs: ${s.variety.diff ? `${signed(s.variety.diff.mean)} (90% interval ${signed(s.variety.diff.low)} to ${signed(s.variety.diff.high)})` : "too few briefs"}.`,
    "",
    "## What the judges said",
    "",
    "Shares are how often the judge picked the new form when asked which one more of its customers would pay for, in both orders (50% is no difference). The core-only line takes the problem-first parts off both ideas, so neither can win on length. Grade differences are after minus before, in grade points (a whole letter is 1).",
    "",
  ];
  for (const j of s.judges) {
    lines.push(
      `### ${j.id} (${j.family}; ${j.family.startsWith("mock") ? "a practice judge: not evidence" : j.kind === "held-out" ? "a held-out judge" : "local and blind, but a small model: weak evidence"})`,
      "",
      `- Picked the new form, whole: ${share(j.whole)}`,
      `- Picked the new form, core only: ${share(j.core)}`,
      `- Same pick in both orders: ${j.consistent === null ? "not measured" : pct(j.consistent)}`,
      `- Grade, mean of four lines: ${diff(j.gradeDiff)}`,
      ...DIMENSIONS.map((d) => `  - ${d}: ${diff(j.byDim[d] ?? null)}`),
      "",
    );
  }
  if (s.judges.length === 0) lines.push("No judge sat.", "");
  return lines.join("\n");
}

/** Which side the new form is on in each blind pair: seeded by the run, so the page and the key agree. */
function blindKey(run: AbRun): Record<string, "A" | "B"> {
  const rng = rngFromString(`${run.runId}|blind`);
  const key: Record<string, "A" | "B"> = {};
  for (const p of run.pairs) if (p.before && p.after) key[String(p.index)] = rng.chance(0.5) ? "A" : "B";
  return key;
}

const esc = (t: string): string =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The owner's page: each pair side by side, which is which hidden, a pick for each, and a Save that
 * downloads the picks. Each side shows every part it has; the new form's extra parts are visible, so
 * this asks which idea the owner would rather test, not which was written which way.
 */
function pairsPage(run: AbRun, key: Record<string, "A" | "B">): string {
  const card = (idea: IdeaFields): string =>
    `<h3>${esc(idea.title)}</h3><dl>${pitchLines(idea)
      .map((l) => `<dt>${esc(l.label)}</dt><dd>${esc(l.text)}</dd>`)
      .join("")}</dl>`;
  const rows = run.pairs
    .filter((p) => p.before && p.after)
    .map((p) => {
      const afterIs = key[String(p.index)];
      const a = afterIs === "A" ? p.after : p.before;
      const b = afterIs === "A" ? p.before : p.after;
      const name = `p${p.index}`;
      return `<section data-pair="${p.index}"><h2>Pair ${p.index + 1}: ${esc(p.brief)}</h2>
<div class="two"><div><p class="side">A</p>${card(a as IdeaFields)}</div><div><p class="side">B</p>${card(b as IdeaFields)}</div></div>
<fieldset><legend>Which would you rather test for real?</legend>
<label><input type="radio" name="${name}" value="A"> A</label>
<label><input type="radio" name="${name}" value="B"> B</label>
<label><input type="radio" name="${name}" value="same"> No difference</label></fieldset></section>`;
    })
    .join("\n");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Which idea would you test?</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:1200px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
.two{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem}.two>div{border:1px solid #ccc;border-radius:8px;padding:1rem}
.side{font-weight:600;margin:0}dt{font-weight:600;font-size:14px;margin-top:.5rem}dd{margin:0}
section{margin:2.5rem 0}fieldset{border:0;padding:0;margin-top:1rem}label{margin-right:1.5rem}button{font:inherit;padding:.5rem 1rem}</style></head>
<body><h1>Which idea would you test?</h1>
<p>Each pair answers the same brief. Pick the one you would rather spend a month testing, or say there is no difference. Which way each was written is hidden. When you are done, press Save and move the file into <code>data/ideas-ab/</code>.</p>
${rows}
<p><button type="button" id="save">Save picks</button></p>
<script>
document.getElementById("save").addEventListener("click", () => {
  const picks = {};
  for (const s of document.querySelectorAll("section[data-pair]")) {
    const c = s.querySelector("input:checked");
    if (c) picks[s.dataset.pair] = c.value;
  }
  const blob = new Blob([JSON.stringify({ run: ${JSON.stringify(run.runId)}, picks }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "picks-${run.runId}.json";
  a.click();
});
</script></body></html>
`;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
