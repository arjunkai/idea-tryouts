import { describe, expect, it } from "vitest";
import { SPARE_HIRES } from "../content/cast";
import { TRAITS } from "../content/traits";
import { lessonCounterDelta } from "../evidence/notebook";
import { AWARD_DESCRIPTIONS } from "../payout";
import { rngFromString } from "../rng";
import { type IdeaState, initialState, type WorldState } from "../state";
import { lintGenerated, lintUi } from "../style/linter";
import { districtsFor, generateTown, isRoadCell, RING_NAMES, ringOf } from "../town";
import { BALANCE, DAY_MS, WEEK_MS } from "./balance";
import { calendarFor, calendarLabel, currentWeek, seasonLabel, seasonRounds } from "./calendar";
import { candidatesFor, generateCandidate } from "./hiring";
import {
  levelAfterGain,
  nextTitle,
  notebookCapacity,
  promotionStatus,
  titleForLevel,
  titleRank,
  traitClashes,
  xpIntoLevel,
  xpToNext,
} from "./levels";
import { EXHAUSTED_REASON, isExhausted, moodOf, xpMultiplier } from "./mood";
import {
  harmfulLessons,
  type Lesson,
  lessonsForPrompt,
  lessonToEvictWhenFull,
  notebookAb,
  planNotebookChange,
  screeningPercentile,
  validCitations,
} from "./notebook";
import { bandFor, nextSharePrice, overallOf, seasonAgain, seasonEndPayload, verdictFor } from "./seasons";
import { CLASH_LINES, drawStory, STORY_DECK, type StoryContext } from "./storyteller";
import {
  advanceConstruction,
  availableLooks,
  BUILDING_PALETTES,
  buildingSpecFor,
  earnedLevel,
  emptyTown,
  freeLots,
  grantActivityPoints,
  grantOutcomePoints,
  grantProfilePoints,
  grantShortlistPoints,
  grantTestPoints,
  LOOKS,
  landmarksFor,
  levelInfo,
  nextLevelNeeds,
  openRings,
  pickLot,
  pizzeriaAtTheEdge,
  reservedRects,
  ruleDistrictNames,
  stageFor,
  TOWN_LEVELS,
  townFeatures,
} from "./town";

const lesson = (id: string, over: Partial<Lesson> = {}): Lesson => ({
  id,
  text: `Lesson ${id} about what customers pay for.`,
  helpful: 0,
  harmful: 0,
  uses: 0,
  addedRound: 1,
  ...over,
});

describe("XP, levels and titles", () => {
  it("follows the curve: 25 XP for the first level, and more for each after", () => {
    expect(xpToNext(1)).toBe(25);
    expect(xpToNext(2)).toBe(57);
    for (let l = 1; l < 25; l++) expect(xpToNext(l + 1)).toBeGreaterThan(xpToNext(l));
  });

  it("meets the pacing targets at 80 XP a round: Senior near round 12, Lead near round 30", () => {
    const roundsTo = (level: number): number => {
      let xp = 0;
      for (let l = 1; l < level; l++) xp += xpToNext(l);
      return xp / 80;
    };
    // Early levels every round or two.
    expect(roundsTo(2)).toBeLessThan(1);
    expect(roundsTo(4)).toBeLessThan(3);
    expect(roundsTo(8)).toBeGreaterThan(9);
    expect(roundsTo(8)).toBeLessThan(15);
    expect(roundsTo(12)).toBeGreaterThan(25);
    expect(roundsTo(12)).toBeLessThan(36);
    // Director is rare: about a hundred rounds, ten seasons, from an Intern's start.
    expect(roundsTo(20)).toBeGreaterThan(90);
  });

  it("counts XP inside the current level from the level the agent was hired at", () => {
    const agent = { startLevel: 3, level: 4, xp: xpToNext(3) + 10 };
    expect(xpIntoLevel(agent)).toEqual({ into: 10, need: xpToNext(4) });
    expect(levelAfterGain(agent, xpToNext(4) - 10)).toBe(5);
    expect(levelAfterGain(agent, 5)).toBe(4);
    expect(levelAfterGain({ startLevel: 1, level: 1, xp: 0 }, 25 + 57 + 93)).toBe(4);
  });

  it("names titles at levels 1, 3, 5, 8, 12, 16 and 20", () => {
    expect([1, 2, 3, 5, 8, 12, 16, 20, 30].map(titleForLevel)).toEqual([
      "Intern",
      "Intern",
      "Junior",
      "Associate",
      "Senior",
      "Lead",
      "Principal",
      "Director",
      "Director",
    ]);
    expect(titleRank("Senior")).toBe(3);
    expect(nextTitle("Director")).toBeNull();
    expect(nextTitle("Associate")).toEqual({ level: 8, title: "Senior" });
  });

  it("gives a larger notebook with each level", () => {
    expect(notebookCapacity(1)).toBe(22);
    expect(notebookCapacity(10)).toBe(40);
  });

  it("promotes only on a level and a recent-quality bar", () => {
    const base = { title: "Associate", recentScores: [2.6, 2.4, 2.5] };
    expect(promotionStatus({ ...base, level: 7 })).toMatchObject({ eligible: false, blockedBy: "level" });
    expect(promotionStatus({ ...base, level: 8 })).toMatchObject({ eligible: true, blockedBy: null });
    expect(promotionStatus({ ...base, level: 8, recentScores: [2.6] })).toMatchObject({
      eligible: false,
      blockedBy: "too_few_ideas",
    });
    expect(promotionStatus({ ...base, level: 9, recentScores: [1.5, 2.0, 2.1] })).toMatchObject({
      eligible: false,
      blockedBy: "quality",
    });
    // Only the last three ideas count.
    expect(promotionStatus({ ...base, level: 8, recentScores: [0.5, 0.5, 2.6, 2.4, 2.5] }).eligible).toBe(
      true,
    );
    expect(promotionStatus({ title: "Director", level: 30, recentScores: [4, 4, 4] }).blockedBy).toBe(
      "top_title",
    );
  });

  it("finds clashing traits on one team", () => {
    const clashes = traitClashes([
      { id: "a", traits: ["Skeptic", "Minimalist"] },
      { id: "b", traits: ["Hype Machine", "Lone Wolf"] },
      { id: "c", traits: ["Tinkerer", "Nervous"] },
    ]);
    expect(clashes).toEqual([{ a: "a", b: "b", traitA: "Skeptic", traitB: "Hype Machine" }]);
    // Every clash in the table is mutual or at least names a real trait.
    for (const trait of Object.values(TRAITS))
      for (const other of trait.clashesWith) expect(TRAITS[other]).toBeDefined();
  });
});

describe("mood", () => {
  const effects = [
    { delta: 8, reason: "Idea of the Round", untilRound: 6 },
    { delta: -8, reason: "Idea rejected", untilRound: 4 },
    { delta: -10, reason: EXHAUSTED_REASON, untilRound: 5 },
  ];

  it("is the sum of the effects still in force, and each runs out", () => {
    expect(moodOf(effects, 4)).toBe(-10);
    expect(moodOf(effects, 5)).toBe(-2);
    expect(moodOf(effects, 6)).toBe(8);
    expect(moodOf(effects, 7)).toBe(0);
    expect(isExhausted(effects, 5)).toBe(true);
    expect(isExhausted(effects, 6)).toBe(false);
  });

  it("moves the pace of XP only, within 20%, and slower while exhausted", () => {
    expect(xpMultiplier(0, false)).toBe(1);
    expect(xpMultiplier(50, false)).toBeCloseTo(1.2);
    expect(xpMultiplier(-50, false)).toBeCloseTo(0.8);
    expect(xpMultiplier(0, true)).toBeCloseTo(0.75);
  });
});

describe("the storyteller", () => {
  const context = (over: Partial<StoryContext> = {}): StoryContext => ({
    roundNumber: 2,
    seasonLength: 10,
    seasonsPerYear: 4,
    lastEventRound: null,
    lastEventType: null,
    towers: [
      { id: "a", name: "Alpha Tower", floors: 2, hackathonOk: true },
      { id: "b", name: "Beta Tower", floors: 3, hackathonOk: false },
    ],
    agents: [
      { id: "x", name: "Xan", towerId: "a", level: 5, title: "Associate", roundsInARow: 2 },
      { id: "y", name: "Yul", towerId: "b", level: 1, title: "Intern", roundsInARow: 9 },
    ],
    otherTowers: [],
    auditeeId: "x",
    ...over,
  });

  it("is seeded: the same round draws the same event", () => {
    for (let i = 0; i < 20; i++) {
      const a = drawStory(context({ roundNumber: 3 }), rngFromString(`s${i}`));
      const b = drawStory(context({ roundNumber: 3 }), rngFromString(`s${i}`));
      expect(a).toEqual(b);
    }
  });

  it("plays at least one event every three rounds, and never two crises in a row", () => {
    for (let world = 0; world < 40; world++) {
      let lastRound: number | null = null;
      let lastType: StoryContext["lastEventType"] = null;
      let quiet = 0;
      let crisesInARow = 0;
      for (let round = 1; round <= 60; round++) {
        const draw = drawStory(
          context({ roundNumber: round, lastEventRound: lastRound, lastEventType: lastType }),
          rngFromString(`w${world}|r${round}`),
        );
        if (!draw) {
          quiet += 1;
          expect(quiet, `world ${world} round ${round}`).toBeLessThan(BALANCE.story.maxGap);
          continue;
        }
        quiet = 0;
        crisesInARow = draw.type === "crisis" ? crisesInARow + 1 : 0;
        expect(crisesInARow, `world ${world} round ${round}`).toBeLessThan(2);
        lastRound = round;
        lastType = draw.type;
      }
    }
  });

  it("deals nothing about coins, rent or a job offer (decision 496)", () => {
    const words = STORY_DECK.flatMap((c) => [c.effect, ...c.lines]).join(" ");
    expect(words).not.toMatch(/coins?\b|revenue|\brent\b|costs? double|repair bill|counter-offer|\bpays?\b/i);
    for (const gone of ["poaching_attempt", "rent_rise", "lucky_find"])
      expect(STORY_DECK.some((c) => c.id === gone)).toBe(false);
  });

  it("plays the calendar's own events in the last week of a quarter and of the year", () => {
    expect(drawStory(context({ roundNumber: 10 }), rngFromString("c"))?.eventId).toBe("crunch_week");
    expect(drawStory(context({ roundNumber: 40 }), rngFromString("c"))?.eventId).toBe("holiday_party");
  });

  it("only draws events it has the people for, and fills every blank", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 600; i++) {
      const draw = drawStory(
        context({ roundNumber: 2 + (i % 7), lastEventRound: 1 }),
        rngFromString(`e${i}`),
      );
      if (!draw) continue;
      seen.add(draw.eventId);
      expect(draw.feedLine).not.toMatch(/[{}]/);
      expect(draw.feedLine.length).toBeGreaterThan(10);
      if (draw.eventId === "burnout") expect(draw.agentId).toBe("y");
      if (draw.eventId === "audit") expect(draw.agentId).toBe("x");
      if (draw.eventId === "mentor_visit") expect(draw.agentId).toBe("y");
    }
    expect(seen.size).toBeGreaterThan(14);
    // With one tower and nobody tired, the events that need a rival or a tired agent never come up.
    for (let i = 0; i < 300; i++) {
      const draw = drawStory(
        context({
          towers: [{ id: "a", name: "Alpha Tower", floors: 2, hackathonOk: false }],
          agents: [{ id: "x", name: "Xan", towerId: "a", level: 5, title: "Associate", roundsInARow: 1 }],
          auditeeId: null,
          lastEventRound: 1,
        }),
        rngFromString(`solo${i}`),
      );
      expect(["rival_trash_talk", "burnout", "audit", "hackathon", "mentor_visit"]).not.toContain(
        draw?.eventId,
      );
    }
  });

  it("keeps every line of the deck clean, with two or three wordings each", () => {
    const fill = (line: string): string =>
      line
        .replaceAll("{tower}", "Ollama Tower")
        .replaceAll("{rival}", "Claude Tower")
        .replaceAll("{agent}", "Bea Okonkwo")
        .replaceAll("{floor}", "3")
        .replaceAll("{n}", "9")
        .replaceAll("{a}", "Pip Lindqvist")
        .replaceAll("{b}", "June Castellanos")
        .replaceAll("{traitA}", "Skeptic")
        .replaceAll("{traitB}", "Hype Machine");
    for (const card of STORY_DECK) {
      expect(card.lines.length, card.id).toBeGreaterThanOrEqual(2);
      expect(card.lines.length, card.id).toBeLessThanOrEqual(3);
      expect(lintUi(card.name, "label").problems, card.id).toEqual([]);
      expect(lintUi(card.effect, "body").problems, card.id).toEqual([]);
      for (const line of card.lines)
        expect(lintUi(fill(line), "flavour").problems, `${card.id}: ${line}`).toEqual([]);
    }
    for (const line of CLASH_LINES) expect(lintUi(fill(line), "flavour").problems, line).toEqual([]);
  });
});

describe("notebooks", () => {
  it("takes at most three operations and never a rewrite", () => {
    const change = planNotebookChange(
      [lesson("L1")],
      [
        { op: "add", text: "Renters won't buy tools they have nowhere to keep." },
        { op: "edit", lessonId: "L1", text: "Stallholders trust cash in hand over a promise." },
        { op: "add", text: "Older customers want a phone number, not an app." },
        { op: "add", text: "A fourth lesson that is one too many this round." },
      ],
      { level: 1, nextId: 2 },
    );
    expect(change.added.map((a) => a.lessonId)).toEqual(["L2", "L3"]);
    expect(change.edited).toEqual([
      { lessonId: "L1", text: "Stallholders trust cash in hand over a promise." },
    ]);
    expect(change.dropped).toEqual([
      { text: "A fourth lesson that is one too many this round.", reason: "too_many" },
    ]);
  });

  it("drops lessons about graders before they are stored, and duplicates and edits to nothing", () => {
    const change = planNotebookChange(
      [lesson("L1", { text: "People pay per use for something they need twice a year." })],
      [
        { op: "add", text: "The judges like a clear price, so always name one." },
        { op: "add", text: "people pay per use for something they need twice a year" },
        { op: "edit", lessonId: "L9", text: "Parents on the school run share lifts." },
      ],
      { level: 1, nextId: 2 },
    );
    expect(change.added).toEqual([]);
    expect(change.dropped.map((d) => d.reason)).toEqual([
      "about_pleasing_graders",
      "duplicate",
      "no_such_lesson",
    ]);
  });

  it("makes room in a full notebook by evicting the lowest net score, oldest first", () => {
    const capacity = notebookCapacity(1);
    const full = Array.from({ length: capacity }, (_, i) =>
      lesson(`L${i + 1}`, { helpful: i === 3 ? 0 : 2, harmful: i === 3 ? 1 : 0, addedRound: i }),
    );
    expect(lessonToEvictWhenFull(full)?.id).toBe("L4");
    const change = planNotebookChange(
      full,
      [{ op: "add", text: "A paper list fails at a hundred people." }],
      {
        level: 1,
        nextId: capacity + 1,
      },
    );
    expect(change.removed).toEqual([{ lessonId: "L4", reason: "full" }]);
    expect(change.added).toHaveLength(1);
    // Ties go to the oldest.
    const tied = [
      lesson("L1", { addedRound: 5 }),
      lesson("L2", { addedRound: 2 }),
      lesson("L3", { addedRound: 9 }),
    ];
    expect(lessonToEvictWhenFull(tied)?.id).toBe("L2");
  });

  it("evicts a harmful lesson only after three uses, at harmful minus helpful of two or more", () => {
    const notebook = [
      lesson("L1", { uses: 2, harmful: 5 }),
      lesson("L2", { uses: 3, harmful: 2, helpful: 1 }),
      lesson("L3", { uses: 3, harmful: 3, helpful: 1 }),
      lesson("L4", { uses: 9, harmful: 0, helpful: 4 }),
    ];
    expect(harmfulLessons(notebook).map((l) => l.id)).toEqual(["L3"]);
  });

  it("moves counters from evidence and the user's decisions only", () => {
    expect(lessonCounterDelta({ kind: "screening", percentile: 80 })).toEqual({ helpful: 1, harmful: 0 });
    expect(lessonCounterDelta({ kind: "screening", percentile: 50 })).toEqual({ helpful: 0, harmful: 0 });
    expect(lessonCounterDelta({ kind: "screening", percentile: 20 })).toEqual({ helpful: 0, harmful: 1 });
    expect(lessonCounterDelta({ kind: "shortlisted" })).toEqual({ helpful: 3, harmful: 0 });
    expect(lessonCounterDelta({ kind: "test", result: "pass" })).toEqual({ helpful: 3, harmful: 0 });
    expect(lessonCounterDelta({ kind: "test", result: "fail" })).toEqual({ helpful: 0, harmful: 3 });
    expect(lessonCounterDelta({ kind: "test", result: "not enough data" })).toEqual({
      helpful: 0,
      harmful: 0,
    });
  });

  it("says nothing about a percentile in a pool under five", () => {
    expect(screeningPercentile(0.5, [0.1, 0.5, 0.9], 5)).toBeNull();
    expect(screeningPercentile(0.9, [0.1, 0.2, 0.3, 0.4, 0.9], 5)).toBe(90);
    expect(screeningPercentile(0.1, [0.1, 0.2, 0.3, 0.4, 0.9], 5)).toBe(10);
  });

  it("shows a drafter lessons without counters, and counts only citations of lessons that exist", () => {
    const notebook = [
      lesson("L1", { helpful: 0 }),
      lesson("L2", { helpful: 3 }),
      lesson("L3", { harmful: 2 }),
    ];
    const shown = lessonsForPrompt(notebook);
    expect(shown.map((l) => l.id)).toEqual(["L2", "L1", "L3"]);
    expect(Object.keys(shown[0] ?? {})).toEqual(["id", "text"]);
    expect(validCitations(notebook, ["l2", "L2", " L9 ", "L3"])).toEqual(["L2", "L3"]);
  });

  it("reports the notebook-off control with an interval, or says there are too few to tell", () => {
    expect(notebookAb([3, 3.2], [2.9], rngFromString("ab")).verdict).toBe("too_few");
    const same = notebookAb(
      [3, 3.1, 2.9, 3.0, 3.2, 2.8, 3.1],
      [3, 3.1, 2.9, 3.0, 3.2, 2.8, 3.0],
      rngFromString("ab"),
    );
    expect(same.verdict).toBe("no_clear_difference");
    expect(same.low).toBeLessThan(0);
    expect(same.high).toBeGreaterThan(0);
    // Only an interval wholly below zero rules a gain out.
    const worse = notebookAb(
      [2, 2.1, 1.9, 2.0, 2.2, 1.8, 2.1],
      [3.5, 3.6, 3.4, 3.5, 3.7, 3.3, 3.6],
      rngFromString("ab"),
    );
    expect(worse.verdict).toBe("rules_out_gain");
    const better = notebookAb(
      [3.5, 3.6, 3.4, 3.5, 3.7, 3.3],
      [2, 2.1, 1.9, 2.0, 2.2, 1.8],
      rngFromString("ab"),
    );
    expect(better.verdict).toBe("notebooks_help");
  });
});

describe("the calendar", () => {
  it("moves with rounds: the seventh round of the second season is Season 2, round 7 of 10", () => {
    expect(calendarLabel(calendarFor(17))).toBe("Season 2, round 7 of 10");
    expect(calendarLabel(calendarFor(1))).toBe("Season 1, round 1 of 10");
    expect(calendarLabel(calendarFor(41))).toBe("Season 5, round 1 of 10");
    expect(calendarFor(10).lastWeek).toBe(true);
    expect(calendarFor(11)).toMatchObject({ week: 1, season: 2, quarter: 2 });
    expect(seasonLabel(5)).toBe("Season 5");
    expect(seasonRounds(3)).toEqual({ first: 21, last: 30 });
  });

  it("is always Monday morning: the week shown is the round running, or the next one to play", () => {
    expect(currentWeek(0, false).week).toBe(1);
    expect(currentWeek(7, true).week).toBe(7);
    expect(currentWeek(7, false).week).toBe(8);
    expect(currentWeek(10, false)).toMatchObject({ week: 1, quarter: 2 });
  });
});

describe("town points and levels", () => {
  const t0 = 1_800_000_000_000;

  it("caps rounds, builds and season ends together at 15 points per 7 real days", () => {
    const town = emptyTown();
    let granted = 0;
    for (let i = 0; i < 12; i++) granted += grantActivityPoints(town, t0 + i * 1000, "round");
    expect(granted).toBe(12);
    // A building is worth 5, but only 3 are left under the cap.
    expect(grantActivityPoints(town, t0 + 20_000, "building")).toBe(3);
    expect(grantActivityPoints(town, t0 + 30_000, "season")).toBe(0);
    expect(grantActivityPoints(town, t0 + 40_000, "round")).toBe(0);
    expect(town.points).toBe(BALANCE.town.weeklyActivityCap);
    // Counted in real days, not game weeks: eight days on, the cap is clear again.
    expect(grantActivityPoints(town, t0 + 8 * DAY_MS, "season")).toBe(10);
    expect(town.pointsLog.some((p) => p.capped)).toBe(true);
  });

  it("gives shortlist points for the first three a season, once per idea", () => {
    const town = emptyTown();
    expect(grantShortlistPoints(town, t0, "i1", 1)).toBe(2);
    expect(grantShortlistPoints(town, t0, "i1", 1)).toBe(0);
    expect(grantShortlistPoints(town, t0, "i2", 1)).toBe(2);
    expect(grantShortlistPoints(town, t0, "i3", 1)).toBe(2);
    expect(grantShortlistPoints(town, t0, "i4", 1)).toBe(0);
    expect(grantShortlistPoints(town, t0, "i5", 2)).toBe(2);
    expect(town.points).toBe(8);
  });

  it("gives the founder profile its points once", () => {
    const town = emptyTown();
    expect(grantProfilePoints(town, t0)).toBe(10);
    expect(grantProfilePoints(town, t0 + 1)).toBe(0);
  });

  it("scores a failed test like a passed one, once per idea, two a week, and nothing for too little data", () => {
    const town = emptyTown();
    expect(grantTestPoints(town, t0, "a", "not enough data")).toBe(0);
    expect(town.testedIdeas).toEqual([]);
    expect(grantTestPoints(town, t0, "a", "fail")).toBe(25);
    expect(grantTestPoints(town, t0 + 1, "a", "pass")).toBe(0);
    expect(grantTestPoints(town, t0 + 2, "b", "pass")).toBe(25);
    // A third idea in the same week is counted as tested but earns no points yet.
    expect(grantTestPoints(town, t0 + 3, "c", "pass")).toBe(0);
    expect(town.testedIdeas).toEqual(["a", "b", "c"]);
    expect(grantTestPoints(town, t0 + WEEK_MS + 10, "d", "fail")).toBe(25);
  });

  it("gives outcome points once per idea, and only 14 days after its test", () => {
    const town = emptyTown();
    expect(grantOutcomePoints(town, t0 + 5 * DAY_MS, "a", t0)).toBe(0);
    expect(town.outcomeIdeas).toEqual(["a"]);
    expect(grantOutcomePoints(town, t0 + 15 * DAY_MS, "a", t0)).toBe(25);
    expect(grantOutcomePoints(town, t0 + 16 * DAY_MS, "a", t0)).toBe(0);
    expect(grantOutcomePoints(town, t0 + 20 * DAY_MS, "b", null)).toBe(0);
  });

  it("needs real tests and outcomes for the top levels, not just points", () => {
    const town = emptyTown();
    town.points = 900;
    expect(earnedLevel(town)).toBe(5);
    town.testedIdeas = ["a"];
    expect(earnedLevel(town)).toBe(6);
    town.outcomeIdeas = ["a"];
    expect(earnedLevel(town)).toBe(7);
    town.testedIdeas = ["a", "b", "c"];
    town.outcomeIdeas = ["a", "b"];
    expect(earnedLevel(town)).toBe(8);
    expect(earnedLevel({ points: 14, testedIdeas: [], outcomeIdeas: [] })).toBe(1);
    expect(earnedLevel({ points: 15, testedIdeas: [], outcomeIdeas: [] })).toBe(2);
  });

  it("widens the gap between levels each time, and reaches Village in a first session", () => {
    const gaps = TOWN_LEVELS.slice(1).map((l, i) => l.points - (TOWN_LEVELS[i]?.points ?? 0));
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] as number);
    // Profile 10, one shortlist 2, three rounds 3.
    expect(10 + 2 + 3).toBeGreaterThanOrEqual(levelInfo(2).points);
    expect(TOWN_LEVELS.map((l) => l.name)).toEqual([
      "Hamlet",
      "Village",
      "Small town",
      "Town",
      "Large town",
      "City",
      "Big city",
      "Metropolis",
    ]);
  });

  it("says what stands between the town and its next level", () => {
    const town = emptyTown();
    town.level = 5;
    town.points = 380;
    expect(nextLevelNeeds(town)).toMatchObject({ points: 20, tests: 1, outcomes: 0 });
    town.level = 8;
    expect(nextLevelNeeds(town)).toBeNull();
  });

  it("opens a ring per level up to the industrial edge, and everything with no score", () => {
    expect(openRings(1, false)).toEqual([0]);
    expect(openRings(2, false)).toEqual([0, 1]);
    expect(openRings(3, false)).toEqual([0, 1, 2]);
    expect(openRings(8, false)).toEqual([0, 1, 2, 3]);
    expect(openRings(1, true)).toEqual([0, 1, 2, 3]);
    expect(townFeatures(1, false)).toEqual([]);
    // Nothing outside the town's square: no river, no sign on a hill (decision 463).
    expect(townFeatures(8, false)).toEqual([
      "street_names",
      "street_lights",
      "second_main_road",
      "taller_towers",
    ]);
    expect(townFeatures(1, true)).toEqual(townFeatures(8, false));
  });

  it("opens every look from the start, the centrepiece once the square stands (decision 230)", () => {
    expect(availableLooks("palette", { level: 1 }).map((o) => o.id)).toEqual(["paper", "seaside"]);
    expect(availableLooks("roof", { level: 1 }).map((o) => o.id)).toEqual(["flat", "pitched"]);
    expect(availableLooks("centrepiece", { level: 4 })).toEqual([]);
    expect(availableLooks("centrepiece", { level: 5 })).toHaveLength(3);
    // "No score" opens every landmark, the square among them.
    expect(availableLooks("centrepiece", { level: 1 }, true)).toHaveLength(3);
  });

  it("writes what each level opens in plain words", () => {
    for (const level of TOWN_LEVELS) {
      expect(level.opens.length).toBeGreaterThan(0);
      expect(lintUi(level.name, "label").problems).toEqual([]);
      for (const line of level.opens) {
        expect(lintUi(line, "label").problems, line).toEqual([]);
        expect(line.toLowerCase()).not.toContain("unlock");
      }
    }
    for (const look of Object.values(LOOKS)) {
      expect(lintUi(look.label, "label").problems).toEqual([]);
      for (const option of look.options) expect(lintUi(option.label, "label").problems).toEqual([]);
    }
    for (const name of RING_NAMES) expect(lintUi(name, "label").problems).toEqual([]);
  });
});

describe("the town: rings, districts, landmarks and buildings", () => {
  const towers = ["claude", "ollama", "mock"];
  const town = generateTown("seed-a", towers);

  it("lays out seven blocks a side with four rings and an industrial edge to the east", () => {
    expect(town.blocks).toBe(7);
    expect(ringOf(3, 3, 7)).toBe(0);
    expect(ringOf(2, 4, 7)).toBe(0);
    expect(ringOf(1, 3, 7)).toBe(1);
    expect(ringOf(0, 0, 7)).toBe(2);
    expect(ringOf(6, 3, 7)).toBe(3);
    expect(new Set(town.lots.map((l) => l.ring))).toEqual(new Set([0, 1, 2, 3]));
    // Parks and homes only in the homes and parks ring.
    for (const lot of town.lots) expect(lot.ambient !== null).toBe(lot.ring === 2);
    expect(town.lots.filter((l) => l.ambient === "park").length).toBeGreaterThan(10);
  });

  it("keeps towers, the pizzeria and the noticeboard downtown at the start", () => {
    for (const plot of town.plots) {
      const bx = Math.floor((plot.x - 1) / 7);
      const by = Math.floor((plot.y - 1) / 7);
      expect(ringOf(bx, by, 7), plot.plotId).toBe(0);
      expect(isRoadCell(town, plot.entrance.x, plot.entrance.y), plot.plotId).toBe(true);
    }
  });

  it("has one downtown, four office quarters, three sides of homes and an industrial edge", () => {
    const districts = districtsFor(7);
    expect(districts.map((d) => d.id)).toEqual([
      "downtown",
      "offices-ne",
      "offices-nw",
      "offices-se",
      "offices-sw",
      "homes-n",
      "homes-s",
      "homes-w",
      "industrial",
    ]);
    for (const lot of town.lots)
      expect(districts.some((d) => d.id === lot.districtId && d.ring === lot.ring)).toBe(true);
    const names = ruleDistrictNames("seed-a", 7);
    expect(names).toEqual(ruleDistrictNames("seed-a", 7));
    expect(names.downtown).toBe("Downtown");
    expect(new Set(Object.values(names)).size).toBeGreaterThan(6);
    // Place names are proper nouns, so they are checked as flavour text, not as labels.
    for (const name of Object.values(names)) expect(lintUi(name, "flavour").problems).toEqual([]);
  });

  it("reserves every landmark site, clear of the towers and of each other, each beside a road", () => {
    const landmarks = landmarksFor(7);
    expect(landmarks.map((l) => l.id)).toEqual([
      "town-hall",
      "grader-lab",
      "data-centre",
      "town-square",
      "test-site",
      "stadium",
      "skyline",
    ]);
    const rects = [
      ...landmarks.map((l) => ({ id: l.id, ...l.rect })),
      { id: "pizzeria-edge", ...pizzeriaAtTheEdge(7) },
      ...generateTown(
        "seed-a",
        Array.from({ length: 12 }, (_, i) => `t${i}`),
      ).plots.map((p) => ({
        id: p.plotId,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
      })),
    ];
    for (const r of rects) {
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++)
          expect(isRoadCell(town, x, y), `${r.id} at ${x},${y}`).toBe(false);
      expect(r.x + r.w, r.id).toBeLessThanOrEqual(town.size);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i] as (typeof rects)[number];
        const b = rects[j] as (typeof rects)[number];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${a.id} and ${b.id}`).toBe(false);
      }
    }
    // The industrial edge holds the lab, the data centre and the pizzeria's second home.
    for (const id of ["grader-lab", "data-centre"]) {
      const l = landmarks.find((x) => x.id === id);
      expect(ringOf(Math.floor(((l?.rect.x ?? 0) - 1) / 7), Math.floor(((l?.rect.y ?? 0) - 1) / 7), 7)).toBe(
        3,
      );
    }
    expect(landmarks.find((l) => l.id === "test-site")?.level).toBe(6);
  });

  it("offers only lots in open rings, never a park or a reserved site", () => {
    const reserved = reservedRects(town, 7);
    const downtown = freeLots(town, [0], []);
    expect(downtown.length).toBeGreaterThan(20);
    for (const lot of downtown) {
      expect(lot.ring).toBe(0);
      for (const r of reserved)
        expect(lot.x < r.x + r.w && r.x < lot.x + lot.w && lot.y < r.y + r.h && r.y < lot.y + lot.h).toBe(
          false,
        );
    }
    expect(freeLots(town, [2], []).every((l) => l.ambient === "home")).toBe(true);
    const taken = downtown.map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h }));
    expect(freeLots(town, [0], taken)).toEqual([]);
  });

  it("puts a building in the ring its kind prefers once that ring is open, and is seeded", () => {
    const a = pickLot(town, [0], [], "work-tools", "s1");
    expect(a?.ring).toBe(0);
    expect(pickLot(town, [0], [], "work-tools", "s1")).toEqual(a);
    expect(pickLot(town, [0, 1], [], "work-tools", "s1")?.ring).toBe(1);
    expect(pickLot(town, [0, 1, 2], [], "education", "s1")?.ring).toBe(2);
    expect(pickLot(town, [], [], "retail", "s1")).toBeNull();
  });

  it("writes a complete building spec from the rule alone, and takes a model's picks only from the enums", () => {
    const lot = pickLot(town, [0], [], "food-drink", "s1");
    if (!lot) throw new Error("no lot");
    const base = {
      worldSeed: "seed-a",
      ideaId: "idea-1",
      title: "Late Bus Bakery",
      category: "food-drink" as const,
      towerId: "ollama",
      lot,
      layout: town,
    };
    const spec = buildingSpecFor(base);
    expect(spec).toEqual(buildingSpecFor(base));
    expect(spec).toMatchObject({
      buildingId: "building-idea-1",
      archetype: "Cafe",
      name: "Late Bus Bakery",
      signText: "Late Bus Bakery",
      sourceIdeaId: "idea-1",
      towerId: "ollama",
      plannedBy: "rule",
      ring: 0,
      districtId: "downtown",
    });
    expect(spec.footprint).toBeGreaterThanOrEqual(1);
    expect(spec.footprint).toBeLessThanOrEqual(4);
    expect(spec.floors).toBeGreaterThanOrEqual(1);
    expect(spec.palette).toEqual(BUILDING_PALETTES[spec.paletteId]);
    expect(isRoadCell(town, spec.entrance.x, spec.entrance.y)).toBe(true);
    const picked = buildingSpecFor({
      ...base,
      choices: {
        name: "The Night Oven",
        signText: "NIGHT OVEN",
        paletteId: "plum",
        roofStyle: "dome",
        floors: 9,
      },
    });
    expect(picked).toMatchObject({
      name: "The Night Oven",
      signText: "NIGHT OVEN",
      paletteId: "plum",
      roofStyle: "dome",
      floors: 5,
      plannedBy: "model",
    });
    // A palette that isn't on the list falls back to the rule's.
    expect(
      BUILDING_PALETTES[buildingSpecFor({ ...base, choices: { paletteId: "neon" } }).paletteId],
    ).toBeDefined();
  });

  it("builds in four rounds: surveyed, foundation, frame, facade, complete", () => {
    const stages: string[] = [];
    let progress = 0;
    stages.push(stageFor(progress));
    for (let round = 0; round < BALANCE.town.constructionRounds; round++) {
      progress = advanceConstruction(progress);
      stages.push(stageFor(progress));
    }
    expect(stages).toEqual(["surveyed", "foundation", "frame", "facade", "complete"]);
    expect(progress).toBe(1);
    expect(advanceConstruction(1)).toBe(1);
  });
});

describe("seasons and reviews", () => {
  it("grades sections as bands against what is expected, so a whole tower can get A's", () => {
    expect(bandFor(2.8, 2.3)).toBe("A");
    expect(bandFor(2.3, 2.3)).toBe("B");
    expect(bandFor(1.9, 2.3)).toBe("C");
    expect(bandFor(1.2, 2.3)).toBe("D");
    expect(bandFor(0.5, 2.3)).toBe("F");
    expect(overallOf(["A", "A", "A", "A"])).toBe("A");
    expect(overallOf(["A", "C", "B", "B"])).toBe("B");
    expect(["A", "B", "C", "D", "F"].map((l) => verdictFor(l as "A"))).toEqual([
      "Exceeds",
      "Meets",
      "Meets",
      "Needs Improvement",
      "PIP",
    ]);
  });

  it("moves a share price with the change in league points, within a cap and above a floor", () => {
    const tower = { sharePrice: [100] };
    expect(nextSharePrice(tower, 30, null)).toBe(100);
    expect(nextSharePrice(tower, 40, 30)).toBeCloseTo(115);
    expect(nextSharePrice(tower, 20, 30)).toBeCloseTo(85);
    expect(nextSharePrice(tower, 500, 30)).toBeCloseTo(135);
    expect(nextSharePrice({ sharePrice: [12] }, 0, 500)).toBe(BALANCE.sharePrice.floor);
  });

  it("keeps award names and descriptions clean, season awards included", () => {
    for (const [name, description] of Object.entries(AWARD_DESCRIPTIONS)) {
      expect(lintUi(name, "label").problems, name).toEqual([]);
      expect(lintUi(description, "body").problems, description).toEqual([]);
    }
    expect(Object.keys(AWARD_DESCRIPTIONS)).toContain("Fairest Grader");
  });
});

describe("hiring", () => {
  it("generates candidates on the cast's pattern: seeded, two traits that don't clash, plain words", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const c = generateCandidate("world-1", i);
      expect(generateCandidate("world-1", i)).toEqual(c);
      seen.add(c.profile.name);
      expect(c.profile.traits).toHaveLength(2);
      const [a, b] = c.profile.traits as [keyof typeof TRAITS, keyof typeof TRAITS];
      expect(a).not.toBe(b);
      expect(TRAITS[a].clashesWith).not.toContain(b);
      expect(TRAITS[b].clashesWith).not.toContain(a);
      expect(c.profile).toMatchObject({ role: "staff", title: "Intern", level: 1 });
      for (const text of [c.profile.bio, c.profile.voice, c.profile.angle]) {
        const result = lintGenerated(text);
        expect(result.hits.map((h) => `${h.ruleId} in "${text}"`)).toEqual([]);
      }
      // None of the stock names models overuse.
      expect(c.profile.name).not.toMatch(/Elara|Kael|Lyra|Seraphina/);
    }
    expect(seen.size).toBeGreaterThan(25);
  });

  it("offers the spare hires first, three at a time", () => {
    const state = { world: { seed: "w" }, agents: {} } as never;
    const first = candidatesFor(state);
    expect(first.map((c) => c.id)).toEqual(SPARE_HIRES.slice(0, 3).map((h) => h.id));
    expect(first.every((c) => c.source === "pool")).toBe(true);
    // With the pool gone, generated candidates take over.
    const taken = Object.fromEntries(SPARE_HIRES.map((h) => [h.id, {}]));
    const later = candidatesFor({ world: { seed: "w" }, agents: taken } as never);
    expect(later).toHaveLength(3);
    expect(later.every((c) => c.source === "generated")).toBe(true);
  });
});

describe("a season worked out again from later answers (13)", () => {
  const LETTERS = { originality: "B", usefulness: "B" };
  /** Ten rounds by two AIs, the first ahead by its grades; nobody has answered anything yet. */
  const world = () => {
    const state = initialState();
    const towers = ["ahead", "behind"];
    for (const id of towers)
      state.towers[id] = { id, name: `${id} Tower`, agentIds: [], floors: 1, sharePrice: [100] } as never;
    for (let n = 1; n <= 10; n++) {
      const ideaIds = towers.map((t) => `${t}-${n}`);
      state.roundOrder.push(`r${n}`);
      state.rounds[`r${n}`] = {
        id: `r${n}`,
        number: n,
        status: "finished",
        towers,
        ideaIds,
        roster: [],
        usage: {},
        summary: null,
      } as never;
      for (const t of towers)
        state.ideas[`${t}-${n}`] = {
          id: `${t}-${n}`,
          roundId: `r${n}`,
          towerId: t,
          agentId: `by-${t}`,
          mergedInto: null,
          score: { overall: t === "ahead" ? 3 : 2.5, dimLetters: LETTERS },
          vote: "none",
          status: "none",
          decision: null,
          buildingId: null,
          evidence: { checklist: null },
          current: { title: t },
        } as never;
    }
    return state;
  };
  const end = (state: WorldState, season = 1): void => {
    const payload = seasonEndPayload(state, season);
    state.game.seasons.push({ ...payload, endedAt: season });
    for (const row of payload.standings) state.towers[row.towerId]?.sharePrice.push(row.sharePrice);
  };

  it("changes who won, and nothing where nothing was said since", () => {
    const state = world();
    end(state);
    const record = state.game.seasons[0] as WorldState["game"]["seasons"][number];
    expect(record.standings.map((s) => s.towerId)).toEqual(["ahead", "behind"]);
    expect(seasonAgain(state, record)).toBeNull();
    for (let n = 1; n <= 10; n++) (state.ideas[`behind-${n}`] as IdeaState).vote = "up";
    const again = seasonAgain(state, record);
    expect(again?.standings.map((s) => [s.towerId, s.position, s.userPicks])).toEqual([
      ["behind", 1, 10],
      ["ahead", 2, 0],
    ]);
    expect(again?.awards.find((a) => a.award === "Tower of the Season")?.towerId).toBe("behind");
  });

  it("is set against the season before it, and never against itself", () => {
    const state = world();
    end(state);
    const record = state.game.seasons[0] as WorldState["game"]["seasons"][number];
    for (let n = 1; n <= 10; n++) (state.ideas[`ahead-${n}`] as IdeaState).vote = "up";
    // A first season has no price to move from, however often it is worked out.
    expect(seasonAgain(state, record)?.standings.map((s) => s.sharePrice)).toEqual([100, 100]);
  });
});
