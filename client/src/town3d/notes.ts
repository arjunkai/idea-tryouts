import { BALANCE, hash32, type TownScene } from "@agent-city/shared";
import { BOARD, boardSpot } from "./build-towers";
import type { TowerFrame } from "./model";

/**
 * The notes on the whiteboards (brief 05: "ideas show as sticky notes on
 * whiteboards during a round"). Each office floor has a board at its rail
 * (`boardSpot`); while a round runs, every pitch is one small square on the
 * board of its author's floor, in its author's colour. Which board, which
 * column and which row come from the scene (`whiteboards` in the shared
 * scene code); this file is where that is on the board and in the world.
 * The words are not drawn: the author's desk reads the pitch out on its
 * plate (decision 135). No three.js here, so it is tested.
 */

export interface NoteModel {
  ideaId: string;
  towerId: string;
  floor: number;
  /** The note's middle, in the world. */
  x: number;
  y: number;
  z: number;
  /** The turn of the board it hangs on. */
  ry: number;
  /** Its lean on the board, in radians: the same for the same idea, every time. */
  tilt: number;
  /** The length of its side. */
  size: number;
  colour: string;
  /** Its middle on the board: to the right of the board's middle as the street sees it, and up from the panel's bottom edge. */
  u: number;
  v: number;
}

/** A note's side when the board has room for it. */
export const NOTE = 0.09;
/** The most a note leans, either way: about six degrees. */
export const NOTE_LEAN = 0.1;
/** Rows a board always has: nobody pitches more than twice in a round (the round's settings; a hackathon). */
const NOTE_ROWS = 2;
/** The share of its cell a leaning note may fill, so two never touch. */
const NOTE_FILL = 0.92;

/** A note's lean, from its idea's id: nothing is rolled when it is drawn. */
export function noteTilt(ideaId: string): number {
  return ((hash32(`note|${ideaId}`) % 2001) / 1000 - 1) * NOTE_LEAN;
}

/** How far a leaning square reaches from its middle, across or up. */
export function noteReach(size: number, tilt: number): number {
  return (size / 2) * (Math.abs(Math.cos(tilt)) + Math.abs(Math.sin(tilt)));
}

/**
 * A slot on a board of so many columns and rows: the middle of its cell, and the side of a note
 * that fits the cell at any lean. Column 0 is at the board's left as the street sees it; row 0 is
 * the top.
 */
export function noteSlot(
  column: number,
  row: number,
  columns: number,
  rows: number,
): { u: number; v: number; size: number } {
  const cellW = BOARD.w / columns;
  const cellH = BOARD.h / rows;
  const widest = (NOTE_FILL * Math.min(cellW, cellH)) / (Math.cos(NOTE_LEAN) + Math.sin(NOTE_LEAN));
  return {
    u: -BOARD.w / 2 + (column + 0.5) * cellW,
    v: BOARD.h - (row + 0.5) * cellH,
    size: Math.min(NOTE, widest),
  };
}

type NoteScene = Pick<TownScene, "seats" | "whiteboards">;

const boardOf = (towerId: string, floor: number): string => `${towerId}|${floor}`;

/**
 * How many columns and rows each board with a note has. A column for every desk on the floor,
 * taken or not, and two rows, so a note's slot is the same from the round's first pitch to its
 * last; more only when the notes themselves need more.
 */
function grids(scene: NoteScene): Map<string, { columns: number; rows: number }> {
  const out = new Map<string, { columns: number; rows: number }>();
  for (const note of scene.whiteboards) {
    const key = boardOf(note.towerId, note.floor);
    const grid = out.get(key) ?? { columns: BALANCE.towers.desksPerFloor, rows: NOTE_ROWS };
    grid.columns = Math.max(grid.columns, note.column + 1);
    grid.rows = Math.max(grid.rows, note.row + 1);
    out.set(key, grid);
  }
  // More people on a floor than it has desks (the scene seats them all on the top floor).
  const people = new Map<string, number>();
  for (const seat of scene.seats) {
    const key = boardOf(seat.towerId, seat.floor);
    people.set(key, (people.get(key) ?? 0) + 1);
  }
  for (const [key, grid] of out) grid.columns = Math.max(grid.columns, people.get(key) ?? 0);
  return out;
}

/** Every note of the round that is running, where it hangs. Empty when no round runs. */
export function notesModel(scene: NoteScene, towers: readonly TowerFrame[]): NoteModel[] {
  if (scene.whiteboards.length === 0) return [];
  const boards = grids(scene);
  const out: NoteModel[] = [];
  for (const note of scene.whiteboards) {
    const frame = towers.find((t) => t.spec.towerId === note.towerId);
    // A tower that is not drawn with floors has no board to hang a note on.
    if (!frame || frame.spec.buildingSite) continue;
    const grid = boards.get(boardOf(note.towerId, note.floor));
    if (!grid || note.floor > frame.spec.floors) continue;
    const slot = noteSlot(note.column, note.row, grid.columns, grid.rows);
    const spot = boardSpot(frame.spec.shape, note.floor, frame.spec.floors, frame.ry);
    // The same turn the town's builder makes (`turn` in model.ts).
    const c = Math.cos(frame.ry);
    const s = Math.sin(frame.ry);
    // From outside a board at the back, the tower's own left is on the right.
    const lx = spot.x + spot.side * slot.u;
    out.push({
      ideaId: note.ideaId,
      towerId: note.towerId,
      floor: note.floor,
      x: frame.x + lx * c + spot.z * s,
      y: spot.y + BOARD.lift + slot.v,
      z: frame.z - lx * s + spot.z * c,
      ry: frame.ry,
      tilt: noteTilt(note.ideaId),
      size: slot.size,
      colour: note.colour,
      u: slot.u,
      v: slot.v,
    });
  }
  return out;
}

/**
 * What the notes depend on, as one string: when it changes, their geometry is made again. The
 * same string between rounds, so nothing is rebuilt while no round runs. A tower that is moved,
 * raised or turned is a new things model, which the notes are also keyed on.
 */
export function notesKey(scene: NoteScene): string {
  if (scene.whiteboards.length === 0) return "";
  return JSON.stringify([
    scene.whiteboards.map((n) => [n.ideaId, n.towerId, n.floor, n.column, n.row, n.colour]),
    scene.seats.map((s) => [s.towerId, s.floor]),
  ]);
}
