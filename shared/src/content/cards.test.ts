import { describe, expect, it } from "vitest";
import { concreteness, DUPLICATE_SIMILARITY, pickWithFloor } from "../drafting";
import { rngFromString } from "../rng";
import {
  CARD_JOBS,
  CARD_WHO,
  CARD_WORKFLOWS,
  cardListsFor,
  clicheHits,
  describeCard,
  drawCard,
} from "./cards";
import { IDEA_FOCUS_IDS, IDEA_FOCUSES } from "./focus";

describe("the combination card (decision 264)", () => {
  it("draws one line from each list, the same for the same stream", () => {
    const a = drawCard(rngFromString("card|x"), "ai_build");
    const b = drawCard(rngFromString("card|x"), "ai_build");
    expect(a).toEqual(b);
    expect(CARD_WHO).toContain(a.who);
    expect(CARD_JOBS).toContain(a.job);
    expect(CARD_WORKFLOWS).toContain(a.workflow);
    expect(describeCard(a)).toBe(`Your card: ${a.who}, who needs to ${a.job}, ${a.workflow}.`);
  });

  it("draws no person when the round has a brief of its own (decision 271)", () => {
    const card = drawCard(rngFromString("card|brief"), "anything", true);
    expect(card.who).toBeNull();
    expect(CARD_JOBS).toContain(card.job);
    expect(CARD_WORKFLOWS).toContain(card.workflow);
    expect(describeCard(card)).toBe(
      `Your card: whoever the brief is for, who needs to ${card.job}, ${card.workflow}.`,
    );
    // A round with no brief still draws the whole card, as before.
    expect(drawCard(rngFromString("card|brief"), "anything", false)).toEqual(
      drawCard(rngFromString("card|brief"), "anything"),
    );
    expect(drawCard(rngFromString("card|brief"), "anything").who).not.toBeNull();
  });

  it("gives different writers different cards", () => {
    const cards = new Set(
      Array.from({ length: 12 }, (_, i) => JSON.stringify(drawCard(rngFromString(`card|${i}`), "anything"))),
    );
    expect(cards.size).toBe(12);
  });

  it("follows a focus only by taking lines away", () => {
    const all = cardListsFor("anything");
    for (const focus of IDEA_FOCUS_IDS) {
      const lists = cardListsFor(focus);
      for (const key of ["who", "job", "workflow"] as const) {
        for (const line of lists[key]) expect(all[key]).toContain(line);
        for (const dropped of IDEA_FOCUSES[focus].drops) expect(lists[key]).not.toContain(dropped);
      }
    }
  });

  it("has no line twice", () => {
    for (const list of [CARD_WHO, CARD_JOBS, CARD_WORKFLOWS]) expect(new Set(list).size).toBe(list.length);
  });
});

describe("the cliché rules", () => {
  it("catch the titles plain prompting repeats", () => {
    for (const title of [
      "AI-powered rota",
      "An AI for dog groomers",
      "Uber for plumbers",
      "Receipt Copilot",
      "Smart Fridge Log",
      "The tutoring marketplace",
      "All-in-one café toolkit",
      "Rota Hub",
      "Revolutionising bookkeeping",
    ])
      expect(clicheHits(title), title).not.toEqual([]);
  });

  it("leave plain, specific titles alone", () => {
    for (const title of ["Slip Stitch", "Warranty War Room", "Thursday Room Keeper", "Mileage in the Van"])
      expect(clicheHits(title), title).toEqual([]);
  });
});

describe("the floor pick (decision 264)", () => {
  const base = { paysToday: true, testable: true, typicality: 0.5 };

  it("counts a number, a time and a cost in a problem", () => {
    expect(concreteness("It went wrong.")).toBe(0);
    expect(concreteness("Last Tuesday a plumber lost 3 hours and $120 to a missed booking.")).toBe(3);
    expect(concreteness("Every morning the queue is long.")).toBe(1);
  });

  it("takes out what is too close to a recent idea, then prefers the more concrete problem", () => {
    const close = 1 - (DUPLICATE_SIMILARITY + 0.05); // a recent idea this alike: out
    const pick = pickWithFloor(
      [
        { ...base, text: "Last Tuesday it cost $40 and 2 hours." },
        { ...base, text: "Yesterday it cost 3 hours." },
        { ...base, text: "It went wrong." },
      ],
      [close, 0.5, 0.9],
    );
    expect(pick).toEqual({ index: 1, by: "quality", gated: true, floorEmpty: false });
  });

  it("does not reward being the most different once past the floor", () => {
    const pick = pickWithFloor(
      [
        { ...base, text: "Last Tuesday it cost $40." },
        { ...base, text: "It went wrong." },
      ],
      [0.25, 0.95],
    );
    expect(pick.index).toBe(0);
  });

  it("says quality decided only when the pick is strictly the most concrete", () => {
    // Scores 1, 2, 2: the two leaders tie, and the writer's guess picks between them.
    const pick = pickWithFloor(
      [
        { ...base, text: "Every week." },
        { ...base, text: "Yesterday, 3 times.", typicality: 0.6 },
        { ...base, text: "Last Friday, 4 times.", typicality: 0.3 },
      ],
      [null, null, null],
    );
    expect(pick).toMatchObject({ index: 2, by: "typicality" });
  });

  it("keeps the gates before quality, and lets everything back in when the floor empties", () => {
    const gated = pickWithFloor(
      [
        { ...base, paysToday: false, text: "Last Tuesday it cost $40." },
        { ...base, text: "It went wrong." },
      ],
      [null, null],
    );
    expect(gated.index).toBe(1);
    const empty = pickWithFloor(
      [
        { ...base, text: "It went wrong.", typicality: 0.6 },
        { ...base, text: "It went wrong.", typicality: 0.2 },
      ],
      [0.05, 0.1],
    );
    expect(empty).toEqual({ index: 1, by: "typicality", gated: true, floorEmpty: true });
  });
});
