import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { BALANCE, IDEA_FOCUS_IDS, IDEA_FOCUSES, IdeaFocusId } from "@agent-city/shared";
import { REPO_ROOT } from "../config";
import { type BalanceResult, balanceFocus, pacingChecks, runBalance } from "../game/balance";

/**
 * The balance command: practice rounds with a scripted player, and a report
 * on levels, mood, awards and the town level.
 *
 *   npm run balance                       30 rounds, three seeds, printed
 *   npm run balance -- --write            the same, saved to docs/balance.md
 *   npm run balance -- --rounds 60 --seeds a,b
 *   npm run balance -- --focus local      every round under one idea focus (default: the town's)
 *
 * No real model is called and nothing is written to the real world.
 */

function table(head: string[], rows: string[][]): string {
  return [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

function report(results: BalanceResult[], date: string): string {
  const main = results[0] as BalanceResult;
  const lines: string[] = [];
  const out = (text = ""): void => {
    lines.push(text);
  };
  out("# Balance");
  out();
  out(
    `Written by \`npm run balance -- --write\` on ${date}. ${main.rounds} practice rounds in a throwaway world, the practice tower alone, with a scripted player, run on ${results.length} seeds, every round under the idea focus "${IDEA_FOCUSES[balanceFocus(main.options)].name}". Every number the rules use is in \`shared/src/game/balance.ts\`.`,
  );
  out();
  out(
    "The scripted player approves promotions as soon as they are allowed, presses Build on every third round's winner, shortlists one idea in five rounds, fills in the founder profile in round 2, and hires one person every tenth round. It logs no real test, because only a person can.",
  );
  out();
  out(
    `Evidence in these runs is a seeded stand-in (a screening score and a panel mean, flagged \`simulated\`). It is never shown in the dashboard and never enters a pool. Town points assume ${main.options.hoursPerRound} real hours between rounds, because rounds, builds and season ends share a cap of ${BALANCE.town.weeklyActivityCap} points per 7 real days.`,
  );
  out();
  out("## Pacing targets");
  out();
  out(`Seed \`${main.options.seed}\`. The other seeds are in the table after it.`);
  out();
  out(
    table(
      ["Target", "Measured", "Met"],
      pacingChecks(main).map((c) => [c.target, c.measured, c.met ? "yes" : "**no**"]),
    ),
  );
  out();
  out("### The same targets on every seed");
  out();
  const targets = pacingChecks(main).map((c) => c.target);
  out(
    table(
      ["Target", ...results.map((r) => `\`${r.options.seed}\``)],
      targets.map((target, i) => [
        target,
        ...results.map((r) => {
          const check = pacingChecks(r)[i];
          return check ? `${check.met ? "yes" : "**no**"}: ${check.measured}` : "";
        }),
      ]),
    ),
  );
  out();
  out("## Agents");
  out();
  out(
    table(
      [
        "Agent",
        "Started",
        "Ended",
        "XP",
        "Titles reached (round)",
        "Mood (low, high, end)",
        "Notebook",
        "Awards (headline, silly)",
      ],
      main.agents.map((a) => [
        a.left === null ? a.name : `${a.name} (left in round ${a.left})`,
        `${a.startTitle}, level ${a.startLevel}`,
        `${a.title}, level ${a.level}`,
        String(Math.round(a.xp)),
        Object.entries(a.titleAtRound)
          .map(([title, round]) => `${title} ${round}`)
          .join(", ") || "none",
        `${a.mood.min}, ${a.mood.max}, ${a.mood.final}`,
        String(a.notebook),
        `${a.headlineAwards}, ${a.sillyAwards}`,
      ]),
    ),
  );
  out();
  for (const tower of main.towers)
    out(`${tower.name} ends with ${tower.staff} on staff across ${tower.floors} floors.`);
  out();
  out("## Events, awards and seasons");
  out();
  out(
    `${main.events.length} story events in ${main.rounds} rounds (${["crisis", "boon", "flavour"].map((t) => `${main.events.filter((e) => e.type === t).length} ${t}`).join(", ")}). Longest run of quiet rounds: ${main.quietRuns}. Most crises in a row: ${main.crisesInARow}.`,
  );
  out();
  out(
    `${main.awards.headline} headline awards, ${main.awards.silly} silly ones and ${main.awards.season} season awards. ${main.seasons} seasons ended, producing ${Object.entries(
      main.reports,
    )
      .map(([kind, count]) => `${count} ${kind.replaceAll("_", " ")} reports`)
      .join(", ")}.`,
  );
  out();
  out(
    table(
      ["Award", "Times given"],
      Object.entries(main.awards.byName)
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => [name, String(count)]),
    ),
  );
  out();
  out("## Notebooks");
  out();
  out(
    `${main.notebooks.added} lessons written, ${main.notebooks.droppedByFilter} dropped by the grader-lesson filter before they were stored, ${main.notebooks.evicted} evicted by the rules, ${main.notebooks.lessons} in notebooks at the end. Counters moved ${main.notebooks.counted} times, all from the stand-in evidence and the scripted shortlists.`,
  );
  out();
  out("## The town");
  out();
  out(
    `Level ${main.town.level} (${main.town.name}) on ${main.town.points} town points; population ${main.town.population}; ${main.town.completed} of ${main.town.buildings} buildings finished. Past Large town, only real tests move the level, and the scripted player logs none.`,
  );
  out();
  out("## Determinism");
  out();
  out(
    table(
      ["Seed", "Events", "Digest of the log"],
      results.map((r) => [`\`${r.options.seed}\``, String(r.eventCount), `\`${r.digest}\``]),
    ),
  );
  out();
  out("A test runs the first seed twice and checks the two digests match.");
  out();
  return lines.join("\n");
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      rounds: { type: "string", default: "30" },
      seeds: { type: "string", default: "balance-1,balance-2,balance-3" },
      hours: { type: "string", default: "8" },
      focus: { type: "string" },
      write: { type: "boolean", default: false },
      date: { type: "string" },
    },
  });
  const seeds = values.seeds
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const asked = values.focus === undefined ? undefined : IdeaFocusId.safeParse(values.focus);
  if (asked && !asked.success) {
    process.stderr.write(`--focus takes one of: ${IDEA_FOCUS_IDS.join(", ")}.\n`);
    process.exitCode = 1;
    return;
  }
  const focus = asked?.data;
  const results: BalanceResult[] = [];
  for (const seed of seeds) {
    process.stdout.write(`Running ${values.rounds} rounds on seed ${seed}...\n`);
    results.push(
      await runBalance({ seed, rounds: Number(values.rounds), hoursPerRound: Number(values.hours), focus }),
    );
  }
  // The date in the file is passed in, so the report itself never reads the clock.
  const text = report(results, values.date ?? "an unrecorded date");
  if (values.write) {
    const file = path.join(REPO_ROOT, "docs", "balance.md");
    writeFileSync(file, text);
    process.stdout.write(`Wrote ${file}\n`);
  } else {
    process.stdout.write(`${text}\n`);
  }
  const failed = results.flatMap((r) =>
    pacingChecks(r)
      .filter((c) => !c.met)
      .map((c) => `${r.options.seed}: ${c.target}`),
  );
  if (failed.length > 0)
    process.stdout.write(`\nTargets not met:\n${failed.map((f) => `  ${f}`).join("\n")}\n`);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
