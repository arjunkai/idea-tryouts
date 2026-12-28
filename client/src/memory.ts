import { api, failed } from "./api";

/**
 * Whether the computer is short of memory: what the town keeps while nobody looks at it hangs on this (decision 536).
 * A page can't read it, so the app's own server is asked (`os.freemem`). Kept, the town comes back with no wait at all;
 * let go, it needs 0.1 to 0.3 s to be made again. Kept where memory is short, Windows puts it on the disk, and the same
 * return took 7 s.
 */
export interface Memory {
  freeMb: number;
  totalMb: number;
}

/**
 * Below this much free, or this share of all there is, the town lets go. With 2.1 to 2.5 GB free nothing had to be read back from the
 * disk, and a town kept came back without a gap.
 */
const SHORT_MB = 1_536;
const SHORT_SHARE = 0.1;
/** So little that other programs' memory is on the disk already: a return is slow whatever the town did. */
const TIGHT_MB = 1_000;

export type Room = "enough" | "short" | "tight";

export function roomIn(memory: Memory): Room {
  if (memory.freeMb < TIGHT_MB) return "tight";
  return memory.freeMb < Math.max(SHORT_MB, memory.totalMb * SHORT_SHARE) ? "short" : "enough";
}

/** Whether it was tight twice in a row: a glance at one idea costs less than the town made anew. */
export function tightTwice(): (room: Room) => boolean {
  let times = 0;
  return (room) => {
    times = room === "tight" ? times + 1 : 0;
    return times >= 2;
  };
}

/** Asks now. No answer counts as enough: a town kept is the better one to be wrong about. */
export async function roomNow(): Promise<Room> {
  const said = await api.memory();
  return failed(said) ? "enough" : roomIn(said);
}
