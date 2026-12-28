import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type AppEvent,
  gradePoints,
  type IdeaGrade,
  type Letter,
  letterToPoints,
  ROSTER_GAP_MIN,
  ROSTER_MIN,
  type RosterRow,
  reduceEvents,
  rosterCounts,
  rosterLeague,
  rosterMatrix,
  rosterRows,
  sortRoster,
  t90,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config";

/**
 * The Agents page reads one selector: everyone on staff, the office's grades of their ideas, and
 * how each grades beside the others on the same ideas. Checked on the recorded season, and on
 * grades set by hand where the sums can be done on paper.
 */

const season = (): WorldState =>
  reduceEvents(
    readFileSync(path.join(REPO_ROOT, "fixtures", "events", "season-one.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as AppEvent),
  );

const flat = (letter: Letter): IdeaGrade["grades"] => ({
  originality: { reason: "", letter },
  usefulness: { reason: "", letter },
  doability: { reason: "", letter },
  wow: { reason: "", letter },
});

describe("everyone on staff, in one list", () => {
  it("lists each person on staff once, in office order, with the grades the office gave their ideas", () => {
    const state = season();
    const rows = rosterRows(state);
    const staff = state.towerOrder.flatMap((id) =>
      (state.towers[id]?.agentIds ?? []).filter((a) => state.agents[a]?.active),
    );
    expect(rows.map((r) => r.agentId)).toEqual(staff);
    expect(new Set(rows.map((r) => r.agentId)).size).toBe(rows.length);

    const league = rosterLeague(state);
    for (const row of rows) {
      const mine = Object.values(state.ideas).filter(
        (i) => i.agentId === row.agentId && i.score && state.rounds[i.roundId]?.league === league,
      );
      expect(row.graded).toHaveLength(mine.length);
      // Oldest first: the strip reads left to right in time.
      expect(row.graded.map((g) => g.round)).toEqual(
        [...row.graded.map((g) => g.round)].sort((a, b) => a - b),
      );
      for (const g of row.graded) expect(g.points).toBe(letterToPoints(g.letter));
    }
    // The season was played on the practice tower, so somebody has grades.
    expect(rows.some((r) => r.graded.length >= ROSTER_MIN)).toBe(true);
  });

  it("gives no typical grade on fewer than three grades, and sets no grader beside the others on fewer than five", () => {
    const rows = rosterRows(season());
    for (const row of rows) {
      expect(row.typical === null).toBe(row.graded.length < ROSTER_MIN);
      expect(row.gap === null).toBe(row.compared < ROSTER_GAP_MIN);
      expect(row.lean === null).toBe(row.gap === null);
      expect(row.gapSpread === null).toBe(row.gap === null);
      if (row.gap !== null && row.gapSpread !== null) {
        expect(row.gapSpread).toBeGreaterThanOrEqual(0);
        // Harsher or kinder only when the whole interval is on one side of nought.
        if (row.lean === "harsher") expect(row.gap + row.gapSpread).toBeLessThan(0);
        if (row.lean === "kinder") expect(row.gap - row.gapSpread).toBeGreaterThan(0);
        if (row.lean === "level") {
          expect(row.gap - row.gapSpread).toBeLessThanOrEqual(0);
          expect(row.gap + row.gapSpread).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("works a grader's difference out against the others on the same ideas, by hand", () => {
    const state = season();
    const rows = rosterRows(state);
    const league = rosterLeague(state);
    const grader = rows.find((r) => r.compared >= ROSTER_GAP_MIN) as RosterRow;
    expect(grader).toBeDefined();
    // Set this grader a whole letter under everyone else on every idea it graded.
    for (const idea of Object.values(state.ideas)) {
      if (state.rounds[idea.roundId]?.league !== league) continue;
      if (!idea.grades.some((g) => g.graderId === grader.agentId)) continue;
      for (const grade of idea.grades) grade.grades = flat(grade.graderId === grader.agentId ? "C" : "B");
    }
    const after = rosterRows(state).find((r) => r.agentId === grader.agentId) as RosterRow;
    expect(after.gap).toBeCloseTo(-1, 6);
    // Every difference the same: the interval still has a width, since a grade moves in steps.
    expect(after.gapSpread).toBeCloseTo((t90(after.compared - 1) * 0.15) / Math.sqrt(after.compared), 6);
    expect(after.gapSpread as number).toBeGreaterThan(0);
    expect(after.lean).toBe("harsher");
    for (const g of after.gave.filter((x) => x.gap !== null)) {
      expect(g.letter).toBe("C");
      expect(g.others).toBe("B");
      expect(g.gap).toBeCloseTo(-1, 6);
    }
    // Newest first: what it gave reads from the latest round back.
    expect(after.gave.map((g) => g.round)).toEqual([...after.gave.map((g) => g.round)].sort((a, b) => b - a));
  });

  it("calls a grader level when five mixed differences straddle nought, with Student's t for the width", () => {
    const state = season();
    const league = rosterLeague(state);
    const grader = rosterRows(state).find((r) => r.compared >= ROSTER_GAP_MIN) as RosterRow;
    // Five ideas only, the others all on B: this grader a step under, two steps under, a step
    // over, and level twice. By hand: mean -0.14, standard deviation 0.378, t on 4 = 2.132.
    const mine: Letter[] = ["B-", "C+", "B+", "B", "B"];
    let used = 0;
    for (const idea of Object.values(state.ideas)) {
      if (state.rounds[idea.roundId]?.league !== league) continue;
      if (!idea.grades.some((g) => g.graderId === grader.agentId)) continue;
      if (used >= mine.length) {
        idea.grades = idea.grades.filter((g) => g.graderId !== grader.agentId);
        continue;
      }
      for (const grade of idea.grades)
        grade.grades = flat(grade.graderId === grader.agentId ? (mine[used] as Letter) : "B");
      used += 1;
    }
    const after = rosterRows(state).find((r) => r.agentId === grader.agentId) as RosterRow;
    expect(after.compared).toBe(5);
    expect(after.gap).toBeCloseTo(-0.14, 6);
    expect(after.gapSpread).toBeCloseTo((2.132 * 0.3782) / Math.sqrt(5), 3);
    expect(after.lean).toBe("level");
    // The normal curve's 1.645 would have drawn that bar a quarter narrower.
    expect(t90(4)).toBeCloseTo(2.132, 3);
    expect(t90(2)).toBeCloseTo(2.92, 3);
    expect(t90(30)).toBeCloseTo(1.697, 3);
    expect(t90(60)).toBeCloseTo(1.671, 2);
    expect(t90(100000)).toBeCloseTo(1.645, 3);
    for (let df = 1; df < 200; df++) expect(t90(df)).toBeGreaterThanOrEqual(t90(df + 1));
  });

  it("gives no figure on four compared grades, however far apart", () => {
    const state = season();
    const league = rosterLeague(state);
    const grader = rosterRows(state).find((r) => r.compared >= ROSTER_GAP_MIN) as RosterRow;
    let used = 0;
    for (const idea of Object.values(state.ideas)) {
      if (state.rounds[idea.roundId]?.league !== league) continue;
      if (!idea.grades.some((g) => g.graderId === grader.agentId)) continue;
      if (used >= 4) idea.grades = idea.grades.filter((g) => g.graderId !== grader.agentId);
      else
        for (const grade of idea.grades) grade.grades = flat(grade.graderId === grader.agentId ? "F" : "A");
      used += 1;
    }
    const after = rosterRows(state).find((r) => r.agentId === grader.agentId) as RosterRow;
    expect(after.compared).toBe(4);
    expect(after.gap).toBeNull();
    expect(after.lean).toBeNull();
    // What it gave is still listed, each beside the others.
    expect(after.gave.filter((g) => g.gap !== null)).toHaveLength(4);
  });

  it("reads one grade as the mean over the rubric's dimensions", () => {
    const grade = { grades: { ...flat("B"), wow: { reason: "", letter: "A" as Letter } } } as IdeaGrade;
    expect(gradePoints(grade)).toBeCloseTo((3 + 3 + 3 + 4) / 4, 6);
  });

  it("never mixes practice grades with real ones", () => {
    const state = season();
    expect(rosterLeague(state)).toBe("mock");
    const real = rosterRows(state, "real");
    expect(real.length).toBe(rosterRows(state).length);
    for (const row of real) {
      expect(row.graded).toEqual([]);
      expect(row.gave).toEqual([]);
      expect(row.typical).toBeNull();
    }
  });

  it("says who cannot work, and why: not set up where the tower was never connected, blocked where it stopped", () => {
    const state = season();
    const tower = state.towers.ollama as NonNullable<typeof state.towers.ollama>;
    // Claude is there; Ollama never was.
    const claude = state.towers.claude as NonNullable<typeof state.towers.claude>;
    claude.status = "open";
    const rows = rosterRows(state);
    const there = rows.filter((r) => r.towerId === tower.id);
    expect(there.length).toBeGreaterThan(0);
    // The local tower never answered a call: its people are waiting on set-up, which is not a fault.
    for (const row of there) {
      expect(row.status).toBe("off");
      // Two words on the row, the sentence kept for when it is asked for.
      expect(row.doing).toBe("Power cut");
      expect(row.why).toBe(tower.statusReason);
    }
    expect(rows.filter((r) => r.towerId !== tower.id).every((r) => r.status !== "off")).toBe(true);
    const counts = rosterCounts(rows);
    expect(counts.off).toBe(there.length);
    expect(counts.working + counts.waiting + counts.idle + counts.blocked + counts.off).toBe(rows.length);

    // Once it has worked, the same power cut is something that went wrong.
    tower.totals.calls = 4;
    const stopped = rosterRows(state).filter((r) => r.towerId === tower.id);
    for (const row of stopped) {
      expect(row.status).toBe("blocked");
      expect(row.why).toBe(tower.statusReason);
    }
    expect(rosterCounts(rosterRows(state)).off).toBe(0);
  });

  it("sorts by any column, and puts a row with no figure last whichever way the column runs", () => {
    const state = season();
    const rows = rosterRows(state);
    const order = state.towerOrder;
    const names = sortRoster(rows, { key: "name", dir: "up" }, order).map((r) => r.name.toLowerCase());
    expect(names).toEqual([...names].sort());

    for (const dir of ["up", "down"] as const) {
      const byGap = sortRoster(rows, { key: "gap", dir }, order);
      const firstNull = byGap.findIndex((r) => r.gap === null);
      if (firstNull !== -1) expect(byGap.slice(firstNull).every((r) => r.gap === null)).toBe(true);
      const figures = byGap.filter((r) => r.gap !== null).map((r) => r.gap as number);
      expect(figures).toEqual([...figures].sort((a, b) => (dir === "up" ? a - b : b - a)));
      expect(byGap).toHaveLength(rows.length);
    }
    // Status runs from who needs something first (blocked, waiting, working, idle), and people
    // whose tower was never set up come last: they are nothing to act on in a hurry.
    const byStatus = sortRoster(rows, { key: "status", dir: "up" }, order).map((r) => r.status);
    expect(byStatus.at(-1)).toBe("off");
    expect(byStatus.indexOf("off")).toBeGreaterThan(byStatus.lastIndexOf("idle"));
    // A sort does not change the rows it was given.
    expect(rows.map((r) => r.agentId)).toEqual(rosterRows(state).map((r) => r.agentId));
  });

  it("lays out who graded whom: every grader that gave a grade, every author that got one, no one grading themselves", () => {
    const state = season();
    const { authors, graders } = rosterMatrix(state);
    expect(authors.length).toBeGreaterThan(0);
    expect(graders.length).toBeGreaterThan(0);
    for (const grader of graders) {
      expect(grader.cells[grader.id]).toBeUndefined();
      for (const [authorId, cell] of Object.entries(grader.cells)) {
        expect(authors.some((a) => a.id === authorId)).toBe(true);
        expect(cell.count).toBeGreaterThan(0);
        // A middle grade only from enough ideas, as every other figure on the page.
        expect(cell.letter === null).toBe(cell.count < ROSTER_MIN);
      }
    }
    // Staff first in office order, then the jury.
    const kinds = graders.map((g) => g.kind);
    expect(kinds.lastIndexOf("peer")).toBeLessThan(
      kinds.includes("jury") ? kinds.indexOf("jury") : kinds.length,
    );
  });
});
