import { lintUi, ROUND_STEPS, type UiStringKind } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import desk from "../../index.html?raw";
import page from "../../phone.html?raw";
import worker from "../../public/phone/sw.js?raw";
import { S } from "../strings";
import sheet from "../styles.css?raw";
import {
  counted,
  type HeldTest,
  onScreen,
  type Refused,
  refusedKept,
  testsKept,
  testsToKeep,
  waitingAnswers,
  withRefused,
  withTaken,
} from "./counting";
import main from "./main.ts?raw";
import { type Count, type Item, type Kept, Outbox, type Send } from "./outbox";
import own from "./phone.css?raw";
import { P } from "./strings";

/** The phone page's own rules (research 101): its words, its colours, and what it keeps and sends. */

const memory = (): Kept & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) };
};
const note = (id: string, text = id): Item => ({ id, do: "note", kind: "question", text });
const count = (id: string): Count => ({
  id,
  do: "count",
  testLogId: "test-1",
  countId: `c-${id}`,
  criterion: 0,
  answer: "yes",
});
const ok = { status: 200, reason: "", gone: false };

describe("what waits on the phone", () => {
  it("keeps everything until the computer has it, and sends it in order", async () => {
    const kept = memory();
    const sent: string[] = [];
    let awake = false;
    const send: Send = async (url, body) => {
      if (!awake) return null;
      sent.push(`${url} ${JSON.stringify(body)}`);
      return ok;
    };
    const box = new Outbox(kept, send);
    box.add(note("note-1"));
    box.add(count("two"));
    expect(await box.flush()).toBe("away");
    // The page was put away and opened again: a new one finds the same things.
    const later = new Outbox(kept, send);
    expect(later.items()).toHaveLength(2);
    awake = true;
    expect(await later.flush()).toBe("sent");
    expect(sent[0]).toContain('/p/notes {"noteId":"note-1"');
    expect(sent[1]).toContain("/p/tests/test-1/count");
    expect(later.items()).toEqual([]);
  });

  it("sends one again when the answer was lost, under the same id", async () => {
    const ids: string[] = [];
    let first = true;
    const box = new Outbox(memory(), async (_url, body) => {
      ids.push((body as { noteId: string }).noteId);
      if (!first) return ok;
      first = false;
      return null; // The computer had it, and stopped before it could say so.
    });
    box.add(note("note-1"));
    await box.flush();
    await box.flush();
    expect(ids).toEqual(["note-1", "note-1"]);
  });

  it("never lets a note go because it was refused, and lets go of what can't be used", async () => {
    const refused = { status: 409, reason: "Full.", gone: true };
    const box = new Outbox(memory(), async (url) =>
      url === "/p/notes" ? { ...refused, gone: false } : refused,
    );
    box.add(note("note-1"));
    box.add(count("two"));
    expect(await box.flush()).toEqual({ refused: "Full." });
    expect(box.items().map((i) => i.id)).toEqual(["note-1"]);
    for (const [status, says] of [
      [401, "unpaired"],
      [403, "away"],
      [429, "away"],
      [500, "away"],
    ] as const) {
      const other = new Outbox(memory(), async () => ({ status, reason: "", gone: true }));
      other.add(count("two"));
      expect(await other.flush(), String(status)).toBe(says);
      expect(other.items(), String(status)).toHaveLength(1);
    }
  });

  it("sends once when asked twice at a time, keeps what is added meanwhile, and one thumb an idea", async () => {
    const urls: string[] = [];
    const box: Outbox = new Outbox(memory(), async (url) => {
      urls.push(url);
      if (urls.length === 1) box.add(note("note-2"));
      await Promise.resolve();
      return ok;
    });
    box.add(note("note-1"));
    await Promise.all([box.flush(), box.flush()]);
    expect(urls).toHaveLength(2);
    box.add({ id: "a", do: "vote", ideaId: "idea-1", vote: "up" });
    box.add({ id: "b", do: "vote", ideaId: "idea-1", vote: "none" });
    expect(box.items().map((i) => i.id)).toEqual(["b"]);
  });

  it("says what each thumb was when this phone last saw it, and all it may have sent since", async () => {
    const bodies: object[] = [];
    let awake = false;
    const box = new Outbox(memory(), async (_url, body) => {
      bodies.push(body);
      return awake ? ok : null;
    });
    box.add({ id: "a", do: "vote", ideaId: "idea-1", vote: "up", was: ["none"] });
    await box.flush();
    // Taken back before the first was answered: the computer may have either.
    box.add({ id: "b", do: "vote", ideaId: "idea-1", vote: "none", was: ["up"] });
    awake = true;
    await box.flush();
    expect(bodies).toEqual([
      { vote: "up", was: ["none"] },
      { vote: "none", was: ["none", "up"] },
    ]);
  });

  it("tells of every answer that arrived and every one that never will, and of a note's words nothing", async () => {
    const heard: string[] = [];
    const box = new Outbox(
      memory(),
      async (url, body) =>
        url === "/p/notes"
          ? { status: 409, reason: "Full.", gone: false }
          : (body as { countId: string }).countId === "c-late"
            ? { status: 409, reason: "It has its result.", gone: true }
            : ok,
      {
        taken: (item) => heard.push(`taken ${item.id}`),
        refused: (item, reason) => heard.push(`refused ${item.id}: ${reason}`),
      },
    );
    for (const item of [count("two"), note("note-1"), count("late")]) box.add(item);
    // What is under a note says why the note waits, never why a count was refused.
    expect(await box.flush()).toEqual({ refused: "Full." });
    expect(heard).toEqual(["taken two", "refused late: It has its result."]);
  });

  it("puts a removed note back where it stood", () => {
    const box = new Outbox(memory(), async () => ok);
    for (const id of ["one", "two", "three"]) box.add(note(id));
    box.drop("two");
    expect(box.putBack(note("two"), 1)).toBe(true);
    expect(box.items().map((i) => i.id)).toEqual(["one", "two", "three"]);
  });

  it("says when the phone can't keep it, and reads damaged storage as empty", () => {
    const full: Kept = {
      getItem: () => "{not json",
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const box = new Outbox(full, async () => ok);
    expect(box.items()).toEqual([]);
    expect(box.add(note("note-1"))).toBe(false);
  });
});

const test = (yes = 0, no = 0): HeldTest => ({
  testLogId: "test-1",
  idea: "A secret idea",
  name: "Problem interviews",
  words: { what: "Ask about a secret idea", buildIf: "3 of 5.", dropIf: "" },
  starts: false,
  startDate: null,
  barLockedAt: 1,
  combine: "all",
  conditions: [
    { label: "Describe a recent case", bar: 3, of: 5, below: null, yes, no },
    { label: "Agree to a next step", bar: 1, of: 5, below: null, yes: 0, no: 0 },
  ],
});

describe("counting", () => {
  it("shows every press at once and never goes back, however slowly the answers come", async () => {
    let tests = [test()];
    const shown: number[] = [];
    const waiting: Array<() => void> = [];
    const box: Outbox = new Outbox(memory(), () => new Promise((done) => waiting.push(() => done(ok))), {
      taken: (item) => {
        if (item.do === "count") tests = withTaken(tests, item);
        look();
      },
      refused: () => undefined,
    });
    const look = (): void => void shown.push(counted(tests[0] as HeldTest, 0, box.items()).yes);
    let going: Promise<unknown> = Promise.resolve();
    for (let i = 1; i <= 6; i++) {
      box.add(count(String(i)));
      look();
      going = box.flush();
      if (i % 2 === 0) waiting.shift()?.();
      await new Promise((done) => setTimeout(done, 0));
      look();
      expect(shown.at(-1)).toBe(i);
    }
    const answering = setInterval(() => waiting.shift()?.(), 1);
    await going;
    clearInterval(answering);
    look();
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(shown.at(-1)).toBe(6);
    expect(box.items()).toEqual([]);
  });

  it("takes an answer back wherever it is: waiting, or on the computer already", () => {
    const back: Count = { ...count("b"), countId: "c-one", answer: "undone", was: "yes" };
    expect(counted(test(), 0, [count("one"), back])).toEqual({ yes: 0, no: 0 });
    expect(counted(test(2, 1), 0, [back])).toEqual({ yes: 1, no: 1 });
    expect(withTaken([test(2, 1)], back)[0]?.conditions?.[0]).toMatchObject({ yes: 1, no: 1 });
    expect(counted(test(2, 1), 1, [back])).toEqual({ yes: 0, no: 0 });
    // Said as answers, not as presses.
    expect(waitingAnswers([count("one"), count("two"), back])).toEqual(["test-1"]);
    expect(waitingAnswers([note("note-1"), back])).toEqual(["test-1"]);
  });

  it("keeps of a test what counting needs and no word of its idea, and reads damage as nothing", () => {
    const kept = JSON.stringify(testsToKeep([{ ...test(), conditions: null }, test(2, 1)]));
    expect(kept).not.toContain("secret");
    const [back] = testsKept(kept);
    expect(Object.keys(back ?? {}).sort()).toEqual(
      [
        "barLockedAt",
        "combine",
        "conditions",
        "idea",
        "name",
        "startDate",
        "starts",
        "testLogId",
        "words",
      ].sort(),
    );
    expect(Object.keys(back?.conditions?.[0] ?? {})).toEqual(["label", "bar", "of", "below", "yes", "no"]);
    expect(back?.idea).toBe(null);
    expect(counted(back as HeldTest, 0, [count("one")])).toEqual({ yes: 3, no: 1 });
    for (const odd of [
      "",
      "{",
      "{}",
      "[null]",
      '[{"testLogId":"a"}]',
      '[{"testLogId":"a","name":"b","conditions":[{}]}]',
    ])
      expect(testsKept(odd), odd).toEqual([]);
  });

  it("says which answers were refused, together, and nothing of one that was taken back too", () => {
    const back: Count = { ...count("x"), countId: "c-one", answer: "undone", was: "yes" };
    let all: Refused[] = [];
    for (const item of [count("one"), count("two"), { ...count("three"), answer: "no" as const }])
      all = withRefused(all, item, "It has its result.", "Problem interviews");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: "Problem interviews", answers: { length: 3 } });
    expect(refusedKept(JSON.stringify(all))).toEqual(all);
    const only = withRefused([], count("one"), "It has its result.", "Problem interviews");
    expect(withRefused(only, back, "It has its result.", "Problem interviews")).toEqual([]);
    // A thumb and its undo are one line, the last.
    const thumb = (vote: "up" | "none") => ({ id: vote, do: "vote" as const, ideaId: "idea-1", vote });
    const votes = withRefused(withRefused([], thumb("up"), "r", ""), thumb("none"), "r", "");
    expect(votes).toMatchObject([{ vote: "none" }]);
    expect(refusedKept("{")).toEqual([]);
  });
});

describe("the idea being read", () => {
  const idea = (id: string) => ({ id }) as Parameters<typeof onScreen>[1][number];
  const [a, b, c] = [idea("a"), idea("b"), idea("c")];

  it("stays while Read is open, whatever the computer's list does", () => {
    expect(onScreen(null, [a, b], true)).toBe(a);
    // A newer round comes before it, or it was marked on the computer.
    expect(onScreen(a, [c, a, b], true)).toBe(a);
    expect(onScreen(a, [b], true)).toBe(a);
    expect(onScreen(a, [], true)).toBe(a);
  });

  it("gives way once the page was left, if it is no longer to be read", () => {
    expect(onScreen(a, [c, a], false)).toBe(a);
    expect(onScreen(a, [c, b], false)).toBe(c);
    expect(onScreen(a, [], false)).toBe(null);
  });
});

describe("the page's words", () => {
  it("pass the dashboard's linter, each kind by its own rules", () => {
    const kinds: Record<string, UiStringKind> = {
      headings: "heading",
      buttons: "button",
      empty: "empty",
      errors: "error",
      body: "body",
    };
    const problems: string[] = [];
    for (const [group, entries] of Object.entries(P))
      for (const [key, value] of Object.entries(entries)) {
        const said = value as string | ((...a: unknown[]) => string);
        const text = typeof said === "function" ? said(3, 7, 12) : said;
        const result = lintUi(text, kinds[group] ?? "label");
        if (!result.ok) problems.push(`${group}.${key}: ${result.problems.join("; ")}`);
      }
    expect(problems).toEqual([]);
  });

  it("say the same things as the dashboard, in the same words", () => {
    expect(Object.keys(P.steps)).toEqual([...ROUND_STEPS]);
    expect([...new Set(Object.values(P.steps))]).toEqual([
      S.body.phaseWriting,
      S.body.phaseImproving,
      S.body.phaseGrading,
    ]);
    for (const [here, there] of [
      [P.body.question, S.labels.yourVote],
      [P.buttons.voteUp, S.labels.yes],
      [P.buttons.voteDown, S.labels.no],
      [P.buttons.addYes, S.labels.saidYes],
      [P.buttons.addNo, S.labels.saidNo],
      [P.buttons.stop, S.buttons.stopRound],
      [P.buttons.keepGoing, S.buttons.keepRunning],
      [P.headings.stopAsk, S.headings.stopRoundAsk],
      [P.labels.problem, S.labels.partProblem],
      [P.labels.whoFor, S.labels.partFor],
      [P.labels.how, S.labels.partHow],
      [P.labels.doFirst, S.labels.doFirst],
      [P.labels.buildIf, S.labels.buildIf],
      [P.labels.dropIf, S.labels.dropIf],
      [P.labels.practice, S.labels.practice],
      [P.body.build, S.body.tryBuild],
      [P.body.drop, S.body.tryDrop],
      [P.body.between, S.body.tryBetween],
      [P.body.left(6), S.body.minLeft(6)],
      [P.body.left(1), S.body.minLeft(1)],
      [P.body.percent(43), S.body.percentDone(43)],
    ])
      expect(here).toBe(there);
    // Where a phone is paired is said by the names it has there.
    expect(P.body.pairWhere).toContain(`${S.headings.phone}, ${S.buttons.pairPhone}`);
  });
});

describe("the page's look and files", () => {
  const tokens = (css: string): Map<string, string> =>
    new Map(
      [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
        String(name),
        String(value).trim(),
      ]),
    );
  const block = (css: string, start: string): string => {
    const at = css.indexOf(start);
    expect(at, start).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("\n}", at));
  };

  it("paints in the dashboard's own colours, by day and by night", () => {
    const both = tokens(block(sheet, ":root {"));
    const day = tokens(block(sheet, '\n[data-theme="light"] {'));
    const night = tokens(block(sheet, '\n[data-theme="dark"] {'));
    const [light, dark] = own.split("@media (prefers-color-scheme: dark)");
    const mine = tokens(light ?? "");
    expect(mine.size).toBeGreaterThan(20);
    for (const [name, value] of mine) expect(value, name).toBe(day.get(name) ?? both.get(name));
    const after = tokens((dark ?? "").split("\n}\n")[0] ?? "");
    for (const [name, value] of after) expect(value, `${name} by night`).toBe(night.get(name));
    // Each colour that has two is said twice.
    expect([...mine.keys()].filter((name) => day.has(name))).toEqual([...after.keys()]);
    for (const html of [page, desk])
      for (const paper of [day, night]) expect(html).toContain(`"${paper.get("--page")}"`);
  });

  it("is set in the dashboard's one typeface, at sizes that follow the phone's own", () => {
    expect([...own.matchAll(/font-family: "([^"]+)"/g)].map((m) => m[1])).toEqual(["Hanken Grotesk"]);
    for (const [, name, value] of own.matchAll(/--(fig|title|head|text|small): ([^;]+);/g))
      expect(value, name).toMatch(/^(400|450|500) [\d.]+rem \/ [\d.]+ var\(--font\)$/);
    // No other size, weight or corner than the tokens'.
    const rules = own.slice(own.indexOf("*,\n*::before"));
    expect([...rules.matchAll(/font: ([^;]+);/g)].filter((m) => !/^var\(--\w+\)$/.test(m[1] ?? ""))).toEqual(
      [],
    );
    expect([...rules.matchAll(/font-weight: (\d+)/g)].filter((m) => !/400|500/.test(m[1] ?? ""))).toEqual([]);
    expect(
      [...rules.matchAll(/border-radius: ([^;]+);/g)].filter((m) => !/^var\(--r-/.test(m[1] ?? "")),
    ).toEqual([]);
  });

  it("writes no colour outside the tokens, no field under 16 px and nothing pressed under 44", () => {
    const rules = own.slice(own.indexOf("*,\n*::before"));
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    expect(rules).toMatch(/textarea,\ninput:not\(\[type="radio"\]\) \{[^}]*font: var\(--text\)/);
    expect(own).toMatch(/--text: 400 1\.0625rem/);
    for (const [, size] of rules.matchAll(/min-height: (\d+)px/g))
      expect(Number(size)).toBeGreaterThanOrEqual(44);
    expect(page).toContain("viewport-fit=cover");
    expect(page).not.toMatch(/maximum-scale|user-scalable/);
  });

  it("lets no field cut what is pasted without a word", () => {
    expect(main).not.toMatch(/\.maxLength\b|maxlength: LONGEST/);
  });

  it("reads nothing as HTML, and takes only types from the town's code", () => {
    expect(main).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    for (const [line] of main.matchAll(/^import [^;]*;/gm))
      expect(line).toMatch(/^import type |"\.\/[^"]*";$/);
  });

  it("has a worker that keeps the page's own files and never touches what the town answers", () => {
    expect(worker).not.toMatch(/cache\.put|caches\.open\([^)]*\)\.then\(\(cache\) => cache\.put/);
    expect(worker).toMatch(/!SHELL\.includes\(url\.pathname\)\)\s*return;/);
  });
});
