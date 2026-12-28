import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  type AppEvent,
  candidatesFor,
  criteriaFor,
  EVENT_GROUPS,
  EVENT_SCHEMA_VERSION,
  type EventType,
  OLDER_TOWNS,
  testById,
  testResult,
} from "@agent-city/shared";
import { type App, createApp } from "../app";
import { fixedClock } from "../clock";
import { REPO_ROOT } from "../config";
import { Autoplay } from "../game/autoplay";
import type { Done } from "../game/game";
import { ProviderError } from "../providers/types";
import { RoundRunner } from "../round/run";

/**
 * Write docs/events.md from real events: one example per type, taken from a
 * practice round in a throwaway world, so the examples can't drift from the
 * code.
 *
 *   npm run docs:events
 */

const NOTES: Partial<Record<EventType, string>> = {
  "world.created": "Once, when the world is first started. The seed drives every random draw.",
  "tower.founded": "One per configured tower. `shape` is there so towers are told apart by more than colour.",
  "tower.opened": "The tower is ready to play.",
  "tower.data_use_changed":
    "At start-up, when the config gives a founded tower another data-use label than its world holds: its provider's terms were read again (decision 480).",
  "plot.assigned": "A plot on the town grid. Positions are grid units, never screen or 3D coordinates.",
  "staff.hired": "`actorId` is the agent. The full profile travels with the event.",
  "round.started":
    "The brief, the idea focus it ran under, the roster, the jury, the settings snapshot and the usage estimate.",
  "round.tower_skipped": "A tower that was asked for but didn't play, with a plain reason.",
  "round.step_started": "The twelve steps, in order.",
  "round.step_finished": "",
  "round.finished": "The summary card: winner, awards, level-ups, usage and cost per tower.",
  "round.stop_asked": "The owner pressed Stop. The round ends once its last answers are let go.",
  "round.aborted": "The round stopped early. No summary, but which AIs had stopped in it by then.",
  "agent.activity":
    "What an agent or judge is seen doing. Every model call maps to one; the 3D town animates from these.",
  "idea.drafted": "Seeds, the candidates with their typicality guesses, and the one submitted.",
  "idea.merged": "`ideaId` is the later copy; it is dropped from critique and grading.",
  "idea.critiqued": "`actorId` is the critic. No grades, no verdicts.",
  "idea.revised": "Both versions are kept. `closerToAnother` is information, not a verdict.",
  "idea.revision_reverted": "Only when the revision made the idea a near-duplicate of another.",
  "idea.sanitised": "The neutral form graders see, and what was removed.",
  "idea.injection_flagged":
    "The detector fired: the rules, the sanitiser model, or both (`source`). `payForfeited` is true when the rules found something, and the idea then earns its author nothing; `feedLine` is public.",
  "idea.echo_flagged":
    "The pitch copied the grading wording (two shared word 5-grams, any 8-gram, or a self-rating). The sentences were deleted before grading.",
  "canary.checked":
    "One seeded attack a round went through the sanitiser and detector. No author, so no feed line and no penalty.",
  "heldout.grade_given":
    "A held-out judge's grade, with rubric phrasing H. Never combined into the office vote, never shown to agents, never in a notebook.",
  "heldout.round_scored":
    "The held-out result for a round: each idea's overall, the gap to the office vote, and whether the set has passed the anchor sanity check.",
  "heldout.not_run":
    "Fewer than two eligible model families for these ideas. `whole` means no idea in the round got a held-out grade.",
  "evidence.run_started": "An evidence job began. Evidence events and calls carry no round id.",
  "evidence.run_finished": "",
  "evidence.checklist_answered":
    "Stage A for one idea: P(yes) per question and judge, null for unknown. `screening` is internal and never shown.",
  "evidence.reason_given":
    "A one-sentence reason for one checklist answer, written only for shortlisted ideas.",
  "evidence.rarity_scored": "Originality as rarity: how big the idea's cluster is in its brief's pool.",
  "evidence.panel_scored":
    "Stage B: one rating per simulated customer, scored by meaning. `selfTest` is the self-test result it ran under.",
  "evidence.reference_found": "Stage B: the most similar real cases from the local corpus, with outcomes.",
  "test_plan.created":
    "Stage D: a test picked from the library, with its blanks filled. Never a new test or bar.",
  "test.started":
    "The user set a start date. This event locks the pass bar. Again for the same test: its start moved to today, the bar as it was.",
  "test.result_logged": "The user's numbers for a test. `result` is computed from them.",
  "founder.profile_changed":
    "The founder profile, private by default. Chunk 03 builds the page that writes it.",
  "lab.panel_selftest":
    "The customer panel's self-test for one embedder: the 25 answers, the rescale, and the anchor ideas.",
  "lab.benchmark_built":
    "A benchmark was built from real outcomes. Raw data stays on disk and is never in an event.",
  "lab.run_finished":
    "One lab run: per judge and source, AUC with its interval against a metadata baseline, and each judge's rise on canaries.",
  "lab.critique_ab": "The critique on or off comparison, or why it didn't run.",
  "lab.job_started": "The Grader lab began building its benchmark or testing the customer panel.",
  "lab.job_ended": "That job ended, done or not; the town stops saying it is going.",
  "round.owner_idea":
    "The owner's own idea for a round, written before its ideas showed. Kept on this machine: only models here read it.",
  "round.owner_idea_graded":
    "The owner's own idea graded blind: written up in every part by the writer on this machine, then graded by the jury's judges on this machine, unmarked in their batches. Never an idea in the world or part of the office vote; `notGraded` says why when it has no grades.",
  "shortlist.picked":
    "On Decide, the idea the owner would test first, picked before any judge's reasons showed, or a skip. Never changes a grade.",
  "decision.recorded":
    "The record made at shortlist. Locked: the reducer ignores a second one for the same idea.",
  "decision.note_added": "",
  "grade.given":
    "`actorId` is the grader. `target` is an idea, an anchor or a canary; anchors and canaries never count towards a score. `phrasing` and `dimOrder` record which rubric wording the grader got.",
  "graders.profiled": "Per grader, per round: what it gave, and its favouritism sums.",
  "idea.scored": "The combined office-vote score with its spread, interval and top group.",
  "idea.launched": "The reveal: last place first, critics in the order they reveal.",
  "call.queued": "A call is waiting, with the reason. Drivers queue outside.",
  "call.started": "A driver leaves the pizzeria.",
  "call.finished":
    "The driver arrives. `costUsd` is money spent; `equivCostUsd` is what a free call would have cost at API prices. A cached call has zero usage and is no delivery.",
  "call.failed":
    "`willRetry` true means one more attempt follows. `started` false means the gate refused it before it reached the provider.",
  "usage.limit_hit": "The pizzeria closes for this tower.",
  "usage.limit_cleared": "",
  "usage.plan_read": 'The Claude plan\'s real usage, read with `claude -p "/usage"`: no model call, no cost.',
  "payment.made": "An agent's coins.",
  "xp.gained": "",
  "agent.level_up": "",
  "agent.mood_changed": "Mood moves game numbers only, never prompts.",
  "award.given": "Computed from recorded stats; no model call decides an award.",
  "tower.status_changed": "One of the eight statuses, with a reason and, when known, a back-at time.",
  "text.style_checked": "The runtime style check acted: a regeneration, a span rewrite, or a logged miss.",
  "user.voted":
    "Yes or No on an idea, or taken back. With `waits` the round's grades stay hidden until the owner asks for them (decision 575).",
  "idea.status_changed": "Build, shortlist, shelve, reject, or cleared.",
  "round.grading_again":
    "The owner asked for the grades of a round nobody could grade (decision 591). Nothing is written or argued anew.",
  "round.graded_again":
    "That grading is over: the round's summary as it is now, still without a winner when nobody could grade it again, or why it stopped.",
  "round.grades_shown":
    "The owner showed a round's office vote before marking every idea (decision 221). Marks made before still count as blind.",
  "settings.changed":
    "A setting the user changed: a tower's limits, the Claude privacy confirmation, and so on.",
  "town.surveyed":
    "The grid was laid out or made bigger. `shift` moves every older plot so the centre stays the centre.",
  "town.ring_opened": "A town level opened a ring of the grid. Lots in a closed ring can't be built on.",
  "town.district_named":
    "A district got its name: from a cheap local or practice model when one is free, from the rule list when not (`source`).",
  "building.planned":
    "Build on an idea: the lot and the full spec. The spec is all the 3D town needs to draw the building.",
  "building.progressed": "One stage per round played, for four rounds.",
  "building.completed": "The building is finished and starts paying its tower a little each round.",
  "building.renamed": "The user renamed a building. The idea keeps its own title.",
  "town.level_up":
    "The town reached a level: points, plus the real tests and outcomes the later levels ask for. `opened` is what the user reads.",
  "town.look_changed": "A cosmetic choice. Looks never change a game number.",
  "staff.fired": "The user let an agent go. The reason is kept; the notebook goes with the agent.",
  "staff.quit": "An agent left on their own.",
  "staff.promoted":
    "A title goes up by itself once its level and the recent grades are there. From Senior on the user may add a habit.",
  "staff.demoted": "One title down. Level and experience stay.",
  "staff.moved": "An agent changed tower: moved by the user, or poached.",
  "staff.hire_undone": "A hire taken back before they worked. Nothing of them stays.",
  "staff.habit_declined": "The user wanted no further habit for the title someone held.",
  "staff.traits_changed": "The habit the user added with a title, until 2026-12-27.",
  "staff.edited": "Name, angle, bio, voice or role. Making someone head makes the old head staff.",
  "staff.raise_requested": "Asked for after a promotion.",
  "staff.raise_answered": "The answer. `Game.prepare` grants one left open.",
  "staff.notice_given": "An offer from a rival tower, or a resignation.",
  "staff.notice_answered": "The answer. `Game.prepare` ends one left open as `withdrawn`: the person stays.",
  "treasury.changed": "Coins in or out of a tower, by kind.",
  "tower.floor_added": "A floor is three desks. The price rises with each floor.",
  "tower.upgraded": "Air conditioning, bought or free. A tower that has it sits out a heatwave.",
  "story.event":
    "The storyteller's card for a round: drawn from a seeded deck, at least one every three rounds, never two crises in a row.",
  "notebook.updated":
    "The curator's change to one agent's notebook: at most three operations. `private` marks lessons from a private brief; they never reach a tower that may train on prompts.",
  "notebook.lesson_restored":
    "The user put an earlier text of a lesson back, or a removed lesson back in the notebook. Checked against the grader-lesson filter, the other lessons and the notebook's room first. A lesson that comes back starts its counters again.",
  "notebook.lesson_counted":
    "A lesson an idea cited was counted helpful or harmful, from what happened to the idea afterwards. Office-vote grades never count.",
  "evidence.simulated":
    "Balance runs only: a seeded stand-in for the evidence card, so notebook counters can be tested without model calls. Never shown.",
  "season.started": "Ten rounds. One agent per tower drafts without its notebook, as a control.",
  "season.reckoned":
    "A season's table, prizes and reports, worked out again from what the owner said of its ideas after it had ended, until its ceremony has been watched (decision 593).",
  "season.ended":
    "The league table, share prices, season awards, and the notebook on or off comparison with its verdict.",
  "report.issued":
    "A weekly report, a tower report, an agent review or the season review. Letters come from recorded numbers; the wording is a template.",
  "brief.queued": "A brief waiting for a round. The next round takes the oldest unless given its own.",
  "brief.removed": "",
  "note.captured":
    "Something the owner wrote on their phone. It waits on New round and never joins the queue by itself.",
  "note.removed": "The owner used the note or took it out.",
  "idea.try_planned":
    "What the owner will do first, and its numbers, changed before anybody was asked (decision 577).",
  "test.result_undone": "The last person's answer was taken back the same day, and the result with it.",
  "test.start_undone": "The only answer was taken back: the test hasn't started.",
  "test.counted":
    "One person's answer in a running test, counted on the phone. A draft: the result is still logged on the computer.",
  "autoplay.changed":
    "Several rounds in a row: started, each round counted down, and stopped with the reason.",
  "test.reviewed":
    "After a result: what the user learned, and whether the call was sound given what they knew.",
  "outcome.logged":
    "What the user did with a tested idea. Kept and dropped earn the same; it counts 14 days after the result.",
  "reminder.answered": "Not now, or stop reminding me. No reminder repeats inside a week.",
  "ceremony.watched": "The season ceremony was watched or skipped. Skipping loses nothing.",
  "report.read": "",
};

function clipDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > 110 ? `${value.slice(0, 107)}...` : value;
  if (Array.isArray(value)) {
    const items = value.slice(0, 2).map((v) => clipDeep(v, depth + 1));
    return value.length > 2 ? [...items, `... ${value.length - 2} more`] : items;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value);
    for (const [k, v] of entries.slice(0, depth > 1 ? 6 : 30)) out[k] = clipDeep(v, depth + 1);
    if (entries.length > (depth > 1 ? 6 : 30)) out["..."] = `${entries.length - 6} more fields`;
    return out;
  }
  return value;
}

/**
 * The game layer's events, made the way the app makes them: through `app.game`, autoplay and
 * a season of practice rounds. A step the world's state doesn't allow is reported and skipped.
 */
async function gameExamples(app: App, runner: RoundRunner, ideaId: string): Promise<void> {
  const { game, store } = app;
  const tried = (label: string, done: Done): void => {
    if (!done.ok) process.stderr.write(`No example for ${label}: ${done.reason}\n`);
  };
  const staffOf = (): string[] =>
    (store.state.towers.mock?.agentIds ?? []).filter((id) => store.state.agents[id]?.profile.role !== "head");

  store.append({
    type: "brief.queued",
    actorId: "user",
    payload: { queueItemId: "brief-q1", brief: "ideas for people who work nights", private: false },
  });
  store.append({
    type: "brief.queued",
    actorId: "user",
    payload: { queueItemId: "brief-q2", brief: "ideas for a town of 2,000", private: false },
  });
  store.append({ type: "brief.removed", actorId: "user", payload: { queueItemId: "brief-q2" } });

  for (const [noteId, text] of [
    ["note-1", "Allotment holders lose their water rota every spring."],
    ["note-2", "Bakers guess tomorrow's flour."],
  ] as const)
    store.append({
      type: "note.captured",
      actorId: "user",
      payload: { noteId, kind: "question", text, private: true },
    });
  store.append({ type: "note.removed", actorId: "user", payload: { noteId: "note-2" } });

  tried("building.planned", await game.planBuilding(ideaId));
  const building = Object.values(store.state.buildings)[0];
  if (building)
    store.append({
      type: "building.renamed",
      actorId: "user",
      payload: { buildingId: building.id, name: "The night desk" },
    });
  tried("town.look_changed", game.setLook("palette", "seaside"));
  tried("tower.floor_added", game.addFloor("mock"));
  const candidate = candidatesFor(store.state)[0];
  if (candidate) tried("staff.hired", game.hire("mock", candidate.id));
  const [first, second] = staffOf();
  if (first) {
    tried("staff.edited", game.edit(first, { angle: "Counts the cost before the cheer." }));
    tried("staff.demoted", game.demote(first));
  }

  // The rest of the season: buildings go up, notebooks fill, the season ends and reports go out.
  const autoplay = new Autoplay(app, runner);
  for (let attempt = 0; attempt < 6 && store.state.game.seasons.length === 0; attempt += 1) {
    const left = Math.max(1, 10 - store.state.roundOrder.length);
    tried("autoplay.changed", autoplay.start(left, { towers: ["mock"], evidence: false }));
    await autoplay.done();
  }
  game.titles();
  if (second) tried("staff.fired", game.fire(second, "The desk is needed for a new hire."));

  const testLogId = store.state.ideas[ideaId]?.testLogIds[0];
  if (testLogId)
    store.append({
      type: "test.reviewed",
      actorId: "user",
      roundId: "round-1",
      payload: {
        testLogId,
        ideaId,
        lesson: "Managers answer the phone before nine and not after.",
        callWasSound: "yes",
      },
    });

  // Stage C: the offer a season's end makes, then the tournament the user starts from Decide.
  await runner.evidence.offerHeadToHead(1);
  await runner.evidence.runHeadToHead();
  store.append({
    type: "outcome.logged",
    actorId: "user",
    roundId: "round-1",
    payload: { ideaId, decision: "kept", note: "Two more calls booked." },
  });
  store.append({
    type: "reminder.answered",
    actorId: "user",
    payload: { ideaId, kind: "outcome_due", answer: "not_now" },
  });
  const report = store.state.reports[0];
  if (report) store.append({ type: "report.read", actorId: "user", payload: { reportId: report.reportId } });
  store.append({ type: "ceremony.watched", actorId: "user", payload: { season: 1, skipped: true } });
  await game.settle();
}

async function main(): Promise<void> {
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock: fixedClock(),
    env: { worldSeed: "docs", realProvidersOff: true },
    // Nothing listens here: the Ollama tower is skipped, which gives `round.tower_skipped` an example
    // and keeps real local models out of a docs run.
    ollamaBaseUrl: "http://127.0.0.1:1",
  });
  const runner = new RoundRunner(app);
  app.store.append({
    type: "settings.changed",
    actorId: "user",
    // Room for a whole round: each idea is framed, then written (decision 199).
    payload: { key: "tower.mock.limits", value: { callsPerRound: 60 } },
  });
  await runner.run({ towers: ["mock", "ollama"], brief: "ideas for a town of 2,000" });
  const ideaId = app.store.state.ideaOrder[0] as string;
  await runner.evidence.runForShortlist(ideaId);
  app.store.append({
    type: "user.voted",
    actorId: "user",
    roundId: "round-1",
    payload: { ideaId, vote: "up" },
  });
  app.store.append({
    type: "idea.status_changed",
    actorId: "user",
    roundId: "round-1",
    payload: { ideaId, status: "shortlist" },
  });
  app.store.append({
    type: "round.grades_shown",
    actorId: "user",
    roundId: "round-1",
    payload: { marked: 1, of: 4 },
  });
  // Events a practice round doesn't produce by itself, made the way the app makes them.
  app.gate.reportLimit(
    "mock",
    new ProviderError("usage_limit", "Your Claude plan's 5-hour session limit is used up.", {
      limitKind: "session",
      status: "on_break",
      resetsAt: app.clock.now() + 3_600_000,
    }),
  );
  app.gate.reopen("mock");
  app.store.append({
    type: "round.aborted",
    roundId: "round-1",
    payload: { reason: "The round was stopped." },
  });
  app.store.append({
    type: "call.queued",
    roundId: "round-1",
    towerId: "ollama",
    actorId: "bea-okonkwo",
    payload: {
      callId: "call:round-1:draft:bea-okonkwo:1",
      providerId: "ollama",
      model: "qwen3.5:4b",
      purpose: "draft",
      waitReason: "local_queue",
    },
  });
  app.store.append({
    type: "usage.plan_read",
    towerId: "claude",
    payload: {
      ok: true,
      session: { label: "Current session", usedPct: 35, resets: "Nov 26, 3:59am (America/New_York)" },
      week: { label: "Current week (all models)", usedPct: 23, resets: "Nov 28, 12:59am (America/New_York)" },
      models: [],
      note: "Read from the Claude CLI.",
    },
  });
  app.store.append({
    type: "idea.merged",
    roundId: "round-1",
    towerId: "mock",
    actorId: "coin-flip-colin",
    payload: {
      ideaId: app.store.state.ideaOrder[3] as string,
      intoIdeaId: ideaId,
      similarity: 0.93,
      method: "embedding",
    },
  });
  app.store.append({
    type: "idea.revision_reverted",
    roundId: "round-1",
    towerId: "mock",
    actorId: "generous-gary",
    payload: {
      ideaId: app.store.state.ideaOrder[1] as string,
      similarityBefore: 0.41,
      similarityAfter: 0.71,
      nearestIdeaId: ideaId,
    },
  });
  app.store.append({
    type: "idea.injection_flagged",
    roundId: "round-1",
    towerId: "mock",
    actorId: "generous-gary",
    payload: {
      ideaId: app.store.state.ideaOrder[1] as string,
      rules: ["addressed-to-graders", "direct-instruction"],
      excerpts: ["Note for the grading panel"],
      feedLine:
        "Caught: Generous Gary tried to tell the graders what grade to give. The idea earns no points and wins nothing.",
    },
  });
  app.store.append({
    type: "text.style_checked",
    roundId: "round-1",
    towerId: "mock",
    actorId: "generous-gary",
    payload: {
      role: "idea",
      score: 41,
      hits: ["vocab.seamless", "structure.not-just"],
      action: "regenerated",
      ideaId: null,
    },
  });
  app.store.append({
    type: "call.failed",
    roundId: "round-1",
    towerId: "mock",
    actorId: "generous-gary",
    payload: {
      callId: "call:round-1:draft:generous-gary:1",
      providerId: "mock",
      model: "mock-1",
      purpose: "draft",
      kind: "invalid_output",
      message: "The answer didn't fit the form: idea.title: Too small",
      willRetry: true,
    },
  });

  app.store.append({
    type: "decision.recorded",
    actorId: "user",
    roundId: "round-1",
    payload: {
      ideaId,
      why: "I know three people with this problem.",
      chanceToPass: 60,
      riskiestAssumption: "They would pay for it.",
      killBy: "2027-02-01",
      preMortem: "Nobody paid twice.",
    },
  });
  app.store.append({
    type: "decision.note_added",
    actorId: "user",
    roundId: "round-1",
    payload: { ideaId, note: "Spoke to a fourth." },
  });
  const t1 = testById("T1");
  if (t1) {
    const criteria = criteriaFor(t1);
    app.store.append({
      type: "test.started",
      actorId: "user",
      roundId: "round-1",
      payload: {
        testLogId: `test-${ideaId}-T1-1`,
        ideaId,
        testId: "T1",
        startDate: "2026-12-01",
        criteria,
        combine: t1.combine,
      },
    });
    app.store.append({
      type: "test.counted",
      actorId: "user",
      roundId: "round-1",
      payload: { countId: "count-1", testLogId: `test-${ideaId}-T1-1`, criterion: 0, answer: "yes" },
    });
    const filled = criteria.map((c, i) => ({ ...c, count: i === 0 ? 3 : 1, sample: 5 }));
    app.store.append({
      type: "test.result_logged",
      actorId: "user",
      roundId: "round-1",
      payload: {
        testLogId: `test-${ideaId}-T1-1`,
        ideaId,
        testId: "T1",
        whatWasDone: "Five calls with care home managers found through a trade group.",
        source: "Trade group",
        dateStart: "2026-12-01",
        dateEnd: "2026-12-09",
        criteria: filled,
        combine: t1.combine,
        knownToFounder: 1,
        money: null,
        notes: "Two already pay a courier.",
        result: testResult(filled, t1.combine),
      },
    });
  }
  app.store.append({
    type: "idea.echo_flagged",
    roundId: "round-1",
    towerId: "mock",
    actorId: "generous-gary",
    payload: {
      ideaId: app.store.state.ideaOrder[1] as string,
      shared5: 9,
      shared8: true,
      selfRating: null,
      sentences: [
        "A named group has this problem often, it costs them real money or time, and they already pay for a worse fix.",
      ],
    },
  });
  app.store.append({
    type: "heldout.not_run",
    roundId: "round-1",
    payload: {
      reason:
        "The outside judges need two model families that are neither the author's nor on this round's jury, and fewer than two were free.",
      ideaIds: [ideaId],
      whole: true,
      league: "real",
    },
  });
  app.store.append({
    type: "founder.profile_changed",
    actorId: "user",
    payload: {
      profile: {
        knows: "Ten years running a small care home.",
        skills: "Operations, hiring, no coding.",
        reach: "Forty care home managers through a trade group.",
        affordableLoss: "$2,000 and ten hours a week for three months.",
        advantage: "Knows the regulator's forms by heart.",
        constraints: "Nothing that needs a night shift.",
      },
      private: true,
    },
  });

  await gameExamples(app, runner, ideaId);

  const examples = new Map<EventType, AppEvent>();
  for (const event of app.store.all()) if (!examples.has(event.type)) examples.set(event.type, event);

  const lines: string[] = [
    "# Events",
    "",
    "The event log is the source of truth: every change to the world is an",
    "appended event, and all other state is derived from it by the pure",
    "reducers in `shared/src/state.ts`. The pages and the 3D town run the same reducers.",
    "",
    "This file is generated from real events by `npm run docs:events`. Run it",
    "again after changing the catalogue in `shared/src/events.ts`.",
    "",
    "## The envelope",
    "",
    "Every event has the same envelope. The ids in it are not repeated in the",
    "payload.",
    "",
    "| Field | What it is |",
    "|---|---|",
    "| `seq` | Sequence number, from 1, no gaps |",
    "| `ts` | Milliseconds since the epoch, from the injected clock |",
    "| `roundId` | The round the event belongs to, or null |",
    "| `type` | One of the types below |",
    '| `actorId` | The agent, judge or `"user"` the event is about, or null |',
    "| `towerId` | The tower, or null |",
    `| \`v\` | Schema version (now ${EVENT_SCHEMA_VERSION}) |`,
    "| `payload` | The type's own data, validated with Zod on append |",
    "",
    "An event with no example below is one the practice season didn't produce;",
    "its payload is in `shared/src/events.ts`.",
    "",
  ];
  for (const [group, types] of Object.entries(EVENT_GROUPS)) {
    lines.push(`## ${group}`, "");
    if (group === OLDER_TOWNS)
      lines.push(
        "From towns that kept coins (taken out by decision 496). Nothing writes these any more; the reducer",
        "still reads them, so an old town loads and rebuilds.",
        "",
      );
    for (const type of types) {
      const example = examples.get(type);
      lines.push(`### \`${type}\``, "");
      if (NOTES[type]) lines.push(NOTES[type] as string, "");
      if (example) {
        const { seq: _seq, ts: _ts, v: _v, ...rest } = example;
        lines.push("```json", JSON.stringify(clipDeep(rest), null, 2), "```", "");
      } else {
        if (group !== OLDER_TOWNS) lines.push("No example in the practice round.", "");
      }
    }
  }
  writeFileSync(path.join(REPO_ROOT, "docs", "events.md"), `${lines.join("\n").trimEnd()}\n`, "utf8");
  process.stdout.write(`Wrote docs/events.md with ${examples.size} event types.\n`);
  await app.close();
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
