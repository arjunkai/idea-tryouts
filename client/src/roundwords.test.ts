import type { IdeaState, RoundState, WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { byUse, endedLine, gradedGroups, gradedLine, stillFinishing, whatStopped } from "./roundwords";
import { S } from "./strings";

let n = 0;
const idea = (id: string, vote: string, originality: string, usefulness: string, extra = {}): IdeaState =>
  ({
    id,
    vote,
    createdAt: n++,
    agentId: `by-${id}`,
    towerId: "ollama",
    current: { title: `${id}: more` },
    score: { dimLetters: { originality, usefulness } },
    ...extra,
  }) as unknown as IdeaState;
const round = (topGroup: string[], extra = {}): RoundState =>
  ({ ranking: null, summary: { topGroup, stopped: [] }, usage: {}, ...extra }) as unknown as RoundState;

describe("a graded round (decision 575)", () => {
  const a = idea("Aye", "up", "C", "A-");
  const b = idea("Bee", "up", "B", "B");
  const c = idea("Sea", "down", "B", "A");
  const d = idea("Dee", "none", "D", "C");

  it("puts the most useful first, and originality only settles a tie", () => {
    expect(byUse([b, a, c, d]).map((i) => i.id)).toEqual(["Sea", "Aye", "Bee", "Dee"]);
    const tie = idea("Tie", "up", "A", "A-");
    expect(byUse([a, tie]).map((i) => i.id)).toEqual(["Tie", "Aye"]);
  });

  it("stands under the owner's Yes and No, and under one heading where nothing was said", () => {
    expect(gradedGroups(round([]), [a, b, c, d]).map((g) => [g.title, g.ideas.length])).toEqual([
      ["You said yes", 2],
      ["You said no", 1],
      ["Not rated", 1],
    ]);
    expect(gradedGroups(round([]), [d]).map((g) => g.title)).toEqual(["Most useful first"]);
  });

  it("keeps the order of a round that was ranked, and says so only there", () => {
    const ranked = round([], { ranking: { order: ["Dee", "Aye"], skipped: false } });
    const [group] = gradedGroups(ranked, [a, d]);
    expect(group?.title).toBe("As you ranked them");
    expect(group?.ideas.map((i) => i.id)).toEqual(["Dee", "Aye"]);
  });

  it("says in one sentence how many got an A for usefulness, and what the owner had said of those", () => {
    expect(gradedLine(round(["Aye", "Bee"]), [a, b, c])).toBe(
      `${S.body.gaveAnA(2)} ${S.body.youSaidToThem(1, 1, 2)}`,
    );
    expect(gradedLine(round([]), [b])).toBe(S.body.gaveAnA(0));
    const quiet = [idea("Win", "none", "C", "B"), idea("Top", "none", "B", "A")];
    expect(gradedLine(round(["Win"]), quiet)).toBe(S.body.cameAhead("Win"));
    // Asked for without an answer: the list says it all.
    expect(gradedLine(round(["Win"], { shownEarly: true }), quiet)).toBeNull();
  });
});

describe("a round that is stopping (23)", () => {
  it("names whose answer it still waits for, and nobody who only stood in line", () => {
    const call = (callId: string, towerId: string, state: string, roundId = "r") => ({
      [callId]: { callId, towerId, state, roundId },
    });
    const at = (calls: object): string =>
      stillFinishing(
        {
          towers: { openrouter: { name: "OpenRouter Tower" }, groq: { name: "Groq Tower" } },
          calls,
        } as unknown as WorldState,
        round([], { id: "r" }),
      );
    expect(at(call("1", "openrouter", "running"))).toBe("OpenRouter is still finishing one answer.");
    expect(at({ ...call("1", "openrouter", "running"), ...call("2", "groq", "running") })).toBe(
      "OpenRouter and Groq are still finishing 2 answers.",
    );
    expect(at({ ...call("1", "groq", "queued"), ...call("2", "groq", "running", "other") })).toBe("");
  });
});

describe("what stopped in a round", () => {
  const state = {
    towers: {
      ollama: { name: "Ollama Tower" },
      groq: { name: "Groq Tower" },
      gemini: { name: "Gemini Tower" },
    },
  } as unknown as WorldState;

  it("says nothing came from an AI only when it answered nothing", () => {
    const stopped = [
      { towerId: "groq", reason: "Groq is rate limited. Back in 9 seconds. (org_123)" },
      { towerId: "gemini", reason: "This tower's free allowance of 50 requests a day is used up." },
    ];
    const r = round([], { summary: { topGroup: [], stopped }, usage: { gemini: { calls: 3 } } });
    const said = whatStopped(state, r);
    expect(said?.none).toEqual(["groq"]);
    expect(said?.part).toEqual(["gemini"]);
    expect(said?.why.map((w) => `${w.id} ${w.why}`)).toEqual([
      `groq ${S.body.whyRate}`,
      `gemini ${S.body.whyDay}`,
    ]);
    expect(whatStopped(state, round([]))).toBeNull();
  });
});

describe("a round that ended before its grades", () => {
  const world = {
    ideas: {},
    agents: {},
    towers: { ollama: { id: "ollama", status: "open", policy: "local" } },
    calls: {},
    rounds: {},
    game: { story: { current: null } },
  } as unknown as WorldState;
  const ended = (abortReason: string, written: number): RoundState =>
    round([], {
      status: "aborted",
      abortReason,
      ideaIds: Array.from({ length: written }, (_, k) => `i${k}`),
      roster: Array.from({ length: 8 }, (_, k) => ({ agentId: `a${k}`, towerId: "ollama" })),
      settings: { ideasPerAgent: 1 },
      towers: ["ollama"],
    });
  it("says after how many ideas while some were still to come", () => {
    expect(endedLine(world, ended("You stopped it.", 5), 5)).toContain("5 of");
  });
  it("says that it was before the grades once all were written, also where two were the same as others", () => {
    expect(endedLine(world, ended("You stopped it.", 8), 6)).toBe(S.body.youStoppedAll);
    expect(endedLine(world, ended("Idea Tryouts was closed.", 8), 8)).toBe(S.body.closedAll);
  });
});
