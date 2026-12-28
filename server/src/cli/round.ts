import { parseArgs } from "node:util";
import {
  describeFocus,
  focusFromSetting,
  IDEA_FOCUS_IDS,
  IDEA_FOCUS_KEY,
  IdeaFocusId,
  type IdeaState,
  type RoundSettings,
  STATUS_SIGNS,
  withArticle,
} from "@agent-city/shared";
import { createApp } from "../app";
import { loadDotEnv, readEnv } from "../config";
import { RoundRunner } from "../round/run";
import { refuseIfOpen } from "../running";

/**
 * Run one round from the terminal and print a summary.
 *
 *   npm run round -- --brief "ideas for a town of 2,000" --towers mock,ollama
 *
 * Any subset of towers works; ones that can't play are skipped with a clear
 * message. `--memory` keeps the round out of the saved world.
 */

const HELP = `Run one round.

  npm run round -- [options]

  --brief <text>       The brief. Default: startup ideas
  --focus <id>         The idea focus for this round: ai_build, software, local or anything.
                       Default: the one saved in Settings, or ai_build
  --towers <a,b>       Towers to play: mock, ollama, claude, and gemini, groq, openrouter or
                       nvidia once its key is in .env. Default: every enabled tower
                       (the practice tower sits out when a real one plays, unless named)
  --private            Mark the brief private (only local and no-training towers play)
  --staff <t=n,...>    Staff besides the head, per tower, e.g. claude=1
  --critics <n>        Critics per idea, 0 to 3. 0 skips critique and revision
  --ideas <n>          Ideas per agent, 1 or 2
  --seed <text>        A fixed round seed
  --memory             Use a throwaway world instead of data/agent-city.sqlite
  --json               Print the summary as JSON
  --help               Show this help
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      brief: { type: "string" },
      focus: { type: "string" },
      towers: { type: "string" },
      private: { type: "boolean", default: false },
      staff: { type: "string" },
      critics: { type: "string" },
      ideas: { type: "string" },
      seed: { type: "string" },
      memory: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const staff: Record<string, number> = {};
  for (const part of (values.staff ?? "").split(",").filter(Boolean)) {
    const [tower, count] = part.split("=");
    if (tower && count !== undefined && Number.isFinite(Number(count))) staff[tower.trim()] = Number(count);
  }
  const settings: Partial<RoundSettings> = {};
  if (values.critics !== undefined) settings.critics = Number(values.critics);
  if (values.ideas !== undefined) settings.ideasPerAgent = Number(values.ideas);

  const focusId = values.focus === undefined ? undefined : IdeaFocusId.safeParse(values.focus);
  if (focusId && !focusId.success) {
    process.stderr.write(`--focus takes one of: ${IDEA_FOCUS_IDS.join(", ")}.\n`);
    process.exitCode = 1;
    return;
  }

  loadDotEnv();
  // Two writers on one event log hand out the same numbers: the app's next save then failed.
  if (!values.memory) await refuseIfOpen(readEnv().dataDir);
  const app = createApp({ dbFile: values.memory ? ":memory:" : undefined });
  const runner = new RoundRunner(app);
  const log = (line: string): void => {
    if (!values.json) process.stdout.write(`${line}\n`);
  };
  const unsubscribe = app.store.subscribe((event) => {
    if (values.json) return;
    const item = app.store.state.feed[app.store.state.feed.length - 1];
    if (
      item &&
      item.seq === event.seq &&
      (item.level === "milestone" || event.type === "round.step_started")
    ) {
      log(`  ${item.text}`);
    }
  });

  const towers = values.towers
    ?.split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  // The saved focus keeps its own words; --focus changes the kind for this round only.
  const saved = focusFromSetting(app.store.state.settings[IDEA_FOCUS_KEY]);
  const focus = focusId ? { id: focusId.data, own: saved.own } : saved;
  log(`Brief: ${values.brief ?? "startup ideas"}`);
  log(`Idea focus: ${describeFocus(focus)}`);
  const outcome = await runner.run({
    brief: values.brief,
    focus,
    towers,
    private: values.private,
    staff,
    settings,
    seed: values.seed,
  });
  unsubscribe();

  if (!outcome.ok) {
    if (values.json) process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
    else {
      log("");
      log(outcome.reason);
      for (const skip of outcome.skipped) log(`  ${skip.towerId}: ${skip.reason}`);
    }
    await app.close();
    process.exitCode = 1;
    return;
  }

  const state = app.store.state;
  const round = state.rounds[outcome.roundId];
  if (values.json) {
    process.stdout.write(
      `${JSON.stringify({ roundId: outcome.roundId, summary: outcome.summary, skipped: outcome.skipped }, null, 2)}\n`,
    );
    await app.close();
    return;
  }
  const s = outcome.summary;
  const name = (id: string | null): string => (id ? (state.agents[id]?.profile.name ?? id) : "nobody");
  const ideas = (round?.ideaIds ?? []).map((id) => state.ideas[id] as IdeaState);
  log("");
  log(`Round ${round?.number} summary`);
  log("-----------------");
  if (s.winnerTitle) {
    log(`First: "${s.winnerTitle}" by ${name(s.winnerAgentId)}, with ${withArticle(s.winnerLetter ?? "B")}.`);
    if (s.topGroup.length > 1) log(`Top group: ${s.topGroup.length} ideas that can't be told apart.`);
  } else {
    log("No idea made it to a grade.");
  }
  log("");
  log("Ideas (office vote, not yet checked against outside judges or your own marks)");
  for (const idea of ideas
    .filter((i) => i.mergedInto === null)
    .sort((a, b) => (a.score?.rank ?? 99) - (b.score?.rank ?? 99))) {
    const score = idea.score;
    const grade = score
      ? `${score.letter.padEnd(2)} ${score.overall.toFixed(2)} (${score.interval[0].toFixed(1)} to ${score.interval[1].toFixed(1)})${score.inTopGroup ? " top group" : ""}`
      : "not graded";
    const flags = [idea.flagged ? "caught injecting" : "", idea.revision?.reverted ? "revision reverted" : ""]
      .filter(Boolean)
      .join(", ");
    log(
      `  ${grade}  ${idea.current.title}: ${name(idea.agentId)} (${state.towers[idea.towerId]?.name ?? idea.towerId})${flags ? ` [${flags}]` : ""}`,
    );
  }
  const merged = ideas.filter((i) => i.mergedInto !== null);
  for (const idea of merged) {
    log(
      `  merged   ${idea.current.title}: same idea as "${state.ideas[idea.mergedInto as string]?.current.title}"`,
    );
  }
  if (s.awards.length > 0) {
    log("");
    log("Awards");
    for (const award of s.awards)
      log(`  ${award.award}: ${name(award.agentId)}${award.kind === "silly" ? "" : " (headline)"}`);
  }
  if (s.levelUps.length > 0) {
    log("");
    log(`Level-ups: ${s.levelUps.map((l) => `${name(l.agentId)} to level ${l.level}`).join(", ")}`);
  }
  log("");
  log("Usage");
  for (const u of s.usage) {
    const cost =
      u.costUsd > 0
        ? `$${u.costUsd.toFixed(4)}`
        : u.equivCostUsd > 0
          ? `free to you (about $${u.equivCostUsd.toFixed(4)} at API prices)`
          : "free";
    log(
      `  ${(state.towers[u.towerId]?.name ?? u.towerId).padEnd(14)} ${String(u.calls).padStart(3)} calls  ${u.tokens.toLocaleString("en-US").padStart(8)} tokens  ${String(u.pizzas).padStart(3)} pizzas  ${u.seconds}s  ${cost}`,
    );
  }
  const estimate = round?.estimate ?? {};
  for (const [towerId, e] of Object.entries(estimate)) {
    log(`  estimate for ${towerId}: ${e.calls} calls, about ${e.tokens.toLocaleString("en-US")} tokens`);
  }
  if (s.skipped.length > 0 || s.stopped.length > 0) {
    log("");
    log("Towers that didn't finish");
    for (const skip of s.skipped)
      log(`  ${state.towers[skip.towerId]?.name ?? skip.towerId} sat out: ${skip.reason}`);
    for (const stop of s.stopped) {
      const tower = state.towers[stop.towerId];
      log(
        `  ${tower?.name ?? stop.towerId} stopped (${STATUS_SIGNS[tower?.status ?? "open"]}): ${stop.reason}`,
      );
    }
  }
  const cap = app.devCap.remaining();
  if (cap)
    log(
      `\nClaude test allowance: ${cap.used} of ${cap.cap} used (Sonnet ${cap.sonnetUsed} of ${cap.sonnetCap}).`,
    );
  log(`Took ${(s.durationMs / 1000).toFixed(1)}s.`);
  await app.close();
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
