import {
  type AppEvent,
  generateTown,
  gradingRoom,
  labRoom,
  landmarkPlot,
  landmarksFor,
  reduceEvents,
  townScene,
  townThings,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import cloudTowers from "../../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import { buildThingsModel, LAB_ID, labLook, layoutOf, roomsKey } from "./model";

const FIXTURES: Record<string, string> = {
  "first-round": firstRound,
  "season-one": seasonOne,
  "cloud-towers": cloudTowers,
};

function fixture(name: string): WorldState {
  const events = (FIXTURES[name] ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent);
  return reduceEvents(events);
}

/** No fixture reaches level 4: a town made up to have the level's landmarks. */
function withLandmarks(state: WorldState): WorldState {
  state.town.level = 4;
  state.town.blocks = Math.max(7, state.town.blocks);
  const layout = generateTown(state.world?.seed ?? "", state.towerOrder, state.town.blocks);
  for (const landmark of landmarksFor(state.town.blocks))
    if (landmark.level <= 4) state.plots[`plot-landmark-${landmark.id}`] = landmarkPlot(layout, landmark);
  return state;
}

describe("what the rooms hold", () => {
  it("reads a first round: one desk, a card for each idea, the held-out judges' spread", () => {
    const room = gradingRoom(fixture("first-round"));
    expect(room.round).toBe(1);
    expect(room.desks).toHaveLength(1);
    expect(room.cards).toHaveLength(4);
    expect(new Set(room.cards.map((c) => c.key)).size).toBe(4);
    for (const card of room.cards) expect(card.key).toMatch(/^X[0-9A-Z]{3}$/);
    expect(room.heldout.status).toBe("run");
    expect(room.heldout.judges).toBe(2);
    expect(room.heldout.lowest).not.toBeNull();
    expect(room.caught).toEqual({ runs: 1, caught: 1, missed: 0 });
  });

  it("reads a season: the misses beside what was caught, and the office vote against the held-out judges", () => {
    const state = fixture("season-one");
    const room = gradingRoom(state);
    expect(room.round).toBe(10);
    expect(room.caught.caught).toBe(8);
    expect(room.caught.missed).toBe(2);
    const lab = labRoom(state);
    expect(lab.board).toEqual([]);
    // The fixture's own number: it moves when the recorded season does (last regenerated when each AI opened with
    // four people, decision 590: whoever joins in the season is somebody else since).
    expect(lab.gap?.gap).toBeCloseTo(-0.344, 2);
  });

  it("gives every judge of a town with three towers a desk", () => {
    const room = gradingRoom(fixture("cloud-towers"));
    expect(room.desks).toHaveLength(3);
    expect(room.heldout.status).toBe("not_run");
    // Each has other families to agree with, and an anchor counts once however often it was graded.
    for (const desk of room.desks) {
      expect(desk.standing.kind).toBe("anchors");
      if (desk.standing.kind === "anchors") expect(desk.standing.of).toBeLessThanOrEqual(room.anchors.length);
    }
  });

  it("has nothing to show before the first round", () => {
    const state = reduceEvents([]);
    const room = gradingRoom(state);
    expect(room.round).toBeNull();
    expect(room.cards).toEqual([]);
    expect(labRoom(state).board).toEqual([]);
  });

  it("takes a judge's standing from the lab once the lab has measured its model", () => {
    const state = fixture("cloud-towers");
    const judge = Object.values(state.judges).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!judge) throw new Error("no judge");
    const setup = {
      label: "A judge",
      family: judge.family,
      judgeModel: judge.model,
      auc: { value: 0.71, low: 0.6, high: 0.82 },
      items: 240,
      beatsBaseline: false,
    };
    state.lab.runs.push({
      setups: [setup],
      susceptibility: [{ sanitisedRise: 0.9 }, { sanitisedRise: 0.1 }],
    } as unknown as WorldState["lab"]["runs"][number]);
    const room = gradingRoom(state);
    expect(room.desks[0]?.standing).toMatchObject({ kind: "measured", auc: 0.71, items: 240 });
    const lab = labRoom(state);
    expect(lab.fooled).toBe(1);
    expect(room.desks[0]?.standing).toMatchObject({ low: 0.6, high: 0.82, beatsBaseline: false });
    expect(lab.board[0]).toMatchObject({ label: "A judge", auc: 0.71, items: 240, beatsBaseline: false });
  });

  it("gives no standing from a lab run cut short by failed calls, and the board has it as unfinished", () => {
    const state = fixture("cloud-towers");
    const judge = Object.values(state.judges).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!judge) throw new Error("no judge");
    state.lab.runs.push({
      setups: [
        {
          label: "A judge",
          family: judge.family,
          judgeModel: judge.model,
          auc: { value: 0.65, low: 0.4, high: 0.85 },
          items: 17,
          beatsBaseline: false,
          failedShare: 0.94,
        },
      ],
      susceptibility: [],
    } as unknown as WorldState["lab"]["runs"][number]);
    const room = gradingRoom(state);
    expect(room.desks[0]?.standing.kind).not.toBe("measured");
    expect(labRoom(state).board[0]?.unfinished).toBeCloseTo(0.94, 6);
  });
});

describe("the landmarks in the town's model (decision 201)", () => {
  it("draws scenery but gives it nothing to click: only the lab and the test site are things (decision 430)", () => {
    const state = fixture("cloud-towers");
    state.town.level = 8;
    state.town.blocks = Math.max(9, state.town.blocks);
    const layout = generateTown(state.world?.seed ?? "", state.towerOrder, state.town.blocks);
    for (const landmark of landmarksFor(state.town.blocks))
      state.plots[`plot-landmark-${landmark.id}`] = landmarkPlot(layout, landmark);
    const built = layoutOf(state);
    if (!built) throw new Error("no layout");
    const model = buildThingsModel(state, built);
    for (const id of ["stadium", "skyline", "town-square", "town-hall", "data-centre"]) {
      expect(
        model.proxies.some((p) => p.id === id),
        id,
      ).toBe(false);
      expect(
        townThings(state).some((t) => t.refId === id),
        id,
      ).toBe(false);
    }
    expect(model.proxies.some((p) => p.id === "grader-lab")).toBe(true);
  });
});

describe("the Grader lab in the town's model", () => {
  it("has no rooms to read before the town has the lab", () => {
    const state = fixture("season-one");
    expect(roomsKey(state, townScene(state))).toBeNull();
    const layout = layoutOf(state);
    if (!layout) throw new Error("no layout");
    expect(buildThingsModel(state, layout).anchors.has(LAB_ID)).toBe(false);
  });

  it("stands where its plot is, with a desk for each judge, and is redrawn when a round ends", () => {
    const state = withLandmarks(fixture("cloud-towers"));
    const layout = layoutOf(state);
    if (!layout) throw new Error("no layout");
    const model = buildThingsModel(state, layout);
    const anchor = model.anchors.get(LAB_ID);
    expect(anchor).toBeDefined();
    expect(anchor).toMatchObject({ w: 3, d: 3 });
    const scene = townScene(state);
    const before = roomsKey(state, scene);
    expect(before).not.toBeNull();
    state.anchorGrades.push({ ...(state.anchorGrades[0] as WorldState["anchorGrades"][number]) });
    expect(roomsKey(state, scene)).not.toBe(before);
    const look = labLook(gradingRoom(state), labRoom(state), scene);
    expect(look.desks).toHaveLength(3);
    for (const desk of look.desks) expect(desk.colour).toMatch(/^#[0-9a-f]{6}$/i);
    for (const card of look.cards) expect(card.dots.length).toBeGreaterThan(0);
  });
});
