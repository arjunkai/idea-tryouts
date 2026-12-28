import { type AppEvent, MARKS_FIRST_KEY, nobodyGraded, WRITERS_KEY } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { NEW_TOWN } from "../app";
import { planHeadToHead } from "../evidence/headtohead";
import { ollamaHelps, usableSideJudges } from "../evidence/judges";
import { ProviderError } from "../providers/types";
import type { GradeTaskInput, TaskInput } from "../tasks";
import { fakeCloud } from "../testing/fake-cloud";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { planRound, RoundRunner } from "./run";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});
const app = (options: Parameters<typeof testApp>[0] = {}): TestApp => {
  const a = testApp(options);
  cleanups.push(() => a.dispose());
  return a;
};
const set = (a: TestApp, key: string, value: unknown): unknown =>
  a.store.append({ type: "settings.changed", actorId: "user", payload: { key, value } });

describe("a new town", () => {
  it("hides the grades from its first round on, the practice round too; one that is there keeps what it has", async () => {
    const a = app({ newTown: NEW_TOWN });
    expect(a.store.state.settings[MARKS_FIRST_KEY]).toBe(true);
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(a.store.state.rounds[outcome.roundId]?.gradesHidden).toBe(true);
    // Set only as a town is founded: `ensureWorld` runs at every start, and the owner's own choice stands.
    set(a, MARKS_FIRST_KEY, false);
    const { ensureWorld } = await import("../app");
    ensureWorld(a);
    expect(a.store.state.settings[MARKS_FIRST_KEY]).toBe(false);
  });
});

describe("an AI that was left out", () => {
  const KEYS = { GEMINI_API_KEY: "k", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k", NVIDIA_API_KEY: "k" };
  const cloudTown = (): TestApp =>
    app({ realProviders: true, cloudKeys: KEYS, cloudFetch: fakeCloud().fetch });
  const askedOf = (events: AppEvent[], id: string): number =>
    eventsOfType(events, "call.queued").filter((e) => e.towerId === id).length;

  it("is asked nothing: it neither writes, argues, grades nor judges from outside", async () => {
    const writers = ["groq", "nvidia"];
    const plain = cloudTown();
    await new RoundRunner(plain).run({ towers: writers, evidence: false });
    // Beside them, somebody else grades: that is what being left out has to stop.
    expect(askedOf(plain.store.all(), "openrouter") + askedOf(plain.store.all(), "gemini")).toBeGreaterThan(
      0,
    );

    const a = cloudTown();
    set(a, WRITERS_KEY, { on: writers, known: ["gemini", ...writers, "openrouter", "ollama", "claude"] });
    const outcome = await new RoundRunner(a).run({ towers: writers });
    expect(outcome.ok).toBe(true);
    for (const id of ["openrouter", "gemini", "ollama", "claude"])
      expect(askedOf(a.store.all(), id), id).toBe(0);
  });

  it("does no side work either: no comparison, no check, and Ollama doesn't help from the side", async () => {
    const a = cloudTown();
    for (const id of ["openrouter", "gemini", "groq", "nvidia"]) a.gate.reopen(id);
    const judges = (): string[] =>
      [
        ...usableSideJudges(a, "heldout", "real", "heldout", true),
        ...usableSideJudges(a, "headToHead", "real", "C", true),
        ...usableSideJudges(a, "evidence", "real", "A", true),
      ].map((j) => j.towerId);
    a.gate.reopen("ollama");
    const before = new Set(judges());
    expect(before.size).toBeGreaterThan(1);
    set(a, WRITERS_KEY, { on: [], known: [...before] });
    expect(judges()).toEqual([]);
    expect(await ollamaHelps(a)).toBe(false);
    expect(planHeadToHead(a, true).canRun).toBe(false);
    // Practice is off by itself beside real AIs, and still checks practice ideas.
    set(a, WRITERS_KEY, { on: ["groq"], known: ["groq", "mock"] });
    expect(usableSideJudges(a, "evidence", "mock", "A", false).length).toBeGreaterThan(0);
  });

  it("says before the start that nobody is left to grade", async () => {
    const a = cloudTown();
    set(a, WRITERS_KEY, { on: ["groq"], known: ["groq", "nvidia", "openrouter", "gemini", "ollama"] });
    // Its own judge is stood down as well, in Settings.
    set(a, "jury.judge-groq.off", true);
    const staff = a.store.state.towers.groq?.agentIds ?? [];
    const plan = await planRound(a, { towers: ["groq"], resting: staff.slice(1) });
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.jury).toEqual([]);
    expect(plan.heldoutJudges).toEqual([]);
    expect(plan.ungraded).toBe(true);
  });
});

describe("a round nobody could grade", () => {
  let down = true;
  const grade = (input: TaskInput): unknown => {
    if (down) throw new ProviderError("provider_error", "Busy.", { retryable: false, status: "maintenance" });
    const { items, dimOrder } = input as GradeTaskInput;
    const lines = Object.fromEntries(
      dimOrder.map((d) => [d, { reason: "It fits the problem.", letter: "B" }]),
    );
    return Object.fromEntries(items.map((i) => [i.key, lines]));
  };
  async function ungraded(): Promise<{ a: TestApp; runner: RoundRunner; roundId: string }> {
    down = true;
    const a = app({ newTown: NEW_TOWN, mock: { script: { grade } } });
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["mock"], evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    return { a, runner, roundId: outcome.roundId };
  }

  it("has nothing to wait for: its grades aren't hidden, and it is told apart from a graded one", async () => {
    const { a, roundId } = await ungraded();
    const round = a.store.state.rounds[roundId];
    if (!round) throw new Error("no round");
    expect(round.gradesHidden).toBe(false);
    expect(nobodyGraded(a.store.state, round)).toBe(true);
  });

  it("can be graded again: the same ideas, and the grades wait for the owner's answers", async () => {
    const { a, runner, roundId } = await ungraded();
    const { state } = a.store;
    const ideas = [...(state.rounds[roundId]?.ideaIds ?? [])];
    const texts = ideas.map((id) => state.ideas[id]?.current.title);
    const xpOf = (reason: string): number =>
      eventsOfType(a.store.all(), "xp.gained").filter((e) => e.payload.reason === reason).length;
    const critiques = xpOf("Critiques given");
    down = false;
    const started = await runner.gradeAgain(roundId);
    if (!started.ok) throw new Error(started.reason);
    expect(state.rounds[roundId]?.gradingAgain).toBe(true);
    expect(state.rounds[roundId]?.gradesHidden).toBe(true);
    expect(await runner.gradeAgain(roundId)).toMatchObject({ ok: false });
    expect((await started.done).ok).toBe(true);
    const round = state.rounds[roundId];
    if (!round) throw new Error("no round");
    expect(round).toMatchObject({ status: "finished", number: 1, gradesHidden: true });
    expect(round.gradingAgain).toBeUndefined();
    expect(round.ideaIds).toEqual(ideas);
    expect(ideas.map((id) => state.ideas[id]?.current.title)).toEqual(texts);
    expect(ideas.every((id) => state.ideas[id]?.score || state.ideas[id]?.mergedInto)).toBe(true);
    expect(round.summary?.winnerIdeaId).not.toBeNull();
    expect(nobodyGraded(state, round)).toBe(false);
    expect(state.roundOrder).toHaveLength(1);
    // Paid for the grades now, and never twice for what was paid when the round ended.
    expect(xpOf("Idea graded")).toBeGreaterThan(0);
    expect(xpOf("Critiques given")).toBe(critiques);
    expect(await runner.gradeAgain(roundId)).toMatchObject({ ok: false });
  });

  it("stays as it was when nobody can grade it again, or it is stopped", async () => {
    const { a, runner, roundId } = await ungraded();
    const again = await runner.gradeAgain(roundId);
    if (!again.ok) throw new Error(again.reason);
    await again.done;
    const round = a.store.state.rounds[roundId];
    if (!round) throw new Error("no round");
    expect(round).toMatchObject({ status: "finished", gradesHidden: false });
    expect(nobodyGraded(a.store.state, round)).toBe(true);
    const third = await runner.gradeAgain(roundId);
    if (!third.ok) throw new Error(third.reason);
    expect(runner.stopRound()).toBe(true);
    await third.done;
    expect(round.gradingAgain).toBeUndefined();
    expect(round.status).toBe("finished");
    expect(runner.busy).toBe(false);
  });
});
