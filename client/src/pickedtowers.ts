import { type TowerState, type WorldState, WRITERS_KEY } from "@agent-city/shared";
import { useEffect, useSyncExternalStore } from "react";
import { api, failed } from "./api";
import { say } from "./components/said";
import { S } from "./strings";

/**
 * Who writes: the AIs that are on, and the ones there were when that was set. One choice for New round, Usage and
 * Settings (decision 579): it was kept by the browser that ticked it, so "Leave it out" could hold on one page only.
 */
export interface PickedTowers {
  on: string[];
  known: string[];
}

const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((i) => typeof i === "string");
const asPicked = (x: Partial<PickedTowers> | null | undefined): PickedTowers | null =>
  x && ids(x.on) && ids(x.known) ? { on: x.on, known: x.known } : null;

export function parsePicked(text: string | null): PickedTowers | null {
  if (!text) return null;
  try {
    return asPicked(JSON.parse(text) as Partial<PickedTowers> | null);
  } catch {
    return null;
  }
}

/** What is ticked now: the kept choice among the towers there are, and a tower built since as it would be by default. */
export function pickedNow(
  picked: PickedTowers | null,
  towers: readonly string[],
  byDefault: readonly string[],
): string[] {
  if (!picked) return [...byDefault];
  return towers.filter((id) => (picked.known.includes(id) ? picked.on.includes(id) : byDefault.includes(id)));
}

/** Where the choice was kept before it was the town's: read until one is made here. */
const PICKED_KEY = "agentCity.briefTowers";
function fromBrowser(): PickedTowers | null {
  try {
    return parsePicked(globalThis.localStorage?.getItem(PICKED_KEY) ?? null);
  } catch {
    return null;
  }
}

/** What was just pressed and the server hasn't sent back yet, so that two quick presses are both kept. */
let ahead: PickedTowers | null = null;
let sending = 0;
const listeners = new Set<() => void>();
const changed = (): void => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export interface Writers {
  /** The AIs that are on. */
  on: string[];
  /** On without a choice: the real ones, or the practice one where there is no other. */
  byDefault: string[];
  set: (on: string[]) => void;
  toggle: (id: string) => void;
}

type Ai = Pick<TowerState, "id" | "policy">;
/** On without a choice: the real ones, or the practice one where there is no other. */
const usually = (towers: readonly Ai[]): string[] => {
  const real = towers.filter((t) => t.policy !== "mock");
  return (real.length > 0 ? real : towers).map((t) => t.id);
};
const keptChoice = (state: WorldState): PickedTowers | null =>
  ahead ?? asPicked(state.settings[WRITERS_KEY] as Partial<PickedTowers>) ?? fromBrowser();

/** Who writes now, for what is worked out before a page asks. */
export const writersNow = (state: WorldState, towers: readonly Ai[]): string[] =>
  pickedNow(
    keptChoice(state),
    towers.map((t) => t.id),
    usually(towers),
  );

/** Who writes, of these AIs, and the way to change it. */
export function useWriters(state: WorldState, towers: readonly Ai[]): Writers {
  useSyncExternalStore(
    subscribe,
    () => ahead,
    () => null,
  );
  const kept = keptChoice(state);
  const all = towers.map((t) => t.id);
  const byDefault = usually(towers);
  const set = (on: string[]): void => {
    ahead = { on, known: all };
    sending += 1;
    const mine = sending;
    changed();
    // The town's own copy comes over the socket a moment after the answer: until then what was pressed stands.
    void api.setSetting(WRITERS_KEY, ahead).then((result) => {
      if (mine !== sending) return;
      const settle = (): void => {
        if (mine !== sending) return;
        ahead = null;
        changed();
      };
      if (!failed(result)) return void setTimeout(settle, 1000);
      say(S.errors.settingNotSaved(result.reason));
      settle();
    });
  };
  const on = pickedNow(kept, all, byDefault);
  // A choice made before it was the town's holds for who grades as well only once the town knows it.
  const old = state.world !== null && state.settings[WRITERS_KEY] === undefined && fromBrowser() !== null;
  useEffect(() => {
    const picked = old ? fromBrowser() : null;
    if (picked) void api.setSetting(WRITERS_KEY, picked);
  }, [old]);
  return {
    on,
    byDefault,
    set,
    toggle: (id) => {
      const at = pickedNow(ahead ?? kept, all, byDefault);
      set(at.includes(id) ? at.filter((t) => t !== id) : [...at, id]);
    },
  };
}
