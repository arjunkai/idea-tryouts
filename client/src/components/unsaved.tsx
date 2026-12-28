import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type KeptBrief, readKeptBrief, writeKeptBrief } from "../keptbrief";
import type { Route } from "../routes";
import { S } from "../strings";
import { addGuard, answerLeave, askToLeave, currentAsking, subscribeAsking } from "../unsaved";
import { Question } from "./dialog";

/**
 * Registers a form's unsaved changes (`unsaved.ts`). `dirty` is whether its fields differ from
 * what it opened with; `save` saves them and says whether it worked; `what` names them for the
 * question ("your profile"). `stays` the addresses
 * it stays on screen for. What it returns asks about this form alone, for a box that is closed
 * without a change of address: true when it may close.
 */
export function useUnsaved(
  dirty: boolean,
  save: () => Promise<boolean>,
  what: string,
  where: { stays?: (next: Route) => boolean; discard?: () => void; draft?: boolean } = {},
): () => Promise<boolean> {
  const latest = useRef({ dirty, save, what, where });
  latest.current = { dirty, save, what, where };
  const [guard] = useState(() => ({
    dirty: () => latest.current.dirty,
    save: () => latest.current.save(),
    get what() {
      return latest.current.what;
    },
    draft: where.draft ?? false,
    stays: (next: Route) => latest.current.where.stays?.(next) ?? false,
    discard: () => latest.current.where.discard?.(),
  }));
  useEffect(() => addGuard(guard), [guard]);
  return () => askToLeave(guard.dirty() ? [guard] : []);
}

/**
 * The question, once for the whole app: the page behind can't be used while it is open. Keep editing has the keyboard and
 * Escape is it, so one Enter never throws work away. Save is the main action, in gold.
 */
export function LeaveDialog() {
  const asking = useSyncExternalStore(subscribeAsking, currentAsking);
  if (!asking) return null;
  const what = asking.guards.length === 1 ? asking.guards[0]?.what : undefined;
  // Forms that start or lock something are kept as drafts, and the question says so.
  const drafts = asking.guards.filter((g) => g.draft).length;
  const allDrafts = drafts > 0 && drafts === asking.guards.length;
  return (
    <Question
      id="leave"
      title={allDrafts ? S.headings.keepDraft : S.headings.saveChanges}
      text={
        allDrafts
          ? what
            ? S.body.draftOne(what)
            : S.body.draftMany
          : what
            ? S.body.unsavedOne(what)
            : drafts > 0
              ? S.body.unsavedMixed
              : S.body.unsavedMany
      }
      also={{ label: S.buttons.discard, press: () => void answerLeave("discard") }}
      safe={{ label: S.buttons.keepEditing, press: () => void answerLeave("stay") }}
      go={{
        label: allDrafts ? S.buttons.keepDraft : S.buttons.saveChanges,
        press: () => void answerLeave("save"),
      }}
      busy={asking.saving}
    />
  );
}

/** What is typed on New round (and in the welcome's box, which is the same brief): words and tick as one. */
export function useKeptBrief(): [KeptBrief, (patch: Partial<KeptBrief>) => void] {
  const [kept, setKept] = useState(readKeptBrief);
  // Two changes in one press each start from the other's.
  const latest = useRef(kept);
  const change = (patch: Partial<KeptBrief>): void => {
    const next = { ...latest.current, ...patch };
    writeKeptBrief(next, latest.current);
    latest.current = next;
    setKept(next);
  };
  return [kept, change];
}

/**
 * What is set on New round for the next round alone: how many follow each other, whether the outside judges sit out, and
 * who rests. Kept while the owner looks at another page, and over once that round has started: "Let somebody rest this
 * round" rested the same people in every later one (42).
 */
export function useForOneRound() {
  const [runs, setRuns] = useKeptText("briefs.runs");
  const [outside, setOutside] = useKeptText("briefs.outside");
  const [resting, setResting] = useKeptText("briefs.resting");
  const over = (): void => {
    for (const set of [setRuns, setOutside, setResting]) set("");
  };
  return { runs, setRuns, outside, setOutside, resting, setResting, over };
}

/** What was typed there, for whoever only reads it. */
export function readKeptText(key: string, outlives = false): string {
  const at = `kept.${key}`;
  try {
    return sessionStorage.getItem(at) ?? (outlives ? localStorage.getItem(at) : null) ?? "";
  } catch {
    return "";
  }
}

/**
 * Text typed into a form whose only action is to start something (a round's brief, the owner's
 * own idea): there is nothing to save, so it is kept for this window instead, and is there again
 * on coming back. Cleared by setting it to "".
 *
 * `outlives` is for words somebody thought about: they are there again after the window was closed too,
 * which is how the app is left (the lost-work check of 2026-12-24). A filter is not; it starts clean.
 * Each open window keeps its own; a new one takes the last that was typed.
 */
export function useKeptText(key: string, outlives = false): [string, (text: string) => void] {
  const storageKey = `kept.${key}`;
  const [text, setText] = useState(() => readKeptText(key, outlives));
  const set = (next: string): void => {
    setText(next);
    try {
      // Another window's words are not this one's to clear.
      if (outlives && (next !== "" || localStorage.getItem(storageKey) === text)) {
        if (next === "") localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, next);
      }
      if (next === "") sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, next);
    } catch {
      // Storage refused (private window): the text still holds while the page is open.
    }
  };
  return [text, set];
}
