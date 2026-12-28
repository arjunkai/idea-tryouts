import { describe, expect, it } from "vitest";
import { writePrompt } from "../prompts";
import { countFaults, countIn, testFaults } from "./test-wording";

describe("how a test is written", () => {
  const good = {
    firstTest: "Recruit 5 postdocs to run it on their next script for a week.",
    passIf: "4 of 5 say they'd use it again.",
    killIf: "fewer than 2 of 5 say so.",
  };

  it("finds no fault in an order with one plain condition and numbers that agree", () => {
    expect(testFaults(good)).toEqual({ person: false, numbers: false, conditions: false });
    expect(countIn("Four out of the five pay")).toEqual({ n: 4, of: 5 });
    expect(countIn("most of them")).toBeNull();
  });

  it("finds each of the three the owner's town has", () => {
    expect(testFaults({ ...good, firstTest: "I'll meet five postdocs and show them." }).person).toBe(true);
    expect(testFaults({ ...good, firstTest: 'Ask 5 postdocs "would we need this?"' }).person).toBe(false);
    expect(testFaults({ ...good, firstTest: "Recruit eight postdocs." }).numbers).toBe(true);
    expect(testFaults({ ...good, killIf: "fewer than 2 of 10 say so." }).numbers).toBe(true);
    expect(
      testFaults({ ...good, passIf: "4 of 5 finish a run, tag it and say they'd use it" }).conditions,
    ).toBe(true);
    expect(countFaults([good, { ...good, firstTest: "We ask 5." }])).toEqual({
      person: 1,
      numbers: 0,
      conditions: 0,
    });
  });
});

describe("the order form of the writing prompt", () => {
  const persona = {
    profile: {
      name: "A",
      role: "staff" as const,
      title: "Intern",
      level: 1,
      traits: [],
      angle: "x",
      bio: "x",
      voice: "x",
      look: { palette: ["#000000", "#000000", "#000000"], prop: "none" },
    },
    towerName: "T",
    family: "qwen" as const,
  } as unknown as Parameters<typeof writePrompt>[0];
  const rng = {
    sample: <T>(l: readonly T[], n: number) => l.slice(0, n),
    pick: <T>(l: readonly T[]) => l[0],
  } as never;
  const chosen = { title: "t", oneLiner: "o", constraint: "c", borrowed: "", problem: "p" };
  const system = (orderTest: boolean): string =>
    writePrompt(persona, { brief: "b", angle: "a", chosen, examples: false, orderTest }, rng).system;

  it("changes the three lines about the test and nothing else, and no round uses it", () => {
    const [now, order] = [system(false).split("\n"), system(true).split("\n")];
    const changed = now.flatMap((line, i) => (line === order[i] ? [] : [line.slice(2).split(":")[0]]));
    expect(now).toHaveLength(order.length);
    expect(changed).toEqual(["firstTest", "passIf", "killIf"]);
  });
});
