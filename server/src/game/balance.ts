import {
  type AgentState,
  BALANCE,
  candidatesFor,
  DEFAULT_IDEA_FOCUS,
  type IdeaFocusId,
  type IdeaState,
  levelInfo,
  titleRank,
  type WorldState,
} from "@agent-city/shared";
import { type App, createApp } from "../app";
import { fixedClock } from "../clock";
import { RoundRunner } from "../round/run";

/**
 * The balance run: a number of practice rounds in
 * a throwaway world, with a scripted player, to see how levels, mood, awards
 * and the town level move.
 *
 * It uses a seeded stand-in for the evidence card (a screening score and a
 * panel mean, flagged `simulated`): no model is called for evidence, and
 * nothing here is ever shown in the dashboard or enters a pool.
 *
 * The scripted player picks a habit as soon as a title brings one,
 * presses Build on every third round's winner, shortlists one idea in five
 * rounds, and hires one person every tenth. It logs no real test: only a
 * person can.
 */

export interface BalanceOptions {
  seed: string;
  rounds: number;
  /** Real hours that pass per round, for the weekly cap on town points. */
  hoursPerRound: number;
  /** The idea focus every round runs under. Omitted: the town's default. */
  focus?: IdeaFocusId;
}

export interface AgentTrack {
  agentId: string;
  name: string;
  startLevel: number;
  startTitle: string;
  level: number;
  title: string;
  xp: number;
  /** The round in which each title was reached. */
  titleAtRound: Record<string, number>;
  /** The round in which each level was reached. */
  levelAtRound: Record<number, number>;
  /** Rounds played before this agent's first: 0 for the opening staff, more for a later hire. */
  joinedAfter: number;
  mood: { min: number; max: number; final: number };
  notebook: number;
  headlineAwards: number;
  sillyAwards: number;
  left: number | null;
}

export interface BalanceResult {
  options: BalanceOptions;
  rounds: number;
  agents: AgentTrack[];
  towers: Array<{
    towerId: string;
    name: string;
    floors: number;
    staff: number;
  }>;
  /** Mean XP earned per agent per round worked. */
  xpPerRound: number;
  events: Array<{ round: number; name: string; type: string }>;
  quietRuns: number;
  crisesInARow: number;
  awards: { headline: number; silly: number; season: number; byName: Record<string, number> };
  seasons: number;
  reports: Record<string, number>;
  town: {
    level: number;
    name: string;
    points: number;
    population: number;
    buildings: number;
    completed: number;
  };
  notebooks: { lessons: number; added: number; droppedByFilter: number; evicted: number; counted: number };
  eventCount: number;
  /** A digest of the whole event log with times removed: the same seed gives the same one. */
  digest: string;
}

function digestOf(app: App): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  for (const event of app.store.all()) {
    const text = JSON.stringify(
      [event.seq, event.type, event.roundId, event.actorId, event.towerId, event.payload],
      (key, value) =>
        key === "durationMs" || key === "seconds" || key === "resetsAt" || key === "backAt"
          ? undefined
          : value,
    );
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
    }
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/** Rounds between the scripted player's hires: a team that grows as slowly as it did when a hire cost coins. */
const HIRE_EVERY = 10;

/** What the scripted player does between rounds. */
async function playTurn(app: App, round: number): Promise<void> {
  const state: WorldState = app.store.state;
  const { game } = app;
  const last = state.rounds[state.roundOrder[state.roundOrder.length - 1] ?? ""];
  const ideas = (last?.ideaIds ?? [])
    .map((id) => state.ideas[id] as IdeaState)
    .filter((i) => i.score !== null);
  if (round === 2)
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
  if (round % 3 === 0 && last?.summary?.winnerIdeaId) {
    const idea = state.ideas[last.summary.winnerIdeaId];
    if (idea && idea.status === "none") {
      app.store.append({
        type: "idea.status_changed",
        actorId: "user",
        roundId: idea.roundId,
        payload: { ideaId: idea.id, status: "build" },
      });
      await game.planBuilding(idea.id);
    }
  }
  if (round % 5 === 1) {
    // Shortlist the idea the stand-in evidence likes best, never the office vote's winner as such.
    const pick = ideas
      .filter((i) => i.status === "none" && i.decision === null)
      .sort((a, b) => (b.simulated?.screening ?? 0) - (a.simulated?.screening ?? 0))[0];
    if (pick) {
      app.store.append({
        type: "decision.recorded",
        actorId: "user",
        roundId: pick.roundId,
        payload: {
          ideaId: pick.id,
          why: "The balance run's scripted pick.",
          chanceToPass: 50,
          riskiestAssumption: null,
          killBy: null,
          preMortem: null,
        },
      });
      app.store.append({
        type: "idea.status_changed",
        actorId: "user",
        roundId: pick.roundId,
        payload: { ideaId: pick.id, status: "shortlist" },
      });
      game.onIdeaStatus(pick, "shortlist", "none");
    }
  }
  if (round % HIRE_EVERY === 0)
    for (const towerId of last?.towers ?? []) {
      const candidate = candidatesFor(state)[0];
      if (candidate) game.hire(towerId, candidate.id);
    }
  await game.settle();
}

/** Run the balance sim. Deterministic: the same options give the same result, event for event. */
/** The focus a balance run's rounds ran under: the one asked for, or the default of a town with nothing saved. */
export function balanceFocus(options: BalanceOptions): IdeaFocusId {
  return options.focus ?? DEFAULT_IDEA_FOCUS.id;
}

export async function runBalance(options: BalanceOptions): Promise<BalanceResult> {
  const clock = fixedClock();
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock,
    sleep: () => Promise.resolve(),
    env: { worldSeed: options.seed, realProvidersOff: true, gradingProfile: "dev" },
    // A balance run must never reach the real Ollama on this machine.
    ollamaBaseUrl: "http://127.0.0.1:1",
  });
  try {
    const runner = new RoundRunner(app);
    const state = app.store.state;
    await app.game.settle();
    const tracks = new Map<string, AgentTrack>();
    const track = (agent: AgentState, joinedAfter = 0): AgentTrack => {
      let t = tracks.get(agent.id);
      if (!t) {
        t = {
          agentId: agent.id,
          name: agent.profile.name,
          startLevel: agent.startLevel,
          startTitle: agent.profile.title,
          // From the level they started on, so a hire's first round counts like anyone's.
          level: agent.startLevel,
          title: agent.profile.title,
          xp: 0,
          titleAtRound: {},
          levelAtRound: {},
          joinedAfter,
          mood: { min: 0, max: 0, final: 0 },
          notebook: 0,
          headlineAwards: 0,
          sillyAwards: 0,
          left: null,
        };
        tracks.set(agent.id, t);
      }
      return t;
    };
    // Everyone on the practice tower's staff is tracked from before the first round.
    for (const id of state.towers.mock?.agentIds ?? []) {
      const agent = state.agents[id];
      if (agent) track(agent);
    }
    let roundsWorked = 0;
    let done = 0;
    for (let round = 1; round <= options.rounds; round++) {
      const outcome = await runner.run({
        towers: ["mock"],
        evidence: false,
        simulateEvidence: true,
        settings: { bootstrapResamples: 200 },
        ...(options.focus ? { focus: { id: options.focus, own: "" } } : {}),
      });
      if (!outcome.ok) throw new Error(`Round ${round} did not run: ${outcome.reason}`);
      done = round;
      roundsWorked += state.rounds[outcome.roundId]?.roster.length ?? 0;
      await playTurn(app, round);
      for (const agent of Object.values(state.agents) as AgentState[]) {
        // Towers that never play in a practice run have nothing to report.
        if (!tracks.has(agent.id) && agent.xp === 0) continue;
        const t = track(agent, round - 1);
        if (!agent.active) {
          t.left ??= round;
          continue;
        }
        for (let level = t.level + 1; level <= agent.level; level++) t.levelAtRound[level] = round;
        if (agent.profile.title !== t.title && titleRank(agent.profile.title) > titleRank(t.title))
          t.titleAtRound[agent.profile.title] = round;
        t.level = agent.level;
        t.title = agent.profile.title;
        t.xp = agent.xp;
        t.mood.min = Math.min(t.mood.min, agent.mood);
        t.mood.max = Math.max(t.mood.max, agent.mood);
        t.mood.final = agent.mood;
        t.notebook = agent.notebook.length;
        t.headlineAwards = agent.awards.filter((a) => a.kind === "headline").length;
        t.sillyAwards = agent.awards.filter((a) => a.kind === "silly").length;
      }
      clock.advance(options.hoursPerRound * 3_600_000);
    }

    const events = app.store.all();
    const story = state.game.story.log.map((s) => ({ round: s.round, name: s.name, type: s.type }));
    // The longest run of rounds with no event, and of crises back to back.
    let quietRuns = 0;
    let lastRound = 0;
    for (const s of story) {
      quietRuns = Math.max(quietRuns, s.round - lastRound - 1);
      lastRound = s.round;
    }
    quietRuns = Math.max(quietRuns, done - lastRound);
    let crises = 0;
    let crisesInARow = 0;
    for (const s of story) {
      crises = s.type === "crisis" ? crises + 1 : 0;
      crisesInARow = Math.max(crisesInARow, crises);
    }
    const byName: Record<string, number> = {};
    const awards = { headline: 0, silly: 0, season: 0, byName };
    const notebooks = { lessons: 0, added: 0, droppedByFilter: 0, evicted: 0, counted: 0 };
    const reports: Record<string, number> = {};
    for (const event of events) {
      if (event.type === "award.given") {
        awards[event.payload.kind] += 1;
        byName[event.payload.award] = (byName[event.payload.award] ?? 0) + 1;
      } else if (event.type === "notebook.updated") {
        notebooks.added += event.payload.added.length;
        notebooks.droppedByFilter += event.payload.dropped.filter((d) =>
          d.reason.startsWith("about_"),
        ).length;
        notebooks.evicted += event.payload.removed.filter((r) => r.reason !== "curator").length;
      } else if (event.type === "notebook.lesson_counted") notebooks.counted += 1;
      else if (event.type === "report.issued")
        reports[event.payload.kind] = (reports[event.payload.kind] ?? 0) + 1;
    }
    notebooks.lessons = Object.values(state.agents).reduce((s, a) => s + a.notebook.length, 0);
    const totalXp = Object.values(state.agents).reduce((s, a) => s + a.xp, 0);
    return {
      options,
      rounds: done,
      agents: [...tracks.values()],
      towers: state.towerOrder
        // Only the towers that played.
        .filter((id) => state.roundOrder.some((r) => state.rounds[r]?.towers.includes(id)))
        .map((towerId) => {
          const tower = state.towers[towerId];
          return {
            towerId,
            name: tower?.name ?? towerId,
            floors: tower?.floors ?? 0,
            staff: tower?.agentIds.length ?? 0,
          };
        }),
      xpPerRound: roundsWorked > 0 ? totalXp / roundsWorked : 0,
      events: story,
      quietRuns,
      crisesInARow,
      awards,
      seasons: state.game.seasons.length,
      reports,
      town: {
        level: state.town.level,
        name: levelInfo(state.town.level).name,
        points: state.town.points,
        population: state.town.population,
        buildings: state.buildingOrder.length,
        completed: Object.values(state.buildings).filter((b) => b.stage === "complete").length,
      },
      notebooks,
      eventCount: events.length,
      digest: digestOf(app),
    };
  } finally {
    await app.close();
  }
}

export interface PacingCheck {
  target: string;
  measured: string;
  met: boolean;
}

/** The pacing targets, checked against a run. */
export function pacingChecks(result: BalanceResult): PacingCheck[] {
  const stayed = result.agents.filter((a) => a.left === null && a.startLevel <= 5);
  const founders = stayed.filter((a) => Object.keys(a.levelAtRound).length > 0);
  // Counted from the agent's own first round: a hire in round 20 is not twenty rounds late. A hire
  // with fewer than six rounds behind them has not had the time to show it either way.
  const firstLevels = founders
    .filter((a) => a.startLevel <= 3)
    .filter((a) => a.levelAtRound[a.startLevel + 2] !== undefined || result.rounds - a.joinedAfter >= 6)
    .map((a) => {
      const rounds = [a.startLevel + 1, a.startLevel + 2].map(
        (l) => a.levelAtRound[l] ?? Number.POSITIVE_INFINITY,
      );
      return (Math.max(...rounds) - a.joinedAfter) / 2;
    });
  const titleRounds = (title: string): number[] =>
    founders
      .filter((a) => a.titleAtRound[title] !== undefined)
      .map((a) => (a.titleAtRound[title] as number) - a.joinedAfter);
  const seniorRounds = titleRounds("Senior");
  const leadRounds = titleRounds("Lead");
  const mean = (xs: number[]): number =>
    xs.length > 0 ? xs.reduce((s, x) => s + x, 0) / xs.length : Number.NaN;
  const range = (xs: number[]): string =>
    xs.length === 0
      ? "nobody"
      : `rounds ${Math.min(...xs)} to ${Math.max(...xs)} (mean ${mean(xs).toFixed(1)})`;
  const directors = result.agents.filter((a) => a.title === "Director").length;
  return [
    {
      target: "About 60 to 100 XP per agent per round",
      measured: `${result.xpPerRound.toFixed(0)} XP`,
      met: result.xpPerRound >= 60 && result.xpPerRound <= 100,
    },
    {
      target: "Early levels every round or two",
      measured:
        firstLevels.length === 0
          ? "no agent started low enough to tell"
          : `${mean(firstLevels).toFixed(1)} rounds per level over the first two levels`,
      met: firstLevels.length > 0 && mean(firstLevels) <= 2,
    },
    {
      target: "Senior around round 12",
      measured: `${seniorRounds.length} of ${founders.length} agents, ${range(seniorRounds)}`,
      met: seniorRounds.length > 0 && mean(seniorRounds) >= 8 && mean(seniorRounds) <= 16,
    },
    {
      target: "Lead around round 30",
      measured:
        leadRounds.length > 0
          ? `${leadRounds.length} of ${founders.length} agents, ${range(leadRounds)}`
          : `nobody by round ${result.rounds}; highest level ${Math.max(...result.agents.map((a) => a.level))} of the 12 a Lead needs`,
      met:
        result.rounds < 24 ||
        (leadRounds.length > 0
          ? mean(leadRounds) >= 24
          : Math.max(...result.agents.map((a) => a.level)) >= 10),
    },
    { target: "Director rare", measured: `${directors} by round ${result.rounds}`, met: directors === 0 },
    {
      target: "At least one event every three rounds, never two crises in a row",
      measured: `${result.events.length} events; longest quiet run ${result.quietRuns} rounds; most crises in a row ${result.crisesInARow}`,
      met: result.quietRuns < BALANCE.story.maxGap && result.crisesInARow < 2,
    },
    {
      target: "At most three headline awards a round",
      measured: `${result.awards.headline} over ${result.rounds} rounds`,
      met: result.awards.headline <= 3 * result.rounds,
    },
  ];
}
