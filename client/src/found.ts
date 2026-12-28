import {
  type BuildFlag,
  buildEvidenceCard,
  type EvidenceCard,
  type IdeaFields,
  type IdeaState,
  ideaFindings,
  ideaMaking,
  pitchLines,
  takesSource,
  type WorldState,
  whatItTakes,
  wordingMarks,
} from "@agent-city/shared";
import { shortModel } from "./calls";
import { listOf, S } from "./strings";
import { calledBy, cleanEnd, wholeLine } from "./words";

/**
 * What stands behind an idea's two closed lines, in few words (the design of 2026-12-26): what the checks found, and how it was
 * made. Every line says who said it; nothing is added up. Pure, and tested. Of an idea whose round waits for the owner's
 * answers only how it began is told.
 */

const upper = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
/** A model's words as a sentence that ends. One cut at its limit ends at a whole word. */
export function sentence(text: string): string {
  const t = upper(wholeLine(text.trim()));
  return /[.!?…”"’)\]]$/.test(t) ? t : `${t}.`;
}

export interface PastLaunch {
  name: string;
  what: string;
  from: string;
}
export interface Found {
  doubts: string | null;
  /** What is weak about its first test. */
  test: string | null;
  no: Array<{ who: string; said: string }>;
  yes: string | null;
  /** Who played the customers. */
  by: string;
  takes: string | null;
  past: { n: number; close: boolean; near: PastLaunch[] } | null;
}

const TAKES: Record<BuildFlag, string> = {
  hands_on: S.body.buildHandsOn,
  gated: S.body.buildGated,
  payments_inside: S.body.buildPayments,
  many_services: S.body.buildServices,
  needs_crowd: S.body.buildCrowd,
  data_access: S.body.buildData,
  long_sale: S.body.buildLongSale,
};
/** What a card calls a judge's model: "Gemma" of "gemma4:e2b-it-qat". */
export const modelName = (model: string): string =>
  /qwen/i.test(model) ? "Qwen" : /gemma/i.test(model) ? "Gemma" : shortModel(model);

/** "Independent Handyman, mid-40s": a made-up customer in the first two things said of them. */
const customer = (who: string): string =>
  upper(
    who
      .replace(/\s*\([^)]*\)/g, "")
      .split(/,\s*/)
      .slice(0, 2)
      .join(", ")
      .replace(/\.$/, "")
      .trim(),
  );
/** Somebody's own words, without what a model leaves at their end. */
const quoted = (text: string): string =>
  sentence(
    text
      .replace(/[\s{}[\]]+$/, "")
      .replace(/,$/, ".")
      .replace(/^["“]|["”]$/g, ""),
  );
/** The keenest answer is a "no" as often as not: then nobody said yes. */
const NOT_A_YES =
  /\b(not (really |sure|going|looking|interested|buy)|wouldn.t|won.t|would not|will not|don.t (see|think|need))/i;

const SEEN: Readonly<Record<string, string>> = { "YC directory": "Y Combinator", "Show HN": "Hacker News" };
const ENDED: Readonly<Record<string, string>> = {
  Active: S.body.stillGoing,
  Inactive: S.body.closedDown,
  Acquired: S.body.boughtUp,
};
/** One past launch: its name, what it was, and where it is from, when, and what came of it. */
export function launchOf(c: {
  title: string;
  source: string;
  date: string | null;
  outcome: string;
  summary: string;
}): PastLaunch {
  const title = c.title.trim();
  const named = /^(.{2,44}?)(?:\s+[–—-]\s+|:\s+|,\s+)(.+)$/.exec(title);
  const batch = /^(Active|Inactive|Acquired), (\w+ \d{4}) batch$/.exec(c.outcome);
  const when = batch
    ? (batch[2] ?? "").replace(/^./, (l) => l.toLowerCase())
    : c.date
      ? new Date(`${c.date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        })
      : null;
  const came = batch
    ? (ENDED[batch[1] ?? ""] ?? "")
    : c.outcome.replace(/^(\d+) points? on Hacker News$/, (_, n: string) => S.body.pointsOn(Number(n)));
  const name = named?.[1] ?? title;
  const first = sentence(c.summary.split(/\n|(?<=[.!?…])\s/)[0] ?? "");
  const what = named
    ? sentence(named[2] ?? "")
    : first.startsWith(`${name} `)
      ? upper(first.slice(name.length + 1).replace(/^(is|are) /, ""))
      : first;
  return {
    name,
    what,
    from: `${[SEEN[c.source] ?? c.source, when].filter(Boolean).join(", ")}. ${came}`.trim(),
  };
}

/** What the checks found about an idea; null where nothing was looked at yet. */
export function foundOf(state: WorldState, idea: IdeaState, card?: EvidenceCard): Found | null {
  const all = card ?? buildEvidenceCard(state, idea);
  const f = ideaFindings(idea);
  const panel = all.rows.find((r) => r.row === "demand")?.panel ?? null;
  const doubts = all.rows.flatMap((r) =>
    (r.checks?.items ?? []).filter((i) => i.verdict === "fail").map((i) => i.said.replace(/\.$/, "")),
  );
  const takes = whatItTakes(takesSource(idea));
  // The keenest of them, where at least one leaned towards buying.
  const keen = panel && panel.leaned > 0 ? panel.quotes.keen : null;
  const found: Found = {
    doubts: doubts.length > 0 ? `${doubts.join(". ")}.` : null,
    test: f.missing?.includes("opinion_test") ? S.body.testAsksOpinion : null,
    no: (panel?.passReasons ?? []).map((r) => ({ who: customer(r.who), said: quoted(r.said) })),
    yes: keen && !NOT_A_YES.test(keen.slice(0, 170)) ? quoted(keen) : null,
    by: listOf([...new Set((panel?.judges ?? []).map((j) => modelName(j.model)))]),
    takes: takes.length > 0 ? takes.map((t) => TAKES[t]).join(" ") : null,
    past:
      f.past.kind === "compared"
        ? { n: f.past.onFile, close: f.past.close, near: f.past.nearest.slice(0, 3).map(launchOf) }
        : null,
  };
  return all.empty && found.past === null ? null : found;
}

/** Whether its writer changed the idea for what was said against it: then that is how it was made, and stands against it no more. */
export function settledBy(idea: IdeaState): boolean {
  const f = ideaFindings(idea);
  return !f.reverted && (f.objections[0]?.changes.length ?? 0) > 0;
}

export interface MadeRow {
  name: string;
  text: string;
  small?: string;
}
/**
 * How an idea was made, a line each and in the order it happened: what its writer was dealt, the names thought of, the first
 * draft, what was argued against that and what was changed for it, why now, who graded. Three testers of 2026-12-27 looked
 * here for what had changed, and it stood elsewhere (622).
 */
export function madeOf(state: WorldState, idea: IdeaState, hidden: boolean): MadeRow[] {
  const m = ideaMaking(state, idea);
  const writer = (state.agents[idea.agentId]?.profile.name ?? "").split(" ")[0] ?? "";
  const of = (kind: string): string[] =>
    m.seeds.filter((s) => s.kind === kind).map((s) => s.text.trim().replace(/\.$/, ""));
  const dealt = [
    ...of("word").map(S.body.dealtWord),
    ...of("field").map(S.body.dealtField),
    ...of("chore").map(S.body.dealtChore),
    ...[...of("constraint"), ...of("negative")].map(S.body.dealtRule),
  ];
  const judges = new Set(idea.grades.filter((g) => g.graderKind === "jury").map((g) => g.graderId)).size;
  const people = new Set(idea.grades.map((g) => g.graderId)).size - judges;
  const said = (i: IdeaFields): string => [i.title, ...pitchLines(i).map((l) => l.text)].join(" ");
  // Dealt by chance, it is worth a line only where something of it is still in the idea.
  const seeds = m.sources.filter((s) => s.kind === "seed");
  const stillIn = wordingMarks(said(idea.current), seeds).length > 0;
  const f = ideaFindings(idea);
  const against = f.objections[0];
  const settled = !hidden && settledBy(idea);
  const called = (id: string): string => calledBy(state.agents[id]?.profile.name ?? "");
  const [was, is] = [idea.original, idea.current];
  // Its line may have stayed as it was: then what it did is what changed.
  const first =
    cleanEnd(was.oneLiner) !== cleanEnd(is.oneLiner)
      ? was.oneLiner
      : cleanEnd(was.howItWorks) !== cleanEnd(is.howItWorks)
        ? was.howItWorks
        : null;
  return [
    ...(dealt.length > 0 && stillIn
      ? [{ name: S.labels.dealt, text: `${upper(listOf(dealt))}.`, small: S.body.dealtWhy }]
      : []),
    ...(m.candidates.length > 1
      ? [
          {
            name: S.labels.thoughtFirst,
            text: `${listOf(m.candidates.map((c) => c.title.trim()))}.`,
            small: m.pickedBy === "writer" ? S.body.writerKept(writer) : S.body.leastLike,
          },
        ]
      : []),
    ...(!hidden && first ? [{ name: S.labels.firstDraft, text: sentence(first) }] : []),
    ...(settled && against
      ? [
          { name: S.body.arguedDraft(called(against.criticId)), text: sentence(against.objection) },
          { name: S.body.thenChanged(called(idea.agentId)), text: against.changes.map(sentence).join(" ") },
        ]
      : []),
    ...(idea.current.whyNow ? [{ name: S.labels.whyNowIs, text: sentence(idea.current.whyNow) }] : []),
    ...(!hidden && people + judges > 0
      ? [{ name: S.labels.gradedBy, text: S.body.gradedByMany(people, judges) }]
      : []),
  ];
}
