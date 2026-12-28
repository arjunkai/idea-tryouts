import type { PhoneIdea, PhoneTest } from "@agent-city/shared";
import { type TryEnd, tryEnd } from "@agent-city/shared/tryend";
import type { Count, Item, Vote } from "./outbox";

/**
 * What the page works out from what it was told and what still waits to be sent. Pure, so each rule has its
 * test: a count is what the person pressed, whatever the link does, and an idea stays while it is read.
 */

/** A test as the phone keeps it, to go on counting with no computer. No idea's words: both are null (research 101). */
export type HeldTest = Omit<PhoneTest, "idea" | "words"> & {
  idea: string | null;
  words: PhoneTest["words"] | null;
};

/** Only what counting needs: which test, what it asks and how far it is. One that a web page counts is left out. */
export const testsToKeep = (tests: readonly HeldTest[]): HeldTest[] =>
  tests
    .filter((t) => t.conditions !== null)
    .map((t) => ({
      testLogId: t.testLogId,
      idea: null,
      words: null,
      name: t.name,
      starts: t.starts,
      startDate: t.startDate,
      barLockedAt: t.barLockedAt,
      combine: t.combine,
      conditions:
        t.conditions?.map((c) => ({
          label: c.label,
          bar: c.bar,
          of: c.of,
          below: c.below ?? null,
          yes: c.yes,
          no: c.no,
        })) ?? null,
    }));

/** Read back what was kept; anything damaged is nothing. */
export function testsKept(text: string): HeldTest[] {
  try {
    const kept: unknown = JSON.parse(text || "[]");
    if (!Array.isArray(kept)) return [];
    return (kept as HeldTest[]).filter(
      (t) =>
        typeof t?.testLogId === "string" &&
        typeof t.name === "string" &&
        (t.conditions === null ||
          (Array.isArray(t.conditions) &&
            t.conditions.every((c) => typeof c?.yes === "number" && typeof c.no === "number"))),
    );
  } catch {
    return [];
  }
}

/** What one thing sent does to a condition's sum. */
function change(item: Count): { yes: number; no: number } {
  const step = item.answer === "undone" ? -1 : 1;
  const answer = item.answer === "undone" ? item.was : item.answer;
  return { yes: answer === "yes" ? step : 0, no: answer === "no" ? step : 0 };
}

/**
 * An answer the computer has just taken joins the computer's own count here. Between the two it was in neither, and the
 * number on the screen went back until the next look.
 */
export function withTaken(tests: readonly HeldTest[], item: Count): HeldTest[] {
  const { yes, no } = change(item);
  return tests.map((t) =>
    t.testLogId !== item.testLogId || t.conditions === null
      ? t
      : {
          ...t,
          conditions: t.conditions.map((c, i) =>
            i === item.criterion ? { ...c, yes: Math.max(0, c.yes + yes), no: Math.max(0, c.no + no) } : c,
          ),
        },
  );
}

/** The computer's count, and what still waits on this phone. */
export function counted(
  test: HeldTest,
  criterion: number,
  items: readonly Item[],
): { yes: number; no: number } {
  const so = { yes: test.conditions?.[criterion]?.yes ?? 0, no: test.conditions?.[criterion]?.no ?? 0 };
  for (const i of items) {
    if (i.do !== "count" || i.testLogId !== test.testLogId || i.criterion !== criterion) continue;
    const { yes, no } = change(i);
    so.yes += yes;
    so.no += no;
  }
  return { yes: Math.max(0, so.yes), no: Math.max(0, so.no) };
}

/**
 * What the count says, by the computer's rule, with the answers that still wait here in it; and whether everybody has been
 * asked. Only for a test with one number to reach: the others are worked out on the computer.
 */
export function cameTo(test: HeldTest, items: readonly Item[]): { end: TryEnd; full: boolean } {
  const c = test.conditions?.length === 1 ? test.conditions[0] : undefined;
  if (!c) return { end: "", full: false };
  const so = counted(test, 0, items);
  return { end: tryEnd(so, c.bar, c.of, c.below ?? null), full: so.yes + so.no >= c.of };
}

/** The tests whose answers wait here, one for each answer. One added and taken back before it was sent is none. */
export function waitingAnswers(items: readonly Item[]): string[] {
  const counts = items.filter((i) => i.do === "count");
  return counts
    .filter((i) => counts.filter((other) => other.countId === i.countId).length === 1)
    .map((i) => i.testLogId);
}

/**
 * The idea on the screen stays there until the person moves on, whatever the computer's list does meanwhile: the thumb is
 * on its buttons. `open` is whether Read is on the screen.
 */
export function onScreen(
  held: PhoneIdea | null,
  list: readonly PhoneIdea[],
  open: boolean,
): PhoneIdea | null {
  if (held && open) return held;
  return list.find((i) => i.id === held?.id) ?? list[0] ?? null;
}

/** What the computer would not take, until the person has read it. No idea's title is kept with it. */
export type Refused =
  | { do: "vote"; ideaId: string; vote: Vote["vote"]; reason: string }
  | {
      do: "count";
      testLogId: string;
      name: string;
      answers: Array<Pick<Count, "countId" | "answer">>;
      reason: string;
    };

export function withRefused(
  all: readonly Refused[],
  item: Vote | Count,
  reason: string,
  name: string,
): Refused[] {
  if (item.do === "vote")
    return [
      ...all.filter((r) => r.do !== "vote" || r.ideaId !== item.ideaId),
      { do: "vote", ideaId: item.ideaId, vote: item.vote, reason },
    ];
  const same = (r: Refused): boolean => r.do === "count" && r.testLogId === item.testLogId;
  const before = all.find(same);
  const answers = before?.do === "count" ? before.answers : [];
  const others = all.filter((r) => !same(r));
  const { countId, answer } = item;
  // Refused, and then the taking back of it: nothing is missing on the computer.
  const left = answers.some((a) => a.countId === countId)
    ? answers.filter((a) => a.countId !== countId)
    : [...answers, { countId, answer }];
  return left.length === 0
    ? others
    : [...others, { do: "count", testLogId: item.testLogId, name, answers: left, reason }];
}

export function refusedKept(text: string): Refused[] {
  try {
    const kept: unknown = JSON.parse(text || "[]");
    if (!Array.isArray(kept)) return [];
    return (kept as Refused[]).filter(
      (r) =>
        typeof r?.reason === "string" && (r.do === "vote" || (r.do === "count" && Array.isArray(r.answers))),
    );
  } catch {
    return [];
  }
}
