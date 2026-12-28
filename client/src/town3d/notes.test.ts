import {
  type AppEvent,
  applyEvent,
  BALANCE,
  type IdeaState,
  initialState,
  reduceEvents,
  seatsOf,
  type TowerSpec,
  type TownScene,
  townScene,
  type Whiteboard,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import cloudTowers from "../../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import { BOARD, boardSpot, buildNotes, DESK_SOLID, platesFor, seatSpot } from "./build-towers";
import { buildThingsModel, layoutOf, type TowerFrame, thingsKey, turn } from "./model";
import {
  NOTE,
  NOTE_LEAN,
  type NoteModel,
  noteReach,
  noteSlot,
  notesKey,
  notesModel,
  noteTilt,
} from "./notes";
import { HOME_AZ } from "./rig";

const FIXTURES: Record<string, string> = {
  "first-round": firstRound,
  "season-one": seasonOne,
  "cloud-towers": cloudTowers,
};
const NAMES = Object.keys(FIXTURES);
const SHAPES = ["slab", "garage", "campus", "wedge", "arcade", "lab", "depot", "block"];
const TURNS = [0, Math.PI / 2, Math.PI, -Math.PI / 2];

function events(name: string): AppEvent[] {
  return (FIXTURES[name] ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent);
}

const upTo = (log: AppEvent[], seq: number): WorldState => reduceEvents(log.filter((e) => e.seq <= seq));

/** The last event of the first round while it is still running: every pitch is on a board. */
function lateInRound(log: AppEvent[]): number {
  const end = log.find((e) => e.type === "round.finished");
  if (!end) throw new Error("the fixture has no finished round");
  return end.seq - 1;
}

function framesOf(state: WorldState): TowerFrame[] {
  const layout = layoutOf(state);
  if (!layout) throw new Error("no town");
  const things = buildThingsModel(state, layout);
  things.solid?.dispose();
  things.glow?.dispose();
  things.night?.dispose();
  return things.towers;
}

const boardKey = (n: { towerId: string; floor: number }): string => `${n.towerId}|${n.floor}`;

/** Every note whole on its board's panel, and no two on one board touching, however they lean. */
function expectTidy(notes: NoteModel[], where: string): void {
  for (const n of notes) {
    const reach = noteReach(n.size, n.tilt);
    expect(n.size, where).toBeGreaterThan(0.02);
    expect(Math.abs(n.u) + reach, `${where}: ${n.ideaId} across`).toBeLessThanOrEqual(BOARD.w / 2 + 1e-9);
    expect(n.v - reach, `${where}: ${n.ideaId} bottom`).toBeGreaterThanOrEqual(-1e-9);
    expect(n.v + reach, `${where}: ${n.ideaId} top`).toBeLessThanOrEqual(BOARD.h + 1e-9);
  }
  for (const a of notes)
    for (const b of notes) {
      if (a === b || boardKey(a) !== boardKey(b)) continue;
      const room = noteReach(a.size, a.tilt) + noteReach(b.size, b.tilt);
      const apart = Math.abs(a.u - b.u) >= room - 1e-9 || Math.abs(a.v - b.v) >= room - 1e-9;
      expect(apart, `${where}: ${a.ideaId} and ${b.ideaId} overlap`).toBe(true);
    }
}

/** Each note is on its own floor's board in the world, not only in the board's own measure. */
function expectOnBoards(notes: NoteModel[], frames: TowerFrame[], where: string): void {
  for (const n of notes) {
    const frame = frames.find((f) => f.spec.towerId === n.towerId) as TowerFrame;
    const spot = boardSpot(frame.spec.shape, n.floor, frame.spec.floors, frame.ry);
    // Back into the tower's own frame.
    const local = turn(n.x - frame.x, n.z - frame.z, -frame.ry);
    expect(local.z, `${where}: ${n.ideaId} off its board's face`).toBeCloseTo(spot.z, 6);
    expect(Math.abs(local.x - spot.x), where).toBeLessThanOrEqual(BOARD.w / 2);
    expect(n.y, where).toBeGreaterThan(spot.y + BOARD.lift);
    expect(n.y, where).toBeLessThan(spot.y + BOARD.lift + BOARD.h);
    expect(n.ry).toBe(frame.ry);
  }
}

describe("notes on the whiteboards", () => {
  for (const name of NAMES) {
    it(`${name}: no notes when no round runs`, () => {
      const log = events(name);
      const start = log.find((e) => e.type === "round.started") as AppEvent;
      for (const state of [upTo(log, start.seq - 1), reduceEvents(log)]) {
        const scene = townScene(state);
        expect(scene.whiteboards).toEqual([]);
        expect(notesModel(scene, framesOf(state))).toEqual([]);
        expect(notesKey(scene)).toBe("");
      }
      expect(buildNotes([])).toBeNull();
    });

    it(`${name}: one note for each pitch while a round runs, each in a place of its own that it keeps`, () => {
      const state = initialState();
      let frames: TowerFrame[] = [];
      let placed = new Map<string, NoteModel>();
      let checked = 0;
      for (const event of events(name)) {
        applyEvent(state, event);
        if (event.type === "round.started") {
          frames = framesOf(state);
          placed = new Map();
        }
        if (
          event.type !== "idea.drafted" &&
          event.type !== "idea.merged" &&
          event.type !== "round.step_started"
        )
          continue;
        const where = `${name} at ${event.seq}`;
        const scene = townScene(state);
        const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
        const pitches =
          round?.status === "running"
            ? round.ideaIds.map((id) => state.ideas[id] as IdeaState).filter((i) => i.mergedInto === null)
            : [];
        const notes = notesModel(scene, frames);
        expect(
          notes.map((n) => n.ideaId),
          where,
        ).toEqual(pitches.map((i) => i.id));
        expectTidy(notes, where);
        expectOnBoards(notes, frames, where);
        for (const n of notes) {
          const before = placed.get(n.ideaId);
          if (before) expect(n, `${where}: ${n.ideaId} moved`).toEqual(before);
          placed.set(n.ideaId, n);
        }
        checked += notes.length;
      }
      expect(checked).toBeGreaterThan(0);
    });

    it(`${name}: a note is in its author's colour, on the board of the floor its author sits on`, () => {
      const log = events(name);
      const state = upTo(log, lateInRound(log));
      const scene = townScene(state);
      expect(scene.whiteboards.length).toBeGreaterThan(0);
      for (const note of scene.whiteboards) {
        const seat = scene.seats.find((s) => s.agentId === note.agentId);
        expect(seat?.towerId).toBe(note.towerId);
        expect(note.floor).toBe(seat?.floor);
        expect(note.column).toBe((seat?.desk ?? 0) - 1);
        expect(note.row).toBe(0);
        expect(note.colour).toBe(seat?.look.palette[0]);
      }
    });

    it(`${name}: the same events give the same notes`, () => {
      const log = events(name);
      const at = lateInRound(log);
      const one = upTo(log, at);
      const two = upTo(log, at);
      const notes = notesModel(townScene(one), framesOf(one));
      expect(notes.length).toBeGreaterThan(0);
      expect(notesModel(townScene(two), framesOf(two))).toEqual(notes);
      expect(notesKey(townScene(two))).toBe(notesKey(townScene(one)));
      // Asked again of the same state, nothing has shifted.
      expect(notesModel(townScene(one), framesOf(one))).toEqual(notes);
    });
  }

  it("a pitch does not rebuild the town: the board is part of the tower and the notes are their own mesh", () => {
    const log = events("first-round");
    const first = log.find((e) => e.type === "idea.drafted") as AppEvent;
    const before = upTo(log, first.seq - 1);
    const after = upTo(log, first.seq);
    expect(thingsKey(after, townScene(after))).toBe(thingsKey(before, townScene(before)));
    expect(notesKey(townScene(after))).not.toBe(notesKey(townScene(before)));
    const notes = notesModel(townScene(after), framesOf(after));
    expect(notes).toHaveLength(1);
    // A square pushed through its board: twelve triangles, in its colour.
    const geometry = buildNotes(notes);
    expect(geometry?.getAttribute("position").count).toBe(36);
    expect(geometry?.getAttribute("color").count).toBe(36);
    geometry?.computeBoundingBox();
    const box = geometry?.boundingBox;
    const note = notes[0] as NoteModel;
    expect(box?.min.y).toBeGreaterThan(note.y - NOTE);
    expect(box?.max.y).toBeLessThan(note.y + NOTE);
    expect(box && box.max.x - box.min.x).toBeLessThan(NOTE * 1.2);
    geometry?.dispose();
  });

  it("a note leans by its idea's id and nothing else, a few degrees at most", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `idea-round-${i}-someone`);
    const leans = ids.map(noteTilt);
    expect(ids.map(noteTilt)).toEqual(leans);
    for (const lean of leans) expect(Math.abs(lean)).toBeLessThanOrEqual(NOTE_LEAN);
    expect(new Set(leans).size).toBeGreaterThan(20);
    expect(leans.some((l) => l > 0) && leans.some((l) => l < 0)).toBe(true);
  });

  it("a second pitch hangs under the first, and a merged one leaves its place empty", () => {
    const log = events("first-round");
    const state = upTo(log, lateInRound(log));
    const round = state.rounds[state.currentRoundId as string];
    if (!round) throw new Error("no round");
    const before = townScene(state).whiteboards;
    const first = before[0] as Whiteboard;
    const second = before[1] as Whiteboard;
    // The first author pitches again.
    const again: IdeaState = { ...(state.ideas[first.ideaId] as IdeaState), id: `${first.ideaId}-again` };
    state.ideas[again.id] = again;
    round.ideaIds.push(again.id);
    const twice = townScene(state).whiteboards;
    expect(twice).toHaveLength(before.length + 1);
    expect(twice.slice(0, before.length)).toEqual(before);
    expect(twice[before.length]).toMatchObject({ floor: first.floor, column: first.column, row: 1 });
    const frames = framesOf(state);
    expectTidy(notesModel(townScene(state), frames), "two pitches");
    // The first is merged away: its note comes down and the one under it stays where it is.
    (state.ideas[first.ideaId] as IdeaState).mergedInto = second.ideaId;
    const merged = townScene(state).whiteboards;
    expect(merged.map((n) => n.ideaId)).not.toContain(first.ideaId);
    expect(merged.find((n) => n.ideaId === again.id)).toEqual(twice[before.length]);
    expect(merged.find((n) => n.ideaId === second.ideaId)).toEqual(second);
  });

  it("an author who has left the tower mid-round keeps the note where it hung", () => {
    const log = events("first-round");
    const state = upTo(log, lateInRound(log));
    const before = townScene(state).whiteboards;
    const gone = before[before.length - 1] as Whiteboard;
    const tower = state.towers[gone.towerId];
    if (!tower) throw new Error("no tower");
    tower.agentIds = tower.agentIds.filter((id) => id !== gone.agentId);
    const scene = townScene(state);
    expect(scene.seats.some((s) => s.agentId === gone.agentId)).toBe(false);
    expect(scene.whiteboards).toEqual(before);
    const notes = notesModel(scene, framesOf(state));
    expect(notes).toHaveLength(before.length);
    expectTidy(notes, "an author gone");
  });

  it("no note moves when staff change mid-round: the places are the round's start's", () => {
    const log = events("first-round");
    const state = upTo(log, lateInRound(log));
    const round = state.rounds[state.currentRoundId as string];
    if (!round) throw new Error("no round");
    const before = townScene(state).whiteboards;
    // The first person on a floor that has notes leaves, so everyone after them would move up a desk.
    const first = before[0] as Whiteboard;
    const tower = state.towers[first.towerId];
    if (!tower) throw new Error("no tower");
    const leaver = tower.agentIds[0] as string;
    expect(round.staffAtStart[first.towerId]?.agentIds).toEqual(tower.agentIds);
    tower.agentIds = tower.agentIds.slice(1);
    expect(townScene(state).seats.find((s) => s.agentId === tower.agentIds[0])?.desk).toBe(1);
    expect(townScene(state).whiteboards).toEqual(before);
    // Somebody new joins at the front of the list and pitches: their note goes after the desks'
    // columns on the first floor, and nobody else's moves.
    const newcomer = `${leaver}-new`;
    state.agents[newcomer] = { ...(state.agents[leaver] as (typeof state.agents)[string]), id: newcomer };
    tower.agentIds.unshift(newcomer);
    const pitch: IdeaState = {
      ...(state.ideas[first.ideaId] as IdeaState),
      id: `${first.ideaId}-newcomer`,
      agentId: newcomer,
      mergedInto: null,
    };
    state.ideas[pitch.id] = pitch;
    round.ideaIds.push(pitch.id);
    const after = townScene(state).whiteboards;
    expect(after.slice(0, before.length)).toEqual(before);
    const columnsOnFloor1 = before
      .filter((n) => n.towerId === first.towerId && n.floor === 1)
      .map((n) => n.column);
    expect(after[before.length]).toMatchObject({ towerId: first.towerId, floor: 1, row: 0 });
    expect(after[before.length]?.column).toBeGreaterThan(Math.max(-1, ...columnsOnFloor1));
    expectTidy(notesModel(townScene(state), framesOf(state)), "staff changed mid-round");
  });

  it("a note keeps its board when the tower gains a floor mid-round, even past a full house", () => {
    const log = events("first-round");
    const state = upTo(log, lateInRound(log));
    const round = state.rounds[state.currentRoundId as string];
    const first = townScene(state).whiteboards[0] as Whiteboard;
    const tower = state.towers[first.towerId];
    const start = round?.staffAtStart[first.towerId];
    if (!round || !tower || !start) throw new Error("no round");
    // As if the tower had one floor at the start and more people than its desks: the people past
    // the desks sat on the top floor, the first.
    start.floors = 1;
    while (start.agentIds.length <= BALANCE.towers.desksPerFloor)
      start.agentIds.push(`extra-${start.agentIds.length}`);
    const before = townScene(state).whiteboards;
    expect(before.filter((n) => n.towerId === first.towerId).every((n) => n.floor === 1)).toBe(true);
    tower.floors += 2;
    expect(townScene(state).whiteboards).toEqual(before);
  });

  it("hangs notes by today's seats for a round from a server older than the record", () => {
    const log = events("first-round");
    const state = upTo(log, lateInRound(log));
    const round = state.rounds[state.currentRoundId as string];
    if (!round) throw new Error("no round");
    const before = townScene(state).whiteboards;
    delete (round as Partial<typeof round>).staffAtStart;
    expect(townScene(state).whiteboards).toEqual(before);
  });

  it("a round records every tower's staff, in desk order, and its floors, as it starts", () => {
    for (const name of NAMES) {
      const state = initialState();
      let rounds = 0;
      for (const event of events(name)) {
        // The record is the seats as they stood: the same people, in the same order.
        const staff =
          event.type === "round.started"
            ? Object.fromEntries(
                state.towerOrder.map((id) => {
                  const tower = state.towers[id];
                  return [
                    id,
                    {
                      agentIds: tower ? seatsOf(state, tower).map((s) => s.agentId) : [],
                      floors: tower?.floors ?? 1,
                    },
                  ];
                }),
              )
            : null;
        applyEvent(state, event);
        if (!staff) continue;
        rounds += 1;
        expect(state.rounds[event.roundId as string]?.staffAtStart, `${name} ${event.roundId}`).toEqual(
          staff,
        );
      }
      expect(rounds, name).toBeGreaterThan(0);
    }
  });

  it("a crowded board still holds every note whole, in every shape of tower at every turn", () => {
    const columns = 7;
    const rows = 3;
    for (const shape of SHAPES)
      for (const ry of TURNS) {
        const spec = { towerId: "t", shape, floors: 3, buildingSite: false } as TowerSpec;
        const frame: TowerFrame = { spec, x: 12, z: -5, ry, top: 3 };
        const whiteboards: Whiteboard[] = [];
        for (let floor = 1; floor <= 3; floor++)
          for (let column = 0; column < columns; column++)
            for (let row = 0; row < rows; row++)
              whiteboards.push({
                towerId: "t",
                agentId: `a${floor}-${column}`,
                ideaId: `idea-${floor}-${column}-${row}`,
                title: "",
                oneLiner: "",
                link: "",
                floor,
                column,
                row,
                colour: "#3b6fd4",
              });
        const scene: Pick<TownScene, "seats" | "whiteboards"> = { seats: [], whiteboards };
        const notes = notesModel(scene, [frame]);
        expect(notes).toHaveLength(3 * columns * rows);
        expectTidy(notes, `${shape} turned ${ry}`);
        expectOnBoards(notes, [frame], `${shape} turned ${ry}`);
      }
  });

  it("a board with room has a column for each desk and two rows, and its notes are full size", () => {
    const desks = BALANCE.towers.desksPerFloor;
    const slots = Array.from({ length: desks * 2 }, (_, i) =>
      noteSlot(i % desks, Math.floor(i / desks), desks, 2),
    );
    for (const slot of slots) expect(slot.size).toBe(NOTE);
    // Left to right, then down.
    expect((slots[0] as (typeof slots)[number]).u).toBeLessThan((slots[1] as (typeof slots)[number]).u);
    expect((slots[0] as (typeof slots)[number]).v).toBeGreaterThan(
      (slots[desks] as (typeof slots)[number]).v,
    );
  });
});

describe("a floor's whiteboard", () => {
  it("stands on the rail's own run, on the side the home view sees, clear of every desk", () => {
    for (const shape of SHAPES)
      for (const floors of [1, 2, 5])
        for (const ry of TURNS)
          for (let floor = 1; floor <= floors; floor++) {
            const where = `${shape}, floor ${floor} of ${floors}, turned ${ry}`;
            const spot = boardSpot(shape, floor, floors, ry);
            const plate = platesFor(shape, floor - 1, floors)[0] as ReturnType<typeof platesFor>[number];
            // The rail runs between the plate's rounded corners.
            const run = (plate.w - plate.corner * 2 - 0.2) / 2;
            expect(Math.abs(spot.x - plate.x) + BOARD.w / 2 + BOARD.frame, where).toBeLessThanOrEqual(
              run + 1e-9,
            );
            expect(Math.abs(spot.z - plate.z), where).toBeCloseTo(plate.d / 2 - 0.04, 9);
            expect(Math.sign(spot.z - plate.z), where).toBe(spot.side);
            // The depot's lift stands against its back rail, which is too short to step aside on.
            const seen = Math.cos(ry - HOME_AZ) >= 0 ? 1 : -1;
            expect(spot.side, where).toBe(shape === "depot" ? 1 : seen);

            // Clear of the room each desk and its sitter take (`DESK_SOLID`), in the tower's own frame.
            for (const desk of [1, 2, 3]) {
              const at = seatSpot(shape, floor, desk);
              for (const across of [-1, -0.5, 0, 0.5, 1]) {
                const x = spot.x + (across * (BOARD.w + BOARD.frame * 2)) / 2;
                const clear =
                  Math.abs(x - at.x) > DESK_SOLID.w / 2 ||
                  Math.abs(spot.z - (at.z + DESK_SOLID.z)) > DESK_SOLID.d / 2;
                expect(clear, `${where}: the board is in a desk`).toBe(true);
              }
            }
          }
  });

  it("is in the middle of its rail wherever the floor in front of the middle is clear", () => {
    for (const shape of ["slab", "garage", "campus", "lab", "block"])
      for (const ry of TURNS) {
        const spot = boardSpot(shape, 1, 2, ry);
        expect(spot.x, `${shape} turned ${ry}`).toBe((platesFor(shape, 0, 2)[0] as { x: number }).x);
      }
    // The arcade's lift is at the middle of its back rail: the board there stands beside it.
    expect(boardSpot("arcade", 1, 2, 0)).toMatchObject({ x: 0, side: 1 });
    expect(Math.abs(boardSpot("arcade", 1, 2, Math.PI).x)).toBeGreaterThan(0.6);
    expect(boardSpot("arcade", 1, 2, Math.PI).side).toBe(-1);
  });

  it("is drawn on every storey of every tower, where the notes are hung, and nowhere else", () => {
    const sides = new Set<number>();
    for (const name of NAMES) {
      const state = reduceEvents(events(name));
      const layout = layoutOf(state);
      if (!layout) throw new Error("no town");
      const things = buildThingsModel(state, layout);
      const at = things.solid?.getAttribute("position");
      if (!at) throw new Error("no model");
      // The board's cap: nothing else in a tower is at that height.
      const capAt = (x: number, y: number, z: number, reach: number): boolean => {
        for (let i = 0; i < at.count; i++)
          if (Math.abs(at.getY(i) - y) < 1e-4 && Math.hypot(at.getX(i) - x, at.getZ(i) - z) < reach)
            return true;
        return false;
      };
      for (const frame of things.towers) {
        if (frame.spec.buildingSite) continue;
        for (let floor = 1; floor <= frame.spec.floors; floor++) {
          const where = `${name}: ${frame.spec.towerId}, floor ${floor}`;
          const spot = boardSpot(frame.spec.shape, floor, frame.spec.floors, frame.ry);
          sides.add(spot.side);
          const plate = platesFor(frame.spec.shape, floor - 1, frame.spec.floors)[0] as { z: number };
          const top = spot.y + BOARD.lift + BOARD.h + 0.012;
          const here = turn(spot.x, spot.z, frame.ry);
          const across = turn(spot.x, 2 * plate.z - spot.z, frame.ry);
          expect(
            capAt(frame.x + here.x, top, frame.z + here.z, BOARD.w / 2 + BOARD.frame + 0.02),
            where,
          ).toBe(true);
          expect(
            capAt(frame.x + across.x, top, frame.z + across.z, BOARD.w),
            `${where}: a second board`,
          ).toBe(false);
        }
      }
      things.solid?.dispose();
      things.glow?.dispose();
      things.night?.dispose();
    }
    // The fixtures' towers face both ways from the home view.
    expect([...sides].sort()).toEqual([-1, 1]);
  });

  it("is part of the tower's own model: a round's notes add nothing to it", () => {
    const log = events("first-round");
    const start = log.find((e) => e.type === "round.started") as AppEvent;
    const idle = upTo(log, start.seq - 1);
    const busy = upTo(log, lateInRound(log));
    const count = (state: WorldState): number => {
      const layout = layoutOf(state);
      if (!layout) throw new Error("no town");
      return buildThingsModel(state, layout).triangles;
    };
    expect(count(busy)).toBe(count(idle));
  });
});
