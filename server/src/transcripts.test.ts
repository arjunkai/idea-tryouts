import type { WorldState } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { HELDOUT_PROMPT_VERSION } from "./round/heldout";
import { localGradingContext, RoundRunner } from "./round/run";
import { eventsOfType, type TestApp, testApp } from "./testing/harness";
import { HIDDEN_KEY, scrub, TRANSCRIPT_FIELD_MAX, TranscriptStore, transcriptView } from "./transcripts";

/** What each call was asked and answered (decision 280): kept, scrubbed, and hidden where it must be. */

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});
function app(): TestApp {
  const a = testApp();
  apps.push(a);
  return a;
}

const entry = {
  callId: "call:r1:grade:judge:1",
  attempt: 1,
  purpose: "grade" as const,
  template: "grade@4",
  roundId: "r1",
  system: "You grade ideas.",
  prompt: "Grade this idea.",
  answer: '{"letter":"B"}',
  error: null,
  cached: false,
  at: 1,
};

describe("call transcripts", () => {
  it("keeps what a round's calls were asked and answered, and serves them by call id", async () => {
    const a = app();
    const { server } = await buildServer(a);
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    const finished = eventsOfType(a.store.all(), "call.finished").filter(
      (e) => e.payload.purpose === "draft",
    );
    const callId = finished[0]?.payload.callId as string;
    const got = (
      await server.inject({ method: "GET", url: `/api/calls/${encodeURIComponent(callId)}/transcript` })
    ).json();
    expect(got.kept).toBe(true);
    expect(got.attempts[0]).toMatchObject({ purpose: "draft", withheld: null });
    expect(got.attempts[0].prompt.length).toBeGreaterThan(100);
    expect(got.attempts[0].system.length).toBeGreaterThan(50);
    expect(JSON.parse(got.attempts[0].answer)).toHaveProperty("idea");
    const none = (await server.inject({ method: "GET", url: "/api/calls/nope/transcript" })).json();
    expect(none).toMatchObject({ kept: false, attempts: [] });
    await server.inject({ method: "POST", url: "/api/calls/clear" });
    const cleared = (
      await server.inject({ method: "GET", url: `/api/calls/${encodeURIComponent(callId)}/transcript` })
    ).json();
    expect(cleared.kept).toBe(false);
    await server.close();
  });

  it("never stores a held-out judge's wording, only that the call happened", () => {
    const a = app();
    const store = new TranscriptStore(a.open.sqlite);
    store.record({ ...entry, callId: "call:r1:heldout:h:1", purpose: "heldout_grade" });
    const [row] = store.read("call:r1:heldout:h:1");
    expect(row).toMatchObject({ system: null, prompt: null, answer: null, heldout: true });
    const raw = a.open.sqlite.prepare("SELECT system, prompt, answer FROM call_transcripts").get();
    expect(raw).toEqual({ system: null, prompt: null, answer: null });
  });

  it("knows a held-out judge by its prompt version too, and starts a reused call id afresh (the review)", () => {
    const a = app();
    const store = new TranscriptStore(a.open.sqlite);
    store.record({ ...entry, callId: "ab", purpose: "grade", template: HELDOUT_PROMPT_VERSION });
    expect(store.read("ab")[0]).toMatchObject({ system: null, prompt: null, answer: null, heldout: true });
    store.record({ ...entry, callId: "re", purpose: "draft", attempt: 1, prompt: "old try 1" });
    store.record({ ...entry, callId: "re", purpose: "draft", attempt: 2, prompt: "old try 2" });
    store.record({ ...entry, callId: "re", purpose: "draft", attempt: 1, prompt: "new call" });
    expect(store.read("re").map((r) => r.prompt)).toEqual(["new call"]);
  });

  it("asks for the larger local context only when a grading prompt needs it", () => {
    const ollama = { numCtx: 8192, numCtxGrading: 16384 };
    expect(localGradingContext(10_000, ollama)).toBe(8192);
    expect(localGradingContext(30_000, ollama)).toBe(16384);
  });

  it("holds back a grade while the round's grades are hidden, and shows it after", () => {
    const a = app();
    const store = new TranscriptStore(a.open.sqlite);
    store.record(entry);
    const [row] = store.read(entry.callId);
    if (!row) throw new Error("not stored");
    const hidden = { rounds: { r1: { gradesHidden: true } } } as unknown as WorldState;
    expect(transcriptView(hidden, row)).toMatchObject({
      prompt: "Grade this idea.",
      answer: null,
      withheld: "grades_hidden",
    });
    const shown = { rounds: { r1: { gradesHidden: false } } } as unknown as WorldState;
    expect(transcriptView(shown, row)).toMatchObject({ answer: '{"letter":"B"}', withheld: null });
    // A drafting call of the same round is not a grade: shown.
    store.record({ ...entry, callId: "call:r1:draft:a:1", purpose: "draft" });
    const [draft] = store.read("call:r1:draft:a:1");
    if (!draft) throw new Error("not stored");
    expect(transcriptView(hidden, draft).withheld).toBeNull();
  });

  it("replaces every key the app knows and anything shaped like one", () => {
    const secret = "abcd1234efgh5678";
    expect(scrub(`token ${secret} here`, [secret])).toBe(`token ${HIDDEN_KEY} here`);
    for (const shaped of [
      "gsk_abcdefghijklmnopqrstuvwx",
      "AIzaSyA1234567890abcdefghijklmn",
      "nvapi-abcdefghijklmnopqrstu",
      "Bearer abcdefghijklmnop",
    ])
      expect(scrub(`x ${shaped} y`, [])).not.toContain(shaped);
    expect(scrub("https://x.test/v1?key=SECRETVALUE123&alt=json", [])).toBe(
      `https://x.test/v1?key=${HIDDEN_KEY}&alt=json`,
    );
    expect(scrub("a".repeat(TRANSCRIPT_FIELD_MAX + 10), []).length).toBeLessThan(TRANSCRIPT_FIELD_MAX + 40);
    const a = app();
    const store = new TranscriptStore(a.open.sqlite, [secret]);
    store.record({
      ...entry,
      callId: "k",
      purpose: "draft",
      prompt: `use ${secret}`,
      error: `failed at ?key=${secret}`,
    });
    const [row] = store.read("k");
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it("says why a held-back call failed, and none of the provider's own words, which may repeat the answer", () => {
    const row = {
      callId: "c",
      attempt: 1,
      purpose: "heldout_grade" as const,
      template: "heldout-grade@1",
      roundId: "r1",
      system: "s",
      prompt: "p",
      answer: null,
      error: 'Groq turned the request down (400). failed_generation: {"originality":"A-"}',
      cached: false,
      heldout: true,
      at: 1,
    };
    expect(transcriptView({ rounds: {} } as never, row).error).toBe("turned the request down");
    expect(
      transcriptView({ rounds: {} } as never, { ...row, error: "something with A- in it" }).error,
    ).toBeNull();
  });
});
