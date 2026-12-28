import {
  countedByHand,
  type IdeaState,
  ideaGroup,
  lastCount,
  nextOwnTestId,
  OWN_TEST,
  ownCriterion,
  PHONE_COUNTS_MOST,
  type TestLog,
  testById,
  testOpen,
  testResult,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { dayName, localDay } from "./day";
import type { Game } from "./game/game";
import type { EventStore } from "./store";

/**
 * Trying an idea out, a press at a time (decision 577): the first Yes or No starts its test with today's date and the numbers
 * as they stand, the last person's gives the result, and Undo takes back exactly the last press, with the result or the
 * start it brought. The rules are `tryoutOf`; here they become events.
 */
type Said = { ok: true } | { ok: false; code: 400 | 409; reason: string };
const no = (code: 400 | 409, reason: string): Said => ({ ok: false, code, reason });

export class Tryouts {
  constructor(
    private readonly store: EventStore,
    private readonly game: Game,
    private readonly now: () => number,
  ) {}

  private idea(id: string): IdeaState | undefined {
    return (this.store.state as WorldState).ideas[id];
  }

  /** Once everybody is in, the numbers are the result: worked out from the count, with no form and no question. */
  async settle(ideaId: string): Promise<void> {
    const idea = this.idea(ideaId);
    if (!idea) return;
    const t = tryoutOf(this.store.state, idea);
    if (!t.full || !t.byHand || !t.log || t.log.result !== null) return;
    const criteria = t.log.criteria.map((c) => ({ ...c, count: t.yes, sample: t.yes + t.no }));
    const result = testResult(criteria, t.log.combine);
    this.store.append({
      type: "test.result_logged",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        testLogId: t.log.testLogId,
        ideaId,
        testId: t.log.testId as typeof OWN_TEST,
        whatWasDone: t.log.whatWasDone,
        source: t.log.source,
        dateStart: t.log.startDate,
        dateEnd: localDay(this.now()),
        criteria,
        combine: t.log.combine,
        knownToFounder: t.log.knownToFounder,
        money: t.log.money,
        notes: t.log.notes,
        result,
      },
    });
    // In between speaks neither for the idea nor against it, so no lesson gains or loses by it.
    if (result === "pass" || result === "fail")
      this.game.countLessons(ideaId, result === "pass" ? "test_passed" : "test_failed");
    await this.game.settle();
  }

  /** Starts the idea's own test, as it was saved, because its first person was counted. Its numbers lock with it. */
  private begin(idea: IdeaState): Said {
    const { saved } = tryoutOf(this.store.state, idea);
    if (!saved || saved.yes === null || saved.of === null)
      return no(409, "Say how many have to say yes first, then count.");
    this.store.append({
      type: "test.started",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        testLogId: nextOwnTestId(idea),
        ideaId: idea.id,
        testId: OWN_TEST,
        startDate: localDay(this.now()),
        whatWillBeDone: saved.what,
        source: "",
        criteria: [
          ownCriterion({ yes: saved.yes, of: saved.of, countsAs: saved.countsAs, below: saved.below }),
        ],
        combine: "all",
        byCount: true,
      },
    });
    return { ok: true };
  }

  async count(ideaId: string, answer: "yes" | "no"): Promise<Said> {
    const idea = this.idea(ideaId);
    if (!idea) return no(400, "No such idea.");
    const t = tryoutOf(this.store.state, idea);
    if (t.log && !testOpen(t.log))
      return no(409, "Everybody has been asked. Undo the last answer to change it.");
    if (!t.byHand)
      return no(
        409,
        "This test has more than one number to it. Fill in its numbers in place of counting people.",
      );
    if (t.log?.startDate && t.log.startDate > localDay(this.now()))
      return no(409, "This test starts on a later day. Start it today first, then count.");
    if (t.full) return no(409, "Everybody has been asked. Undo the last answer to change it.");
    if (!t.log) {
      const begun = this.begin(idea);
      if (!begun.ok) return begun;
    }
    const { log } = tryoutOf(this.store.state, idea);
    if (!log) return no(409, "Say how many have to say yes first, then count.");
    this.add(idea, log, { countId: `pc-${this.store.state.seq + 1}`, criterion: 0, answer });
    await this.settle(ideaId);
    return { ok: true };
  }

  private add(
    idea: IdeaState,
    log: TestLog,
    count: { countId: string; criterion: number; answer: "yes" | "no" | "undone" },
  ): void {
    this.store.append({
      type: "test.counted",
      actorId: "user",
      roundId: idea.roundId,
      payload: { ...count, testLogId: log.testLogId },
    });
  }

  /**
   * An answer from the phone, which names the test and not the idea. The first one starts the test, as on the computer
   * (the phone was told the id it would get), and one taken back today takes the result back with it (decision 592).
   * Null where there is no such test.
   */
  async answer(
    testLogId: string,
    count: { countId: string; criterion: number; answer: "yes" | "no" | "undone" },
  ): Promise<Said | null> {
    const { state } = this.store;
    let log = state.tests[testLogId];
    if (!log && count.answer !== "undone") {
      const idea = state.ideaOrder
        .map((id) => state.ideas[id])
        .find((i) => i && nextOwnTestId(i) === testLogId);
      const group = idea ? ideaGroup(idea) : null;
      if (!idea || !["shortlisted", "testing"].includes(group ?? "") || tryoutOf(state, idea).log)
        return null;
      const begun = this.begin(idea);
      if (!begun.ok) return begun;
      log = state.tests[testLogId];
    }
    const idea = this.idea(log?.ideaId ?? "");
    if (!log || !idea || !countedByHand(testById(log.testId)) || count.criterion >= log.criteria.length)
      return null;
    const before = log.tally?.find((c) => c.countId === count.countId);
    // The same answer sent again, or one that was already taken back.
    if (before?.answer === count.answer || before?.answer === "undone") return { ok: true };
    if (count.answer === "undone") return before ? this.takeBack(idea, log, { ...before }) : { ok: true };
    if (!testOpen(log))
      return no(409, "This test already has its result, so nothing was added. Check it on your computer.");
    if (log.startDate !== null && log.startDate > localDay(this.now()))
      return no(
        409,
        `This test starts on ${dayName(log.startDate)}, so nothing was added. Count from that day on.`,
      );
    if (!before && (log.tally?.length ?? 0) >= PHONE_COUNTS_MOST)
      return no(409, "That is more answers than one test keeps. Check the count on your computer.");
    this.add(idea, log, count);
    await this.settle(idea.id);
    return { ok: true };
  }

  undo(ideaId: string): Said {
    const idea = this.idea(ideaId);
    const { log, typed } = idea ? tryoutOf(this.store.state, idea) : { log: null, typed: false };
    const last = lastCount(log);
    // One Undo of an old answer took away a result that had been typed over it.
    if (!idea || !log || !last || typed) return no(409, "There is no answer to take back.");
    return this.takeBack(idea, log, last);
  }

  /** Takes one answer back, with the result it brought, and with the start when it was that answer that made it. */
  private takeBack(idea: IdeaState, log: TestLog, last: { countId: string; criterion: number }): Said {
    const about = { actorId: "user" as const, roundId: idea.roundId };
    const ideaId = idea.id;
    if (log.result !== null) {
      if (log.resultAt === null || localDay(log.resultAt) !== localDay(this.now()))
        return no(409, "This result is from an earlier day, so it stays as it is.");
      this.store.append({
        ...about,
        type: "test.result_undone",
        payload: { testLogId: log.testLogId, ideaId },
      });
    }
    this.add(idea, log, { countId: last.countId, criterion: last.criterion, answer: "undone" });
    // Nobody is counted any more: a test that counting started hasn't started, and its numbers are free again. One the
    // owner set up and started stays as they set it: it was thrown away without a word (2026-12-25).
    if (log.byCount && idea.decision === null && lastCount(log) === null)
      this.store.append({
        ...about,
        type: "test.start_undone",
        payload: { testLogId: log.testLogId, ideaId },
      });
    return { ok: true };
  }

  plan(
    ideaId: string,
    plan: { what: string; yes: number; of: number; below: number | null; countsAs: string },
  ): Said {
    const idea = this.idea(ideaId);
    if (!idea) return no(400, "No such idea.");
    const { log } = tryoutOf(this.store.state, idea);
    // A test that has its result leaves the numbers free for another one.
    if (testOpen(log ?? undefined))
      return log?.byCount
        ? no(409, "You have begun to count, so the numbers are fixed. Undo every answer to change them.")
        : no(409, "This test has started, so its numbers are fixed. Set another one when it has ended.");
    if (plan.of < plan.yes) return no(400, `Ask at least ${plan.yes} people.`);
    if (plan.below !== null && plan.below > plan.yes) return no(400, `Drop it at ${plan.yes} or fewer.`);
    this.store.append({
      type: "idea.try_planned",
      actorId: "user",
      roundId: idea.roundId,
      payload: { ideaId, ...plan },
    });
    return { ok: true };
  }
}
