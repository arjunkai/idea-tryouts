import {
  evidenceMissing,
  type IdeaState,
  noJudgeWasFree,
  planAssumption,
  ruleAssumption,
  shortlistedIdeas,
  type WorldState,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../api/server";
import { type TestApp, testApp } from "../testing/harness";

/** What the playtest of 2026-12-22 found on Decide: checks an outage cut off, three counts of one shortlist. */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function played(): Promise<{
  app: TestApp;
  built: Awaited<ReturnType<typeof buildServer>>;
  ideas: IdeaState[];
}> {
  const app = testApp();
  const built = await buildServer(app);
  cleanups.push(async () => {
    await built.server.close();
    await app.dispose();
  });
  const done = await built.runner.run({ towers: ["mock"], evidence: false });
  if (!done.ok) throw new Error(done.reason);
  const ideas = Object.values(app.store.state.ideas).filter((i) => i.mergedInto === null);
  return { app, built, ideas };
}

describe("evidence an outage cut off", () => {
  it("runs again when the tower is back, for ideas still being decided on", async () => {
    const { app, built, ideas } = await played();
    const [mine, other] = ideas as [IdeaState, IdeaState];
    const post = (url: string, payload: object) => built.server.inject({ method: "POST", url, payload });
    // Tried while no judge was free: recorded as not run.
    app.gate.reportStatus("mock", "maintenance", "It broke.");
    await built.runner.evidence.runCards([mine.id, other.id]);
    expect(app.store.state.ideas[mine.id]?.evidence.checklist?.status).toBe("not_run");
    await post(`/api/ideas/${mine.id}/status`, { status: "build" });
    await built.runner.evidence.idle();
    expect(evidenceMissing(app.store.state, app.store.state.ideas[mine.id] as IdeaState)).toBe(true);
    app.gate.reopen("mock");
    await new Promise((r) => setTimeout(r, 50));
    await built.runner.evidence.idle();
    expect(evidenceMissing(app.store.state, app.store.state.ideas[mine.id] as IdeaState)).toBe(false);
    // An idea nobody took up waits for someone to ask.
    expect(evidenceMissing(app.store.state, app.store.state.ideas[other.id] as IdeaState)).toBe(true);
  });
});

describe("checks that running again can fill", () => {
  const judged = { status: "run" };
  const idea = (evidence: object, mock = false) =>
    ({ neutral: {}, mergedInto: null, mock, evidence }) as unknown as IdeaState;
  const lab = (level: string | null) =>
    ({ lab: { selfTests: level ? { "embeddinggemma|local": { level } } : {} } }) as unknown as WorldState;
  const held = idea({ checklist: judged, quickPanel: { status: "not_run", reason: "not_run" } });

  it("leaves out a customer panel that waits for its self-test", () => {
    // Said "no judge was free" of checks that did run, and its button went in circles.
    expect(evidenceMissing(lab(null), held)).toBe(false);
    expect(evidenceMissing(lab("failed"), held)).toBe(false);
    expect(evidenceMissing(lab("passed"), held)).toBe(true);
    expect(evidenceMissing(lab(null), idea({ checklist: null, quickPanel: null }))).toBe(true);
  });

  it("says that no judge was free only of checks that were tried", () => {
    expect(noJudgeWasFree(held)).toBe(false);
    expect(noJudgeWasFree(idea({ checklist: null, quickPanel: null }))).toBe(false);
    expect(
      noJudgeWasFree(
        idea({ checklist: { status: "not_run", reason: "no_independent_judge" }, quickPanel: null }),
      ),
    ).toBe(true);
  });
});

describe("one meaning for the shortlist", () => {
  it("counts what is shortlisted, being built or in a test, and drops what was set aside", async () => {
    const { app, built, ideas } = await played();
    const { state } = app.store;
    const post = (url: string, payload: object) => built.server.inject({ method: "POST", url, payload });
    const [a, b, c] = ideas as [IdeaState, IdeaState, IdeaState];
    await post(`/api/ideas/${a.id}/status`, { status: "shortlist" });
    await post(`/api/ideas/${b.id}/status`, { status: "build" });
    await post(`/api/ideas/${c.id}/status`, { status: "shelve", reason: "Later." });
    expect(new Set(shortlistedIdeas(state).map((i) => i.id))).toEqual(new Set([a.id, b.id]));
    await built.runner.evidence.idle();
  });

  it("clears the site of a Build taken back, and lists the idea nowhere", async () => {
    const { app, built, ideas } = await played();
    const { state } = app.store;
    const post = (url: string, payload: object) => built.server.inject({ method: "POST", url, payload });
    const idea = ideas[0] as IdeaState;
    await post(`/api/ideas/${idea.id}/status`, { status: "build" });
    const site = state.ideas[idea.id]?.buildingId ?? "";
    expect(state.buildings[site]).toBeDefined();
    await post(`/api/ideas/${idea.id}/status`, { status: "reject", reason: "No." });
    expect(state.buildings[site]).toBeUndefined();
    expect(state.buildingOrder).not.toContain(site);
    expect(state.ideas[idea.id]?.buildingId).toBeNull();
    await post(`/api/ideas/${idea.id}/status`, { status: "none" });
    expect(shortlistedIdeas(state)).toEqual([]);
  });

  it("takes a site back out of the town and keeps the idea saved", async () => {
    const { app, built, ideas } = await played();
    const { state } = app.store;
    const post = (url: string, payload: object) => built.server.inject({ method: "POST", url, payload });
    const idea = ideas[0] as IdeaState;
    await post(`/api/ideas/${idea.id}/status`, { status: "shortlist" });
    await post(`/api/ideas/${idea.id}/status`, { status: "build" });
    expect(state.ideas[idea.id]?.buildingId).not.toBeNull();
    await post(`/api/ideas/${idea.id}/status`, { status: "shortlist" });
    expect(state.ideas[idea.id]?.buildingId).toBeNull();
    expect(shortlistedIdeas(state).map((i) => i.id)).toEqual([idea.id]);
    await built.runner.evidence.idle();
  });
});

describe("the riskiest assumption of a plan no model wrote", () => {
  it("is one whole sentence about who it is for", () => {
    const whoFor =
      "Owners of small online shops who answer the same five questions. Ten of them can be found through the trade counter.";
    const said = ruleAssumption(whoFor);
    expect(said).toBe(
      "Owners of small online shops who answer the same five questions would pay for this instead of carrying on as they do today.",
    );
    // One saved before is worked out again, not shown cut off.
    const idea = {
      current: { whoFor },
      neutral: null,
      evidence: {
        testPlan: { source: "rule", pick: { riskiestAssumption: "Owners. Ten of them would pay for th" } },
      },
    };
    expect(planAssumption(idea)).toBe(said);
    expect(ruleAssumption(`${"word ".repeat(60)}end`).length).toBeLessThan(215);
  });
});
