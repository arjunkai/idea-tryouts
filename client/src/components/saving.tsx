import { type IdeaState, ideaGroup, SAVED_GROUPS, tryoutOf, type WorldState } from "@agent-city/shared";
import { Bookmark, X } from "lucide-react";
import { api, failed } from "../api";
import { world } from "../store";
import { S } from "../strings";
import { shortName } from "../words";
import { confirmAction } from "./confirm";
import { Ic } from "./kit";
import { say, unsay } from "./said";

/**
 * Keeping an idea and letting it go (decision 575): one press each way and no question, with Undo in the line that leaves
 * by itself. Only where the owner is counting people on it does it ask, since seven of nine testers could not tell
 * whether an idea is lost with it.
 */
export const isSaved = (idea: IdeaState): boolean => SAVED_GROUPS.includes(ideaGroup(idea) ?? "");
export const isRejected = (idea: IdeaState): boolean => ideaGroup(idea) === "rejected";

async function put(
  idea: IdeaState,
  status: "shortlist" | "none" | "reject",
  unsave = false,
): Promise<boolean> {
  const result = await api.setStatus(idea.id, status, null, unsave);
  if (failed(result)) say(S.errors.actionFailed(result.reason));
  return !failed(result);
}

export async function saveIdea(idea: IdeaState): Promise<void> {
  if (!(await put(idea, "shortlist"))) return;
  if (location.hash.startsWith("#/myideas")) return say(S.body.ideaSaved);
  say(S.body.ideaSaved, {
    label: S.buttons.goToSaved,
    to: "#/myideas",
    run: () => {
      location.hash = "#/myideas";
    },
  });
}

/** Set while the owner has asked some of the people and not all of them; null where nothing is going on. */
function counting(state: WorldState, idea: IdeaState): string | null {
  const t = tryoutOf(state, idea);
  return t.going && t.of !== null ? S.body.askedSoFar(t.yes + t.no, t.of) : null;
}

/** Two taken out in a row are one line, and its Undo brings back both. */
let gone: { ids: string[]; at: number } = { ids: [], at: 0 };
const TOGETHER_MS = 9000;
/** A double press never takes the next one too, which has moved up under the pointer. */
let outAt = Number.NEGATIVE_INFINITY;
const SECOND_PRESS_MS = 600;

export async function unsaveIdea(idea: IdeaState): Promise<void> {
  if (performance.now() - outAt < SECOND_PRESS_MS) return;
  const title = shortName(idea.current.title);
  const going = counting(world.state, idea);
  if (going !== null) {
    const sure = await confirmAction({
      title: S.body.unsaveAsk(title),
      body: S.body.unsaveCounting(going),
      confirm: S.buttons.unsave,
      cancel: S.buttons.keepSaved,
      final: true,
    });
    if (!sure) return;
  }
  outAt = performance.now();
  if (!(await put(idea, "none", true))) return;
  const ids =
    performance.now() - gone.at < TOGETHER_MS
      ? [...gone.ids.filter((i) => i !== idea.id), idea.id]
      : [idea.id];
  gone = { ids, at: performance.now() };
  say(ids.length > 1 ? S.body.ideasUnsaved(ids.length) : S.body.ideaUnsaved(title), {
    label: S.buttons.undo,
    run: () => {
      gone = { ids: [], at: 0 };
      for (const id of ids) {
        const it = world.state.ideas[id];
        if (it) void put(it, "shortlist");
      }
    },
  });
}

/** Rejected, an idea goes grey in every list and out of Saved; pressed again, it is as it was. */
export async function rejectIdea(idea: IdeaState): Promise<void> {
  const title = shortName(idea.current.title);
  const before = isSaved(idea) ? "shortlist" : "none";
  // As it was before: a saved one goes back to Saved, as Undo puts it there (24).
  if (idea.status === "reject") {
    if (await put(idea, idea.savedBefore ? "shortlist" : "none")) unsay(S.body.ideaRejected(title));
    return;
  }
  const going = counting(world.state, idea);
  if (going !== null) {
    const sure = await confirmAction({
      title: S.body.rejectAsk(title),
      body: S.body.unsaveCounting(going),
      confirm: S.buttons.rejectIdea,
      cancel: S.buttons.keepSaved,
      final: true,
    });
    if (!sure) return;
  }
  if (await put(idea, "reject"))
    say(S.body.ideaRejected(title), { label: S.buttons.undo, run: () => void put(idea, before) });
}

/** When the mark of an idea was last pressed: the second half of a double press took the idea out again (2026-12-25). */
const pressed = new Map<string, number>();
/** Whether a press on an idea's mark is one of its own, and not the second half of the last. */
export function ownPress(id: string, now: number): boolean {
  const last = pressed.get(id) ?? Number.NEGATIVE_INFINITY;
  if (now - last < SECOND_PRESS_MS) return false;
  pressed.set(id, now);
  return true;
}

/** The small mark at the end of a graded row: pressed, the idea is kept; pressed again, it isn't. The row doesn't open. */
export function SaveMark({ idea }: { idea: IdeaState }) {
  const saved = isSaved(idea);
  const title = shortName(idea.current.title);
  return (
    <button
      type="button"
      className="icon"
      aria-pressed={saved}
      aria-label={saved ? S.body.savedNamed(title) : S.body.saveNamed(title)}
      title={saved ? S.labels.statusShortlist : S.labels.saveHead}
      onClick={() => {
        if (ownPress(idea.id, performance.now())) void (saved ? unsaveIdea(idea) : saveIdea(idea));
      }}
    >
      <Ic of={Bookmark} />
    </button>
  );
}

/** In a rejected idea's row, where the mark that saves stood: pressed, it is as it was before ("Press again to undo either"). */
export function RejectedMark({ idea }: { idea: IdeaState }) {
  return (
    <button
      type="button"
      className="icon"
      aria-pressed={true}
      aria-label={S.body.rejectedNamed(shortName(idea.current.title))}
      title={S.labels.rejected}
      onClick={() => {
        if (ownPress(idea.id, performance.now())) void rejectIdea(idea);
      }}
    >
      <Ic of={X} />
    </button>
  );
}
