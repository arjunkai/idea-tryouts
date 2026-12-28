import { ownIdeaStanding } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { fakeCloud } from "../testing/fake-cloud";
import { type FakeOllama, startFakeOllama } from "../testing/fake-ollama";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { RoundRunner } from "./run";

const apps: TestApp[] = [];
const servers: FakeOllama[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
  while (servers.length > 0) await servers.pop()?.close();
});

const TEXT =
  "A shared tool shelf for the allotment, booked by text message, with a deposit for the big drills.";
const said = (t: string | null | undefined): boolean => (t ?? "").includes("allotment, booked by text");

/** Starts a round, records the owner's idea as the API does, and waits for the round. */
async function roundWithOwnIdea(a: TestApp, options: Parameters<RoundRunner["start"]>[0]) {
  const started = await new RoundRunner(a).start(options);
  if (!started.ok) throw new Error(started.reason);
  a.store.append({
    type: "round.owner_idea",
    actorId: "user",
    roundId: started.roundId,
    payload: { text: TEXT },
  });
  const outcome = await started.done;
  if (!outcome.ok) throw new Error(outcome.reason);
  return started.roundId;
}

describe("the owner's own idea, graded blind (decision 351)", () => {
  it("is written up and graded by the practice jury in its batches, and never becomes an idea", async () => {
    const a = testApp();
    apps.push(a);
    const roundId = await roundWithOwnIdea(a, { towers: ["mock"], evidence: false });
    const graded = eventsOfType(a.store.all(), "round.owner_idea_graded");
    expect(graded).toHaveLength(1);
    const payload = graded[0]?.payload;
    expect(payload?.notGraded).toBeNull();
    expect(payload?.rewriter).toEqual({ model: "mock-1", family: "mock" });
    expect(payload?.neutral?.problem).toBeTruthy();
    expect(payload?.grades.map((g) => g.graderId)).toEqual(["judge-mock"]);
    expect(a.store.state.ownerIdeas?.[roundId]?.graded?.grades).toHaveLength(1);
    // Kept apart: no idea carries it, no grade.given was about it, the office vote never saw it.
    const ideas = Object.values(a.store.state.ideas);
    expect(ideas.some((i) => said(i.current.howItWorks))).toBe(false);
    for (const e of eventsOfType(a.store.all(), "grade.given"))
      expect(["idea", "anchor", "canary"]).toContain(e.payload.target.kind);
    // Beside the round's ideas, by the same judge.
    const standing = ownIdeaStanding(a.store.state, roundId);
    expect(standing?.judges.map((j) => j.id)).toEqual(["judge-mock"]);
    expect(standing?.ideas.length).toBeGreaterThan(0);
    // It sat in a batch with the round's ideas: the batch's prompt holds both, with nothing marking it.
    const prompts = a.open.sqlite.prepare("SELECT purpose, prompt FROM call_transcripts").all() as Array<{
      purpose: string;
      prompt: string | null;
    }>;
    const withIt = prompts.filter((p) => said(p.prompt));
    expect(new Set(withIt.map((p) => p.purpose))).toEqual(new Set(["own_idea", "grade"]));
    const batch = withIt.find((p) => p.purpose === "grade");
    expect((batch?.prompt?.match(/\[\[ idea X/g) ?? []).length).toBeGreaterThan(1);
    for (const mark of ["own idea", "owner's idea", "your idea", "written first"])
      expect(batch?.prompt?.toLowerCase()).not.toContain(mark);
  }, 60_000);

  it("leaves every grade the office vote reads as it was without it", async () => {
    const plain = testApp();
    apps.push(plain);
    const outcome = await new RoundRunner(plain).run({ towers: ["mock"], evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    const withIt = testApp();
    apps.push(withIt);
    await roundWithOwnIdea(withIt, { towers: ["mock"], evidence: false });
    const grades = (a: TestApp) =>
      eventsOfType(a.store.all(), "grade.given")
        .map((e) => JSON.stringify({ actor: e.actorId, ...e.payload }))
        .sort();
    expect(grades(withIt).length).toBeGreaterThan(0);
    expect(grades(withIt)).toEqual(grades(plain));
    const scores = (a: TestApp) => Object.values(a.store.state.ideas).map((i) => [i.id, i.score?.overall]);
    expect(scores(withIt)).toEqual(scores(plain));
  }, 60_000);

  it("on a real round, only models on this machine read it; a cloud tower's requests never carry it", async () => {
    const server = await startFakeOllama();
    servers.push(server);
    const cloud = fakeCloud();
    const a = testApp({
      ollamaBaseUrl: server.url,
      realProviders: true,
      cloudKeys: { GEMINI_API_KEY: "k" },
      cloudFetch: cloud.fetch,
    });
    apps.push(a);
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.gemini.limits", value: { requestsPerMinute: 30, requestsPerDay: 500 } },
    });
    await roundWithOwnIdea(a, { towers: ["gemini"], staff: { gemini: 1 }, evidence: false });
    expect(cloud.requests.length).toBeGreaterThan(0);
    expect(cloud.requests.some((r) => said(r.prompt) || said(r.system) || said(JSON.stringify(r.body)))).toBe(
      false,
    );
    expect(server.chats.some((c) => c.messages.some((m) => said(m.content)))).toBe(true);
    const payload = eventsOfType(a.store.all(), "round.owner_idea_graded")[0]?.payload;
    expect(payload?.rewriter).toEqual({ model: "qwen3.5:4b", family: "qwen" });
    const local = new Set(["judge-qwen", "judge-gemma"]);
    expect(payload?.grades.length).toBeGreaterThan(0);
    for (const g of payload?.grades ?? []) expect(local.has(g.graderId), g.graderId).toBe(true);
    for (const id of payload?.satOut ?? []) expect(local.has(id), id).toBe(true);
  }, 90_000);

  it("says why it wasn't graded when nothing on this machine can write it up", async () => {
    const cloud = fakeCloud();
    const a = testApp({ realProviders: true, cloudKeys: { GEMINI_API_KEY: "k" }, cloudFetch: cloud.fetch });
    apps.push(a);
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.gemini.limits", value: { requestsPerMinute: 30, requestsPerDay: 500 } },
    });
    const started = await new RoundRunner(a).start({
      towers: ["gemini"],
      staff: { gemini: 1 },
      evidence: false,
    });
    if (!started.ok) throw new Error(started.reason);
    a.store.append({
      type: "round.owner_idea",
      actorId: "user",
      roundId: started.roundId,
      payload: { text: TEXT },
    });
    await started.done;
    const payload = eventsOfType(a.store.all(), "round.owner_idea_graded")[0]?.payload;
    expect(payload?.notGraded).toBe("no_local_writer");
    expect(payload?.grades).toEqual([]);
    expect(cloud.requests.some((r) => said(r.prompt) || said(r.system))).toBe(false);
  }, 60_000);
});
