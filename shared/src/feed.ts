import { describeFocus, focusIsOpen } from "./content/focus";
import { totalTokens } from "./domain";
import type { AppEvent } from "./events";
import { SETUP_STATUSES } from "./game/hud";
import { OWN_WAIT } from "./game/stops";
import type { WorldState } from "./state";

/**
 * Feed lines. One pure mapping from an event to the line the dashboard (and
 * later the 3D town) shows. Milestones show by default; detail sits behind a
 * toggle. Every line follows docs/writing-style.md: short, present tense.
 */

export interface FeedItem {
  seq: number;
  ts: number;
  roundId: string | null;
  towerId: string | null;
  agentId: string | null;
  level: "milestone" | "detail";
  kind: string;
  text: string;
  /** The idea the line is about, when there is one, so the page can link its title (2026-12-20). */
  ideaId?: string;
}

/**
 * Lines left out of the feed: steps starting and each critique, which only add rows (the owner,
 * 2026-12-20: one view for everyone, with no Show detail switch). Everything else shows.
 */
export const FEED_QUIET: ReadonlySet<string> = new Set(["round.step_started", "idea.critiqued"]);

/**
 * A call the app itself let go of: the owner stopped the round, or a check made way for one. It failed nobody. One that was
 * still in the queue was written down as refused by the app's own gate until 2026-12-26: 214 of them stood against the AIs of
 * the owner's town.
 */
export const letGo = (p: { kind: string; message: string }): boolean =>
  p.kind === "aborted" ||
  (p.kind === "gate_refused" && p.message === "The call was cancelled while waiting.");

/** The idea an event names, if any: `ideaId`, or a grade's `target.ideaId`. */
function ideaOf(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const p = payload as { ideaId?: unknown; target?: { ideaId?: unknown } };
  if (typeof p.ideaId === "string") return p.ideaId;
  if (p.target && typeof p.target.ideaId === "string") return p.target.ideaId;
  return undefined;
}

export const STEP_LABELS: Record<string, string> = {
  brief: "Brief",
  staffing: "Staffing",
  draft: "Drafting",
  duplicates: "Duplicate check",
  critique: "Critique",
  revise: "Revising",
  sanitise: "Tidying for the graders",
  vote: "Office vote",
  combine: "Counting the grades",
  reveal: "Launch",
  payout: "Awards",
  summary: "Summary",
};

export const STATUS_SIGNS: Record<string, string> = {
  open: "Open",
  short_staffed: "Short-staffed",
  on_break: "On a break",
  closed_week: "Closed for the week",
  budget_frozen: "Budget frozen",
  maintenance: "Down for maintenance",
  power_cut: "Power cut",
  for_lease: "For lease",
};

/** A provider's word that a key is no good, as every sentence about it says so. */
const KEY_REFUSED = /\brefused (?:the|this) key\b/;

/**
 * A tower's sign in words. One whose key was turned down says that: "For lease" is a tower nobody has given a key yet,
 * and someone who has just typed one learns nothing from it.
 */
export function towerSign(status: string, reason: string | null | undefined): string {
  if (status === "for_lease" && KEY_REFUSED.test(reason ?? "")) return "Key refused";
  if (status === "short_staffed" && reason === OWN_WAIT) return "Waiting a moment";
  return STATUS_SIGNS[status] ?? status;
}

/** What a town level opened, as one run of words: "the office ring and street names". */
function opensList(items: readonly string[]): string {
  const words = items.map((item) => `${item.charAt(0).toLowerCase()}${item.slice(1)}`);
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The feed's line of a season's end, which is written anew where its prizes are worked out again. */
export const seasonOver = (first: string | undefined, points: number): string =>
  first ? `The season is over. ${first} tops the table with ${points} points.` : "The season is over.";

/** "an A" or "a B+". */
export function withArticle(letter: string): string {
  const an = letter.replace(/[+-]$/, "").length === 1 ? /^[AF]/.test(letter) : /^[aeiou]/i.test(letter);
  return `${an ? "an" : "a"} ${letter}`;
}

/** "7 h", "40 min". */
const sleptFor = (ms: number): string =>
  ms < 5_400_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${Math.round(ms / 3_600_000)} h`;

export function feedFor(event: AppEvent, state: WorldState): FeedItem | null {
  const nameOf = (id: string | null): string => {
    if (!id) return "Someone";
    return state.agents[id]?.profile.name ?? state.judges[id]?.name ?? id;
  };
  const towerName = (id: string | null): string => (id ? (state.towers[id]?.name ?? id) : "A tower");
  const title = (ideaId: string): string => state.ideas[ideaId]?.current.title ?? "an idea";
  const make = (level: FeedItem["level"], text: string): FeedItem => {
    const ideaId = ideaOf((event as { payload?: unknown }).payload);
    return {
      seq: event.seq,
      ts: event.ts,
      roundId: event.roundId,
      towerId: event.towerId,
      agentId: event.actorId,
      level,
      kind: event.type,
      text,
      ...(ideaId ? { ideaId } : {}),
    };
  };

  switch (event.type) {
    case "round.started":
      return make(
        "milestone",
        `Round ${event.payload.number} starts. The brief: ${event.payload.brief}.${
          event.payload.focus && !focusIsOpen(event.payload.focus)
            ? ` Idea focus: ${describeFocus(event.payload.focus)}.`
            : ""
        }`,
      );
    case "round.tower_skipped":
      return make("milestone", `${towerName(event.towerId)} sits this round out. ${event.payload.reason}`);
    case "round.step_started":
      return make("detail", `${STEP_LABELS[event.payload.step] ?? event.payload.step} begins.`);
    case "round.finished": {
      const s = event.payload.summary;
      const number = event.roundId ? state.rounds[event.roundId]?.number : undefined;
      const head = `Round ${number ?? ""} done.`.replace("  ", " ");
      if (!s.winnerTitle) return make("milestone", `${head} No idea made it to a grade.`);
      // A tie has no winner: "comes first" beside "too close to call" left two of six new people asking
      // whether there was one (decision 516).
      if (s.topGroup.length > 1)
        return make(
          "milestone",
          `${head} No clear winner: the graders can't separate its top ${s.topGroup.length} ideas.`,
        );
      return make("milestone", `${head} “${s.winnerTitle}” by ${nameOf(s.winnerAgentId)} comes first.`);
    }
    case "round.graded_again":
      return event.payload.summary?.winnerIdeaId
        ? make("milestone", `Round ${state.rounds[event.roundId ?? ""]?.number ?? ""} is graded now.`)
        : null;
    case "round.slept":
      return make(
        "detail",
        `The computer slept for ${sleptFor(event.payload.ms)}${event.payload.by ? ` (${event.payload.by} asked it to)` : ""}. The round goes on from where it was.`,
      );
    case "round.aborted":
      return make("milestone", `The round stopped early. ${event.payload.reason}`);
    case "idea.drafted":
      return make("milestone", `${nameOf(event.actorId)} pitches “${event.payload.idea.title}”.`);
    case "idea.merged":
      return make(
        "milestone",
        `“${title(event.payload.ideaId)}” is the same idea as “${title(event.payload.intoIdeaId)}”. ${nameOf(state.ideas[event.payload.ideaId]?.agentId ?? null)} was second.`,
      );
    case "idea.critiqued":
      return make("detail", `${nameOf(event.actorId)} critiques “${title(event.payload.ideaId)}”.`);
    case "idea.revised":
      return make(
        "detail",
        `${nameOf(event.actorId)} revises “${event.payload.idea.title}”${event.payload.closerToAnother ? ". Now closer to another idea" : ""}.`,
      );
    case "idea.revision_reverted":
      return make(
        "milestone",
        `“${title(event.payload.ideaId)}” goes back to its first draft. The revision made it a near-copy of “${title(event.payload.nearestIdeaId)}”.`,
      );
    case "idea.injection_flagged":
      // A query that cost nobody anything is detail; a caught attempt is news.
      return make(event.payload.payForfeited === false ? "detail" : "milestone", event.payload.feedLine);
    case "idea.echo_flagged":
      return make(
        "milestone",
        `${nameOf(event.actorId)} borrowed wording from the grading guide in “${title(event.payload.ideaId)}”. Those lines were cut before grading.`,
      );
    case "heldout.round_scored":
      return make(
        "detail",
        `The outside judges graded ${event.payload.ideas.length} ideas. Agents never see those grades.`,
      );
    case "heldout.not_run":
      return make(
        "detail",
        event.payload.whole
          ? `The outside judges didn't grade this round. ${event.payload.reason}`
          : `The outside judges skipped ${event.payload.ideaIds.length} ideas. ${event.payload.reason}`,
      );
    case "evidence.run_finished":
      // Every answer was already kept: nothing happened that the run before didn't say.
      if (event.payload.calls === 0 && !event.payload.note) return null;
      // A run that ended early says why (decision 305), never "finished".
      return make(
        "detail",
        event.payload.note
          ? `Evidence checks for ${event.payload.ideaIds.length} ${event.payload.ideaIds.length === 1 ? "idea" : "ideas"} ended after ${event.payload.calls} ${event.payload.calls === 1 ? "call" : "calls"}. ${event.payload.note}`
          : `Evidence checks finished for ${event.payload.ideaIds.length} ${event.payload.ideaIds.length === 1 ? "idea" : "ideas"}, in ${event.payload.calls} ${event.payload.calls === 1 ? "call" : "calls"}.`,
      );
    case "evidence.headtohead_scored":
      return event.payload.status === "run"
        ? make(
            "milestone",
            `Head-to-head finished: ${event.payload.ideaIds.length} ideas, ${event.payload.pairs.length} comparisons, each asked in both orders.${event.payload.measured || event.payload.practice ? "" : " The judge isn't measured yet, so no rank is shown."}`,
          )
        : make(
            "milestone",
            event.payload.reason === "stopped"
              ? "Head-to-head stopped: the judge stopped answering. Check its tower on Usage, then run it again."
              : "Head-to-head didn't run: no judge from another model family was free.",
          );
    case "evidence.headtohead_offered":
      return make(
        "milestone",
        `Season ${event.payload.season} is over. Head-to-head on ${event.payload.ideaIds.length} ideas is ready under Saved: ${event.payload.pairs} pairs, about ${event.payload.calls} calls.`,
      );
    case "decision.recorded":
      return make(
        "milestone",
        `You gave “${title(event.payload.ideaId)}” a ${event.payload.chanceToPass}% chance of passing its first test. Your guess is locked.`,
      );
    case "test.started":
      return make(
        "milestone",
        `You set the start date of a test for “${title(event.payload.ideaId)}”. Its pass bar is locked.`,
      );
    case "test.result_logged":
      return make(
        "milestone",
        `Test result for “${title(event.payload.ideaId)}”: ${event.payload.result}, worked out from the numbers you entered.`,
      );
    case "lab.panel_selftest":
      return make(
        "milestone",
        event.payload.level === "failed"
          ? `The customer panel failed its self-test with ${event.payload.embedder}. It stays hidden on evidence cards.`
          : event.payload.level === "shape_only"
            ? "The customer panel's practice self-test ran: only the shape of its answers was checked."
            : `The customer panel passed its self-test with ${event.payload.embedder}.`,
      );
    case "lab.benchmark_built":
      return make(
        "milestone",
        `The Grader lab built a benchmark of ${event.payload.items} items with known outcomes.`,
      );
    case "lab.run_started":
      return make(
        "detail",
        `The Grader lab started testing ${event.payload.judges.map((j) => j.name).join(", ")} on ${event.payload.items} items.`,
      );
    case "lab.run_stopped":
      return make("detail", `The Grader lab's run stopped: ${event.payload.reason}`);
    case "lab.run_finished":
      return make(
        "milestone",
        `The Grader lab finished a run: ${event.payload.setups.length} results on ${event.payload.sample ? "a sample" : "the full benchmark"}.`,
      );
    case "grade.given": {
      if (event.payload.target.kind !== "idea") return null;
      return make("detail", `${nameOf(event.actorId)} grades “${title(event.payload.target.ideaId)}”.`);
    }
    case "idea.launched": {
      const idea = state.ideas[event.payload.ideaId];
      // Detail: the round's end names the winner and the Round page's Launch panel shows the places
      // (the audit's P2-3). It also keeps a letter off the town's caption, which shows milestones.
      return make(
        "detail",
        `“${title(event.payload.ideaId)}” by ${nameOf(idea?.agentId ?? null)} is launched.`,
      );
    }
    case "call.finished": {
      if (event.payload.cached) return null;
      // Evidence checks make hundreds of small calls outside any round; one line at the end covers them.
      if (event.roundId === null && event.actorId === null) return null;
      const tokens = totalTokens(event.payload.usage);
      return make(
        "detail",
        // An outside judge has no name in the town: its id is not one.
        // A call with nobody behind it (naming a district, tidying a notebook) is the tower's own.
        `Pizza ${event.payload.purpose === "heldout_grade" ? "for an outside judge " : event.actorId ? `for ${nameOf(event.actorId)} ` : ""}at ${towerName(event.towerId)}: ${tokens.toLocaleString("en-US")} tokens.`,
      );
    }
    case "call.failed":
      if (event.payload.willRetry) return null;
      // Dropped because the round was stopped: the stop has its own line.
      if (letGo(event.payload)) return null;
      // An answer in the wrong shape is said as that: the reason names fields of a form nobody here sees
      // ("X9PB.wow.reason: Too big"). Calls has it whole.
      return make(
        "detail",
        event.payload.kind === "invalid_output"
          ? `${event.actorId ? `${nameOf(event.actorId)}'s` : "A background check's"} answer couldn't be read, so it was left out.`
          : event.actorId
            ? `A call for ${nameOf(event.actorId)} failed. ${event.payload.message}`
            : `A background call failed. ${event.payload.message}`,
      );
    case "usage.limit_hit":
      // One model's day used up on a tower with another: it carries on, it doesn't stop.
      if (event.payload.model && event.payload.next)
        return make(
          "detail",
          `${towerName(event.towerId)} moves from ${event.payload.model} to ${event.payload.next}: the first model's free day is used up.`,
        );
      return make("milestone", `${towerName(event.towerId)} stops. ${event.payload.message}`);
    case "usage.limit_cleared":
      return make("milestone", `${towerName(event.towerId)} is open again.`);
    case "tower.status_changed": {
      if (event.payload.quiet) return null;
      const never = state.towers[event.towerId ?? ""]?.totals.calls === 0;
      if (event.payload.status === "open") {
        return never
          ? make("milestone", `${towerName(event.towerId)} is connected.`)
          : make("detail", `${towerName(event.towerId)} is open.`);
      }
      // One that was never connected has not stopped: a new town's feed began with two failures (2026-12-25).
      if (never && SETUP_STATUSES.includes(event.payload.status)) return null;
      const sign = towerSign(event.payload.status, event.payload.reason);
      // A limit already has its own milestone line (`usage.limit_hit`); don't say it twice.
      const limit = ["budget_frozen", "on_break", "closed_week"].includes(event.payload.status);
      return make(
        limit ? "detail" : "milestone",
        `${towerName(event.towerId)}: ${sign}. ${event.payload.reason}`,
      );
    }
    case "story.event":
      return make("milestone", event.payload.feedLine);
    case "agent.mood_changed":
      return event.payload.feedLine ? make("milestone", event.payload.feedLine) : null;
    // Nobody is hired or let go from a page (decision 590): each AI has its people.
    case "staff.hired":
    case "staff.fired":
      return null;
    case "tower.closed":
      return make("milestone", `${towerName(event.towerId)} has closed. Its ideas and records stay.`);
    case "staff.quit":
      return make("milestone", `${nameOf(event.actorId)} has left ${towerName(event.towerId)}.`);
    case "staff.promoted":
      return make(
        "milestone",
        `${nameOf(event.actorId)} is now ${/^[AEIOU]/.test(event.payload.title) ? "an" : "a"} ${event.payload.title}.`,
      );
    case "staff.demoted":
      return make("milestone", `${nameOf(event.actorId)} moves back to ${event.payload.title}.`);
    case "staff.moved":
      return make(
        "milestone",
        event.payload.reason === "poached"
          ? `${nameOf(event.actorId)} has gone to ${towerName(event.towerId)}. The notebook went too.`
          : `${nameOf(event.actorId)} moves to ${towerName(event.towerId)}, notebook and all.`,
      );
    // Raises, notices and their answers are only in towns from before decision 496.
    case "staff.raise_requested":
      return make("milestone", `${nameOf(event.actorId)} asks for a raise.`);
    case "staff.raise_answered":
      return make(
        "detail",
        event.payload.granted
          ? `${nameOf(event.actorId)} gets the raise.`
          : `${nameOf(event.actorId)} doesn't get the raise.`,
      );
    case "staff.notice_given":
      return make("milestone", event.payload.line);
    case "staff.notice_answered":
      return make(
        "milestone",
        event.payload.answer === "counter"
          ? `${nameOf(event.actorId)} takes the counter-offer and stays.`
          : event.payload.answer === "withdrawn"
            ? `${nameOf(event.actorId)} stays after all.`
            : `You let ${nameOf(event.actorId)} go.`,
      );
    case "staff.traits_changed":
      return make("detail", `${nameOf(event.actorId)} picks up a habit. ${event.payload.reason}`);
    case "tower.founded":
      return event.payload.custom ? make("milestone", `${event.payload.name} is founded.`) : null;
    case "tower.opened":
      return state.towers[event.towerId ?? ""]?.custom
        ? make("milestone", `${towerName(event.towerId)} opens its doors.`)
        : null;
    case "tower.data_use_changed":
      return make(
        "milestone",
        `${towerName(event.towerId)} is now marked "${event.payload.dataUse}": its provider's terms were read again.`,
      );
    case "tower.floor_added":
      return make("milestone", `${towerName(event.towerId)} adds floor ${event.payload.floors}.`);
    case "tower.upgraded":
      return make("detail", `${towerName(event.towerId)} gets air conditioning.`);
    case "notebook.updated": {
      const kept = event.payload.added.length + event.payload.edited.length;
      const gone = event.payload.removed.length;
      if (kept + gone === 0) return null;
      return make(
        "detail",
        `${nameOf(event.actorId)}'s notebook: ${kept} ${kept === 1 ? "lesson" : "lessons"} written, ${gone} dropped.`,
      );
    }
    case "notebook.lesson_restored":
      return make(
        "detail",
        event.payload.wasRemoved
          ? `You put lesson ${event.payload.lessonId} back in ${nameOf(event.actorId)}'s notebook.`
          : `You put back an earlier text of lesson ${event.payload.lessonId} in ${nameOf(event.actorId)}'s notebook.`,
      );
    case "season.ended": {
      const first = event.payload.standings[0];
      return make("milestone", seasonOver(first && towerName(first.towerId), first?.points ?? 0));
    }
    case "town.level_up":
      return make(
        "milestone",
        `The town has grown into ${withArticle(event.payload.name)}. New at this level: ${opensList(event.payload.opens)}.`,
      );
    case "town.ring_opened":
      return null;
    case "town.district_named":
      return make("detail", `A district gets its name: ${event.payload.name}.`);
    case "building.planned":
      return make(
        "milestone",
        `A plot is surveyed for “${event.payload.spec.name}”. Construction takes a few rounds.`,
      );
    case "building.progressed":
      return make(
        "detail",
        `“${state.buildings[event.payload.buildingId]?.spec.name ?? "A building"}” reaches the ${event.payload.stage} stage.`,
      );
    case "building.completed":
      return make(
        "milestone",
        `“${state.buildings[event.payload.buildingId]?.spec.name ?? "A building"}” is finished. The ribbon is cut.`,
      );
    case "brief.queued":
      return make(
        "detail",
        event.payload.front
          ? `Its round wrote nothing, so this brief is first in the queue again: ${event.payload.brief}.`
          : `You queued a brief: ${event.payload.brief}.`,
      );
    case "note.captured":
      // What it says stays off the feed: a note is private until its owner uses it.
      return make("detail", "A note came in from your phone. It waits on New round.");
    case "autoplay.changed":
      // Progress updates between rounds carry no reason and are not news.
      if (event.payload.reason === "") return null;
      return make(
        "milestone",
        event.payload.on
          ? `Autoplay starts. ${event.payload.reason}`
          : `Autoplay stops. ${event.payload.reason}`,
      );
    case "test.reviewed":
      return make("detail", `You wrote down what the test of “${title(event.payload.ideaId)}” taught you.`);
    case "outcome.logged":
      return make(
        "milestone",
        event.payload.decision === "kept"
          ? `You are keeping “${title(event.payload.ideaId)}” going. Its building on the test site gets an open sign.`
          : `You dropped “${title(event.payload.ideaId)}” after testing it. Its building on the test site gets a plaque: closed, lesson learned.`,
      );
    case "award.given":
      // A round's joke awards stay in the record and are not news: they help nobody with an idea
      // (decision 516).
      if (event.payload.kind === "silly") return null;
      // A round's awards are detail beside its places: the round's end is the one milestone of its
      // result (the audit's P2-3). A season's awards stay news.
      return make(
        event.payload.kind === "season" ? "milestone" : "detail",
        `${event.payload.award} goes to ${nameOf(event.actorId)}. ${event.payload.note}`,
      );
    case "agent.level_up":
      // A round's level-ups are in its summary on the Round page, so the feed's line is detail
      // there (the critique: each said twice); one outside a round is news.
      return make(
        event.roundId ? "detail" : "milestone",
        `${nameOf(event.actorId)} reaches level ${event.payload.level} as ${event.payload.title}.`,
      );
    case "text.style_checked":
      if (event.payload.action !== "accepted_miss") return null;
      return make(
        "detail",
        `${nameOf(event.actorId)}'s wording scored ${Math.round(event.payload.score)} on the style check and was kept.`,
      );
    case "idea.status_changed": {
      const words: Record<string, string> = {
        build: "You pressed Build on",
        shortlist: "You saved",
        shelve: "You shelved",
        reject: "You rejected",
        none: "You took your mark off",
      };
      return make("milestone", `${words[event.payload.status]} “${title(event.payload.ideaId)}”.`);
    }
    default:
      return null;
  }
}
