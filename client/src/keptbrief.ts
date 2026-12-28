import type { WorldState } from "@agent-city/shared";

/**
 * What is typed on New round and not sent yet: the brief, the owner's own idea, and whether they are private.
 * Kept for the window, and for the next one once it is closed. The words and their tick are one record: kept
 * apart, one window's untick could leave another window's private words without theirs, and the next window
 * opened them as public (the security review of 2026-12-24). A record whose tick can't be read is private.
 * No React here: `useKeptBrief` in `components/unsaved.tsx` holds the hook.
 */
export interface KeptBrief {
  brief: string;
  ownIdea: string;
  private: boolean;
  /** A question from the phone switched `private` on: it is over with the round that question goes with. */
  byNote?: boolean;
}

const KEY = "kept.newround";
export const NO_BRIEF: KeptBrief = Object.freeze({ brief: "", ownIdea: "", private: false });

function parse(raw: string | null): KeptBrief | null {
  if (raw === null) return null;
  try {
    const r = JSON.parse(raw) as Partial<Record<keyof KeptBrief, unknown>> | null;
    const text = (v: unknown): string => (typeof v === "string" ? v : "");
    if (r === null || typeof r !== "object") return null;
    return {
      brief: text(r.brief),
      ownIdea: text(r.ownIdea),
      private: r.private !== false,
      ...(r.byNote === true ? { byNote: true } : {}),
    };
  } catch {
    return null;
  }
}

/** Whether the owner switched `private` on with their own hand, which holds until they switch it off. */
const byHand = (kept: KeptBrief): boolean => kept.private && kept.byNote !== true;

/** With a question from the phone in the box. One that isn't private never switches off what the owner had switched on. */
export const withNote = (kept: KeptBrief, note: { text: string; private: boolean }): KeptBrief => ({
  ...kept,
  brief: note.text,
  private: byHand(kept) || note.private,
  byNote: !byHand(kept) && note.private,
});

/**
 * A question whose round came to nothing, for the box again: the newest round was cut off, and not by the owner, or no idea
 * came in. One from the queue went back there by itself.
 */
export function questionLost(
  state: Pick<WorldState, "roundOrder" | "rounds" | "briefQueue">,
  noQuestion: string,
): { roundId: string; text: string; private: boolean } | null {
  const round = state.rounds[state.roundOrder.at(-1) ?? ""];
  if (!round || round.brief === noQuestion || round.brief.trim() === "") return null;
  const cutOff = round.status === "aborted" && !(round.abortReason ?? "").startsWith("You stopped it");
  const empty = round.status === "finished" && round.ideaIds.length === 0;
  if (!cutOff && !empty) return null;
  if (state.briefQueue.some((q) => q.brief === round.brief && q.private === round.private)) return null;
  return { roundId: round.id, text: round.brief, private: round.private };
}

/** Once the question has gone, with its round or to wait for one: what only it had switched on goes with it (42). */
export const questionGone = (kept: KeptBrief): KeptBrief => ({
  ...kept,
  brief: "",
  private: byHand(kept),
  byNote: false,
});

/** This window's own, else the last that was typed in any. */
export function readKeptBrief(): KeptBrief {
  try {
    return parse(sessionStorage.getItem(KEY)) ?? parse(localStorage.getItem(KEY)) ?? NO_BRIEF;
  } catch {
    return NO_BRIEF;
  }
}

/** Always the whole record, so the words that are kept are the ones the tick was set for. */
export function writeKeptBrief(next: KeptBrief, was: KeptBrief): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
    if (next.brief !== "" || next.ownIdea !== "") localStorage.setItem(KEY, JSON.stringify(next));
    else {
      // Emptied or sent. Another window's words are not this one's to clear.
      const kept = parse(localStorage.getItem(KEY));
      if (kept && kept.brief === was.brief && kept.ownIdea === was.ownIdea) localStorage.removeItem(KEY);
    }
  } catch {
    // Storage refused (private window): the text still holds while the page is open.
  }
}
