import { mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ANCHORS,
  type IdeaState,
  ideaCoreText,
  letterToPoints,
  type PayloadOf,
  sanitiseIdea,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { hashEmbed } from "../providers/mock";
import { cosine } from "../providers/types";
import { RoundRunner } from "../round/run";
import { startFakeOllama } from "../testing/fake-ollama";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { corpusFile } from "./reference";
import { EvidenceRunner } from "./run";

/**
 * Three things no test ran until 2026-12-24, each of which could put a wrong figure on a page:
 * thirty more customers for tied ideas, the kept vectors of the real cases, and graders weighed by the outside judges.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const setTo = (a: TestApp, key: string, value: unknown) =>
  a.store.append({ type: "settings.changed", actorId: "user", payload: { key, value } });

/** A finished round of the local tower, with a pretend Ollama. */
async function localRound() {
  const ollama = await startFakeOllama();
  const a = testApp({ ollamaBaseUrl: ollama.url, env: { gradingProfile: "default" } });
  const runner = new RoundRunner(a);
  cleanups.push(async () => {
    await runner.evidence.idle();
    await a.dispose();
    await ollama.close();
  });
  setTo(a, "evidence.quickPersonas", 2);
  setTo(a, "evidence.fullPersonas", 4);
  const outcome = await runner.run({ towers: ["ollama"], settings: { critics: 0 } });
  if (!outcome.ok) throw new Error(outcome.reason);
  const ids = (a.store.state.rounds[outcome.roundId]?.ideaIds ?? []).filter(
    (id) => a.store.state.ideas[id]?.mergedInto === null,
  );
  const idea = (id: string) => a.store.state.ideas[id] as IdeaState;
  return { a, runner, ollama, ids, idea };
}

describe("thirty more customers for ideas that are tied", () => {
  it("are asked once, and nobody is counted twice when the checks run again", async () => {
    const { a, runner, ids, idea } = await localRound();
    a.store.append({
      type: "lab.panel_selftest",
      payload: {
        embedder: "embeddinggemma",
        personaModel: "local",
        k: 2,
        steps: {
          rankSpearman: 1,
          rankPass: true,
          withinOne: 25,
          of: 25,
          refusalMean: 1,
          buyingMean: 5,
          pointMeans: [1, 2, 3, 4, 5],
          rescale: { slope: 1, intercept: 0 },
          rescalePass: true,
          shapeOk: true,
        } as PayloadOf<"lab.panel_selftest">["steps"],
        rescale: { slope: 1, intercept: 0 },
        ideas: null,
        level: "passed",
        note: "Set by the test.",
        version: "panel-v1",
      },
    });
    expect(ids.length).toBeGreaterThan(1);
    await runner.evidence.run(ids, ["B"]);
    await runner.evidence.runFullPanel(ids);
    await runner.evidence.idle();
    const sizes = () => ids.map((id) => idea(id).evidence.fullPanel?.personas.length);
    // The pretend model gives every idea the same customers, so all of them are tied.
    // It gives six for ten asked for, as a small model may: 18 more.
    expect(sizes()).toEqual(ids.map(() => 22));
    const asked = eventsOfType(a.store.all(), "call.finished").length;
    // A larger full panel since: 22 is under it, and thirty more would fit.
    for (const full of [4, 25]) {
      setTo(a, "evidence.fullPersonas", full);
      await runner.evidence.runFullPanel(ids);
      await runner.evidence.idle();
      expect(sizes()).toEqual(ids.map(() => 22));
    }
    expect(eventsOfType(a.store.all(), "call.finished")).toHaveLength(asked);
  }, 60_000);
});

describe("the kept vectors of the real cases", () => {
  it("are read back as they were, and made again when the file was cut short or the cases changed", async () => {
    const { a, ollama, ids, idea } = await localRound();
    const cases = Array.from({ length: 12 }, (_, i) => ({
      id: `case-${i}`,
      source: "kickstarter",
      title: `Pocket ${["lamp", "kettle", "ledger"][i % 3]} number ${i}`,
      summary: `A small thing for people who travel by train, batch ${i}.`,
      outcome: i % 2 === 0 ? "Funded" : "Not funded",
      success: i % 2 === 0,
      date: null,
    }));
    const file = corpusFile(a.env.dataDir);
    mkdirSync(path.dirname(file), { recursive: true });
    const write = (rows: typeof cases) => writeFileSync(file, rows.map((c) => JSON.stringify(c)).join("\n"));
    const kept = path.join(path.dirname(file), "corpus.embeddinggemma.f32");
    write(cases);
    // Each check is by a copy with nothing in its memory: the file is all it has.
    const check = async (id: string, rows: typeof cases) => {
      const before = ollama.embeds.length;
      await new EvidenceRunner(a).run([id], ["B"]);
      const sent = ollama.embeds.slice(before).flatMap((e) => e.input);
      // Worked out here, from the cases as they are now.
      const own = hashEmbed(ideaCoreText(idea(id).neutral ?? idea(id).current));
      const near = rows.map((c) => cosine(own, hashEmbed(`${c.title}. ${c.summary}`))).sort((x, y) => y - x);
      const found = idea(id).evidence.reference?.cases.map((c) => c.similarity) ?? [];
      expect(found.length).toBeGreaterThan(0);
      found.forEach((n, i) => {
        expect(n).toBeCloseTo(near[i] as number, 3);
      });
      return sent.filter((text) => text.startsWith("Pocket ")).length;
    };
    expect(ids.length).toBeGreaterThan(2);
    const [one, two, three] = ids as [string, string, string];
    expect(await check(one, cases)).toBe(12);
    const whole = readFileSync(kept).length;
    expect(await check(two, cases)).toBe(0);
    truncateSync(kept, whole - 8);
    expect(await check(three, cases)).toBe(12);
    expect(readFileSync(kept)).toHaveLength(whole);
    // One case fewer, and one in another's place: the old vectors would answer for the wrong products.
    const other = [...cases.slice(1, 11).reverse()];
    write(other);
    expect(await check(one, other)).toBe(10);
  }, 60_000);
});

describe("graders weighed by the outside judges", () => {
  it("count for more the closer they are to them, once those judges have passed on the fixed ideas", async () => {
    const a = testApp();
    cleanups.push(() => a.dispose());
    const byTitle = new Map(ANCHORS.map((x) => [sanitiseIdea(x.idea).neutral.title, x]));
    const real = a.calls.callModel.bind(a.calls);
    // The practice outside judges are scripted to fail this check: here they grade the fixed ideas as intended.
    a.calls.callModel = (async (spec: Parameters<typeof real>[0]) => {
      const result = await real(spec);
      if (spec.purpose !== "heldout_grade" || !result.ok) return result;
      const { items } = spec.input as { items: Array<{ key: string; idea: { title: string } }> };
      const data = structuredClone(result.data) as Record<string, Record<string, { letter: string }>>;
      for (const { key, idea } of items)
        for (const [line, letter] of Object.entries(byTitle.get(idea.title)?.intendedBand ?? {}))
          if (data[key]?.[line]) (data[key][line] as { letter: string }).letter = letter;
      return { ...result, data };
    }) as typeof a.calls.callModel;
    const outcome = await new RoundRunner(a).run({ towers: ["mock"], evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    const profile = eventsOfType(a.store.all(), "graders.profiled")[0]?.payload;
    expect(profile?.weighting).toBe("heldout");
    const weights = new Map(profile?.graders.map((g) => [g.graderId, g.weight]));
    expect(weights.size).toBe(5);
    for (const w of weights.values()) {
      expect(w).toBeGreaterThanOrEqual(0.25);
      expect(w).toBeLessThanOrEqual(1.5);
    }
    // Worked out apart from the app's own code: how far each grader stood from the outside judges on real ideas.
    const { state } = a.store;
    const overall = (g: Record<string, { letter: string }>) =>
      Object.values(g).reduce((sum, l) => sum + letterToPoints(l.letter as "A"), 0) / 4;
    const off = new Map<string, number[]>();
    for (const idea of Object.values(state.ideas)) {
      const outside = idea.heldout.grades.map((g) => Object.values(g.points).reduce((s, n) => s + n, 0) / 4);
      if (outside.length === 0) continue;
      const mean = outside.reduce((s, n) => s + n, 0) / outside.length;
      for (const g of idea.grades)
        off.set(g.graderId, [...(off.get(g.graderId) ?? []), Math.abs(overall(g.grades as never) - mean)]);
    }
    const far = [...off].map(([id, list]) => ({ id, by: list.reduce((s, n) => s + n, 0) / list.length }));
    far.sort((x, y) => x.by - y.by);
    expect(weights.get(far[0]?.id as string)).toBeGreaterThan(
      weights.get(far.at(-1)?.id as string) as number,
    );
  });
});
