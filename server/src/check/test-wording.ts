import type { IdeaFields } from "@agent-city/shared";

/**
 * What is wrong with the way a test is written, by rule (decision 585). In the owner's town 24 of 129 tests said "I" or "we", 6
 * had numbers that didn't agree, and four of four testers asked what a yes is when it lists three things.
 */
export interface TestFaults {
  person: boolean;
  numbers: boolean;
  conditions: boolean;
}

const WORDS = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
];
const NUMBER = `(\\d+|${WORDS.join("|")}|fifteen|twenty|thirty)`;
const LARGER: Record<string, number> = { fifteen: 15, twenty: 20, thirty: 30 };
const numberOf = (word: string): number =>
  /^\d+$/.test(word) ? Number(word) : (LARGER[word.toLowerCase()] ?? WORDS.indexOf(word.toLowerCase()) + 1);

/** "4 of 5" as its two numbers; null where a line has none. */
export function countIn(line: string): { n: number; of: number } | null {
  const m = new RegExp(`\\b${NUMBER}\\s+(?:out )?of\\s+(?:the\\s+)?${NUMBER}\\b`, "i").exec(line);
  return m ? { n: numberOf(m[1] as string), of: numberOf(m[2] as string) } : null;
}

export function testFaults(idea: Pick<IdeaFields, "firstTest" | "passIf" | "killIf">): TestFaults {
  const { firstTest, passIf = "", killIf = "" } = idea;
  const pass = countIn(passIf);
  const kill = countIn(killIf);
  const said = [...firstTest.matchAll(new RegExp(`\\b${NUMBER}\\b`, "gi"))].map((m) =>
    numberOf(m[1] as string),
  );
  // What each of them does, without the count: "and", a comma or a semicolon there is a second thing.
  const does = passIf.replace(new RegExp(`^.*?\\bof\\s+(?:the\\s+)?${NUMBER}\\b`, "i"), "");
  return {
    person: /\b(?:I|We|My|Our|I'(?:ll|d|ve|m)|we|we'(?:ll|d|ve|re)|my|our)\b/.test(
      firstTest.replace(/["“][^"”]*["”]/g, ""),
    ),
    numbers:
      (pass !== null && kill !== null && pass.of !== kill.of) ||
      (pass !== null && kill !== null && kill.n > pass.n) ||
      (pass !== null && pass.n > pass.of) ||
      (pass !== null && said.length > 0 && !said.includes(pass.of)),
    conditions: /[,;]|\band\b/i.test(does.replace(/["“][^"”]*["”]/g, "")),
  };
}

/** How many of these tests have each fault. */
export function countFaults(
  ideas: ReadonlyArray<Parameters<typeof testFaults>[0]>,
): Record<keyof TestFaults, number> {
  const all = ideas.map(testFaults);
  return {
    person: all.filter((f) => f.person).length,
    numbers: all.filter((f) => f.numbers).length,
    conditions: all.filter((f) => f.conditions).length,
  };
}
