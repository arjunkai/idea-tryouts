import {
  buildEvidenceCard,
  type IdeaState,
  phoneView,
  shortName,
  type TestLog,
  testOpen,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { tryEnd } from "@agent-city/shared/tryend";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { type TestApp, testApp } from "./testing/harness";
import { Tryouts } from "./tryout";

/**
 * One test of an idea, joined from its first step to its last (decision 592). Each page had tests of its own, and the
 * numbers one of them showed were not the ones another decided by. Here the answers go in as the owner and the phone give
 * them, and after each the same words and numbers are read in every place that speaks of the test.
 */
const DAY = 86_400_000;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** One of the dashboard's own functions, which this workspace's types don't reach. */
async function client(file: string, name: string): Promise<(...args: unknown[]) => unknown> {
  const all = (await import(
    /* @vite-ignore */ new URL(`../../client/src/${file}`, import.meta.url).href
  )) as Record<string, (...args: unknown[]) => unknown>;
  const found = all[name];
  if (!found) throw new Error(`${file} has no ${name}`);
  return found;
}

async function town(start = Date.UTC(2026, 11, 25, 15)) {
  let now = start;
  const app: TestApp = testApp({ clock: { now: () => now } });
  const built = await buildServer(app);
  cleanups.push(async () => {
    await built.server.close();
    await app.dispose();
  });
  const tryouts = new Tryouts(app.store, app.game, () => now);
  const post = async (url: string, payload: object = {}) => {
    const r = await built.server.inject({ method: "POST", url, payload });
    return { code: r.statusCode, ...(r.json() as { ok: boolean; reason?: string; testLogId?: string }) };
  };
  await post("/api/round/start", { towers: ["mock"], brief: "ideas for a corner shop", paced: false });
  for (let i = 0; i < 600; i++) {
    if (Object.values(app.store.state.rounds)[0]?.status === "finished") break;
    await new Promise((go) => setTimeout(go, 10));
  }
  const id = (Object.values(app.store.state.ideas).find((i) => i.mergedInto === null) as IdeaState).id;
  await post(`/api/ideas/${id}/status`, { status: "shortlist" });
  const idea = (): IdeaState => app.store.state.ideas[id] as IdeaState;
  // What the writer had set: other numbers than any the owner sets below, so that they are told apart.
  Object.assign(idea().current, {
    firstTest: "Put a notice in ten windows.",
    passIf: "2 of 5 come back a second time.",
    killIf: "Fewer than 1 of 5 come back.",
  });
  const react = await import("react-dom/server");
  const { createElement } = await import("react");
  /** One of the dashboard's parts, as somebody reads it. */
  const drawn = (part: unknown, props: object): string =>
    react
      .renderToStaticMarkup(createElement(part as never, props as never))
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
  const [TryRows, Count, Compare, ideaBrief] = await Promise.all([
    client("components/tryout.tsx", "TryRows"),
    client("components/tryout.tsx", "Count"),
    client("components/compare.tsx", "Compare"),
    client("ideabrief.ts", "ideaBrief"),
  ]);
  const state = (): WorldState => app.store.state;
  const phone = () =>
    phoneView(state(), now, (at) => new Date(at).toDateString() === new Date(now).toDateString()).tests.find(
      (t) => t.idea === shortName(idea().current.title),
    );
  /** What every place says of the test, by its name. */
  const places = (): Record<string, string> => {
    const about = { state: state(), idea: idea() };
    const { words, conditions } = phone() ?? {};
    return {
      "the page": `${drawn(TryRows, about)} ${drawn(Count, about)}`,
      "side by side": drawn(Compare, { state: state(), ideas: [idea()] }),
      "the copy for a coding AI": String(ideaBrief(state(), idea())),
      "the phone": words
        ? `${words.what}\n${words.buildIf}\n${words.dropIf}\n${JSON.stringify(conditions)}`
        : "",
    };
  };
  return {
    app,
    post,
    id,
    idea,
    places,
    phone,
    now: () => tryoutOf(state(), idea()),
    wait: (ms: number) => {
      now += ms;
    },
    try: `/api/ideas/${id}/try`,
    tests: `/api/ideas/${id}/tests`,
    fromPhone: async (testLogId: string, countId: string, answer: "yes" | "no" | "undone") =>
      tryouts.answer(testLogId, { countId, criterion: 0, answer }),
  };
}

/** Every place has these words, and none has a word of the writer's old test. */
function allSay(places: Record<string, string>, words: string[]): void {
  for (const [place, said] of Object.entries(places)) {
    for (const w of words) expect(said.toLowerCase(), `${place}: ${w}`).toContain(w.toLowerCase());
    expect(said, place).not.toMatch(/ten windows|come back/);
  }
}

const PLAN = {
  what: "Ask six beekeepers for ten dollars.",
  yes: 4,
  of: 6,
  below: 2,
  countsAs: "They pay ten dollars",
};
const SAID = ["Ask six beekeepers for ten dollars", "4 of 6: They pay ten dollars", "Fewer than 2 of 6 do"];

describe("one test of an idea, from Change to the phone", () => {
  it("reads the same words and numbers everywhere: set, begun, taken back, in between, undone and built", async () => {
    const t = await town();
    await t.post(`${t.try}/plan`, PLAN);
    // Set, and nobody asked: the phone has it too, and its first answer will begin it.
    allSay(t.places(), SAID);
    expect(t.phone()).toMatchObject({ starts: true, startDate: null });

    await t.post(t.try, { answer: "yes" });
    allSay(t.places(), SAID);
    expect(t.phone()).toMatchObject({ starts: false, testLogId: t.now().log?.testLogId });
    expect(t.places()["the copy for a coding AI"]).toContain("1 yes and 0 no, of 1 asked so far");

    // The only answer taken back: it hasn't begun, and the numbers are free again.
    await t.post(`${t.try}/undo`);
    expect(t.now().log).toBeNull();
    allSay(t.places(), SAID);

    for (const answer of ["yes", "yes", "no", "no", "no", "no"]) await t.post(t.try, { answer });
    expect(t.now()).toMatchObject({ yes: 2, no: 4, end: "between", ended: true });
    allSay(t.places(), SAID);
    // In between is a result of its own: in the verdict and in the checks, neither for nor against.
    expect(t.places()["the page"]).toContain("Your call.");
    expect(t.places()["side by side"]).toContain("Your call.");
    const real = buildEvidenceCard(t.app.store.state, t.idea()).rows.find((r) => r.tests);
    expect(real?.level.reasons).not.toContain("test_failed");
    expect(real?.level.word).not.toBe("strong");
    expect(t.places()["the copy for a coding AI"]).toContain("in between");

    await t.post(`${t.try}/undo`);
    await t.post(`${t.try}/undo`);
    await t.post(t.try, { answer: "yes" });
    await t.post(t.try, { answer: "yes" });
    expect(t.now()).toMatchObject({ yes: 4, no: 2, end: "build", ended: true });
    allSay(t.places(), SAID);
    expect(t.places()["the page"]).toContain("Build it.");
    expect(t.places()["side by side"]).toContain("Build it.");
    expect(t.places()["the copy for a coding AI"]).toContain("I have run the first test, and it passed");
  });

  it("goes by the numbers a test was started with, a standard one's too", async () => {
    const t = await town();
    await t.post(`${t.try}/plan`, { ...PLAN, yes: 2, of: 3, below: null });
    // As the form for another kind of test sends it: other numbers than the saved ones.
    const started = await t.post(`${t.tests}/start`, {
      testId: "OWN",
      startDate: "2026-12-25",
      own: { countsAs: "They pay ten dollars", yes: 3, of: 3, below: null },
      whatWillBeDone: "Ask three beekeepers.",
    });
    expect(started.ok).toBe(true);
    for (const answer of ["yes", "yes", "no"]) await t.post(t.try, { answer });
    allSay(t.places(), ["Ask three beekeepers", "3 of 3: They pay ten dollars", "Fewer than 3 of 3 do"]);
    // By 2 of 3 it would have been "Build it".
    expect(t.now().end).toBe("drop");
    expect(t.places()["the page"]).toContain("Drop it.");

    await t.post(`${t.tests}/start`, { testId: "T1", startDate: "2026-12-25" });
    await t.post(t.try, { answer: "yes" });
    const log = t.now().log as TestLog;
    expect(log.testId).toBe("T1");
    allSay(t.places(), [
      `${log.criteria[0]?.bar} of ${log.criteria[0]?.minSample}: ${log.criteria[0]?.label}`,
    ]);
  });

  it("keeps a test the owner set up when its first answer is taken back", async () => {
    const t = await town();
    const { testLogId } = await t.post(`${t.tests}/start`, {
      testId: "OWN",
      startDate: "2026-12-25",
      own: { countsAs: PLAN.countsAs, yes: 4, of: 6, below: 2 },
      whatWillBeDone: PLAN.what,
    });
    await t.post(t.try, { answer: "yes" });
    await t.post(`${t.try}/undo`);
    expect(t.now().log?.testLogId).toBe(testLogId);
    allSay(t.places(), SAID);
    await t.post(t.try, { answer: "no" });
    expect(t.now()).toMatchObject({ need: 4, of: 6, no: 1 });
  });

  it("begins on the phone, ends there with its result, and is taken back there", async () => {
    const t = await town();
    await t.post(`${t.try}/plan`, PLAN);
    const id = t.phone()?.testLogId ?? "";
    for (const [k, answer] of (["yes", "yes", "yes", "yes", "no", "no"] as const).entries())
      expect(await t.fromPhone(id, `phone-000${k}`, answer)).toEqual({ ok: true });
    expect(t.now()).toMatchObject({ yes: 4, no: 2, ended: true, end: "build" });
    const shown = t.phone();
    const c = shown?.conditions?.[0];
    if (!c) throw new Error("gone from the phone");
    expect(tryEnd(c, c.bar, c.of, c.below)).toBe("build");
    allSay(t.places(), SAID);
    // A slip of the thumb: undone where it was made, with the result it brought.
    expect(await t.fromPhone(id, "phone-0005", "undone")).toEqual({ ok: true });
    expect(t.now()).toMatchObject({ yes: 4, no: 1, ended: false });
    expect(t.now().log?.result).toBeNull();
    await t.fromPhone(id, "phone-0006", "yes");
    expect(t.now()).toMatchObject({ yes: 5, no: 1, ended: true });
    // The next day the result stands, and the phone has nothing left to count of it.
    t.wait(DAY);
    expect(t.phone()).toBeUndefined();
    expect(await t.fromPhone(id, "phone-0006", "undone")).toMatchObject({ ok: false });
    expect(await t.fromPhone("test-nobody-OWN-1", "phone-0007", "yes")).toBeNull();
  });

  it("can be tried another way once it has ended, and the first one is kept", async () => {
    const t = await town();
    await t.post(`${t.try}/plan`, PLAN);
    expect((await t.post(`${t.try}/plan`, PLAN)).ok).toBe(true);
    for (const answer of ["no", "no", "no", "no", "no", "no"]) await t.post(t.try, { answer });
    expect(t.now()).toMatchObject({ end: "drop", ended: true });
    const next = { what: "Sell honey on Saturday.", yes: 5, of: 10, below: 3, countsAs: "They buy a jar" };
    expect((await t.post(`${t.try}/plan`, next)).ok).toBe(true);
    expect(t.now()).toMatchObject({ log: null, yes: 0, need: 5, of: 10, ended: false });
    allSay(t.places(), ["Sell honey on Saturday", "5 of 10: They buy a jar", "Fewer than 3 of 10 do"]);
    await t.post(t.try, { answer: "yes" });
    expect(t.now()).toMatchObject({ yes: 1, need: 5 });
    expect(t.idea().testLogIds).toHaveLength(2);
    const [before] = t.idea().testLogIds.map((id) => t.app.store.state.tests[id]);
    expect(before?.result).toBe("fail");
  });

  it("set for a later day says when, can begin today, and counts nobody before", async () => {
    const t = await town();
    await t.post(`${t.tests}/start`, {
      testId: "OWN",
      startDate: "2026-12-28",
      own: { countsAs: PLAN.countsAs, yes: 4, of: 6, below: 2 },
      whatWillBeDone: PLAN.what,
    });
    allSay(t.places(), SAID);
    expect(t.phone()?.startDate).toBe("2026-12-28");
    const log = t.now().log as TestLog;
    expect(testOpen(log)).toBe(true);
    expect(await t.post(t.try, { answer: "yes" })).toMatchObject({ ok: false });
    expect(await t.fromPhone(log.testLogId, "phone-0001", "yes")).toMatchObject({ ok: false });
    expect((await t.post(`${t.tests}/start-today`, { testLogId: log.testLogId })).ok).toBe(true);
    expect((await t.post(t.try, { answer: "yes" })).ok).toBe(true);
  });

  it("reads an old result that stood in between for what it was", async () => {
    const t = await town();
    await t.post(`${t.try}/plan`, PLAN);
    const old = t.app.store.append.bind(t.app.store);
    const criteria = [
      { label: PLAN.countsAs, kind: "count" as const, bar: 4, minSample: 6, count: 3, sample: 6 },
    ];
    old({
      type: "test.result_logged",
      actorId: "user",
      roundId: t.idea().roundId,
      payload: {
        testLogId: `test-${t.id}-OWN-1`,
        ideaId: t.id,
        testId: "OWN",
        whatWasDone: PLAN.what,
        source: "",
        dateStart: "2026-12-20",
        dateEnd: "2026-12-21",
        criteria,
        combine: "all",
        knownToFounder: 0,
        money: null,
        notes: "",
        result: "fail",
      },
    });
    expect(t.now().log?.result).toBe("your call");
  });
});
