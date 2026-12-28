import { pizzasFor, totalTokens } from "../domain";
import type { AppEvent, PayloadOf } from "../events";
import { endsTest } from "../evidence/testplans";
import { asPractice } from "../practice-name";
import type { AgentState, IdeaState, TowerState, WorldState } from "../state";
import { BALANCE } from "./balance";
import { moodOf } from "./mood";
import { reminderAnswer } from "./myideas";
import type { StoryType } from "./storyteller";
import {
  grantActivityPoints,
  grantOutcomePoints,
  grantProfilePoints,
  grantShortlistPoints,
  grantTestPoints,
  residentsOf,
} from "./town";

/** How many of the phone's note ids are remembered, so that one sent twice is kept once. */
const PHONE_NOTE_IDS_KEPT = 500;

/**
 * The game layer's part of the reducer: staff, money, mood, notebooks,
 * seasons, reports, buildings and town points. `applyEvent` in ../state.ts
 * calls this after its own switch, for every event. Deterministic; mutates.
 */

export interface SeasonRecord extends Omit<PayloadOf<"season.ended">, never> {
  endedAt: number;
}

export interface GameState {
  /** The season in play, from 1. */
  season: number;
  /** The last season a `season.started` was recorded for. 0 before the first round. */
  startedSeason: number;
  /** This season's notebook-off control agents, by tower. */
  notebookOff: Record<string, string>;
  seasons: SeasonRecord[];
  story: {
    /** The last event drawn, for "never two crises in a row" and "one every three rounds". */
    last: { round: number; type: StoryType } | null;
    /** The event in force in the round that is running or just ran. */
    current: {
      roundId: string | null;
      round: number;
      eventId: string;
      towerId: string | null;
      agentId: string | null;
      rivalTowerId: string | null;
    } | null;
    log: Array<{ round: number; eventId: string; name: string; type: StoryType; text: string }>;
  };
  /** Effects that last past one round: a tower's offsite. */
  effects: Array<{ kind: "offsite"; towerId: string | null; untilRound: number }>;
}

export const STORY_LOG_KEPT = 60;

export function emptyGame(): GameState {
  return {
    season: 1,
    startedSeason: 0,
    notebookOff: {},
    seasons: [],
    story: { last: null, current: null, log: [] },
    effects: [],
  };
}

/** The round that is running, or the last one that ran: the clock that mood and effects count in. */
export function roundNumberNow(state: WorldState): number {
  return state.roundOrder.length;
}

function note(state: WorldState, agent: AgentState, ts: number, text: string, kind?: "level"): void {
  agent.history.push({ ts, round: roundNumberNow(state), text, ...(kind ? { kind } : {}) });
  if (agent.history.length > 40) agent.history.splice(0, agent.history.length - 40);
}

/** Agents plus the residents of completed buildings. It never shrinks. */
function refreshPopulation(state: WorldState): void {
  const agents = Object.values(state.agents).filter((a) => a.active).length;
  const residents = Object.values(state.buildings)
    .filter((b) => b.stage === "complete")
    .reduce((sum, b) => sum + residentsOf(b.spec.archetype), 0);
  state.town.population = Math.max(state.town.population, agents + residents);
}

function leave(state: WorldState, agent: AgentState, ts: number): void {
  agent.active = false;
  agent.leftAt = ts;
  agent.notice = null;
  agent.pendingRaise = null;
  const tower = state.towers[agent.towerId];
  if (tower) tower.agentIds = tower.agentIds.filter((id) => id !== agent.id);
}

/** A report as the town keeps it: without what older ones said of coins, and practice under its own name. */
const asFiled = (paper: PayloadOf<"report.issued">): PayloadOf<"report.issued"> => ({
  ...paper,
  title: asPractice(paper.title),
  line: asPractice(paper.line),
  statement: paper.statement === null ? null : asPractice(paper.statement),
  // Two rows about coins, in tower reports from before decision 496.
  sections: paper.sections.filter((s) => s.section !== "Revenue"),
  facts: paper.facts
    .filter((f) => f.label !== "Treasury")
    .map((f) => ({ ...f, label: asPractice(f.label), value: asPractice(f.value) })),
});

export function applyGameEvent(state: WorldState, event: AppEvent): void {
  const tower: TowerState | undefined = event.towerId ? state.towers[event.towerId] : undefined;
  const agent: AgentState | undefined = event.actorId ? state.agents[event.actorId] : undefined;
  const now = roundNumberNow(state);

  switch (event.type) {
    case "tower.founded":
      if (tower) tower.sharePrice = [BALANCE.sharePrice.start];
      break;

    case "staff.hired":
      if (agent)
        note(state, agent, event.ts, `Joined ${tower?.name ?? "the tower"} as ${agent.profile.title}.`);
      refreshPopulation(state);
      break;

    case "tower.closed":
      for (const id of [...(tower?.agentIds ?? [])]) {
        const a = state.agents[id];
        if (!a) continue;
        note(state, a, event.ts, `Left when ${tower?.name ?? "the tower"} closed.`);
        leave(state, a, event.ts);
      }
      break;

    case "staff.fired":
      if (agent) {
        note(state, agent, event.ts, `Let go. ${event.payload.reason}`.trim());
        leave(state, agent, event.ts);
      }
      break;

    case "staff.quit":
      if (agent) {
        note(state, agent, event.ts, `Left. ${event.payload.reason}`.trim());
        leave(state, agent, event.ts);
      }
      break;

    case "staff.hire_undone":
      if (agent) {
        const from = state.towers[agent.towerId];
        if (from) from.agentIds = from.agentIds.filter((id) => id !== agent.id);
        delete state.agents[agent.id];
        refreshPopulation(state);
      }
      break;

    case "staff.promoted":
    case "staff.demoted":
      if (agent) {
        if (event.type === "staff.demoted") agent.movedBackAt = agent.level;
        else delete agent.movedBackAt;
        agent.profile = { ...agent.profile, title: event.payload.title };
        note(
          state,
          agent,
          event.ts,
          `${event.type === "staff.promoted" ? "Promoted" : "Moved back"} from ${event.payload.fromTitle} to ${event.payload.title}.`,
        );
      }
      break;

    case "staff.moved":
      if (agent && tower) {
        const from = state.towers[event.payload.fromTowerId];
        if (from) from.agentIds = from.agentIds.filter((id) => id !== agent.id);
        if (!tower.agentIds.includes(agent.id)) tower.agentIds.push(agent.id);
        agent.towerId = tower.id;
        // Only the move a notice asked for settles it. `Game.move` refuses while one is pending.
        if (event.payload.reason === "poached") agent.notice = null;
        // A head is a role in one tower; whoever arrives joins as staff.
        agent.profile = { ...agent.profile, role: "staff" };
        note(state, agent, event.ts, `Moved from ${from?.name ?? "another tower"} to ${tower.name}.`);
      }
      break;

    case "staff.traits_changed":
      if (agent) {
        agent.profile = { ...agent.profile, traits: event.payload.traits };
        note(
          state,
          agent,
          event.ts,
          `Traits are now ${event.payload.traits.join(", ")}. ${event.payload.reason}`,
        );
      }
      break;

    case "staff.edited":
      if (agent) {
        const { role, ...rest } = event.payload;
        agent.profile = { ...agent.profile, ...rest, ...(role ? { role } : {}) };
        if (role === "head" && tower) {
          // One head per tower: the old head steps down to staff.
          for (const id of tower.agentIds) {
            const other = state.agents[id];
            if (other && other.id !== agent.id && other.profile.role === "head")
              other.profile = { ...other.profile, role: "staff" };
          }
        }
      }
      break;

    case "staff.raise_requested":
      if (agent) agent.pendingRaise = { ...event.payload, round: now };
      break;

    case "staff.raise_answered":
      if (agent) {
        agent.pendingRaise = null;
        note(state, agent, event.ts, event.payload.granted ? "Raise granted." : "Raise turned down.");
      }
      break;

    case "staff.notice_given":
      if (agent) agent.notice = { ...event.payload, round: now };
      break;

    case "staff.notice_answered":
      if (agent) {
        agent.notice = null;
        if (event.payload.answer === "counter") note(state, agent, event.ts, "Stayed after a counter-offer.");
      }
      break;

    case "agent.mood_changed":
      if (agent) {
        // The same cause doesn't pile up: a second award of the same name renews the first.
        agent.moodEffects = agent.moodEffects.filter((e) => e.reason !== event.payload.reason);
        agent.moodEffects.push({
          delta: event.payload.delta,
          reason: event.payload.reason,
          untilRound: now + Math.max(0, event.payload.rounds),
          since: now,
        });
        agent.mood = moodOf(agent.moodEffects, now);
      }
      break;

    case "round.started": {
      const number = event.payload.number;
      for (const a of Object.values(state.agents)) {
        a.moodEffects = a.moodEffects.filter((e) => e.untilRound >= number);
        a.mood = moodOf(a.moodEffects, number);
      }
      for (const entry of event.payload.roster) {
        const a = state.agents[entry.agentId];
        if (!a) continue;
        a.roundsInARow = a.lastRoundWorked === number - 1 ? a.roundsInARow + 1 : 1;
        a.lastRoundWorked = number;
      }
      state.game.effects = state.game.effects.filter((e) => e.untilRound >= number);
      state.game.story.current = null;
      if (event.payload.queueItemId)
        state.briefQueue = state.briefQueue.filter((q) => q.queueItemId !== event.payload.queueItemId);
      break;
    }

    case "round.finished":
      grantActivityPoints(state.town, event.ts, "round");
      break;

    case "idea.drafted":
      if (agent) {
        for (const lessonId of event.payload.lessonsUsed ?? []) {
          const lesson = agent.notebook.find((l) => l.id === lessonId);
          if (lesson) lesson.uses += 1;
        }
      }
      break;

    case "idea.scored": {
      const idea = state.ideas[event.payload.ideaId];
      const author = idea ? state.agents[idea.agentId] : undefined;
      if (author) {
        author.recentScores.push({ round: now, score: event.payload.score.overall });
        if (author.recentScores.length > 6) author.recentScores.splice(0, author.recentScores.length - 6);
      }
      break;
    }

    case "xp.gained":
      if (agent && !event.payload.late) agent.seasonXp += event.payload.amount;
      break;

    case "agent.level_up":
      if (agent) note(state, agent, event.ts, `Reached level ${event.payload.level}.`, "level");
      break;

    case "agent.activity":
      if (tower) tower.lastActivityAt = event.ts;
      break;

    case "call.finished": {
      if (event.payload.cached) break;
      const tokens = totalTokens(event.payload.usage);
      if (agent) agent.pizzas += pizzasFor(tokens);
      if (tower) {
        tower.lastActivityAt = event.ts;
        if (event.payload.durationMs > 0) {
          tower.speed.tokens += event.payload.usage.output + event.payload.usage.reasoning;
          tower.speed.ms += event.payload.durationMs;
        }
      }
      break;
    }

    // An older town's treasury is read past: nothing costs coins (decision 496).
    case "treasury.changed":
      break;

    case "tower.floor_added":
      if (tower) tower.floors = event.payload.floors;
      break;

    case "tower.upgraded":
      if (tower && !tower.upgrades.includes(event.payload.upgrade))
        tower.upgrades.push(event.payload.upgrade);
      break;

    case "tower.opened":
      if (tower) tower.opensAfterRound = null;
      break;

    case "story.event": {
      const p = event.payload;
      state.game.story.last = { round: now, type: p.kind };
      state.game.story.current = {
        roundId: event.roundId,
        round: now,
        eventId: p.eventId,
        towerId: event.towerId,
        agentId: event.actorId,
        rivalTowerId: p.rivalTowerId,
      };
      state.game.story.log.push({
        round: now,
        eventId: p.eventId,
        name: p.name,
        type: p.kind,
        text: p.feedLine,
      });
      if (state.game.story.log.length > STORY_LOG_KEPT)
        state.game.story.log.splice(0, state.game.story.log.length - STORY_LOG_KEPT);
      if (p.eventId === "team_offsite")
        state.game.effects.push({
          kind: "offsite",
          towerId: event.towerId,
          untilRound: now + BALANCE.story.offsiteRounds - 1,
        });
      break;
    }

    case "notebook.updated":
      if (agent) {
        const p = event.payload;
        for (const r of p.removed) agent.notebook = agent.notebook.filter((l) => l.id !== r.lessonId);
        for (const e of p.edited) {
          const lesson = agent.notebook.find((l) => l.id === e.lessonId);
          if (lesson) {
            lesson.text = e.text;
            // An edit made from private material makes the whole lesson private.
            if (p.private) lesson.private = true;
          }
        }
        for (const a of p.added) {
          agent.notebook.push({
            id: a.lessonId,
            text: a.text,
            helpful: 0,
            harmful: 0,
            uses: 0,
            addedRound: now,
            ...(p.private ? { private: true } : {}),
          });
          const seq = Number(a.lessonId.replace(/^L/, ""));
          if (Number.isFinite(seq)) agent.notebookSeq = Math.max(agent.notebookSeq, seq + 1);
        }
      }
      break;

    case "notebook.lesson_restored":
      if (agent) {
        const p = event.payload;
        const lesson = agent.notebook.find((l) => l.id === p.lessonId);
        if (lesson) {
          // An earlier text of a lesson still there: its counters stay, its privacy is the text's.
          lesson.text = p.text;
          if (p.private) lesson.private = true;
          else delete lesson.private;
        } else {
          // A removed lesson back in: it starts again, so the counters that took it out don't put
          // it straight back out.
          agent.notebook.push({
            id: p.lessonId,
            text: p.text,
            helpful: 0,
            harmful: 0,
            uses: 0,
            addedRound: now,
            ...(p.private ? { private: true } : {}),
          });
        }
      }
      break;

    case "notebook.lesson_counted": {
      if (agent) {
        const lesson = agent.notebook.find((l) => l.id === event.payload.lessonId);
        if (lesson) {
          lesson.helpful += event.payload.helpful;
          lesson.harmful += event.payload.harmful;
        }
      }
      const idea = state.ideas[event.payload.ideaId];
      if (idea && !idea.lessonsCounted.includes(event.payload.reason))
        idea.lessonsCounted.push(event.payload.reason);
      break;
    }

    case "evidence.simulated": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) idea.simulated = { screening: event.payload.screening, panelMean: event.payload.panelMean };
      break;
    }

    case "season.started":
      state.game.season = event.payload.season;
      state.game.startedSeason = event.payload.season;
      state.game.notebookOff = event.payload.notebookOff;
      break;

    case "season.ended": {
      state.game.seasons.push({ ...event.payload, endedAt: event.ts });
      for (const row of event.payload.standings) {
        const t = state.towers[row.towerId];
        if (t) {
          t.sharePrice.push(row.sharePrice);
        }
      }
      for (const a of Object.values(state.agents)) a.seasonXp = 0;
      grantActivityPoints(state.town, event.ts, "season");
      break;
    }

    case "season.reckoned": {
      const { season, standings, awards, reports } = event.payload;
      const record = state.game.seasons.find((s) => s.season === season);
      if (!record) break;
      // A prize that goes to somebody else now is no longer in its first holder's file.
      for (const was of record.awards) {
        const holder = was.agentId ? state.agents[was.agentId] : undefined;
        if (!holder || awards.some((a) => a.award === was.award && a.agentId === was.agentId)) continue;
        const at = holder.awards.findLastIndex((a) => a.kind === "season" && a.award === was.award);
        if (at >= 0) holder.awards.splice(at, 1);
      }
      for (const row of standings) {
        const prices = state.towers[row.towerId]?.sharePrice;
        const seasons = state.game.seasons.filter(
          (s) => s.season <= season && s.standings.some((r) => r.towerId === row.towerId),
        );
        // Behind the price every tower starts with, one for each season it played.
        if (prices && seasons.length < prices.length) prices[seasons.length] = row.sharePrice;
      }
      record.standings = standings;
      record.awards = awards;
      for (const paper of reports) {
        const kept = state.reports.find((r) => r.reportId === paper.reportId);
        if (kept) Object.assign(kept, asFiled(paper));
      }
      break;
    }

    case "report.issued":
      state.reports.push({
        ...asFiled(event.payload),
        ts: event.ts,
        towerId: event.towerId,
        agentId: event.actorId,
        read: false,
      });
      if (state.reports.length > 400) state.reports.splice(0, state.reports.length - 400);
      break;

    case "report.read": {
      const report = state.reports.find((r) => r.reportId === event.payload.reportId);
      if (report) report.read = true;
      break;
    }

    case "ceremony.watched":
      state.ceremonies[event.payload.season] = { at: event.ts, skipped: event.payload.skipped };
      break;

    case "town.surveyed": {
      const { blocks, shift } = event.payload;
      state.town.blocks = blocks;
      if (shift !== 0) {
        for (const plot of Object.values(state.plots)) {
          plot.x += shift;
          plot.y += shift;
          plot.entrance = { x: plot.entrance.x + shift, y: plot.entrance.y + shift };
        }
      }
      break;
    }

    case "town.ring_opened":
      if (!state.town.rings.includes(event.payload.ring)) state.town.rings.push(event.payload.ring);
      break;

    case "town.district_named":
      state.town.districts[event.payload.districtId] = {
        id: event.payload.districtId,
        ring: event.payload.ring,
        name: event.payload.name,
        theme: event.payload.theme,
        source: event.payload.source,
      };
      break;

    case "building.planned": {
      const spec = event.payload.spec;
      state.buildings[spec.buildingId] = {
        id: spec.buildingId,
        spec,
        stage: "surveyed",
        progress: 0,
        plannedAt: event.ts,
        plannedRound: now,
        completedAt: null,
        lastActivityAt: event.ts,
      };
      if (!state.buildingOrder.includes(spec.buildingId)) state.buildingOrder.push(spec.buildingId);
      const idea = state.ideas[spec.sourceIdeaId];
      if (idea) idea.buildingId = spec.buildingId;
      break;
    }

    case "building.progressed": {
      const building = state.buildings[event.payload.buildingId];
      if (building) {
        building.stage = event.payload.stage;
        building.progress = event.payload.progress;
        building.lastActivityAt = event.ts;
      }
      break;
    }

    case "building.completed": {
      const building = state.buildings[event.payload.buildingId];
      if (building) {
        building.stage = "complete";
        building.progress = 1;
        building.completedAt = event.ts;
        building.lastActivityAt = event.ts;
      }
      grantActivityPoints(state.town, event.ts, "building");
      refreshPopulation(state);
      break;
    }

    case "building.cancelled": {
      const building = state.buildings[event.payload.buildingId];
      if (!building) break;
      const idea = state.ideas[building.spec.sourceIdeaId];
      if (idea?.buildingId === building.id) idea.buildingId = null;
      delete state.buildings[building.id];
      state.buildingOrder = state.buildingOrder.filter((id) => id !== building.id);
      refreshPopulation(state);
      break;
    }

    case "building.renamed": {
      const building = state.buildings[event.payload.buildingId];
      if (building) {
        building.spec = {
          ...building.spec,
          name: event.payload.name,
          signText: event.payload.name.slice(0, 28),
        };
        building.lastActivityAt = event.ts;
      }
      break;
    }

    case "town.level_up":
      state.town.level = Math.max(state.town.level, event.payload.level);
      state.town.levelUps.push({ level: event.payload.level, ts: event.ts });
      break;

    case "town.look_changed": {
      const { look, value } = event.payload;
      state.town.looks[look] = value;
      if (state.town.firstPicks[look] === undefined) state.town.firstPicks[look] = value;
      break;
    }

    case "brief.queued":
      state.briefQueue[event.payload.front ? "unshift" : "push"]({
        queueItemId: event.payload.queueItemId,
        brief: event.payload.brief,
        private: event.payload.private ?? false,
        at: event.ts,
      });
      break;

    case "brief.removed":
      state.briefQueue = state.briefQueue.filter((q) => q.queueItemId !== event.payload.queueItemId);
      break;

    case "note.captured":
      state.phoneNotes ??= [];
      state.phoneNotes.push({ ...event.payload, private: event.payload.private ?? true, at: event.ts });
      state.phoneNoteIds = [...(state.phoneNoteIds ?? []), event.payload.noteId].slice(-PHONE_NOTE_IDS_KEPT);
      break;

    case "note.removed":
      state.phoneNotes = (state.phoneNotes ?? []).filter((n) => n.noteId !== event.payload.noteId);
      break;

    case "autoplay.changed":
      state.autoplay = { ...event.payload, at: event.ts };
      break;

    case "test.reviewed": {
      const log = state.tests[event.payload.testLogId];
      if (log)
        log.review = { lesson: event.payload.lesson, callWasSound: event.payload.callWasSound, at: event.ts };
      break;
    }

    case "test.result_logged":
      grantTestPoints(state.town, event.ts, event.payload.ideaId, event.payload.result);
      break;

    case "outcome.logged": {
      const idea: IdeaState | undefined = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const resultTimes = idea.testLogIds
        .map((id) => state.tests[id])
        .filter((t) => endsTest(t?.result))
        .map((t) => t?.resultAt ?? null)
        .filter((t): t is number => t !== null);
      const firstResult = resultTimes.length > 0 ? Math.min(...resultTimes) : null;
      const granted = grantOutcomePoints(state.town, event.ts, idea.id, firstResult);
      idea.outcome = {
        decision: event.payload.decision,
        note: event.payload.note,
        at: event.ts,
        counted: granted > 0 || idea.outcome?.counted === true,
      };
      break;
    }

    case "reminder.answered": {
      const key = `${event.payload.ideaId}|${event.payload.kind}`;
      const before = reminderAnswer(state, event.payload.ideaId, event.payload.kind);
      state.reminders[key] = { answer: event.payload.answer, at: event.ts, times: (before?.times ?? 0) + 1 };
      break;
    }

    case "idea.status_changed": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      idea.statusReason = event.payload.reason ?? null;
      idea.statusAt = event.ts;
      if (event.payload.status === "shortlist")
        grantShortlistPoints(state.town, event.ts, idea.id, state.game.season);
      break;
    }

    case "founder.profile_changed":
      if (Object.values(event.payload.profile).some((v) => v.trim().length > 0))
        grantProfilePoints(state.town, event.ts);
      break;

    default:
      break;
  }
}
