import {
  BUILDABLE_LINES,
  DEFAULT_IDEA_FOCUS,
  DEFAULT_STYLE_THRESHOLDS,
  IDEA_FOCUS_IDS,
  IDEA_FOCUS_KEY,
  IDEA_FOCUSES,
  IdeaFields,
  type IdeaFocusId,
  ideaText,
  lintGenerated,
  rngFromString,
  type Seed,
  toModelJsonSchema,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../api/server";
import {
  describePrompt,
  divergePrompt,
  draftPrompt,
  framePrompt,
  type Persona,
  PROMPT_VERSIONS,
  peerGradePrompt,
  personaBlock,
  revisePrompt,
  writePrompt,
} from "../prompts";
import { isSoftware, MockProvider } from "../providers/mock";
import { type DraftInput, ReviseOutput, WriteOutput } from "../tasks";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { RoundRunner } from "./run";

const cleanups: Array<() => Promise<void>> = [];
function app(): TestApp {
  const a = testApp();
  cleanups.push(() => a.dispose());
  return a;
}
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const persona = (a: TestApp): Persona => {
  const agent = Object.values(a.store.state.agents)[0];
  if (!agent) throw new Error("the test world has no agents");
  return { profile: agent.profile, towerName: "Practice Tower", family: "mock" };
};

const SEEDS: Seed[] = [{ kind: "word", text: "laundromat" }];

async function practiceDraft(focus: IdeaFocusId | undefined, roundSeed: string) {
  const input: DraftInput = {
    kind: "draft",
    agentId: "bea",
    brief: "startup ideas",
    angle: "Money worries",
    seeds: SEEDS,
    candidates: 5,
    roundSeed,
    attempt: 0,
    focus,
  };
  const result = await new MockProvider().generate(
    { model: "mock-1", system: "", prompt: "", jsonSchema: {}, purpose: "draft", input },
    AbortSignal.timeout(1000),
  );
  return (result.data as { idea: IdeaFields }).idea;
}

describe("the drafting prompt under a focus", () => {
  it("is a new prompt version; the grading prompt did not change", () => {
    // draft@4 and revise@3 are the problem-first parts (decision 197); draft@5 writes what frame@1
    // framed (decision 199); the focus came with draft@3.
    expect(PROMPT_VERSIONS.draft).toBe("draft@12");
    expect(PROMPT_VERSIONS.frame).toBe("frame@3");
    expect(PROMPT_VERSIONS.grade).toBe("grade@6");
    expect(PROMPT_VERSIONS.revise).toBe("revise@7");
  });

  it("names no tower or town in the writing prompts, and keeps them in grading (decision 276)", () => {
    const a = app();
    const p = persona(a);
    const base = { brief: "tools for one-person trades", angle: "the paperwork after the job" };
    const card = { who: null, job: "get paid on time", workflow: "in the van between jobs" };
    const chosen = { title: "Van Invoices", oneLiner: "x", constraint: "y", borrowed: "z", problem: "w" };
    const rng = rngFromString("persona|town");
    const prompts = [
      framePrompt(p, { ...base, seeds: [], candidates: 3 }, rng),
      divergePrompt(p, { ...base, card, seeds: [], titles: 24 }),
      describePrompt(p, { ...base, card, titles: ["Van Invoices"] }),
      writePrompt(p, { ...base, chosen }, rng),
      // Revising rewrites the whole idea, so it is a writing prompt too (decision 281).
      revisePrompt(
        p,
        IdeaFields.parse({
          title: "Van Invoices",
          oneLiner: "An invoice sent from the van before the next job.",
          whoFor: "Plumbers who work alone.",
          howItWorks: "A photo of the job sheet becomes an invoice.",
          whyNow: "Banks now take instant payments.",
          firstTest: "Five plumbers for two weeks.",
          category: "home-property",
          claims: [],
        }),
        [],
      ),
    ];
    for (const prompt of prompts) {
      const text = `${prompt.system}\n${prompt.prompt}`;
      expect(text).not.toContain("Practice Tower");
      expect(text).not.toContain("Idea Tryouts");
      expect(text).toContain(p.profile.name);
    }
    expect(PROMPT_VERSIONS).toMatchObject({
      frame: "frame@3",
      diverge: "diverge@4",
      describe: "describe@3",
      draft: "draft@12",
      draftPlain: "draft@13",
    });
  });

  it('words two traits for writing, keeps them for grading, and drops "no app" under software (decision 284)', () => {
    const a = app();
    const base = persona(a);
    const p = { ...base, profile: { ...base.profile, traits: ["Lone Wolf", "Big Thinker"] } } as Persona;
    expect(personaBlock(p, false)).toContain("Write the ideas nobody else in the room would.");
    expect(personaBlock(p, false)).not.toContain("a million people");
    expect(personaBlock(p)).toContain("Pick the idea nobody else in the room would.");
    expect(personaBlock(p)).toContain("a million people");
    const brief = { brief: "tools", angle: "paperwork", seeds: [], candidates: 3 };
    const rng = rngFromString("contradictions");
    expect(framePrompt(p, { ...brief, focus: { id: "software", own: "" } }, rng).prompt).not.toContain(
      "no app",
    );
    expect(framePrompt(p, { ...brief, focus: { id: "local", own: "" } }, rng).prompt).toContain("no app");
  });

  it("hands the writer its answer form in the order the prompt lists the parts (decision 283)", () => {
    const schema = toModelJsonSchema(WriteOutput) as {
      properties: { idea: { properties: Record<string, unknown> } };
    };
    expect(Object.keys(schema.properties.idea.properties)).toEqual([
      "title",
      "oneLiner",
      "problem",
      "whoFor",
      "todayFix",
      "howItWorks",
      "whyNow",
      "firstTest",
      "testAsks",
      "passIf",
      "killIf",
      "category",
      "claims",
    ]);
    const revise = toModelJsonSchema(ReviseOutput) as { properties: Record<string, unknown> };
    expect(Object.keys(revise.properties)).toEqual(["changes", "rejected", "idea"]);
  });

  it("puts the eight lines after the brief, in the round-specific part", () => {
    const a = app();
    const input = { brief: "startup ideas", angle: "Money worries", seeds: SEEDS, candidates: 5 };
    const focused = draftPrompt(persona(a), { ...input, focus: DEFAULT_IDEA_FOCUS }, rngFromString("v"));
    for (const line of BUILDABLE_LINES) expect(focused.prompt).toContain(line);
    // The stable part, which a provider may cache, is the same whatever the focus.
    const open = draftPrompt(
      persona(a),
      { ...input, focus: { id: "anything", own: "" } },
      rngFromString("v"),
    );
    expect(focused.system).toBe(open.system);
    expect(focused.prompt.indexOf("The brief:")).toBeLessThan(
      focused.prompt.indexOf("What this town works on"),
    );
    expect(focused.prompt.indexOf("What this town works on")).toBeLessThan(
      focused.prompt.indexOf("Your angle this round"),
    );
    expect(focused.prompt).toContain("and fits what the town works on");
    // With no focus the prompt asks for what it always asked for.
    expect(open.prompt).not.toContain("What this town works on");
    expect(open.prompt).toContain("Pick the least typical one that still makes sense as a business. Put");
    expect(draftPrompt(persona(a), input, rngFromString("v")).prompt).toBe(open.prompt);
  });

  it("tells the writer the brief wins only when the round has a brief of its own", () => {
    const a = app();
    const input = { brief: "ideas for dog owners", angle: "Parents", seeds: SEEDS, candidates: 5 };
    const withBrief = draftPrompt(
      persona(a),
      { ...input, focus: DEFAULT_IDEA_FOCUS, briefGiven: true },
      rngFromString("v"),
    );
    expect(withBrief.prompt).toContain("follow the brief");
    const without = draftPrompt(persona(a), { ...input, focus: DEFAULT_IDEA_FOCUS }, rngFromString("v"));
    expect(without.prompt).not.toContain("follow the brief");
  });

  it("says nothing of the focus to graders or revisers", () => {
    const a = app();
    const idea = IdeaFields.parse({
      title: "Counter Loans",
      oneLiner: "The corner shop lends a drill for $2 a day and keeps your bus pass as a deposit.",
      whoFor: "Renters within a five-minute walk who own no tools.",
      howItWorks: "A paper ledger at the till, six tools on a shelf behind it, and a text if it's late.",
      whyNow: "The hardware store in town shut in March.",
      firstTest: "Lend one drill from one shop for a month and count the loans.",
      category: "home-property",
      claims: [],
    });
    const grade = peerGradePrompt(
      persona(a),
      "P1",
      ["originality", "usefulness", "doability", "wow"],
      [{ key: "a", idea }],
      rngFromString("g"),
    );
    const revise = revisePrompt(persona(a), idea, []);
    for (const text of [grade.system, grade.prompt, revise.system, revise.prompt]) {
      expect(text).not.toContain("What this town works on");
      expect(text).not.toContain("AI coding tool");
    }
  });
});

describe("a round under a focus", () => {
  it("records the default focus, and draws no seed that contradicts it", async () => {
    const a = app();
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    const started = eventsOfType(a.store.all(), "round.started")[0];
    expect(started?.payload.focus).toEqual(DEFAULT_IDEA_FOCUS);
    expect(a.store.state.rounds["round-1"]?.focus).toEqual(DEFAULT_IDEA_FOCUS);
    const drafted = eventsOfType(a.store.all(), "idea.drafted");
    expect(drafted.length).toBeGreaterThan(0);
    for (const event of drafted)
      for (const seed of event.payload.seeds) expect(IDEA_FOCUSES.ai_build.drops).not.toContain(seed.text);
    const feed = a.store.state.feed.find((f) => f.kind === "round.started");
    expect(feed?.text).toContain("Idea focus: build with AI tools.");
  });

  it("treats the default brief typed out as no brief of its own, and counts the focus in the estimate", async () => {
    const draftTokens = async (options: Parameters<RoundRunner["run"]>[0]): Promise<number> => {
      const a = app();
      expect((await new RoundRunner(a).run({ towers: ["mock"], ...options })).ok).toBe(true);
      const started = eventsOfType(a.store.all(), "round.started")[0];
      return started?.payload.estimate.mock?.tokens ?? 0;
    };
    const none = await draftTokens({});
    expect(await draftTokens({ brief: "startup ideas" })).toBe(none);
    // A brief of the round's own adds the line that lets it win; no focus adds nothing at all.
    expect(await draftTokens({ brief: "ideas for dog owners" })).toBeGreaterThan(none);
    expect(await draftTokens({ focus: { id: "anything", own: "" } })).toBeLessThan(none);
  }, 60_000);

  it("runs under the saved focus, and a focus given for one round wins over it", async () => {
    const a = app();
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: IDEA_FOCUS_KEY, value: { id: "local", own: "near a harbour" } },
    });
    const runner = new RoundRunner(a);
    expect((await runner.run({ towers: ["mock"] })).ok).toBe(true);
    expect((await runner.run({ towers: ["mock"], focus: { id: "software", own: "" } })).ok).toBe(true);
    const rounds = eventsOfType(a.store.all(), "round.started").map((e) => e.payload.focus);
    expect(rounds).toEqual([
      { id: "local", own: "near a harbour" },
      { id: "software", own: "" },
    ]);
  });

  it("under worlds, gives each writer's prompt its own world and no other (decision 348)", async () => {
    const a = app();
    const worlds = ["a choir that sings old songs", "people who keep bees"];
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: IDEA_FOCUS_KEY, value: { id: "worlds", own: "", worlds, made: "Hive Log" } },
    });
    expect((await new RoundRunner(a).run({ towers: ["mock"] })).ok).toBe(true);
    const started = eventsOfType(a.store.all(), "round.started")[0]?.payload.focus;
    expect(started).toMatchObject({ id: "worlds", worlds });
    const prompts = (
      a.open.sqlite
        .prepare("SELECT prompt FROM call_transcripts WHERE purpose IN ('frame','draft')")
        .all() as Array<{
        prompt: string | null;
      }>
    ).map((p) => p.prompt ?? "");
    const withWorld = prompts.filter((p) => p.includes("The world your idea is for"));
    expect(withWorld.length).toBeGreaterThan(0);
    // Each prompt names one world; both worlds are written for across the round.
    for (const p of withWorld) expect(worlds.filter((w) => p.includes(w))).toHaveLength(1);
    for (const w of worlds) expect(withWorld.some((p) => p.includes(w))).toBe(true);
  });

  it("is the same round twice on the same seed and focus, and a different one on another focus", async () => {
    const titles = async (focus: IdeaFocusId): Promise<string[]> => {
      const a = app();
      const outcome = await new RoundRunner(a).run({ towers: ["mock"], focus: { id: focus, own: "" } });
      expect(outcome.ok).toBe(true);
      return eventsOfType(a.store.all(), "idea.drafted").map((e) => e.payload.idea.title);
    };
    const first = await titles("ai_build");
    expect(await titles("ai_build")).toEqual(first);
    expect(await titles("local")).not.toEqual(first);
  }, 60_000);
});

describe("the practice tower's ideas for each focus", () => {
  it("answers from a different set for each focus, and from the first set when none is given", async () => {
    const local = await practiceDraft("local", "s1");
    expect(await practiceDraft(undefined, "s1")).toEqual(local);
    expect(local.oneLiner).toContain("run from the");
    for (const focus of ["ai_build", "software"] as const) {
      const idea = await practiceDraft(focus, "s1");
      expect(idea.oneLiner).not.toContain("run from the");
      expect(idea).not.toEqual(local);
    }
    expect(await practiceDraft("ai_build", "s1")).not.toEqual(await practiceDraft("software", "s1"));
  });

  it("reads a practice idea as software only when it came from a software set", async () => {
    for (let i = 0; i < 80; i++) {
      expect(isSoftware(await practiceDraft("local", `kind-${i}`))).toBe(false);
      expect(isSoftware(await practiceDraft("ai_build", `kind-${i}`))).toBe(true);
      expect(isSoftware(await practiceDraft("software", `kind-${i}`))).toBe(true);
    }
    // A real tower's idea that only mentions email or a phone is not one of the practice sets'.
    expect(
      isSoftware({ oneLiner: "A bread round for night-shift nurses, ordered by email: $6 a week." }),
    ).toBe(false);
    expect(isSoftware({ oneLiner: "A repair line you ring on the phone." })).toBe(false);
  });

  it("names the whole audience in a practice critique", async () => {
    for (const focus of IDEA_FOCUS_IDS) {
      for (let i = 0; i < 80; i++) {
        const idea = await practiceDraft(focus, `who-${i}`);
        const audience = idea.whoFor.split(" who ")[0] ?? "";
        // The critic cuts whoFor at its first " who ": an audience with one of its own would be cut short.
        if (focus !== "local" && focus !== "anything")
          expect(idea.oneLiner.toLowerCase(), idea.whoFor).toContain(audience.toLowerCase());
      }
    }
  });

  it("draws across every set under anything", async () => {
    let fromPlaces = 0;
    let fromSoftware = 0;
    for (let i = 0; i < 60; i++) {
      const idea = await practiceDraft("anything", `mix-${i}`);
      if (idea.oneLiner.includes("run from the")) fromPlaces += 1;
      else fromSoftware += 1;
    }
    expect(fromPlaces).toBeGreaterThan(5);
    expect(fromSoftware).toBeGreaterThan(5);
  });

  it("fits the idea schema and passes the style check, for every focus", async () => {
    for (const focus of IDEA_FOCUS_IDS) {
      for (let i = 0; i < 120; i++) {
        const idea = await practiceDraft(focus, `lint-${i}`);
        expect(() => IdeaFields.parse(idea)).not.toThrow();
        const lint = lintGenerated(ideaText(idea), DEFAULT_STYLE_THRESHOLDS);
        expect(
          lint.verdict,
          `${focus}: ${ideaText(idea)} [${lint.hits.map((h) => h.ruleId).join(", ")}]`,
        ).not.toBe("fail");
      }
    }
  });
});

describe("the idea focus as a setting", () => {
  it("saves a choice with the user's own words, and refuses a choice the town doesn't have", async () => {
    const a = app();
    const built = await buildServer(a);
    cleanups.push(async () => {
      await built.autoplay.done();
      await built.server.close();
    });
    const save = (value: unknown) =>
      built.server.inject({ method: "POST", url: "/api/settings", payload: { key: IDEA_FOCUS_KEY, value } });
    expect((await save({ id: "software", own: "  for sports clubs " })).statusCode).toBe(200);
    expect(a.store.state.settings[IDEA_FOCUS_KEY]).toEqual({ id: "software", own: "for sports clubs" });
    expect((await save({ id: "research" })).statusCode).toBe(400);
    expect((await save({ id: "local", own: "x".repeat(400) })).statusCode).toBe(400);
    // Saving the same choice again is not an event.
    await save({ id: "software", own: "for sports clubs" });
    expect(
      eventsOfType(a.store.all(), "settings.changed").filter((e) => e.payload.key === IDEA_FOCUS_KEY),
    ).toHaveLength(1);
  });
});
