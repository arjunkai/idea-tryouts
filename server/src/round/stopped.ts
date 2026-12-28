import type { App } from "../app";

/** What a stopped round says of itself, by how far it had got: it said "the ideas are kept" of none. */
export function stoppedByYou(ideas: number, voted: boolean): string {
  if (ideas === 0) return "You stopped it before any idea was written.";
  return voted
    ? "You stopped it after the office vote. Its ideas and their grades are kept."
    : "You stopped it. The ideas it had written are kept, with no office vote.";
}

/** A queued brief whose round wrote nothing goes back to the front: it was used up for no ideas. */
export function returnBrief(store: App["store"], roundId: string): void {
  if ((store.state.rounds[roundId]?.ideaIds.length ?? 1) > 0) return;
  const started = store.forRound(roundId).find((e) => e.type === "round.started");
  if (started?.type !== "round.started" || !started.payload.queueItemId) return;
  const { queueItemId, brief, private: isPrivate } = started.payload;
  if (store.state.briefQueue.some((q) => q.queueItemId === queueItemId)) return;
  store.append({ type: "brief.queued", payload: { queueItemId, brief, private: isPrivate, front: true } });
}
