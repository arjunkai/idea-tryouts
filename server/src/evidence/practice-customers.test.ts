import { readFileSync } from "node:fs";
import { buildEvidenceCard, SELF_TEST_ANSWERS } from "@agent-city/shared";
import { expect, it } from "vitest";
import { RoundRunner } from "../round/run";
import { testApp } from "../testing/harness";

/**
 * The first idea a new person opens is a practice one. "Eh, it's a bit much" stood there under "One who says yes", and a tutor's
 * idea was judged by "one of the people over 70, aged 40" (a tester with the download, 2026-12-27).
 */
it("lets a practice customer mean what they say, and be somebody the idea is for", async () => {
  const app = testApp();
  try {
    const outcome = await new RoundRunner(app).run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    const { state } = app.store;
    let looked = 0;
    for (const idea of Object.values(state.ideas)) {
      const panel = idea.evidence.quickPanel;
      if (panel?.status !== "run") continue;
      looked += 1;
      const whom = idea.current.whoFor.split(/ who |[.,;:]/)[0]?.toLowerCase() ?? "";
      for (const customer of panel.personas) {
        const meant = SELF_TEST_ANSWERS.find((a) => a.text === customer.said)?.rating;
        expect(customer.rating, customer.said).toBe(meant);
        expect(customer.who.toLowerCase()).toContain(whom);
      }
      const row = buildEvidenceCard(state, idea).rows.find((r) => r.row === "demand");
      for (const no of row?.panel?.passReasons ?? [])
        expect(SELF_TEST_ANSWERS.find((a) => a.text === no.said)?.rating ?? 0, no.said).toBeLessThanOrEqual(
          3,
        );
    }
    expect(looked).toBeGreaterThan(3);
  } finally {
    app.close();
  }
});

it("writes no word twice in a row in a practice text", () => {
  // "They put up with it, and lose about about $30 a week to it", in the first idea of the download (2026-12-27).
  const season = readFileSync(new URL("../../../fixtures/events/season-one.jsonl", import.meta.url), "utf8");
  const twice = [...season.matchAll(/(?<![\w-])([a-z]+) \1(?![\w-])/gi)].map((m) => m[0]);
  expect([...new Set(twice)]).toEqual([]);
});
