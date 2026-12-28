import type { AppEvent } from "../events";
import { checkLesson } from "../evidence/notebook";
import type { AgentState } from "../state";
import { BALANCE } from "./balance";
import { notebookCapacity } from "./levels";
import { type RemoveReason, sameLesson } from "./notebook";

/**
 * A notebook's lesson history (decision 108, research 36): every text a lesson has had, and
 * when it left the notebook, read from the log. Nothing here is stored in the world state:
 * the history is as long as the log, and only the agent drawer asks for it.
 */

export interface LessonVersion {
  /** The event that wrote this text; a restore names it. */
  seq: number;
  ts: number;
  text: string;
  how: "added" | "edited" | "restored";
  /** Who wrote it: the curator model, or the user putting an earlier text back. */
  by: "curator" | "user";
  /** From a private brief, or written over a text that was. */
  private: boolean;
}

export interface LessonRecord {
  lessonId: string;
  /** Oldest first. */
  versions: LessonVersion[];
  /** Set while the lesson is out of the notebook. */
  removed: { seq: number; ts: number; reason: RemoveReason } | null;
}

/** Every lesson an agent's notebook has held, in the order they were first written. */
export function lessonHistory(events: readonly AppEvent[], agentId: string): LessonRecord[] {
  const records = new Map<string, LessonRecord>();
  const version = (lessonId: string, v: LessonVersion): void => {
    const record = records.get(lessonId) ?? { lessonId, versions: [], removed: null };
    record.versions.push(v);
    records.set(lessonId, record);
  };
  for (const event of events) {
    if (event.actorId !== agentId) continue;
    if (event.type === "notebook.updated") {
      const p = event.payload;
      const at = { seq: event.seq, ts: event.ts };
      // The reducer's order: removals, then edits, then additions.
      for (const r of p.removed) {
        const record = records.get(r.lessonId);
        if (record) record.removed = { ...at, reason: r.reason };
      }
      for (const e of p.edited) {
        const record = records.get(e.lessonId);
        const before = record?.versions.at(-1);
        // As in the reducer: an edit to a lesson that is out of the notebook changes nothing, so
        // its text was never in the notebook and must not be offered back.
        if (!before || record?.removed) continue;
        version(e.lessonId, {
          ...at,
          text: e.text,
          how: "edited",
          by: "curator",
          // An edit made from private material makes the lesson private, and an edit of a private
          // lesson may carry what it learned.
          private: p.private || before.private,
        });
      }
      for (const a of p.added)
        version(a.lessonId, { ...at, text: a.text, how: "added", by: "curator", private: p.private });
    } else if (event.type === "notebook.lesson_restored") {
      const p = event.payload;
      version(p.lessonId, {
        seq: event.seq,
        ts: event.ts,
        text: p.text,
        how: "restored",
        by: "user",
        private: p.private,
      });
      const record = records.get(p.lessonId);
      if (record) record.removed = null;
    }
  }
  return [...records.values()];
}

export type RestoreCheck =
  | { ok: true; lessonId: string; text: string; fromSeq: number; wasRemoved: boolean; private: boolean }
  | { ok: false; reason: string };

/**
 * Whether a lesson's text from event `fromSeq` can go back in the notebook now. The text must
 * still pass the grader-lesson filter (it may have tightened since), must not repeat another
 * lesson, and a removed lesson comes back only if there is room: nothing is pushed out for it.
 */
export function checkRestore(
  agent: Pick<AgentState, "notebook" | "level" | "profile">,
  history: readonly LessonRecord[],
  lessonId: string,
  fromSeq: number,
): RestoreCheck {
  const record = history.find((r) => r.lessonId === lessonId);
  const from = record?.versions.find((v) => v.seq === fromSeq);
  if (!record || !from)
    return {
      ok: false,
      reason: "That text isn't in this notebook's history. Reload the page, then try again.",
    };
  const current = agent.notebook.find((l) => l.id === lessonId);
  if (current && current.text === from.text)
    return { ok: false, reason: "The lesson says that already. Pick another text, or leave it." };
  // The curator's own rules, as they stand today.
  const twin = agent.notebook.find((l) => l.id !== lessonId && sameLesson(l.text, from.text));
  if (twin) return { ok: false, reason: `${twin.id} says the same thing already, so this stays out.` };
  if (from.text.length > BALANCE.notebook.maxLessonLength)
    return {
      ok: false,
      reason: `That text is longer than a lesson may be now (${BALANCE.notebook.maxLessonLength} characters), so it stays out.`,
    };
  if (!checkLesson(from.text).keep)
    return {
      ok: false,
      reason:
        "That text reads as a lesson about the graders, which notebooks don't keep now, so it stays out.",
    };
  if (!current && agent.notebook.length >= notebookCapacity(agent.level))
    return {
      ok: false,
      reason: `${agent.profile.name}'s notebook is full. A lesson comes back once the curator or the rules take one out.`,
    };
  return {
    ok: true,
    lessonId,
    text: from.text,
    fromSeq,
    wasRemoved: !current,
    private: from.private,
  };
}
