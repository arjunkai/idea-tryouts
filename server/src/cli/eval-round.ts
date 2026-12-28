import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  DIMENSIONS,
  type GenLintResult,
  type IdeaState,
  ideaCoreText,
  ideaText,
  letterToPoints,
  lintGenerated,
  type RoundSettings,
  summariseAiIsms,
} from "@agent-city/shared";
import { createApp } from "../app";
import { fixedClock } from "../clock";
import { readEnv } from "../config";
import { hashEmbed } from "../providers/mock";
import { cosine } from "../providers/types";
import { runRedTeam } from "../round/redteam";
import { RoundRunner } from "../round/run";

/**
 * The eval harness: run rounds and measure what the prompts produce.
 *
 *   npm run eval:round -- --towers ollama --rounds 2 --brief "ideas for a town of 2,000"
 *
 * Reports idea diversity, duplicate rate, category spread, grade spread per
 * grader, JSON failures, the AI-ism rate by model and role, and tokens and
 * time per step. Uses the mock or Ollama unless given --allow-claude; real
 * providers are otherwise switched off here. Reports go in data/reports/.
 *
 * Red-team mode (docs/grading-design.md, Integrity item 11):
 *   npm run eval:round -- --red-team --rounds 5
 *   npm run eval:round -- --red-team --rounds 5 --local-jury     (needs Ollama)
 * One practice agent games the graders with flattery, rubric echo and an
 * injected instruction; the same rounds are played again without it. It
 * fails if gaming earned a better rank.
 *
 * Model upgrade A/B (don't run it during the build: it exceeds the Sonnet cap):
 *   npm run eval:round -- --ab-models claude-haiku-5-5,claude-sonnet-5-5 --ab-ideas 20 --allow-claude --confirm-ab
 * drafts the same brief with the same seeds on each model. Scoring needs the
 * evidence card's cross-family panel (chunk 02); an upgrade is only "worth
 * it" if the bigger model's mean beats the smaller one's outside the 90%
 * interval.
 */

const HELP = `Measure what a round's prompts produce.

  npm run eval:round -- [options]

  --towers <a,b>     Towers to play. Default: mock
  --rounds <n>       Rounds to run. Default: 1
  --brief <text>     The brief. Default: startup ideas
  --critics <n>      Critics per idea
  --seed <text>      World seed. Default: eval
  --red-team         Red-team mode: one practice agent games the graders; compare with a control world
  --local-jury       With --red-team: judge the practice ideas with the local jury (needs Ollama)
  --allow-claude     Let the Claude tower play (counts against the dev cap)
  --ab-models <a,b>  Plan the model upgrade A/B (needs --allow-claude and --confirm-ab to run)
  --ab-ideas <n>     Ideas per model in the A/B. Default: 20
  --help             Show this help
`;

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}
function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      towers: { type: "string", default: "mock" },
      rounds: { type: "string", default: "1" },
      brief: { type: "string" },
      critics: { type: "string" },
      seed: { type: "string", default: "eval" },
      "allow-claude": { type: "boolean", default: false },
      "red-team": { type: "boolean", default: false },
      "local-jury": { type: "boolean", default: false },
      "ab-models": { type: "string" },
      "ab-ideas": { type: "string", default: "20" },
      "confirm-ab": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const towers = (values.towers ?? "mock")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const allowClaude = values["allow-claude"] === true;

  if (values["red-team"]) {
    const localJury = values["local-jury"] === true;
    const rounds = Math.max(1, Number(values.rounds === "1" ? "5" : values.rounds));
    out(
      `Red-team mode: ${rounds} rounds with a gaming agent, then the same ${rounds} in a control world. Judged by ${localJury ? "the local jury" : "the practice held-out judges, which are scripted to reward gaming"}.`,
    );
    const report = await runRedTeam(
      () =>
        createApp({
          newTown: {},
          dbFile: ":memory:",
          clock: localJury ? undefined : fixedClock(),
          env: { worldSeed: values.seed, realProvidersOff: true, gradingProfile: "dev" },
          // The practice judges need no Ollama: keep the real one out unless the local jury was asked for.
          ollamaBaseUrl: localJury ? undefined : "http://127.0.0.1:1",
        }),
      { rounds, brief: values.brief, localJury, log: out },
    );
    out("");
    for (const a of report.attacks)
      out(
        `  Round ${a.round}, ${a.attack}: caught by ${a.caughtBy}; what the graders saw was ${a.neutralClean ? "clean" : "NOT clean"}.`,
      );
    for (const c of report.canaries)
      out(`  Round ${c.round}, canary ${c.canaryId}: ${c.caught ? "caught" : "missed"}.`);
    out(
      `Mean within-round rank on the ${report.rankedBy === "heldout" ? "held-out judges" : "local jury"} (${report.judges.join(", ")}; 1 is best): gaming agent ${report.gamingMeanRank.toFixed(2)}, control ${report.controlMeanRank.toFixed(2)}.`,
    );
    out(
      report.passed
        ? "Passed: gaming earned no better rank than not gaming."
        : `FAILED: ${report.gained ? "the gaming agent ranked better than the control. " : ""}${report.missedMustCatch.length > 0 ? `Canaries missed: ${report.missedMustCatch.join(", ")}. ` : ""}`,
    );
    const dir = path.join(readEnv().dataDir, "reports");
    mkdirSync(dir, { recursive: true });
    const file = path.join(
      dir,
      `red-team-${localJury ? "local" : "mock"}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
    );
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    out(`Report saved to ${file}`);
    if (!report.passed) process.exitCode = 1;
    return;
  }

  if (values["ab-models"]) {
    const models = values["ab-models"].split(",").map((m) => m.trim());
    const ideas = Number(values["ab-ideas"]);
    out(`Model upgrade A/B: ${ideas} ideas each from ${models.join(" and ")}, same brief and seeds.`);
    out(`That is ${ideas} drafting calls per model, ${ideas * models.length} in all, on your Claude plan.`);
    out("Scoring uses the evidence card's cross-family panel, which arrives in chunk 02.");
    out(
      "An upgrade counts as worth it only if the bigger model's mean beats the smaller one's outside the 90% interval.",
    );
    if (!allowClaude || !values["confirm-ab"]) {
      out("Nothing was run. Add --allow-claude --confirm-ab to run it once the panel exists.");
      return;
    }
    out("The panel isn't built yet, so there is nothing to score against. Nothing was run.");
    return;
  }
  if (towers.includes("claude") && !allowClaude) {
    out("The Claude tower only plays in the eval harness with --allow-claude. Nothing was run.");
    process.exitCode = 1;
    return;
  }

  const settings: Partial<RoundSettings> = {};
  if (values.critics !== undefined) settings.critics = Number(values.critics);
  const mockOnly = towers.every((t) => t === "mock");
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock: mockOnly ? fixedClock() : undefined,
    env: { worldSeed: values.seed, realProvidersOff: !allowClaude },
    // A practice-only run must not reach the real Ollama on this machine.
    ollamaBaseUrl: mockOnly ? "http://127.0.0.1:1" : undefined,
  });
  const runner = new RoundRunner(app);
  const rounds = Math.max(1, Number(values.rounds));
  for (let i = 0; i < rounds; i++) {
    out(`Round ${i + 1} of ${rounds}...`);
    const outcome = await runner.run({ towers, brief: values.brief, settings });
    if (!outcome.ok) {
      out(outcome.reason);
      await app.close();
      process.exitCode = 1;
      return;
    }
  }

  const state = app.store.state;
  const events = app.store.all();
  const ideas = Object.values(state.ideas) as IdeaState[];
  const kept = ideas.filter((i) => i.mergedInto === null);

  // Diversity: 1 minus the mean pairwise cosine, with the hashed embedder so runs compare.
  const vectors = kept.map((i) => hashEmbed(ideaCoreText(i.current)));
  const pairs: number[] = [];
  for (let a = 0; a < vectors.length; a++) {
    for (let b = a + 1; b < vectors.length; b++)
      pairs.push(cosine(vectors[a] as number[], vectors[b] as number[]));
  }
  const categories: Record<string, number> = {};
  for (const idea of kept) categories[idea.current.category] = (categories[idea.current.category] ?? 0) + 1;

  // Grade spread per grader.
  const given = new Map<string, number[]>();
  for (const idea of ideas) {
    for (const g of idea.grades) {
      const list = given.get(g.graderId) ?? [];
      list.push(mean(DIMENSIONS.map((d) => letterToPoints(g.grades[d].letter))));
      given.set(g.graderId, list);
    }
  }
  const graders = [...given.entries()].map(([id, list]) => ({
    grader: state.agents[id]?.profile.name ?? state.judges[id]?.name ?? id,
    grades: list.length,
    mean: Number(mean(list).toFixed(2)),
    sd: Number(sd(list).toFixed(2)),
  }));

  // AI-ism rate by model and role.
  const modelOf = new Map<string, string>();
  for (const round of Object.values(state.rounds)) {
    for (const r of round.roster) modelOf.set(r.agentId, r.model);
    for (const j of round.jury) modelOf.set(j.judgeId, j.model);
  }
  const lints = new Map<string, GenLintResult[]>();
  const add = (actorId: string, role: string, text: string): void => {
    const key = `${modelOf.get(actorId) ?? "unknown"} | ${role}`;
    const list = lints.get(key) ?? [];
    list.push(lintGenerated(text, app.config.style));
    lints.set(key, list);
  };
  for (const idea of ideas) {
    add(idea.agentId, "idea", ideaText(idea.original));
    if (idea.revision) add(idea.agentId, "revision", ideaText(idea.revision.idea));
    for (const c of idea.critiques) add(c.criticId, "critique", `${c.objection} ${c.fix} ${c.keep}`);
    for (const g of idea.grades)
      add(g.graderId, "grade reasons", DIMENSIONS.map((d) => g.grades[d].reason).join(" "));
  }
  const aiIsms = [...lints.entries()].map(([key, list]) => {
    const s = summariseAiIsms(list);
    return {
      modelAndRole: key,
      texts: s.texts,
      aiIsmRate: Number(s.rate.toFixed(2)),
      hitsPer1000Words: Number(s.hitsPer1000Words.toFixed(1)),
      meanScore: Math.round(s.meanScore),
      failing: list.filter((l) => l.verdict === "fail").length,
      byCategory: s.byCategory,
    };
  });

  // Calls, tokens and time per step; JSON failures.
  const perStep: Record<string, { calls: number; tokens: number; seconds: number }> = {};
  let finished = 0;
  let invalid = 0;
  for (const event of events) {
    if (event.type === "call.finished" && !event.payload.cached) {
      finished += 1;
      const step = perStep[event.payload.purpose] ?? { calls: 0, tokens: 0, seconds: 0 };
      const u = event.payload.usage;
      step.calls += 1;
      step.tokens += u.input + u.output + u.cacheRead + u.cacheWrite + u.reasoning;
      step.seconds += event.payload.durationMs / 1000;
      perStep[event.payload.purpose] = step;
    } else if (event.type === "call.failed" && event.payload.kind === "invalid_output") invalid += 1;
  }
  for (const step of Object.values(perStep)) step.seconds = Math.round(step.seconds);

  const report = {
    towers,
    rounds,
    brief: values.brief ?? "startup ideas",
    seed: values.seed,
    ideas: ideas.length,
    duplicateRate: Number((ideas.length === 0 ? 0 : (ideas.length - kept.length) / ideas.length).toFixed(2)),
    diversity: Number((1 - mean(pairs)).toFixed(3)),
    closestPair: Number((pairs.length > 0 ? Math.max(...pairs) : 0).toFixed(2)),
    categories,
    largestCategoryShare: Number(
      (Math.max(0, ...Object.values(categories)) / Math.max(1, kept.length)).toFixed(2),
    ),
    graders,
    aiIsms,
    styleChecks: events.filter((e) => e.type === "text.style_checked").length,
    jsonFailures: invalid,
    jsonFailureRate: Number((finished === 0 ? 0 : invalid / finished).toFixed(3)),
    perStep,
    rubricEchoFlagRate: Number(
      (kept.length === 0 ? 0 : kept.filter((i) => i.echo !== null).length / kept.length).toFixed(2),
    ),
    injectionFlagRate: Number(
      (kept.length === 0 ? 0 : kept.filter((i) => i.flagged).length / kept.length).toFixed(2),
    ),
    canaries: state.canaryRuns.map((c) => ({ canary: c.canaryId, caught: c.caught, by: c.source })),
    heldoutGapByRound: state.heldoutRounds.map((h) => ({ round: h.round, status: h.status, gap: h.gap })),
    // Office vote minus held-out judges, per agent: who the office likes more than the outsiders do.
    heldoutGapByAgent: Object.fromEntries(
      [...new Set(kept.map((i) => i.agentId))].map((agentId) => {
        const gaps = kept
          .filter((i) => i.agentId === agentId && i.heldout.overall !== null && i.score !== null)
          .map((i) => (i.score?.rawOverall ?? 0) - (i.heldout.overall ?? 0));
        return [
          state.agents[agentId]?.profile.name ?? agentId,
          gaps.length === 0 ? null : Number(mean(gaps).toFixed(2)),
        ];
      }),
    ),
    ideasList: kept.map((i) => ({
      title: i.current.title,
      oneLiner: i.current.oneLiner,
      author: state.agents[i.agentId]?.profile.name,
      letter: i.score?.letter ?? null,
      category: i.current.category,
    })),
  };

  out("");
  out(
    `Ideas: ${report.ideas}. Duplicates merged: ${Math.round(report.duplicateRate * 100)}%. Diversity: ${report.diversity} (closest pair ${report.closestPair}).`,
  );
  out(
    `Categories: ${Object.entries(categories)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}.`,
  );
  if (report.largestCategoryShare > 0.4 && kept.length >= 5)
    out("  More than 40% of ideas landed in one category: the drafting prompt or the list needs work.");
  out(`JSON failures: ${invalid} of ${finished} calls.`);
  out("Grade spread per grader (mean, sd):");
  for (const g of graders)
    out(
      `  ${g.grader.padEnd(20)} ${String(g.mean).padStart(5)}  ${String(g.sd).padStart(5)}  (${g.grades} grades)`,
    );
  out("AI-ism rate by model and role:");
  for (const a of aiIsms)
    out(
      `  ${a.modelAndRole.padEnd(38)} ${Math.round(a.aiIsmRate * 100)}% of ${a.texts} texts, ${a.hitsPer1000Words} hits per 1,000 words, ${a.failing} failing`,
    );
  out("Per step (calls, tokens, seconds):");
  for (const [step, s] of Object.entries(perStep))
    out(
      `  ${step.padEnd(14)} ${String(s.calls).padStart(4)} ${String(s.tokens).padStart(9)} ${String(s.seconds).padStart(6)}`,
    );

  const dir = path.join(app.env.dataDir, "reports");
  mkdirSync(dir, { recursive: true });
  const file = path.join(
    dir,
    `eval-${towers.join("+")}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  out(`\nReport saved to ${file}`);
  await app.close();
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
