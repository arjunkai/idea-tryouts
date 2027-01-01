import { type AgentState, isSite, type PendingTower, type WorldState } from "@agent-city/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { StillMade, StillWork } from "./town3d/still";
import { SHIPPED, SHIPPED_NEW, type TownPlaces, wantsFullPicture } from "./townstill";

/**
 * The town at the left is the person's own (decision 574). Its picture is drawn from their town, beside the page, when a
 * building comes, goes or grows, and kept in this browser; the last one shows until the new one is ready. Until a town has
 * its first, one of the two that come with the app stands there: a town with every AI, or one of its first day. The side is
 * never black (the owner, 2026-12-25).
 */
export interface TownPicture {
  places: TownPlaces;
  /** Where a picture is: `city-day`, `lit-groq-night`. */
  url: (name: string) => string;
  /** The full town that comes with the app has two sizes; every other picture has the one its window needs. */
  shipped: boolean;
  /** Drawn at half its size, which is enough for every place but the prize-giving. */
  small?: boolean;
  /** Each picture is there once more at the size of the menu's card: `card-city-night`. */
  cards?: boolean;
}

/** What the picture is drawn from, as one string: a new building, a floor, a plot. Never a round or an idea's words. */
export function pictureKey(state: WorldState, pending: readonly PendingTower[]): string {
  return JSON.stringify([
    // 2: with the small pictures for the menu's card.
    2,
    state.world?.seed,
    state.town.blocks,
    state.town.level,
    state.town.rings,
    state.town.looks,
    state.towerOrder.map((id) => {
      const t = state.towers[id];
      return t && [id, t.shape, t.floors, t.colour, !isSite(t), t.agentIds.length];
    }),
    Object.values(state.plots).map((p) => [p.kind, p.x, p.y, p.w, p.h]),
    state.buildingOrder.map((id) => {
      const b = state.buildings[id];
      return b && [id, b.stage, b.spec.floors];
    }),
    pending.map((p) => p.towerId),
  ]);
}

/** The town and nothing else, for the worker: no idea, no round, no words of anybody. */
export function townOnly(state: WorldState): WorldState {
  const agents: Record<string, AgentState> = {};
  for (const [id, a] of Object.entries(state.agents))
    agents[id] = {
      id,
      profile: { name: "", look: a.profile.look },
      activity: { state: "idle", label: "", since: 0 },
      awards: [],
      pizzas: 0,
    } as unknown as AgentState;
  const towers = Object.fromEntries(
    Object.entries(state.towers).map(([id, t]) => [
      id,
      // Nobody is shut out, and no sign hangs: the lights are the page's to switch. One that was never connected stays
      // the building site it is.
      {
        ...t,
        ...(isSite(t) ? {} : { status: "open" as const, statusReason: "" }),
        limitHit: null,
        modelOutcomes: {},
      },
    ]),
  );
  return {
    ...state,
    agents,
    towers,
    judges: {},
    rounds: {},
    roundOrder: [],
    currentRoundId: null,
    ideas: {},
    ideaOrder: [],
    calls: {},
    recentCalls: [],
    graders: {},
    anchorGrades: [],
    canaryRuns: [],
    canaryGrades: [],
    heldoutRounds: [],
    tests: {},
    founderProfile: null,
    settings: {},
    feed: [],
    briefQueue: [],
    phoneNotes: [],
    phoneNoteIds: [],
    reports: [],
    reminders: {},
    ownerIdeas: {},
    shortlistPicks: [],
    evidenceRun: null,
    planUsage: null,
    game: { ...state.game, story: { ...state.game.story, current: null } },
  };
}

const full: TownPicture = { places: SHIPPED, url: (name) => `/town/${name}.webp`, shipped: true };
const fresh: TownPicture = { places: SHIPPED_NEW, url: (name) => `/town/new/${name}.webp`, shipped: false };
/** The ready picture that is nearer to this town: most of its AIs connected, or few. */
export function readyFor(state: Pick<WorldState, "towers">): TownPicture {
  const built = Object.keys(SHIPPED.towers).filter((id) => {
    const tower = state.towers[id];
    return tower !== undefined && !isSite(tower);
  });
  return built.length > Object.keys(SHIPPED.towers).length / 2 ? full : fresh;
}

// ── Kept in this browser ──

interface KeptPicture extends Pick<StillMade, "places" | "pictures"> {
  key: string;
  scale: number;
}
const STORE = "still";
const open = (): Promise<IDBDatabase> =>
  new Promise((go, no) => {
    const ask = indexedDB.open("agent-city-town", 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore(STORE);
    ask.onsuccess = () => go(ask.result);
    ask.onerror = () => no(ask.error);
  });
async function kept(seed: string): Promise<KeptPicture | null> {
  try {
    const db = await open();
    return await new Promise((go) => {
      const ask = db.transaction(STORE).objectStore(STORE).get(seed);
      ask.onsuccess = () => go((ask.result as KeptPicture | undefined) ?? null);
      ask.onerror = () => go(null);
    });
  } catch {
    return null;
  }
}
async function keep(seed: string, picture: KeptPicture): Promise<void> {
  try {
    const db = await open();
    const put = db.transaction(STORE, "readwrite").objectStore(STORE);
    // One town at a time: another's pictures are let go.
    put.clear();
    put.put(picture, seed);
  } catch {
    // A browser that keeps nothing draws it again the next time.
  }
}

// ── The one copy on show ──

let shown: {
  seed: string;
  key: string;
  scale: number;
  picture: TownPicture;
  /** The card's pictures, held so that the browser has them read: asked for by the card itself, they came a moment after it. */
  held: HTMLImageElement[];
} | null = null;
let looked: string | null = null;
let failedKey: string | null = null;
let worker: Worker | null = null;
const listeners = new Set<() => void>();
const subscribe = (tell: () => void): (() => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};
let urls: string[] = [];
function show(seed: string, made: KeptPicture): void {
  const old = urls;
  const at = new Map(Object.entries(made.pictures).map(([name, blob]) => [name, URL.createObjectURL(blob)]));
  urls = [...at.values()];
  shown = {
    seed,
    key: made.key,
    scale: made.scale,
    picture: {
      places: made.places,
      url: (name) => at.get(name) ?? "",
      shipped: false,
      small: made.scale < 1,
      cards: at.has("card-city-day") && at.has("card-city-night"),
    },
    held: [...at].flatMap(([name, url]) => {
      if (!name.startsWith("card-")) return [];
      const picture = new Image();
      picture.src = url;
      return [picture];
    }),
  };
  for (const tell of listeners) tell();
  // The pictures on screen are let go once the new ones have had time to take their place.
  window.setTimeout(() => {
    for (const url of old) URL.revokeObjectURL(url);
  }, 5000);
}

/** The picture of this town, or a ready one until it is drawn; null only for the moment this browser is asked for its own. */
export function useTownPicture(state: WorldState): TownPicture | null {
  const own = useSyncExternalStore(
    subscribe,
    () => shown,
    () => null,
  );
  if (own && own.seed === state.world?.seed) return own.picture;
  return looked !== null && looked === state.world?.seed ? readyFor(state) : null;
}

function draw(work: StillWork): Promise<StillMade | null> {
  return new Promise((go, no) => {
    worker?.terminate();
    const mine = new Worker(new URL("./town3d/still-worker.ts", import.meta.url), { type: "module" });
    worker = mine;
    const end = (): void => {
      mine.terminate();
      if (worker === mine) worker = null;
    };
    mine.onmessage = (e: MessageEvent<{ made?: StillMade | null; failed?: string }>) => {
      end();
      if (e.data.failed) no(new Error(e.data.failed));
      else go(e.data.made ?? null);
    };
    mine.onerror = (e) => {
      end();
      no(new Error(e.message));
    };
    mine.postMessage(work);
  });
}

/** A building may change several times in a minute (a round's end); the opening must have the card to itself. */
const ON_A_PAGE_MS = 1500;
const IN_THE_TOWN_MS = 20_000;

/** Keeps the picture true for as long as the app is open. Stands once, in the app itself. */
export function useFreshPicture(
  state: WorldState,
  pending: readonly PendingTower[] | null,
  inTown: boolean,
): void {
  const seed = state.world?.seed ?? null;
  const key = seed === null || pending === null ? null : pictureKey(state, pending);
  // What this browser kept is asked for at once, before anything is known of the AIs still to come.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    if (seed === null) return;
    let off = false;
    void kept(seed).then((had) => {
      if (off) return;
      looked = seed;
      if (had && shown?.seed !== seed) show(seed, had);
      else for (const tell of listeners) tell();
      setAsked(seed);
    });
    return () => {
      off = true;
    };
  }, [seed]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what the picture is drawn from.
  useEffect(() => {
    if (key === null || seed === null || asked !== seed) return;
    let off = false;
    // Its largest place is beside a new round, where downtown takes about a third of the window.
    const scale = wantsFullPicture(screen.width * 0.32, window.devicePixelRatio) ? 1 : 0.5;
    if ((shown?.key === key && shown.scale >= scale) || failedKey === key) return;
    const timer = window.setTimeout(
      () => {
        draw({ state: townOnly(state), pending: [...(pending ?? [])], scale }).then(
          (made) => {
            if (off || !made) return;
            const picture = { key, scale, places: made.places, pictures: made.pictures };
            show(seed, picture);
            void keep(seed, picture);
            document.documentElement.dataset.townMs = String(made.ms);
          },
          (err: unknown) => {
            // No graphics card, or an old browser: the last picture stays, and it isn't tried again for this town.
            failedKey = key;
            console.warn("The town's picture could not be drawn:", err);
          },
        );
      },
      inTown ? IN_THE_TOWN_MS : ON_A_PAGE_MS,
    );
    return () => {
      off = true;
      window.clearTimeout(timer);
    };
  }, [key, seed, asked, inTown]);
}
