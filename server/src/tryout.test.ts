import { type IdeaState, ideaGroup, tryoutOf } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { type TestApp, testApp } from "./testing/harness";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** A practice round's first idea, with a test of the owner's own numbers: 2 of 3, and dropped under 1. */
async function tried() {
  const app: TestApp = testApp();
  const { server } = await buildServer(app);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  const post = async (url: string, payload: object = {}) => {
    const r = await server.inject({ method: "POST", url, payload });
    return { code: r.statusCode, ...(r.json() as { ok: boolean; reason?: string }) };
  };
  await post("/api/round/start", { towers: ["mock"], brief: "ideas for a corner shop" });
  for (let i = 0; i < 600; i++) {
    if (Object.values(app.store.state.rounds)[0]?.status === "finished") break;
    await new Promise((go) => setTimeout(go, 10));
  }
  const idea = Object.values(app.store.state.ideas).find((i) => i.mergedInto === null) as IdeaState;
  await post(`/api/ideas/${idea.id}/status`, { status: "shortlist" });
  const plan = { what: "Ask three shops.", yes: 2, of: 3, below: 1, countsAs: "They pay" };
  const at = `/api/ideas/${idea.id}/try`;
  const now = () => tryoutOf(app.store.state, app.store.state.ideas[idea.id] as IdeaState);
  return { app, post, idea, plan, at, now };
}

describe("trying an idea out (decision 577)", () => {
  it("starts with the first answer and today's date, and ends with the last person's", async () => {
    const { app, post, plan, at, now } = await tried();
    expect((await post(`${at}/plan`, plan)).ok).toBe(true);
    expect(now().log).toBeNull();
    expect((await post(at, { answer: "yes" })).ok).toBe(true);
    expect(now()).toMatchObject({ yes: 1, no: 0, going: true, full: false, end: "" });
    expect(now().log?.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(now().log?.result).toBeNull();
    // Fixed once somebody was asked.
    expect(await post(`${at}/plan`, { ...plan, yes: 1 })).toMatchObject({ ok: false, code: 409 });
    await post(at, { answer: "no" });
    await post(at, { answer: "yes" });
    expect(now()).toMatchObject({ yes: 2, no: 1, full: true, end: "build" });
    expect(now().log?.result).toBe("pass");
    expect(app.store.state.town.testedIdeas).toHaveLength(1);
    expect(await post(at, { answer: "yes" })).toMatchObject({ ok: false, code: 409 });
  });

  it("takes back one press at a time: the result with the last, the start with the first", async () => {
    const { post, plan, at, now, idea } = await tried();
    await post(`${at}/plan`, plan);
    for (const answer of ["no", "no", "no"]) await post(at, { answer });
    expect(now()).toMatchObject({ end: "drop", full: true });
    expect(now().log?.result).toBe("fail");
    expect((await post(`${at}/undo`)).ok).toBe(true);
    expect(now()).toMatchObject({ yes: 0, no: 2, going: true });
    expect(now().log?.result).toBeNull();
    // Answered again, the last person's gives a result once more.
    await post(at, { answer: "yes" });
    expect(now()).toMatchObject({ yes: 1, no: 2, full: true, end: "between" });
    for (let i = 0; i < 3; i++) expect((await post(`${at}/undo`)).ok).toBe(true);
    expect(now().log).toBeNull();
    expect(idea.testLogIds).toEqual([]);
    expect((await post(`${at}/plan`, { ...plan, yes: 1 })).ok).toBe(true);
    expect(await post(`${at}/undo`)).toMatchObject({ ok: false, code: 409 });
  });

  it("keeps a result of an earlier day", async () => {
    const { app, post, plan, at, now } = await tried();
    await post(`${at}/plan`, plan);
    for (const answer of ["yes", "yes", "yes"]) await post(at, { answer });
    const log = now().log;
    if (!log) throw new Error("no log");
    log.resultAt = app.clock.now() - 3 * 86_400_000;
    expect(await post(`${at}/undo`)).toMatchObject({ ok: false, code: 409 });
    expect(now().log?.result).toBe("pass");
  });

  it("refuses numbers that can't be, in words", async () => {
    const { post, plan, at } = await tried();
    expect(await post(`${at}/plan`, { ...plan, yes: 4 })).toMatchObject({ reason: "Ask at least 4 people." });
    expect(await post(`${at}/plan`, { ...plan, below: 3 })).toMatchObject({
      reason: "Drop it at 2 or fewer.",
    });
    expect((await post(`${at}/plan`, { ...plan, what: " " })).ok).toBe(false);
  });

  it("goes out of Saved with its count kept, and comes back with it", async () => {
    const { app, post, plan, at, now, idea } = await tried();
    await post(`${at}/plan`, plan);
    await post(at, { answer: "yes" });
    const its = () => app.store.state.ideas[idea.id] as IdeaState;
    await post(`/api/ideas/${idea.id}/status`, { status: "none", unsave: true });
    expect(ideaGroup(its())).toBeNull();
    await post(`/api/ideas/${idea.id}/status`, { status: "shortlist" });
    expect(ideaGroup(its())).toBe("testing");
    expect(now()).toMatchObject({ yes: 1, going: true });
  });
});
