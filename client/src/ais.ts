import { neverConnected, type TowerState, type WorldState, waitsItsTurn } from "@agent-city/shared";
import type { CloudProviderView, ConfigView } from "./api";

/** The rounds "Answered" on Usage looks back on, and how much must go wrong in them before an AI is said to keep failing. */
export const LATELY = 6;
const ASKED_ENOUGH = 6;

/** How many rounds that is in this town: a new one was told of its last 6 after two. */
export const roundsBack = (state: WorldState): number => Math.min(LATELY, state.roundOrder.length) || LATELY;

/** How many of its requests an AI answered in the last few rounds. */
export function lately(state: WorldState, towerId: string): { ok: number; asked: number } {
  let ok = 0;
  let asked = 0;
  for (const id of state.roundOrder.slice(-LATELY)) {
    const use = state.rounds[id]?.usage[towerId];
    if (!use) continue;
    ok += use.calls;
    asked += use.calls + use.failedCalls;
  }
  return { ok, asked };
}

/** Whether the last finished round that asked it anything went right. */
function rightAgain(state: WorldState, towerId: string): boolean {
  for (const id of state.roundOrder.slice(-LATELY).reverse()) {
    const round = state.rounds[id];
    const use = round?.usage[towerId];
    if (!use || round.status === "running" || use.calls + use.failedCalls === 0) continue;
    return use.calls > use.failedCalls;
  }
  return false;
}

/** The models the owner has given an AI in this town; null where it has those it came with. */
function modelsPicked(state: WorldState, towerId: string): string[] | null {
  const set = state.settings[`tower.${towerId}.modelByTitle`];
  if (set && typeof set === "object") return Object.values(set as Record<string, string>);
  const own = state.towers[towerId]?.model;
  return own ? [own] : null;
}

/**
 * More of its requests went wrong lately than right. Once the owner has given it another model, only what that one did
 * counts: an AI just mended stood in red for what the old model had failed at (2026-12-26). And it is over with the first
 * round that goes right: six rounds added up would have said it for three more (636).
 */
export function keepsFailing(state: WorldState, towerId: string): boolean {
  if (rightAgain(state, towerId)) return false;
  const picked = modelsPicked(state, towerId);
  const tried = Object.entries(state.towers[towerId]?.modelOutcomes ?? {});
  if (picked && tried.some(([model]) => !picked.includes(model))) {
    const now = tried.filter(([model]) => picked.includes(model)).flatMap(([, t]) => t.outcomes);
    return now.length >= ASKED_ENOUGH && now.filter((o) => o === "ok").length < now.length / 2;
  }
  const { ok, asked } = lately(state, towerId);
  return asked >= ASKED_ENOUGH && asked - ok > ok;
}

/** It is stopped at this moment, for whatever reason. One that waits out its own limit isn't: it goes on by itself. */
export const isStopped = (tower: TowerState): boolean =>
  tower.opened && tower.status !== "open" && !waitsItsTurn(tower);

/**
 * The AIs the owner has connected, whoever wrote most first and practice last. One that was never connected is on no
 * page but the one that adds it.
 */
export function connectedAis(state: WorldState, config: ConfigView | null): TowerState[] {
  const listed = config ? new Set(config.towers.map((t) => t.id)) : null;
  const written = new Map<string, number>();
  for (const i of Object.values(state.ideas)) written.set(i.towerId, (written.get(i.towerId) ?? 0) + 1);
  return state.towerOrder
    .map((id) => state.towers[id])
    .filter(
      (t): t is TowerState =>
        t?.opened === true &&
        !t.closed &&
        (listed === null || listed.has(t.id) || t.custom === true) &&
        !neverConnected(t),
    )
    .sort(
      (a, b) =>
        Number(a.policy === "mock") - Number(b.policy === "mock") ||
        (written.get(b.id) ?? 0) - (written.get(a.id) ?? 0),
    );
}

/**
 * The AIs New round and Usage list (the owner, 2026-12-25): Practice only while there is no other. It stays in Settings,
 * and whoever switches it on there sees that it writes.
 */
export function withoutPractice(ais: TowerState[], on: readonly string[]): TowerState[] {
  if (!ais.some((t) => t.policy !== "mock")) return ais;
  return ais.filter((t) => t.policy !== "mock" || on.includes(t.id));
}

/** An AI the app knows and the owner hasn't connected: a cloud one that wants a key, or one looked for on this computer. */
export interface ToAdd {
  id: string;
  name: string;
  cloud: CloudProviderView | null;
  tower: TowerState | null;
}
export function aisToAdd(state: WorldState, config: ConfigView | null): ToAdd[] {
  if (!config || config.mockOnly) return [];
  const here = config.towers.flatMap((t): ToAdd[] => {
    const tower = state.towers[t.id];
    if (!tower || tower.custom || tower.closed || tower.policy === "mock" || !neverConnected(tower))
      return [];
    return [
      { id: t.id, name: tower.name, cloud: config.cloud.find((c) => c.id === t.providerId) ?? null, tower },
    ];
  });
  const waiting = config.cloud
    .filter(
      (c) => c.role === "tower" && !config.towers.some((t) => t.providerId === c.id && state.towers[t.id]),
    )
    .map((c) => ({ id: c.towerId ?? c.id, name: c.towerName ?? c.name, cloud: c, tower: null }));
  return [...here, ...waiting];
}

const RESTS: ReadonlySet<string> = new Set(["idle", "waiting", "done", "blocked"]);
/** The AIs with somebody at work this moment, a writer or a judge; null where no round runs. */
export function aisAtWork(state: WorldState): string[] | null {
  const round = state.rounds[state.currentRoundId ?? ""];
  if (round?.status !== "running") return null;
  const at = [
    ...round.roster.map((r) => ({ towerId: r.towerId, who: state.agents[r.agentId] })),
    ...round.jury.map((j) => ({ towerId: j.towerId, who: state.judges[j.judgeId] })),
  ];
  return [...new Set(at.filter((a) => a.who && !RESTS.has(a.who.activity.state)).map((a) => a.towerId))];
}

/** Whose lights are on in the picture of the town: who is at work, or while no round runs every AI that answers. */
export function litAis(state: WorldState, config: ConfigView | null): string[] {
  const busy = aisAtWork(state);
  if (busy) return busy;
  const all = connectedAis(state, config).filter((t) => !isStopped(t) && !keepsFailing(state, t.id));
  // The practice AI's building stands for nobody's work: lit only where it is the only one.
  const real = all.filter((t) => t.policy !== "mock");
  return (real.length > 0 ? real : all).map((t) => t.id);
}
