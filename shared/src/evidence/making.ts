import { focusForWriter } from "../content/focus";
import { CATEGORIES, IDEA_FIELD_LABELS, type IdeaFields, TEST_ASKS_LABELS, type TestAsks } from "../idea";
import type { Critique, IdeaState, WorldState } from "../state";

/**
 * How an idea was made, from what the round recorded as it happened (research 73): what the writer
 * was given, the problems it framed, the candidates it weighed and why one was picked, the critique
 * and what the revision changed. Nothing here asks a model why: a model's account of its own reasons
 * often leaves out what drove it (Turpin et al. 2023; Chen et al. 2025), and stated sources are
 * unsupported a quarter to half of the time (Liu, Zhang & Liang 2023). The one model-stated part, the
 * writer's own list of changes, is kept apart and labelled as the writer's.
 */

export type MakingStep = "given" | "framed" | "weighed" | "critiqued" | "revised";

/** Something the pitch's wording can be matched against, and the step it belongs to. */
export interface MakingSource {
  id: string;
  step: MakingStep;
  kind: "world" | "seed" | "card" | "lesson" | "critique";
  text: string;
  /** For a critique: who wrote it. */
  by?: string;
  /**
   * Given after the first draft (a critique): only wording that is new in the revision counts, since
   * a critic quotes the pitch it answers.
   */
  afterDraft: boolean;
}

export interface FieldChange {
  field: keyof typeof IDEA_FIELD_LABELS | "title" | "claims" | "category";
  before: string;
  after: string;
}

export interface IdeaMaking {
  /** The owner's world this writer was given under the worlds focus; `derived` when worked out, not recorded. */
  world: { text: string; derived: boolean } | null;
  angle: string;
  seeds: IdeaState["seeds"];
  card: NonNullable<IdeaState["diverge"]>["card"] | null;
  /** The diverging form's counts (titles, clichés, near-copies, described, empty floor); null otherwise. */
  diverge: IdeaState["diverge"];
  /** Notebook lessons the writer cited, as it read them; `lessonsNow` when only today's notebook had them. */
  lessons: string[];
  lessonsNow: boolean;
  problems: string[];
  candidates: IdeaState["candidates"];
  chosenIndex: number;
  pickedBy: IdeaState["pickedBy"];
  gated: boolean;
  critiques: Critique[];
  revised: {
    changed: FieldChange[];
    /** The writer's own list of what it changed and which point each answers: its account, not a record. */
    writerChanges: Array<{ change: string; answers: string }>;
    rejected: Array<{ point: string; why: string }>;
    reverted: boolean;
    closerToAnother: boolean;
  } | null;
  sources: MakingSource[];
}

const FIELDS = [
  "title",
  ...(Object.keys(IDEA_FIELD_LABELS) as Array<keyof typeof IDEA_FIELD_LABELS>),
] as const;

/** A field as a reader sees it: "It asks them for" by its label, not its key. */
const shownAs = (field: string, value: string): string =>
  field === "testAsks" ? (TEST_ASKS_LABELS[value as TestAsks] ?? value) : value;

function changedFields(before: IdeaFields, after: IdeaFields): FieldChange[] {
  const out: FieldChange[] = [];
  for (const field of FIELDS) {
    const a = before[field];
    const b = after[field];
    if (typeof a !== "string" || typeof b !== "string") continue;
    if (a.trim() !== b.trim()) out.push({ field, before: shownAs(field, a), after: shownAs(field, b) });
  }
  // Claims and the category change too, and a revision may touch only them.
  const claims = (i: IdeaFields) => i.claims.join("; ");
  if (claims(before) !== claims(after))
    out.push({ field: "claims", before: claims(before), after: claims(after) });
  if (before.category !== after.category)
    out.push({
      field: "category",
      before: CATEGORIES[before.category]?.label ?? before.category,
      after: CATEGORIES[after.category]?.label ?? after.category,
    });
  return out;
}

/**
 * The world a writer was given. Recorded on `idea.drafted` from 2026-12-19; for an older idea it is
 * worked out as the round did it (`focusForWriter` by the writer's place in the roster), but only
 * when the writer handed in one idea that round, since a second idea took the next world.
 */
function worldOf(state: WorldState, idea: IdeaState): IdeaMaking["world"] {
  if (idea.world) return { text: idea.world, derived: false };
  const round = state.rounds[idea.roundId];
  if (round?.focus.id !== "worlds" || (round.focus.worlds ?? []).length === 0) return null;
  // Only where the writer was due one idea: a second draft (two per agent, or a hackathon) took the
  // next world, and a lost first draft would leave the second looking like the first.
  if (
    round.status !== "finished" ||
    round.settings.ideasPerAgent !== 1 ||
    round.summary?.story === "hackathon"
  )
    return null;
  const mine = round.ideaIds.filter((id) => state.ideas[id]?.agentId === idea.agentId);
  if (mine.length !== 1) return null;
  const place = round.roster.findIndex((e) => e.agentId === idea.agentId);
  if (place < 0) return null;
  const world = focusForWriter(round.focus, place, round.number).world;
  return world ? { text: world, derived: true } : null;
}

export function ideaMaking(state: WorldState, idea: IdeaState): IdeaMaking {
  const world = worldOf(state, idea);
  const notebook = state.agents[idea.agentId]?.notebook ?? [];
  // As the writer read them, where recorded; else as the notebook reads now, and said so.
  const recorded = (idea.lessonTexts ?? []).filter((t) => t.length > 0);
  const lessonsNow = recorded.length === 0 && idea.lessonsUsed.length > 0;
  const lessons = lessonsNow
    ? idea.lessonsUsed
        .map((id) => notebook.find((l) => l.id === id)?.text)
        .filter((t): t is string => typeof t === "string" && t.length > 0)
    : recorded;
  const card = idea.diverge?.card ?? null;
  const sources: MakingSource[] = [];
  if (world) sources.push({ id: "world", step: "given", kind: "world", text: world.text, afterDraft: false });
  idea.seeds.forEach((s, i) => {
    sources.push({ id: `seed-${i}`, step: "given", kind: "seed", text: s.text, afterDraft: false });
  });
  if (card)
    sources.push({
      id: "card",
      step: "given",
      kind: "card",
      text: [card.who ?? "", card.job, card.workflow].join(". "),
      afterDraft: false,
    });
  lessons.forEach((text, i) => {
    sources.push({ id: `lesson-${i}`, step: "given", kind: "lesson", text, afterDraft: false });
  });
  idea.critiques.forEach((c, i) => {
    sources.push({
      id: `critique-${i}`,
      step: "critiqued",
      kind: "critique",
      text: `${c.objection} ${c.fix}`,
      by: c.criticId,
      afterDraft: true,
    });
  });
  const revision = idea.revision;
  return {
    world,
    angle: idea.angle,
    seeds: idea.seeds,
    card,
    diverge: idea.diverge,
    lessons,
    lessonsNow,
    problems: idea.problems,
    candidates: idea.candidates,
    chosenIndex: idea.chosenIndex,
    pickedBy: idea.pickedBy,
    gated: idea.gated,
    critiques: idea.critiques,
    revised: revision
      ? {
          changed: changedFields(idea.original, revision.idea),
          writerChanges: revision.changes,
          rejected: revision.rejected,
          reverted: revision.reverted,
          closerToAnother: revision.closerToAnother,
        }
      : null,
    sources,
  };
}

// ── Wording shared with an input, word for word ──────────────────────────────────────────────

/** Words too common to tie a phrase to anything on their own. */
const COMMON = new Set(
  (
    "a an and are as at be been but by can do does for from has have he her his how i if in into is it its " +
    "of on one or our she so than that the their them then there they this to up us was we were what when " +
    "which who will with you your more most each every all any just not no only own same such too very " +
    "about after before over under out off again once here why where while"
  ).split(" "),
);

interface Token {
  norm: string;
  start: number;
  end: number;
}

/** Words, lower case, a plain plural folded ("files" and "file" meet). */
function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    let norm = m[0].toLowerCase();
    if (norm.length > 4 && norm.endsWith("s") && !norm.endsWith("ss")) norm = norm.slice(0, -1);
    out.push({ norm, start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  return out;
}

/** A run says something only with one word of four letters or more that isn't a common word. */
function meaningful(run: readonly Token[]): boolean {
  return run.some((t) => t.norm.length >= 4 && !COMMON.has(t.norm));
}

const LONGEST = 8;

function grams(text: string): Set<string> {
  const t = tokens(text).map((x) => x.norm);
  const out = new Set<string>();
  for (let i = 0; i < t.length; i++)
    for (let n = 2; n <= LONGEST && i + n <= t.length; n++) out.add(t.slice(i, i + n).join(" "));
  return out;
}

export interface WordingMark {
  start: number;
  end: number;
  sourceId: string;
}

/**
 * Runs of two words or more in `text` that appear word for word in a source (research 73,
 * recommendation 3): never by similarity, so a mark is always checkable, and most words get none.
 * The longest run wins, and an earlier source wins a tie (the world before a seed before a critique).
 * A source given after the first draft counts only for wording the first draft didn't have.
 */
export function wordingMarks(text: string, sources: readonly MakingSource[], firstDraft = ""): WordingMark[] {
  const toks = tokens(text);
  const sets = sources.map((s) => grams(s.text));
  const draft = grams(firstDraft);
  const marks: WordingMark[] = [];
  let i = 0;
  while (i < toks.length) {
    let found: { n: number; source: number } | null = null;
    for (let n = Math.min(LONGEST, toks.length - i); n >= 2 && !found; n--) {
      const run = toks.slice(i, i + n);
      // A run starts and ends on a word that carries it: "HTML file", not "HTML file that".
      if (!meaningful(run) || COMMON.has((run[0] as Token).norm) || COMMON.has((run[n - 1] as Token).norm))
        continue;
      const key = run.map((t) => t.norm).join(" ");
      const source = sources.findIndex((s, k) => sets[k]?.has(key) && !(s.afterDraft && draft.has(key)));
      if (source >= 0) found = { n, source };
    }
    if (found) {
      marks.push({
        start: (toks[i] as Token).start,
        end: (toks[i + found.n - 1] as Token).end,
        sourceId: (sources[found.source] as MakingSource).id,
      });
      i += found.n;
    } else i += 1;
  }
  return marks;
}
