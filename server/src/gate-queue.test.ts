import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import type { GateDecision, GateRequest } from "./gate";
import { type TestApp, testApp } from "./testing/harness";

/**
 * The usage gate's queue for one tower: a freed slot goes to the call that waited for it, a
 * stopped round's calls leave the queue, and a per-minute limit counts the minute a call really
 * starts in.
 */

const apps: TestApp[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
});

function gateApp(
  limits: Record<string, number>,
  clock?: { now: () => number },
  sleep?: (ms: number) => Promise<void>,
) {
  const a = testApp({ ...(clock ? { clock } : {}), ...(sleep ? { sleep } : {}) });
  apps.push(a);
  a.store.append({
    type: "settings.changed",
    actorId: "user",
    payload: { key: "tower.mock.limits", value: limits },
  });
  return a;
}

const ask = (a: TestApp, extra: Partial<GateRequest> = {}): Promise<GateDecision> =>
  a.gate.acquire({ towerId: "mock", providerId: "mock", model: "mock-1", roundId: null, ...extra });

/** Let every promise that can settle, settle. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const tracked = (p: Promise<GateDecision>) => {
  const t = { done: null as GateDecision | null };
  void p.then((d) => {
    t.done = d;
  });
  return t;
};

describe("the usage gate's queue", () => {
  it("lets go of a call once it has its slot, so that a long round doesn't keep every prompt", async () => {
    const a = gateApp({ concurrency: 1 });
    const { signal } = new AbortController();
    const first = await ask(a, { signal });
    const waiting = [tracked(ask(a, { signal })), tracked(ask(a, { signal }))];
    await flush();
    expect(getEventListeners(signal, "abort")).toHaveLength(2);
    if (first.ok) first.release();
    await flush();
    expect(waiting.map((w) => w.done?.ok)).toEqual([true, undefined]);
    expect(getEventListeners(signal, "abort")).toHaveLength(1);
  });

  it("hands a freed slot to the call that waited, not to one that asks in between", async () => {
    const a = gateApp({ concurrency: 1 });
    const first = await ask(a);
    expect(first.ok).toBe(true);
    const waiting = tracked(ask(a));
    await flush();
    expect(waiting.done).toBeNull();
    // A retry asks again in the same tick as the release, as call.ts does after a bad answer.
    if (first.ok) first.release();
    const retry = tracked(ask(a));
    await flush();
    expect(waiting.done?.ok).toBe(true);
    // Only one call holds the tower: the retry waits its turn.
    expect(retry.done).toBeNull();
    if (waiting.done?.ok) waiting.done.release();
    await flush();
    expect(retry.done?.ok).toBe(true);
  });

  it("lets a stopped round's call leave the queue, and keeps the slot free for the next", async () => {
    const a = gateApp({ concurrency: 1 });
    const first = await ask(a);
    const stop = new AbortController();
    const stopped = tracked(ask(a, { signal: stop.signal }));
    await flush();
    stop.abort();
    await flush();
    expect(stopped.done).toMatchObject({ ok: false, message: "The call was cancelled while waiting." });
    if (first.ok) first.release();
    const next = await ask(a);
    expect(next.ok).toBe(true);
  });

  it("counts a call that queued for a slot against the minute it really starts in", async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const a = gateApp({ concurrency: 1, requestsPerMinute: 2 }, { now: () => now }, async (ms) => {
      slept.push(ms);
      now += ms;
    });
    const first = await ask(a);
    expect(first.ok).toBe(true);
    // Two more ask while the minute has room for one: both queue for the slot.
    const second = tracked(ask(a));
    const third = tracked(ask(a));
    await flush();
    if (first.ok) first.release();
    for (let i = 0; i < 20 && !second.done; i++) await flush();
    expect(second.done?.ok).toBe(true);
    expect(slept).toEqual([]);
    if (second.done?.ok) second.done.release();
    for (let i = 0; i < 20 && !third.done; i++) await flush();
    expect(third.done?.ok).toBe(true);
    // The third would have been the minute's third start: it waited the minute out first.
    expect(slept.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(59_000);
  });

  it("counts what a failed call sent against the minute, and not a call that was refused (decision 560)", async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const a = gateApp({ concurrency: 1, tokensPerMinute: 6400 }, { now: () => now }, async (ms) => {
      slept.push(ms);
      now += ms;
    });
    const waited = (): number => slept.splice(0).reduce((sum, ms) => sum + ms, 0);
    // Alone in its minute a call goes, however large.
    const large = await ask(a, { tokens: 7000 });
    if (large.ok) large.release(0);
    expect(waited()).toBe(0);
    // That one was turned away and took nothing. This one failed with no count, so what it sent stands.
    const lost = await ask(a, { tokens: 3500 });
    if (lost.ok) lost.release();
    expect(waited()).toBe(0);
    const next = await ask(a, { tokens: 3500 });
    expect(waited()).toBeGreaterThanOrEqual(55_000);
    // What it really took replaces the guess.
    if (next.ok) next.release(1000);
    const small = await ask(a, { tokens: 3500 });
    expect(small.ok).toBe(true);
    expect(waited()).toBe(0);
  });

  it("keeps a model's queued calls back until the time the provider gave; its other models go on", async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const a = gateApp({ concurrency: 1 }, { now: () => now }, async (ms) => {
      slept.push(ms);
      now += ms;
    });
    a.gate.holdModel("mock", "mock-1", now + 30_000);
    const other = await ask(a, { model: "mock-2" });
    if (other.ok) other.release();
    expect(slept).toEqual([]);
    const held = await ask(a);
    if (held.ok) held.release();
    expect(slept).toEqual([30_000]);
    await ask(a);
    expect(slept).toEqual([30_000]);
  });

  it("lets a stopped round's call leave the wait for a new minute, and takes the sign down with it", async () => {
    let wake: () => void = () => undefined;
    const a = gateApp(
      { concurrency: 1, requestsPerMinute: 1 },
      undefined,
      () => new Promise((r) => (wake = r)),
    );
    const first = await ask(a);
    if (first.ok) first.release();
    const stop = new AbortController();
    const waiting = tracked(ask(a, { signal: stop.signal }));
    await flush();
    expect(waiting.done).toBeNull();
    expect(a.store.state.towers.mock?.status).toBe("short_staffed");
    stop.abort();
    wake();
    await flush();
    expect(waiting.done).toMatchObject({ ok: false, message: "The call was cancelled while waiting." });
    expect(a.store.state.towers.mock?.status).toBe("open");
    // Its place is free again: a call that comes now waits for the minute, not for a slot nobody holds.
    const next = tracked(ask(a));
    await flush();
    wake();
    await flush();
    expect(next.done).toBeNull();
    expect(a.store.state.towers.mock?.status).toBe("short_staffed");
  });
});
