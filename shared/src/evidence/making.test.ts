import { describe, expect, it } from "vitest";
import type { IdeaFields } from "../idea";
import type { IdeaState, WorldState } from "../state";
import { ideaMaking, type MakingSource, wordingMarks } from "./making";

const fields = (over: Partial<IdeaFields> = {}): IdeaFields => ({
  title: "Hive Card Check",
  oneLiner: "A laptop script that checks hive cards against the club's own swarm list.",
  whoFor: "Beekeepers who breed B. terrestris",
  howItWorks: "Load the photos; the script compares each card to a local list.",
  whyNow: "The lists are public now.",
  firstTest: "Ten beekeepers try it on one hive.",
  category: "work-tools",
  claims: [],
  ...over,
});

function world(opts: { recorded?: string | null; ideasByAgent?: number; story?: string } = {}): {
  state: WorldState;
  idea: IdeaState;
} {
  const revised = fields({
    oneLiner: "A drag-and-drop HTML file that checks hive cards against a local list.",
  });
  const idea = {
    id: "i1",
    roundId: "r1",
    agentId: "ingrid",
    seeds: [{ kind: "field", text: "chess clubs" }],
    candidates: [{ title: "Hive Card Check", oneLiner: "x", typicality: 0.2 }],
    chosenIndex: 0,
    pickedBy: "rarity",
    gated: true,
    diverge: null,
    problems: ["Beekeeper, Tuesday. Six hours reading hive cards by hand."],
    angle: "Build it. Break it twice.",
    world: opts.recorded ?? null,
    lessonsUsed: ["L1"],
    original: fields(),
    current: revised,
    revision: {
      idea: revised,
      changes: [{ change: "Made it one HTML file", answers: "C1" }],
      rejected: [],
      similarityBefore: null,
      similarityAfter: null,
      nearestIdeaId: null,
      closerToAnother: false,
      reverted: false,
    },
    critiques: [
      {
        criticId: "hamid",
        criticTowerId: "ollama",
        lens: "user",
        objection: "A beekeeper hates installing a laptop script.",
        fix: "Make it a single HTML file that opens in any browser.",
        keep: "",
      },
    ],
  } as unknown as IdeaState;
  const ideas: Record<string, IdeaState> = { i1: idea };
  const ids = ["i1"];
  for (let k = 1; k < (opts.ideasByAgent ?? 1); k++) {
    ideas[`i${k + 1}`] = { ...idea, id: `i${k + 1}` };
    ids.push(`i${k + 1}`);
  }
  const state = {
    ideas,
    agents: { ingrid: { notebook: [{ id: "L1", text: "Name the club's own files." }] } },
    rounds: {
      r1: {
        number: 2,
        status: "finished",
        settings: { ideasPerAgent: 1 },
        summary: { story: opts.story ?? null },
        ideaIds: ids,
        roster: [{ agentId: "bea" }, { agentId: "ingrid" }],
        focus: {
          id: "worlds",
          own: "",
          worlds: ["night bakers", "a B. terrestris bee club", "choir singers"],
        },
      },
    },
  } as unknown as WorldState;
  return { state, idea };
}

describe("how an idea was made, from the record (research 73)", () => {
  it("gathers what the writer was given, framed, weighed and was told, and what the revision changed", () => {
    const { state, idea } = world({ recorded: "a B. terrestris bee club" });
    const m = ideaMaking(state, idea);
    expect(m.world).toEqual({ text: "a B. terrestris bee club", derived: false });
    expect(m.angle).toBe("Build it. Break it twice.");
    expect(m.lessons).toEqual(["Name the club's own files."]);
    expect(m.problems).toHaveLength(1);
    expect(m.pickedBy).toBe("rarity");
    expect(m.revised?.changed.map((c) => c.field)).toEqual(["oneLiner"]);
    expect(m.revised?.writerChanges[0]?.answers).toBe("C1");
    expect(m.sources.map((s) => s.kind)).toEqual(["world", "seed", "lesson", "critique"]);
  });

  it("works out an older idea's world as the round did, only when the writer handed in one idea", () => {
    // Ingrid is second in the roster, round 2: (1 + 2) % 3 = 0, the first world.
    expect(ideaMaking(...(Object.values(world()) as [WorldState, IdeaState])).world).toEqual({
      text: "night bakers",
      derived: true,
    });
    const two = world({ ideasByAgent: 2 });
    expect(ideaMaking(two.state, two.idea).world).toBeNull();
    // A hackathon gave writers two drafts: a lone survivor may have been the second.
    const hack = world({ story: "hackathon" });
    expect(ideaMaking(hack.state, hack.idea).world).toBeNull();
  });

  it("marks wording shared word for word, never a lone common word, the longest run first", () => {
    const sources: MakingSource[] = [
      { id: "world", step: "given", kind: "world", text: "a B. terrestris bee club", afterDraft: false },
      { id: "seed-0", step: "given", kind: "seed", text: "chess clubs", afterDraft: false },
    ];
    const text = "Keepers in a B. terrestris club and at chess clubs, in the club.";
    const marks = wordingMarks(text, sources);
    expect(marks.map((m) => [text.slice(m.start, m.end), m.sourceId])).toEqual([
      ["B. terrestris", "world"],
      ["chess clubs", "seed-0"],
    ]);
  });

  it("credits a critique only with wording the first draft didn't have, since a critic quotes the pitch", () => {
    const { state, idea } = world({ recorded: "a B. terrestris bee club" });
    const m = ideaMaking(state, idea);
    const draft = Object.values(idea.original).join(" ");
    const marks = wordingMarks(idea.current.oneLiner, m.sources, draft);
    const shown = marks.map((x) => [idea.current.oneLiner.slice(x.start, x.end), x.sourceId]);
    expect(shown).toContainEqual(["HTML file", "critique-0"]);
    // "laptop script" is in the critique too, but the first draft already said it.
    expect(wordingMarks("a laptop script", m.sources, draft)).toEqual([]);
  });
});
