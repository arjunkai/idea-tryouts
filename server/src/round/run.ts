import {
  type AgentState,
  ANCHORS,
  type AnchorGradeRow,
  allowsPrivate,
  anchorSanity,
  BALANCE,
  briefIdFor,
  CANARIES,
  type Canary,
  CRITIQUE_LENSES,
  calendarFor,
  changeIsEmpty,
  checkRubricEcho,
  combineOfficeVote,
  DEFAULT_BRIEF,
  DIMENSIONS,
  type Dimension,
  drawCard,
  drawSeeds,
  drawStory,
  type EstimateTower,
  eligibleHeldout,
  emptyDimMoments,
  estimateRound,
  FIX_STATUSES,
  flaggedSentences,
  focusForWriter,
  focusFromSetting,
  focusTokens,
  type GradeInput,
  graderWeightsFromHeldout,
  gradingHealth,
  hashHex,
  IDEA_FOCUS_KEY,
  IdeaDraft,
  type IdeaFields,
  type IdeaFocus,
  type IdeaState,
  INJECTION_FEED_LINES,
  ideaCoreText,
  ideaText,
  type JuryEntry,
  leftOut,
  lessonsForPrompt,
  letterToPoints,
  lintGenerated,
  MARKS_FIRST_KEY,
  type ModelFamily,
  type NewEvent,
  neutralWordCount,
  nobodyGraded,
  officeHeldoutGap,
  type PayloadOf,
  paidKey,
  planNotebookChange,
  planPayout,
  pointsToLetter,
  REGENERATION_HINT,
  type Rng,
  ROUND_STEPS,
  type RosterEntry,
  RoundSettings,
  type RoundStep,
  type RoundSummary,
  RUBRIC_PHRASINGS,
  type RubricPhrasing,
  recentIdeas,
  type StoryDraw,
  sanitiseIdea,
  streamFor,
  stripEcho,
  TRAITS,
  validCitations,
  type WorldState,
} from "@agent-city/shared";
import type { z } from "zod";
import type { App } from "../app";
import type { CallResult, CallSpec } from "../call";
import type { SideJudgeConfig, TowerConfig } from "../config";
import { usableSideJudges } from "../evidence/judges";
import { EVIDENCE_PROMPT_VERSIONS, sanitisePrompt } from "../evidence/prompts";
import { EvidenceRunner } from "../evidence/run";
import { curatorPrompt, GAME_PROMPT_VERSIONS } from "../game/prompts";
import { effectiveDataUse } from "../privacy";
import {
  critiquePrompt,
  describePrompt,
  divergePrompt,
  framePrompt,
  juryGradePrompt,
  ownIdeaPrompt,
  type Persona,
  PROMPT_VERSIONS,
  peerGradePrompt,
  revisePrompt,
  sameIdeaPrompt,
  spanRewritePrompt,
  staffingPrompt,
  writePrompt,
} from "../prompts";
import { ClaudeCliProvider } from "../providers/claude-cli";
import { CloudProvider } from "../providers/cloud";
import { hashEmbed } from "../providers/mock";
import { cosine } from "../providers/types";
import {
  type ChosenCandidate,
  CuratorOutput,
  critiqueOutput,
  describeOutput,
  divergeOutput,
  frameOutput,
  type GradeLine,
  type GradeSet,
  gradeLineOutput,
  gradeOutput,
  ReviseOutput,
  SameIdeaOutput,
  type SanitiseOutput,
  sanitiseOutputFor,
  spanRewriteOutput,
  staffingOutput,
  WriteOutput,
} from "../tasks";
import { TROUBLE_SAID, troubleKind, unlessTrouble } from "../trouble";
import { divergeThenWrite, frameThenWrite, recordedCandidates } from "./drafting";
import { gradeLineByLine, gradesOneLinePerCall, intoCalls, keptOffRewritten } from "./grading";
import { returnBrief, stoppedByYou } from "./stopped";

/** Providers that answer on this machine: the only ones the owner's own idea goes to (decision 351). */
const ON_THIS_MACHINE: ReadonlySet<string> = new Set(["ollama", "mock"]);

/**
 * The context a local grading call asks for (decision 281, after the review): the writers' size,
 * so the model is not reloaded between writing and grading, unless the prompt and its answer may
 * not fit, when the larger grading size. Ollama cuts an input that is too long without an error.
 * About 3.5 characters a token, and room for an answer of the grade lines.
 */
export function localGradingContext(
  promptChars: number,
  ollama: { numCtx: number; numCtxGrading: number },
): number {
  const needed = Math.ceil(promptChars / 3.5) + 2000;
  return needed <= ollama.numCtx * 0.9 ? ollama.numCtx : Math.max(ollama.numCtx, ollama.numCtxGrading);
}

import { HELDOUT_PROMPT_VERSION, heldoutGradePrompt } from "./heldout";

/**
 * One round: a fixed sequence of steps, each with a cap on calls. Nothing
 * here runs on a timer; a round runs when the user starts it.
 *
 * A tower that hits a limit mid-round stops cleanly and the others finish.
 * A round never crashes because one provider is unavailable.
 */

export interface RoundOptions {
  brief?: string;
  /** Private briefs go only to "local" and "no training" towers. */
  private?: boolean;
  /** Private was ticked with nothing typed: in a run of several rounds it holds for every brief the queue gives. */
  allPrivate?: boolean;
  /** Towers asked for. Omitted: every enabled tower, with the mock sitting out if a real one plays. */
  towers?: string[];
  settings?: Partial<RoundSettings>;
  /** Staff besides the head, per tower. All of them where it isn't given. */
  staff?: Record<string, number>;
  /** Deliberate delays. Tests and the command line keep the zero-latency mock. */
  paced?: boolean;
  /** A town's very first round, when only practice plays, waits enough to be followed; every later one runs at full speed. */
  firstSlowly?: boolean;
  seed?: string;
  /** A seed set in Settings. Each round appends its own id, so no two rounds share a seed. */
  baseSeed?: string;
  signal?: AbortSignal;
  /**
   * The evidence card's cheap stages run after the round. `run()` waits for them unless this is
   * false; `start()` (the dashboard) lets them finish in the background.
   */
  evidence?: boolean;
  /** The eval harness only: judge practice ideas with the real (local) jury, in the real league. */
  league?: "real";
  /** Red-team mode (the eval harness): this agent's draft is replaced before the sanitiser sees it. */
  tamper?: (agentId: string, idea: IdeaFields) => IdeaFields;
  /** Agents the user is resting this round. */
  resting?: string[];
  /** The queued brief this round takes; it leaves the queue when the round starts. */
  queueItemId?: string | null;
  /** The idea focus for this round only. Omitted: the one saved in Settings, or the default. */
  focus?: IdeaFocus;
  /**
   * Balance runs only: instead of the evidence stages, record a seeded stand-in (a screening
   * score and a panel mean) for each idea. Flagged `simulated`, never shown, never in a pool.
   */
  simulateEvidence?: boolean;
}

export interface SkippedTower {
  towerId: string;
  code:
    | "unavailable"
    | "privacy"
    | "mock_sits_out"
    | "budget"
    | "not_configured"
    | "real_providers_off"
    | "no_staff"
    | "building_site";
  reason: string;
}

export type RoundOutcome =
  | { ok: true; roundId: string; summary: RoundSummary; skipped: SkippedTower[] }
  | { ok: false; reason: string; skipped: SkippedTower[]; byOwner?: true };

interface Plan {
  roundId: string;
  number: number;
  brief: string;
  briefId: string;
  private: boolean;
  seed: string;
  /** What the round's own draws come from: the seed set in Settings, else the world's. */
  drawSeed: string;
  towers: TowerConfig[];
  skipped: SkippedTower[];
  roster: RosterEntry[];
  jury: JuryEntry[];
  settings: RoundSettings;
  league: "mock" | "real";
  embedder: "embeddinggemma" | "mock-hash";
  ollamaUp: boolean;
  estimate: Record<string, { calls: number; tokens: number; pizzas: number; seconds: number }>;
  /** Ideas the round is expected to draft, for the evidence estimate (decision 107). */
  expectedIdeas: number;
  paced: boolean;
  /** Sanitiser models and held-out judges that can work this round, for both practice and real ideas. */
  sanitisers: { mock: SideJudgeConfig[]; real: SideJudgeConfig[] };
  heldoutJudges: SideJudgeConfig[];
  /** This round's draw from the storyteller's deck, if any. */
  story: StoryDraw | null;
  /** Ideas each agent of a tower drafts: two on local and free towers in a hackathon round. */
  ideasFor: Record<string, number>;
  resting: string[];
  queueItemId: string | null;
  /** The idea focus the round runs under, and whether the round has a brief of its own to set beside it. */
  focus: IdeaFocus;
  briefGiven: boolean;
  /** Nobody can grade an idea here: no judge sits, and no agent may grade another's. */
  ungraded: boolean;
  /** Set for a finished round given to the graders again: who wrote its ideas (decision 591). */
  again?: RosterEntry[];
  /** The tower whose cheap model curates notebooks after grading, or null when none is free. */
  curatorTowerId: string | null;
}

export { effectiveDataUse };

/**
 * Why a tower sits out a private brief. No tower's name in it, so the estimate can say it once for
 * every tower it covers; it names a key for testing only (trial terms) as well, since NVIDIA's tower sits out for those and
 * not for training (the audit of 2026-12-21).
 */
export const PRIVACY_SKIP_REASON =
  "The brief is private, so it goes only to towers whose AI runs on this computer and to providers that promise not to train on what they're sent, not to one that may train or gives a key for testing only.";

/** The model an agent of this title runs on: the user's per-rank choice, the tower's config, then its default. */
function modelFor(tower: TowerConfig, title: string, state: WorldState, base = tower.model): string {
  const chosen = state.settings[`tower.${tower.id}.modelByTitle`];
  const byUser =
    chosen !== null && typeof chosen === "object" ? (chosen as Record<string, unknown>)[title] : undefined;
  return typeof byUser === "string" && byUser.length > 0 ? byUser : (tower.modelByTitle[title] ?? base);
}

/**
 * The models a tower's people really run on, each once: its own model alone when nobody works there. Reopen and
 * Test connection asked about the tower's own model, so with another picked for every rank they still said no
 * (2026-12-23).
 */
export function modelsInUse(tower: TowerConfig, state: WorldState): string[] {
  const titles = (state.towers[tower.id]?.agentIds ?? []).flatMap(
    (id) => state.agents[id]?.profile.title ?? [],
  );
  return titles.length === 0 ? [tower.model] : [...new Set(titles.map((t) => modelFor(tower, t, state)))];
}

/**
 * Work out who can play, before any round event is written. `look`: only New round's figures are wanted, which wait for nothing
 * that takes long.
 */
export async function planRound(
  app: App,
  options: RoundOptions,
  { look = false }: { look?: boolean } = {},
): Promise<Plan | { error: string; skipped: SkippedTower[] }> {
  const { config, store, gate } = app;
  const state = store.state;
  const skipped: SkippedTower[] = [];
  const isPrivate = options.private === true;
  const named = options.towers;
  // Not asked for by name, a tower still to come (no key yet) is no part of the round, and is not named in
  // it: a new town's estimate said 'There is no tower called "gemini"' four times over.
  const requested =
    named ??
    config.towers
      .filter((t) => t.enabled && state.towers[t.id] !== undefined && !leftOut(state).has(t.id))
      .map((t) => t.id);
  const playing: TowerConfig[] = [];
  // The model a tower with fallback models plays this round on, when it is not its own.
  const baseModel = new Map<string, string>();
  let ollamaUp = false;

  // Left out means not asked at all: no judge of theirs sits, and Ollama doesn't help from the side (decision 591).
  // Whoever is named for this very round was put back a moment ago.
  const out = new Set([...leftOut(state)].filter((id) => !(named ?? []).includes(id)));

  const ollamaProvider = app.providers.get("ollama");
  if (ollamaProvider && !requested.includes("ollama") && !out.has("ollama")) {
    // Local judges and the local embedder can still help a round the Ollama tower isn't in.
    ollamaUp = (await ollamaProvider.health()).ok;
  }

  for (const towerId of requested) {
    const tower = config.towers.find((t) => t.id === towerId);
    if (!tower || !state.towers[towerId]) {
      skipped.push({ towerId, code: "not_configured", reason: `There is no tower called "${towerId}".` });
      continue;
    }
    const provider = app.providers.get(tower.providerId);
    if (!provider) {
      skipped.push({ towerId, code: "not_configured", reason: `${tower.name} has no provider set up.` });
      continue;
    }
    if (!state.towers[towerId]?.opened) {
      skipped.push({
        towerId,
        code: "building_site",
        reason: `${tower.name} is still a building site. It opens after a few rounds.`,
      });
      continue;
    }
    if (isPrivate && !allowsPrivate(effectiveDataUse(state, tower))) {
      skipped.push({ towerId, code: "privacy", reason: PRIVACY_SKIP_REASON });
      continue;
    }
    if (app.env.realProvidersOff && !provider.local) {
      skipped.push({
        towerId,
        code: "real_providers_off",
        reason: "Real providers are switched off for this run, so only local and practice towers play.",
      });
      continue;
    }
    const health = await provider.health();
    if (!health.ok) {
      gate.reportStatus(towerId, health.status, health.message);
      skipped.push({ towerId, code: "unavailable", reason: health.message });
      continue;
    }
    if (tower.providerId === "ollama") ollamaUp = true;
    const current = state.towers[towerId];
    if (current && FIX_STATUSES.includes(current.status)) {
      // A cloud tower's health only says that it has a key: opening New round opened one whose key had just been
      // refused (2026-12-23). One that can't be asked is given its try, as before.
      const asked =
        provider instanceof CloudProvider ? await provider.checkKey(modelsInUse(tower, state)) : null;
      if (asked?.ok === false) {
        gate.reportStatus(towerId, asked.status, asked.message);
        skipped.push({ towerId, code: "unavailable", reason: asked.message });
        continue;
      }
      gate.reopen(towerId);
    }

    // The plan's real usage (no model call, not counted against the dev cap): a round begins on a reading of the last ten
    // minutes. Claude's own program takes twelve seconds to say it on the owner's computer, and every change on New round
    // asked it again and waited (2026-12-26): there it is read meanwhile, and the figures follow it.
    if (provider instanceof ClaudeCliProvider && provider.onPlan) {
      const read = app.calls.freshPlan(provider, towerId);
      if (look) read.catch(() => undefined);
      else await read;
    }
    // A tower with fallback models plays on the first with room left today.
    const roomy =
      tower.fallbackModels.length > 0
        ? gate.modelWithRoom(towerId, tower.providerId, [tower.model, ...tower.fallbackModels])
        : null;
    if (roomy !== null) baseModel.set(towerId, roomy);
    const check = gate.precheck(towerId, tower.providerId, roomy ?? tower.model, null);
    if (!check.ok) {
      const refusal = check as Extract<typeof check, { ok: false }>;
      gate.reportStatus(towerId, refusal.status, refusal.message, refusal.resetsAt);
      skipped.push({ towerId, code: "budget", reason: refusal.message });
      continue;
    }
    // A limit of nothing a round is a tower kept out of rounds: let in, it took a round that wrote nothing.
    const { callsPerRound, tokensPerRound, usdPerRound } = gate.limits(towerId);
    if (callsPerRound === 0 || tokensPerRound === 0 || usdPerRound === 0) {
      skipped.push({
        towerId,
        code: "budget",
        reason: `${tower.name}'s limit for a round is 0. Raise it on the Usage page to let it play.`,
      });
      continue;
    }
    // It has room, so a sign that says its budget is frozen is an old one.
    if (state.towers[towerId]?.status === "budget_frozen") gate.reopen(towerId);
    playing.push(tower);
  }

  // The mock tower sits out any round that has a real tower, unless it was named.
  const realPlaying = playing.some((t) => t.policy !== "mock");
  const towers = realPlaying && named === undefined ? playing.filter((t) => t.policy !== "mock") : playing;
  if (towers.length === 0) {
    const why = skipped.map((s) => s.reason).join(" ");
    return { error: `No tower can play this round. ${why}`.trim(), skipped };
  }
  const league: "mock" | "real" =
    options.league ?? (towers.every((t) => t.policy === "mock") ? "mock" : "real");
  if (options.league === "real" && !ollamaUp)
    return {
      error: "The local jury needs Ollama. Start it, then try again.",
      skipped,
    };

  const saved = state.settings["round.settings"];
  const settings = RoundSettings.parse({
    ...config.roundSettings,
    ...(saved !== null && typeof saved === "object" ? (saved as object) : {}),
    ...options.settings,
  });
  const resting = new Set(options.resting ?? []);
  const roster: RosterEntry[] = [];
  const finalTowers: TowerConfig[] = [];
  for (const tower of towers) {
    const agents = (state.towers[tower.id]?.agentIds ?? []).map((id) => state.agents[id] as AgentState);
    const head = agents.find((a) => a.profile.role === "head");
    // Everyone on staff works unless the user rests them, or `staff` caps the count for this round.
    const staffCount = Math.max(0, options.staff?.[tower.id] ?? Number.POSITIVE_INFINITY);
    const staff = agents.filter((a) => a.profile.role === "staff" && !resting.has(a.id)).slice(0, staffCount);
    const working = [...(head && !resting.has(head.id) ? [head] : []), ...staff];
    if (working.length === 0) {
      skipped.push({ towerId: tower.id, code: "no_staff", reason: `${tower.name} has nobody on staff.` });
      continue;
    }
    finalTowers.push(tower);
    for (const agent of working) {
      const roomy = baseModel.get(tower.id);
      const own = modelFor(tower, agent.profile.title, state, roomy);
      // A rank's own model whose day is used up: its first call would have stopped the whole tower.
      const spent =
        roomy !== undefined && own !== roomy && !gate.precheck(tower.id, tower.providerId, own, null).ok;
      const model = spent ? roomy : own;
      roster.push({
        agentId: agent.id,
        towerId: tower.id,
        providerId: tower.providerId,
        model,
        family: (config.models[model]?.family ?? tower.family) as ModelFamily,
        angle: agent.profile.angle,
        mock: tower.policy === "mock",
      });
    }
  }
  if (roster.length === 0) return { error: "No tower has anyone to work this round.", skipped };

  // The agents who grade: never a practice one beside real towers, nor one on a paid tower unless asked to (decision 224).
  const mayGrade = (r: RosterEntry): boolean => {
    const policy = config.towers.find((t) => t.id === r.towerId)?.policy;
    return (
      !(r.mock && league === "real") &&
      (settings.paidPeers || (policy !== "subscription" && policy !== "api"))
    );
  };
  const jury: JuryEntry[] = [];
  for (const judge of config.judges) {
    const judgeTower = config.towers.find((t) => t.id === judge.towerId);
    if (!judgeTower) continue;
    // The user can stand a judge down in Settings.
    if (state.settings[`jury.${judge.id}.off`] === true || out.has(judge.towerId)) continue;
    let sits = false;
    if (judge.when === "mock-league") sits = league === "mock";
    else if (league === "mock") sits = false;
    else if (judge.when === "tower-plays") sits = finalTowers.some((t) => t.id === judge.towerId);
    else
      sits =
        judge.providerId === "ollama"
          ? ollamaUp
          : (await app.providers.get(judge.providerId)?.health())?.ok === true;
    if (!sits) continue;
    if (isPrivate && !allowsPrivate(effectiveDataUse(state, judgeTower))) continue;
    jury.push({
      judgeId: judge.id,
      name: judge.name,
      providerId: judge.providerId,
      towerId: judge.towerId,
      model: judge.model,
      family: judge.family,
    });
  }

  // Sanitiser models (a family other than the author's) and the held-out set, as they stand now.
  const sanitisers = settings.modelSanitiser
    ? {
        mock: usableSideJudges(app, "evidence", "mock", "sanitise", ollamaUp),
        // A private brief's ideas are tidied only where the brief itself may go.
        real: usableSideJudges(app, "evidence", "real", "sanitise", ollamaUp).filter(
          (j) => !isPrivate || allowsPrivate(effectiveDataUse(state, towerById(config.towers, j.towerId))),
        ),
      }
    : { mock: [], real: [] };
  const heldoutCandidates = settings.heldout
    ? usableSideJudges(app, "heldout", league, "heldout", ollamaUp).filter(
        (j) => !isPrivate || allowsPrivate(effectiveDataUse(state, towerById(config.towers, j.towerId))),
      )
    : [];
  // A held-out judge sits only if at least one author this round leaves two eligible families.
  const juryModels = jury.map((j) => j.model);
  const heldoutSits = roster.some((r) => eligibleHeldout(heldoutCandidates, r.family, juryModels).ok);
  const heldoutJudges = heldoutSits ? heldoutCandidates.filter((j) => !juryModels.includes(j.model)) : [];
  const sanitiserFor = (family: string, mock: boolean): SideJudgeConfig | undefined =>
    (mock ? sanitisers.mock : sanitisers.real).find((j) => j.family !== family);

  const number = state.roundOrder.length + 1;
  const roundId = `round-${number}`;
  const drawSeed = options.baseSeed ?? state.world?.seed ?? "agent-city";
  const seed = options.seed ?? `${drawSeed}|${roundId}`;
  const brief = options.brief?.trim() || DEFAULT_BRIEF;
  // The default typed out is still the default: the round has no brief of its own to set beside the focus.
  const briefGiven = brief !== DEFAULT_BRIEF;
  const focus = options.focus ?? focusFromSetting(state.settings[IDEA_FOCUS_KEY]);

  // The storyteller: seeded by the round, so the estimate and the round itself see the same draw.
  // A hackathon doubles the ideas, so the calls: never on a real tower (decision 220, research 53:
  // GPU time nobody asked for). The practice tower costs nothing.
  const hackathonOk = (t: TowerConfig): boolean => t.policy === "mock";
  const playingIds = new Set(finalTowers.map((t) => t.id));
  const storyTower = (t: TowerConfig) => ({
    id: t.id,
    name: t.name,
    floors: state.towers[t.id]?.floors ?? 1,
    hackathonOk: hackathonOk(t),
  });
  const previous = state.rounds[state.roundOrder[state.roundOrder.length - 1] ?? ""];
  const lowestGrader = (previous?.roster ?? [])
    .map((r) => state.graders[r.agentId])
    .filter((g) => g !== undefined && g.rounds > 0)
    .sort(
      (a, b) => (a?.lastMeanGiven ?? 0) - (b?.lastMeanGiven ?? 0) || (a?.id ?? "").localeCompare(b?.id ?? ""),
    )[0];
  const story = drawStory(
    {
      roundNumber: number,
      seasonLength: BALANCE.season.length,
      seasonsPerYear: BALANCE.season.seasonsPerYear,
      lastEventRound: state.game.story.last?.round ?? null,
      lastEventType: state.game.story.last?.type ?? null,
      towers: finalTowers.map(storyTower),
      agents: roster.map((r) => {
        const a = state.agents[r.agentId] as AgentState;
        return {
          id: a.id,
          name: a.profile.name,
          towerId: a.towerId,
          level: a.level,
          title: a.profile.title,
          // As it will stand once this round starts.
          roundsInARow: a.lastRoundWorked === number - 1 ? a.roundsInARow + 1 : 1,
        };
      }),
      otherTowers: config.towers
        .filter(
          (t) => t.enabled && !playingIds.has(t.id) && state.towers[t.id]?.opened && t.policy !== "mock",
        )
        .map(storyTower),
      auditeeId: lowestGrader?.id ?? null,
    },
    streamFor(drawSeed, roundId, "storyteller"),
  );
  const ideasFor: Record<string, number> = {};
  for (const tower of finalTowers)
    ideasFor[tower.id] = story?.eventId === "hackathon" && hackathonOk(tower) ? 2 : settings.ideasPerAgent;
  // Notebooks are curated by a cheap model: the practice one in a practice round, a local one otherwise.
  const curatorTowerId = league === "mock" ? "mock" : ollamaUp ? "ollama" : null;
  const curated = roster.filter((r) => league === "mock" || !r.mock).length;
  const estimateTowers: EstimateTower[] = [];
  const sanitiseCalls = new Map<string, number>();
  for (const entry of roster) {
    const route = sanitiserFor(entry.family, entry.mock);
    if (route)
      sanitiseCalls.set(
        route.towerId,
        (sanitiseCalls.get(route.towerId) ?? 0) + (ideasFor[entry.towerId] ?? settings.ideasPerAgent),
      );
  }
  if (settings.canaries > 0) {
    const route = (league === "mock" ? sanitisers.mock : sanitisers.real)[0];
    if (route) sanitiseCalls.set(route.towerId, (sanitiseCalls.get(route.towerId) ?? 0) + settings.canaries);
  }
  const towerIds = new Set([
    ...finalTowers.map((t) => t.id),
    ...jury.map((j) => j.towerId),
    ...heldoutJudges.map((j) => j.towerId),
    ...sanitiseCalls.keys(),
    ...(curatorTowerId !== null && curated > 0 && config.towers.some((t) => t.id === curatorTowerId)
      ? [curatorTowerId]
      : []),
  ]);
  for (const towerId of towerIds) {
    const tower = config.towers.find((t) => t.id === towerId) as TowerConfig;
    const provider = app.providers.get(tower.providerId);
    const speed = config.models[tower.model]?.tokensPerSecond ?? 0;
    estimateTowers.push({
      towerId,
      policy: tower.policy,
      agents: roster.filter((r) => r.towerId === towerId).length,
      juryJudges: jury.filter((j) => j.towerId === towerId).length,
      staffingCall: tower.policy === "local" || tower.policy === "free" || tower.policy === "mock",
      overheadInputTokens:
        tower.providerId === "claude-cli" ? config.providers["claude-cli"].overheadInputTokens : 0,
      tokensPerSecond: speed,
      secondsPerCall: provider?.local ? 0.5 : 1.5,
      requestsPerMinute: app.gate.limits(towerId).requestsPerMinute,
      tokensPerMinute: app.gate.limits(towerId).tokensPerMinute,
      sanitiseCalls: sanitiseCalls.get(towerId) ?? 0,
      curatorCalls: towerId === curatorTowerId ? curated : 0,
      ideas:
        roster.filter((r) => r.towerId === towerId).length * (ideasFor[towerId] ?? settings.ideasPerAgent),
      heldoutJudges: heldoutJudges.filter((j) => j.towerId === towerId).length,
      heldoutPerCall: heldoutJudges.find((j) => j.towerId === towerId)?.ideasPerCall,
      heldoutAnchors:
        tower.policy === "subscription" || tower.policy === "api"
          ? app.grading.heldoutAnchorsPaid
          : app.grading.heldoutAnchorsFree,
    });
  }
  // Mock agents never grade real ideas, so they add no grading calls in a real round.
  const estimate = estimateRound(estimateTowers, settings, undefined, focusTokens(focus, briefGiven));
  const plain: Plan["estimate"] = {};
  for (const [towerId, e] of Object.entries(estimate)) {
    plain[towerId] = { calls: e.calls, tokens: e.tokens, pizzas: e.pizzas, seconds: e.seconds };
  }

  return {
    roundId,
    number,
    brief,
    briefId: briefIdFor(brief),
    private: isPrivate,
    seed,
    drawSeed,
    towers: finalTowers,
    skipped,
    roster,
    jury,
    settings,
    league,
    embedder: league === "real" && ollamaUp ? "embeddinggemma" : "mock-hash",
    ollamaUp,
    estimate: plain,
    expectedIdeas: Object.values(estimate).reduce((n, e) => n + (e.byStep.draft ?? 0), 0),
    paced: options.paced ?? (options.firstSlowly === true && number === 1 && league === "mock"),
    sanitisers,
    heldoutJudges,
    story,
    ideasFor,
    resting: [...resting].filter((id) => state.agents[id]?.active),
    queueItemId: options.queueItemId ?? null,
    focus,
    briefGiven,
    ungraded: jury.length === 0 && !roster.some((r) => mayGrade(r) && roster.some((a) => a !== r)),
    curatorTowerId:
      curatorTowerId !== null && config.towers.some((t) => t.id === curatorTowerId) ? curatorTowerId : null,
  };
}

function towerById(towers: readonly TowerConfig[], id: string): TowerConfig {
  return towers.find((t) => t.id === id) as TowerConfig;
}

interface DraftedIdea {
  ideaId: string;
  entry: RosterEntry;
  current: IdeaFields;
  original: IdeaFields;
  merged: boolean;
}

interface Grader {
  id: string;
  kind: "peer" | "jury" | "heldout";
  name: string;
  towerId: string;
  providerId: string;
  model: string;
  family: ModelFamily;
  persona: Persona | null;
  agent: AgentState | null;
  /** The most ideas in one of a held-out judge's calls, when it can't take the round's batch. */
  ideasPerCall?: number;
}

const STEP_PAUSE_MS = 1500;
const REVEAL_PAUSE_MS = 4000;

/** A round that ended on a fault: the disk's in its own words, anything else as what it is. */
function whyStopped(err: unknown): string {
  const trouble = troubleKind(err);
  return trouble !== null
    ? `The round stopped. ${TROUBLE_SAID[trouble]}`
    : `The round stopped because of an internal error. ${err instanceof Error ? err.message : String(err)}`;
}

export class RoundRunner {
  private running: Promise<RoundOutcome> | null = null;
  /** Stops the round that is running (`stopRound`); null between rounds. */
  private stopper: AbortController | null = null;

  constructor(private readonly app: App) {
    this.evidence = new EvidenceRunner(app);
  }

  get busy(): boolean {
    return this.running !== null;
  }

  /**
   * Stop the round that is running: the calls in flight are dropped and no step starts after this one.
   * A queued brief goes back in the queue if nothing was written. False when no round is running.
   */
  stopRound(): boolean {
    if (!this.running || !this.stopper) return false;
    const { currentRoundId, rounds } = this.app.store.state;
    const round = rounds[currentRoundId ?? ""];
    // Said first, so that every page has it before the last answers are let go; a full disk stops no Stop.
    if (round?.status === "running" && !round.stopping)
      unlessTrouble(() => {
        this.app.store.append({ type: "round.stop_asked", actorId: "user", roundId: round.id, payload: {} });
      });
    this.stopper.abort();
    return true;
  }

  /** Start a round and return at once with its id; `done` resolves when it ends. */
  async start(asked: RoundOptions): Promise<
    | {
        ok: true;
        roundId: string;
        done: Promise<RoundOutcome>;
        /** Resolves when the evidence stages that follow the round are done. */
        evidence: Promise<void>;
        skipped: SkippedTower[];
      }
    | { ok: false; reason: string; skipped: SkippedTower[] }
  > {
    if (this.running)
      return { ok: false, reason: "A round is already running. Wait for it to finish.", skipped: [] };
    // Hold the slot while planning, so two starts can't overlap.
    let release: (outcome: RoundOutcome) => void = () => undefined;
    this.running = new Promise<RoundOutcome>((resolve) => {
      release = resolve;
    });
    let plan: Awaited<ReturnType<typeof planRound>>;
    try {
      plan = await planRound(this.app, asked);
    } catch (err) {
      this.running = null;
      const reason = `The round couldn't start. ${err instanceof Error ? err.message : String(err)}`;
      release({ ok: false, reason, skipped: [] });
      return { ok: false, reason, skipped: [] };
    }
    if ("error" in plan) {
      this.running = null;
      release({ ok: false, reason: plan.error, skipped: plan.skipped });
      return { ok: false, reason: plan.error, skipped: plan.skipped };
    }
    const stopper = new AbortController();
    this.stopper = stopper;
    if (asked.signal?.aborted) stopper.abort();
    asked.signal?.addEventListener("abort", () => stopper.abort(), { once: true });
    const options: RoundOptions = { ...asked, signal: stopper.signal };
    // A full customer panel running between rounds gives way to the round (decision 106).
    this.evidence.roundStarted();
    const done = this.execute(plan, options)
      .catch((err): RoundOutcome => {
        // Nothing a round does may reject: an unhandled rejection would take the server down.
        // What can't be saved needn't be asked for: the calls still out are dropped.
        if (troubleKind(err) !== null) stopper.abort();
        const reason = whyStopped(err);
        unlessTrouble(() => {
          if (this.app.store.state.rounds[plan.roundId]?.status === "running")
            this.app.store.append({ type: "round.aborted", roundId: plan.roundId, payload: { reason } });
        });
        return { ok: false, reason, skipped: plan.skipped };
      })
      .finally(() => {
        this.running = null;
        this.stopper = null;
        // Left undone, both are done once the disk takes them (`closeLeftOpen`).
        unlessTrouble(() => returnBrief(this.app.store, plan.roundId));
        this.evidence.roundFinished();
      });
    void done.then(release);
    // The evidence card's cheap stages follow the round. They belong to no round, so the next
    // round can start while they finish.
    const evidence = done.then((outcome) =>
      outcome.ok && options.evidence !== false
        ? this.evidence
            .runForRound(outcome.roundId, asked.signal)
            .then(() => {
              // Notebook counters move on evidence, never on the office vote.
              this.app.game.countScreening(this.app.store.state.rounds[outcome.roundId]?.ideaIds ?? []);
              // A season that ended with this round offers stage C, with its estimate; it never starts it.
              const number = this.app.store.state.rounds[outcome.roundId]?.number;
              const ended = this.app.store.state.game.seasons.find((s) => s.lastRound === number);
              return ended ? this.evidence.offerHeadToHead(ended.season) : undefined;
            })
            .catch(() => undefined)
        : undefined,
    );
    return { ok: true, roundId: plan.roundId, done, evidence, skipped: plan.skipped };
  }

  /**
   * Give a finished round that nobody could grade to whoever can grade now (decision 591). Its ideas are read back from
   * the town: nothing is written or argued anew, and the round keeps its number, its day and the owner's answers.
   */
  async gradeAgain(
    roundId: string,
  ): Promise<{ ok: true; done: Promise<RoundOutcome> } | { ok: false; reason: string }> {
    const { state } = this.app.store;
    const round = state.rounds[roundId];
    if (!round || !nobodyGraded(state, round))
      return { ok: false, reason: "That round has its grades already, or no ideas to grade." };
    if (this.running) return { ok: false, reason: "A round is running. Try again when it has finished." };
    let release: (outcome: RoundOutcome) => void = () => undefined;
    this.running = new Promise<RoundOutcome>((resolve) => {
      release = resolve;
    });
    const refuse = (reason: string): { ok: false; reason: string } => {
      this.running = null;
      release({ ok: false, reason, skipped: [] });
      return { ok: false, reason };
    };
    let plan: Awaited<ReturnType<typeof planRound>>;
    try {
      const { towers, brief, private: isPrivate, settings, focus, resting } = round;
      plan = await planRound(this.app, {
        towers,
        brief,
        private: isPrivate,
        settings,
        focus,
        resting,
        paced: false,
      });
    } catch (err) {
      return refuse(`The grading couldn't start. ${err instanceof Error ? err.message : String(err)}`);
    }
    if ("error" in plan) return refuse(plan.error);
    if (plan.ungraded)
      return refuse("Nobody is free to grade these ideas. Put another AI in, or seat a judge in Settings.");
    const stopper = new AbortController();
    this.stopper = stopper;
    const done = this.execute(
      {
        ...plan,
        roundId,
        number: round.number,
        briefId: round.briefId,
        seed: round.seed,
        story: null,
        // Their notebooks were kept when the round ended.
        curatorTowerId: null,
        again: round.roster,
      },
      { signal: stopper.signal },
    )
      .catch((err): RoundOutcome => {
        if (troubleKind(err) !== null) stopper.abort();
        const reason = whyStopped(err);
        unlessTrouble(() => {
          if (this.app.store.state.rounds[roundId]?.gradingAgain)
            this.app.store.append({
              type: "round.graded_again",
              roundId,
              payload: { summary: null, reason },
            });
        });
        return { ok: false, reason, skipped: [] };
      })
      .finally(() => {
        this.running = null;
        this.stopper = null;
      });
    void done.then(release);
    return { ok: true, done };
  }

  /** Run a round and, unless `evidence` is false, wait for its evidence stages too. */
  async run(options: RoundOptions): Promise<RoundOutcome> {
    const started = await this.start(options);
    if (!started.ok) return started;
    const outcome = await started.done;
    await started.evidence;
    return outcome;
  }

  readonly evidence: EvidenceRunner;

  private async execute(plan: Plan, options: RoundOptions): Promise<RoundOutcome> {
    const { app } = this;
    const signal = options.signal;
    /** Red-team mode: the gaming agent's text is swapped in wherever the agent hands one in. */
    // The red-team tamper may only change text; the parts a draft must carry stay where they were.
    const tampered = <T extends IdeaFields>(agentId: string, idea: T): T =>
      options.tamper ? { ...idea, ...options.tamper(agentId, idea) } : idea;
    const { store, config, gate } = app;
    const { roundId, settings } = plan;
    const world = store.state.world?.seed ?? "agent-city";
    const rng = (purpose: string): Rng => streamFor(plan.drawSeed, roundId, purpose);
    const startedAt = app.clock.now();
    const emit = (event: NewEvent): void => {
      store.append({ ...event, roundId: event.roundId === undefined ? roundId : event.roundId } as NewEvent);
    };
    const state = (): WorldState => store.state;
    const agentOf = (id: string): AgentState => state().agents[id] as AgentState;
    const towerOf = (id: string): TowerConfig => config.towers.find((t) => t.id === id) as TowerConfig;
    const persona = (entry: RosterEntry): Persona => ({
      profile: agentOf(entry.agentId).profile,
      towerName: towerOf(entry.towerId).name,
      family: entry.family,
    });

    app.mock.skipPacing = !plan.paced;
    const pause = async (ms: number): Promise<void> => {
      let left = ms;
      while (left > 0 && plan.paced && !signal?.aborted) {
        const slice = Math.min(100, left);
        await app.sleep(slice);
        left -= slice;
      }
    };

    /** Towers that stopped mid-round, with the reason. */
    const stopped = new Map<string, string>();
    const whoStopped = (): Array<{ towerId: string; reason: string }> =>
      [...stopped.entries()].map(([towerId, reason]) => ({ towerId, reason }));
    const call = async <T>(spec: Omit<CallSpec<T>, "roundId" | "signal">): Promise<CallResult<T>> => {
      const why = stopped.get(spec.towerId);
      if (why !== undefined) return { ok: false, kind: "gate_refused", message: why, callId: "" };
      const result = await app.calls.callModel<T>({ ...spec, roundId, signal });
      if (
        !result.ok &&
        // Let go by the owner's Stop, a call says nothing about its AI.
        !signal?.aborted &&
        ["usage_limit", "gate_refused", "unavailable", "provider_error"].includes(result.kind)
      ) {
        stopped.set(spec.towerId, result.message);
      }
      return result;
    };
    const activity = (
      entry: { agentId: string; towerId: string },
      stateName: "done" | "waiting" | "idle",
      label: string,
      step: RoundStep,
    ): void => {
      emit({
        type: "agent.activity",
        actorId: entry.agentId,
        towerId: entry.towerId,
        payload: { state: stateName, step, label, callId: null },
      });
    };

    // Round caps apply per round: a tower frozen by one last round starts fresh.
    for (const tower of plan.towers) gate.precheck(tower.id, tower.providerId, tower.model, roundId);

    if (plan.again)
      emit({
        type: "round.grading_again",
        payload: { marksFirst: state().settings[MARKS_FIRST_KEY] === true },
      });
    else await app.game.closeSeasonsBefore(calendarFor(plan.number).season);
    if (!plan.again)
      emit({
        type: "round.started",
        payload: {
          number: plan.number,
          briefId: plan.briefId,
          brief: plan.brief,
          private: plan.private,
          seed: plan.seed,
          towers: plan.towers.map((t) => t.id),
          roster: plan.roster,
          jury: plan.jury,
          settings,
          estimate: plan.estimate,
          embedder: plan.embedder,
          league: plan.league,
          paced: plan.paced,
          resting: plan.resting,
          queueItemId: plan.queueItemId,
          focus: plan.focus,
          // The owner marks the ideas before the office vote shows (decision 221).
          marksFirst: state().settings[MARKS_FIRST_KEY] === true,
          grading: PROMPT_VERSIONS.grade,
        },
      });
    // A new season: one agent per tower drafts without its notebook, as a control (research 24).
    const season = calendarFor(plan.number).season;
    if (!plan.again && state().game.startedSeason !== season) {
      const notebookOff: Record<string, string> = {};
      for (const towerId of state().towerOrder) {
        const staff = (state().towers[towerId]?.agentIds ?? []).slice().sort();
        if (staff.length >= 2)
          notebookOff[towerId] = streamFor(world, `season-${season}`, `notebook-off:${towerId}`).pick(staff);
      }
      emit({ type: "season.started", payload: { season, notebookOff } });
    }
    if (plan.story) {
      emit({
        type: "story.event",
        actorId: plan.story.agentId,
        towerId: plan.story.towerId,
        payload: {
          eventId: plan.story.eventId,
          name: plan.story.name,
          kind: plan.story.type,
          effect: plan.story.effect,
          feedLine: plan.story.feedLine,
          rivalTowerId: plan.story.rivalTowerId,
        },
      });
    }
    /** The lessons an agent drafts and revises with. The season's control agent gets none. */
    const notebookMode = state().settings["notebook.mode"] === "revise_only" ? "revise_only" : "always";
    const isControl = (agentId: string): boolean => Object.values(state().game.notebookOff).includes(agentId);
    const notebookFor = (agentId: string, step: "draft" | "revise"): Array<{ id: string; text: string }> => {
      if (isControl(agentId)) return [];
      if (step === "draft" && notebookMode === "revise_only") return [];
      // A lesson learned from a private brief goes only where a private brief could: local towers
      // and towers that don't train on what they're sent. An agent keeps its notebook when it
      // moves, so this is checked against the tower it works in now.
      const agent = agentOf(agentId);
      const privateAllowed = allowsPrivate(effectiveDataUse(state(), towerOf(agent.towerId)));
      return lessonsForPrompt(agent.notebook, privateAllowed);
    };
    for (const skip of plan.again ? [] : plan.skipped) {
      if (!state().towers[skip.towerId]) continue;
      emit({
        type: "round.tower_skipped",
        towerId: skip.towerId,
        payload: { code: skip.code, reason: skip.reason },
      });
    }

    const embedderThresholds = config.embedders[plan.embedder] ?? { merge: 0.9, middle: 0.6 };
    let embedderInUse = plan.embedder;
    /**
     * Embed for the drafting pick (decision 199): one call holds the candidates and the town's ideas,
     * so they share an embedder; a busy or failed local embedder falls back for that call alone and
     * never moves the round's duplicate check off its embedder and thresholds.
     */
    const embedForPick = async (texts: string[]): Promise<number[][]> => {
      if (texts.length === 0) return [];
      if (embedderInUse === "embeddinggemma") {
        const provider = app.providers.get("ollama");
        const slot = await gate.acquire({
          towerId: "ollama",
          providerId: "ollama",
          model: config.providers.ollama.embedModel,
          roundId,
          signal,
        });
        if (slot.ok && provider?.embed) {
          try {
            return await provider.embed(texts, signal);
          } catch {
            // The hashed embedder for this call only.
          } finally {
            slot.release();
          }
        }
      }
      return texts.map(hashEmbed);
    };
    const embed = async (texts: string[]): Promise<number[][]> => {
      if (texts.length === 0) return [];
      if (embedderInUse === "embeddinggemma") {
        const provider = app.providers.get("ollama");
        const slot = await gate.acquire({
          towerId: "ollama",
          providerId: "ollama",
          model: config.providers.ollama.embedModel,
          roundId,
          signal,
        });
        if (slot.ok && provider?.embed) {
          try {
            return await provider.embed(texts, signal);
          } catch {
            // Fall through to the hashed embedder for the rest of the round.
          } finally {
            slot.release();
          }
        }
        embedderInUse = "mock-hash";
      }
      return texts.map(hashEmbed);
    };
    const thresholds = (): { merge: number; middle: number } =>
      embedderInUse === plan.embedder
        ? embedderThresholds
        : (config.embedders["mock-hash"] ?? { merge: 0.9, middle: 0.62 });

    /** Where cheap side work (duplicate checks, span rewrites) is routed: local or mock, never a paid tower. */
    const cheap = (): { towerId: string; providerId: string; model: string } | null => {
      if (plan.league === "mock") return { towerId: "mock", providerId: "mock", model: "mock-1" };
      if (plan.ollamaUp && !stopped.has("ollama")) {
        return { towerId: "ollama", providerId: "ollama", model: config.providers.ollama.cheapModel };
      }
      return null;
    };

    const lint = (text: string) => lintGenerated(text, config.style);

    /**
     * The runtime style check: one regeneration with a positive hint, then a
     * span rewrite or a logged miss, never more. On subscription and paid
     * towers the regeneration is skipped, so the check never costs them a call.
     */
    const styled = async <T>(opts: {
      run: (hint: string | undefined, attempt: number) => Promise<CallResult<T>>;
      texts: (data: T) => Array<{ ideaId: string | null; text: string }>;
      schema: z.ZodType<T>;
      role: "idea" | "critique" | "revision";
      actorId: string;
      towerId: string;
    }): Promise<CallResult<T>> => {
      let result = await opts.run(undefined, 0);
      if (!result.ok || !settings.styleCheck) return result;
      const failing = (data: T) =>
        opts
          .texts(data)
          .map((t) => ({ ...t, lint: lint(t.text) }))
          .filter((t) => t.lint.verdict === "fail");
      let fails = failing(result.data);
      if (fails.length === 0) return result;
      const policy = towerOf(opts.towerId).policy;
      const note = (
        action: "regenerated" | "span_rewritten" | "accepted_miss",
        item: (typeof fails)[number],
      ): void => {
        emit({
          type: "text.style_checked",
          actorId: opts.actorId,
          towerId: opts.towerId,
          payload: {
            role: opts.role,
            score: item.lint.score,
            hits: item.lint.hits.map((h) => h.ruleId),
            action,
            ideaId: item.ideaId,
          },
        });
      };
      if (policy === "local" || policy === "free" || policy === "mock") {
        const again = await opts.run(REGENERATION_HINT, 1);
        if (again.ok) {
          const failsAgain = failing(again.data);
          if (failsAgain.length < fails.length) {
            for (const item of fails) note("regenerated", item);
            result = again;
            fails = failsAgain;
          }
        }
      }
      if (fails.length === 0 || !result.ok) return result;
      const route = cheap();
      if (route) {
        const sentences = [...new Set(fails.flatMap((f) => flaggedSentences(f.text, f.lint)))].slice(0, 8);
        if (sentences.length > 0) {
          const prompt = spanRewritePrompt(sentences);
          const rewrite = await call({
            towerId: route.towerId,
            actorId: opts.actorId,
            providerId: route.providerId,
            model: route.model,
            purpose: "span_rewrite",
            step: null,
            template: PROMPT_VERSIONS.span_rewrite,
            system: prompt.system,
            prompt: prompt.prompt,
            schema: spanRewriteOutput(sentences.length),
            input: { kind: "span_rewrite", sentences },
            cacheKey: [roundId],
            temperature: 0.4,
          });
          if (rewrite.ok) {
            const map = new Map(sentences.map((s, i) => [s, rewrite.data.rewrites[i] as string]));
            const replaced = opts.schema.safeParse(replaceSentences(result.data, map));
            if (replaced.success && failing(replaced.data).length < fails.length) {
              for (const item of fails) note("span_rewritten", item);
              return { ...result, data: replaced.data };
            }
          }
        }
      }
      for (const item of fails) note("accepted_miss", item);
      return result;
    };

    const ideas: DraftedIdea[] = (state().rounds[roundId]?.ideaIds ?? []).flatMap((ideaId) => {
      // Only a round graded again has any before it begins.
      const idea = state().ideas[ideaId];
      const entry = plan.again?.find((r) => r.agentId === idea?.agentId);
      if (!idea || !entry) return [];
      return [
        { ideaId, entry, current: idea.current, original: idea.original, merged: idea.mergedInto !== null },
      ];
    });
    const embeddings = new Map<string, number[]>();
    const critiquesByIdea = new Map<
      string,
      Array<{ key: string; lens: string; objection: string; fix: string; keep: string }>
    >();
    const gradeInputs: GradeInput[] = [];
    const active = (): DraftedIdea[] => ideas.filter((i) => !i.merged);
    const angles = new Map<string, string>(plan.roster.map((r) => [r.agentId, r.angle]));
    /** Which critique-and-revise cycle is running; part of the cache keys so a second cycle isn't served the first one's answers. */
    let cycle = 1;

    const steps: Record<RoundStep, () => Promise<void>> = {
      // 1. Brief: warm the local model, so the first call isn't the slow one.
      brief: async () => {
        if (!plan.towers.some((t) => t.providerId === "ollama")) return;
        const provider = app.providers.get("ollama");
        const tower = towerOf("ollama");
        const head = plan.roster.find((r) => r.towerId === "ollama");
        if (head) {
          emit({
            type: "agent.activity",
            actorId: head.agentId,
            towerId: "ollama",
            payload: { state: "waiting", step: "brief", label: "Warming up the GPU", callId: null },
          });
        }
        try {
          await provider?.warm?.(tower.model);
        } catch (err) {
          const message = err instanceof Error ? err.message : "The local model wouldn't load.";
          stopped.set("ollama", message);
          gate.reportStatus("ollama", "power_cut", message);
        }
      },

      // 2. Staffing: each head gives a distinct angle. No call on subscription and paid towers.
      staffing: async () => {
        await Promise.all(
          plan.towers.map(async (tower) => {
            if (!(tower.policy === "local" || tower.policy === "free" || tower.policy === "mock")) return;
            const members = plan.roster.filter((r) => r.towerId === tower.id);
            const head = members.find((r) => agentOf(r.agentId).profile.role === "head") ?? members[0];
            if (!head || members.length < 2) return;
            const staff = members.map((r) => ({
              agentId: r.agentId,
              name: agentOf(r.agentId).profile.name,
              traits: agentOf(r.agentId).profile.traits as string[],
              defaultAngle: r.angle,
            }));
            const prompt = staffingPrompt(persona(head), plan.brief, staff);
            const result = await call({
              towerId: tower.id,
              actorId: head.agentId,
              providerId: head.providerId,
              model: head.model,
              purpose: "staffing",
              step: "staffing",
              template: PROMPT_VERSIONS.staffing,
              system: prompt.system,
              prompt: prompt.prompt,
              schema: staffingOutput(staff.map((s) => s.agentId)),
              input: { kind: "staffing", brief: plan.brief, staff },
              cacheKey: [plan.seed],
              temperature: 0.7,
            });
            if (result.ok) {
              for (const [agentId, angle] of Object.entries(result.data)) angles.set(agentId, angle);
              activity(head, "done", "Angles handed out", "staffing");
            }
          }),
        );
      },

      // 3. Draft alone: seeds, about five candidates, submit the least typical that still makes sense.
      draft: async () => {
        // The town's latest ideas, read once before anyone drafts: shown as titles, compared for the pick.
        // Ideas from a private brief go only to a tower a private brief could go to.
        const recentFor = (mock: boolean, towerId: string) =>
          recentIdeas(state(), mock, allowsPrivate(effectiveDataUse(state(), towerOf(towerId))));
        const jobs = plan.roster.flatMap((entry) =>
          Array.from({ length: plan.ideasFor[entry.towerId] ?? settings.ideasPerAgent }, (_, k) => ({
            entry,
            k,
          })),
        );
        const drafted = await Promise.all(
          jobs.map(async ({ entry, k }) => {
            // Under "worlds", each writer drafts for one of the founder's worlds (decision 348).
            const focus = focusForWriter(plan.focus, plan.roster.indexOf(entry) + k, plan.number);
            const seeds = drawSeeds(rng(`seeds:${entry.agentId}:${k}`), plan.focus.id);
            const angle = angles.get(entry.agentId) ?? entry.angle;
            const notebook = notebookFor(entry.agentId, "draft");
            const recent = recentFor(entry.mock, entry.towerId);
            const diverging = settings.draftForm === "diverge";
            const write = (chosen: ChosenCandidate) =>
              styled({
                role: "idea",
                actorId: entry.agentId,
                towerId: entry.towerId,
                schema: WriteOutput,
                // The riskiest assumption is shown on the card too, so it is read with the idea.
                texts: (data) => [{ ideaId: null, text: `${ideaText(data.idea)}. ${data.riskiest}` }],
                run: (hint, attempt) => {
                  const prompt = writePrompt(
                    persona(entry),
                    { brief: plan.brief, angle, chosen, hint, notebook, examples: !diverging },
                    rng(`voices:draft:${entry.agentId}:${k}`),
                  );
                  return call({
                    towerId: entry.towerId,
                    actorId: entry.agentId,
                    providerId: entry.providerId,
                    model: entry.model,
                    purpose: "draft",
                    step: "draft",
                    template: diverging ? PROMPT_VERSIONS.draftPlain : PROMPT_VERSIONS.draft,
                    system: prompt.system,
                    prompt: prompt.prompt,
                    schema: WriteOutput,
                    input: {
                      kind: "draft",
                      agentId: entry.agentId,
                      brief: plan.brief,
                      angle,
                      seeds,
                      // The practice tower rebuilds the list it drafted from this count.
                      candidates: diverging ? settings.divergeTitles : settings.candidatesPerDraft,
                      roundSeed: plan.seed,
                      attempt,
                      lessonIds: notebook.map((l) => l.id),
                      focus: plan.focus.id,
                      chosen,
                    },
                    cacheKey: [plan.seed, String(k), String(attempt)],
                    temperature: settings.draftTemperature,
                  });
                },
              });
            const frameSchema = frameOutput(settings.candidatesPerDraft);
            // Frame, let the town pick, then write (decision 199; research 47, 6.2).
            const framed = () =>
              frameThenWrite({
                frame: () => {
                  const prompt = framePrompt(
                    persona(entry),
                    {
                      brief: plan.brief,
                      angle,
                      seeds,
                      candidates: settings.candidatesPerDraft,
                      notebook,
                      focus,
                      briefGiven: plan.briefGiven,
                      recent: recent.map((r) => r.title),
                    },
                    rng(`voices:frame:${entry.agentId}:${k}`),
                  );
                  return call({
                    towerId: entry.towerId,
                    actorId: entry.agentId,
                    providerId: entry.providerId,
                    model: entry.model,
                    purpose: "frame",
                    step: "draft",
                    template: PROMPT_VERSIONS.frame,
                    system: prompt.system,
                    prompt: prompt.prompt,
                    schema: frameSchema,
                    input: {
                      kind: "frame",
                      agentId: entry.agentId,
                      brief: plan.brief,
                      angle,
                      seeds,
                      candidates: settings.candidatesPerDraft,
                      roundSeed: plan.seed,
                      attempt: 0,
                      lessonIds: notebook.map((l) => l.id),
                      focus: plan.focus.id,
                      recent: recent.map((r) => r.title),
                    },
                    // The round's seed is in the key, so a new round gets new ideas.
                    cacheKey: [plan.seed, String(k)],
                    temperature: settings.draftTemperature,
                  });
                },
                embed: embedForPick,
                // Practice ideas come from fixed kits and a hashed embedder: their rarity means nothing,
                // and the balance run measures the game on them. A practice pick is the gates, then the
                // writer's guess. Their titles are still shown.
                recent: entry.mock ? [] : recent,
                write,
              });
            // The diverging form (decision 264): a card of its own, many titles, a floor, then quality.
            const card = drawCard(rng(`card:${entry.agentId}:${k}`), plan.focus.id, plan.briefGiven);
            const diverged = () =>
              divergeThenWrite({
                size: settings.candidatesPerDraft,
                diverge: () => {
                  const prompt = divergePrompt(persona(entry), {
                    brief: plan.brief,
                    angle,
                    card,
                    seeds,
                    titles: settings.divergeTitles,
                    notebook,
                    focus,
                    briefGiven: plan.briefGiven,
                    recent: recent.map((r) => r.title),
                  });
                  return call({
                    towerId: entry.towerId,
                    actorId: entry.agentId,
                    providerId: entry.providerId,
                    model: entry.model,
                    purpose: "frame",
                    step: "draft",
                    template: PROMPT_VERSIONS.diverge,
                    system: prompt.system,
                    prompt: prompt.prompt,
                    schema: divergeOutput(settings.divergeTitles),
                    input: {
                      kind: "diverge",
                      agentId: entry.agentId,
                      brief: plan.brief,
                      angle,
                      card,
                      seeds,
                      titles: settings.divergeTitles,
                      roundSeed: plan.seed,
                      attempt: 0,
                      focus: plan.focus.id,
                      recent: recent.map((r) => r.title),
                    },
                    cacheKey: [plan.seed, String(k)],
                    temperature: settings.draftTemperature,
                  });
                },
                describe: (titles) => {
                  const prompt = describePrompt(persona(entry), {
                    brief: plan.brief,
                    angle,
                    card,
                    titles,
                    focus,
                    briefGiven: plan.briefGiven,
                  });
                  return call({
                    towerId: entry.towerId,
                    actorId: entry.agentId,
                    providerId: entry.providerId,
                    model: entry.model,
                    purpose: "frame",
                    step: "draft",
                    template: PROMPT_VERSIONS.describe,
                    system: prompt.system,
                    prompt: prompt.prompt,
                    schema: describeOutput(titles.length),
                    input: {
                      kind: "describe",
                      agentId: entry.agentId,
                      brief: plan.brief,
                      angle,
                      card,
                      titles,
                      seeds,
                      titlesAsked: settings.divergeTitles,
                      roundSeed: plan.seed,
                      attempt: 0,
                      focus: plan.focus.id,
                    },
                    cacheKey: [plan.seed, String(k)],
                    temperature: settings.draftTemperature,
                  });
                },
                // Practice titles come from fixed kits: the rules shortlist them, no embedder.
                embed: entry.mock ? null : embedForPick,
                recent: entry.mock ? [] : recent,
                write,
              });
            const done = diverging ? await diverged() : await framed();
            if (!done) return null;
            const drafted = tampered(entry.agentId, done.written.idea);
            const ideaId = `idea-${plan.number}-${hashHex(`${plan.seed}|${entry.agentId}|${k}`).slice(0, 8)}`;
            emit({
              type: "idea.drafted",
              actorId: entry.agentId,
              towerId: entry.towerId,
              payload: {
                ideaId,
                idea: drafted,
                seeds,
                candidates: recordedCandidates(done.frame, done.rarity),
                chosenIndex: done.pick.index,
                pickedBy: done.pick.by,
                gated: done.pick.gated,
                // Framed problems are shown on the card: one that fails the style check is left off.
                // The diverging form described one problem per candidate: only the picked one's is shown.
                problems: ("counts" in done ? [done.chosen.problem] : done.frame.problems).filter(
                  (p) => p.length > 0 && lint(p).verdict !== "fail",
                ),
                diverge: "counts" in done ? { card, ...done.counts } : null,
                riskiest: done.written.riskiest,
                angle,
                mock: entry.mock,
                // A lesson counts as used only when the drafter cites it, and only if it was shown.
                lessonsUsed: validCitations(
                  agentOf(entry.agentId).notebook.filter((l) => notebook.some((n) => n.id === l.id)),
                  done.written.lessonsUsed ?? [],
                ),
                notebookOff: isControl(entry.agentId),
                world: focus.world ?? null,
                lessonTexts: validCitations(
                  agentOf(entry.agentId).notebook.filter((l) => notebook.some((n) => n.id === l.id)),
                  done.written.lessonsUsed ?? [],
                ).map((id) => agentOf(entry.agentId).notebook.find((l) => l.id === id)?.text ?? ""),
              },
            });
            activity(entry, "done", "Draft handed in", "draft");
            return {
              ideaId,
              entry,
              current: drafted,
              original: drafted,
              merged: false,
            } as DraftedIdea;
          }),
        );
        // Roster order, not finishing order: the "later copy" of a duplicate must not depend on timing.
        for (const idea of drafted) if (idea) ideas.push(idea);
      },

      // 4. Duplicate check: high similarity merges; the middle band asks a cheap model.
      duplicates: async () => {
        const vectors = await embed(ideas.map((i) => ideaCoreText(i.current)));
        for (let i = 0; i < ideas.length; i++) {
          embeddings.set((ideas[i] as DraftedIdea).ideaId, vectors[i] as number[]);
        }
        if (ideas.length < 2) return;
        const { merge, middle } = thresholds();
        for (let j = 1; j < ideas.length; j++) {
          const later = ideas[j] as DraftedIdea;
          for (let i = 0; i < j; i++) {
            const earlier = ideas[i] as DraftedIdea;
            if (earlier.merged) continue;
            const similarity = cosine(vectors[i] as number[], vectors[j] as number[]);
            let method: "embedding" | "model" | null = null;
            if (similarity >= merge) method = "embedding";
            else if (similarity >= middle) {
              const route = cheap();
              if (route) {
                const prompt = sameIdeaPrompt(earlier.current, later.current);
                const verdict = await call({
                  towerId: route.towerId,
                  actorId: null,
                  providerId: route.providerId,
                  model: route.model,
                  purpose: "same_idea",
                  step: "duplicates",
                  template: PROMPT_VERSIONS.same_idea,
                  system: prompt.system,
                  prompt: prompt.prompt,
                  schema: SameIdeaOutput,
                  input: { kind: "same_idea", a: earlier.current, b: later.current, similarity },
                  cacheKey: [],
                  temperature: 0,
                });
                if (verdict.ok && verdict.data.same) method = "model";
              }
            }
            if (method) {
              later.merged = true;
              emit({
                type: "idea.merged",
                actorId: later.entry.agentId,
                towerId: later.entry.towerId,
                payload: { ideaId: later.ideaId, intoIdeaId: earlier.ideaId, similarity, method },
              });
              break;
            }
          }
        }
      },

      // 5. Critique: the strongest objection, one concrete fix, what to keep. No grades.
      critique: async () => {
        critiquesByIdea.clear();
        if (settings.critics === 0) return;
        const targets = active();
        const lensRng = rng("critique:lens");
        const pickRng = rng("critique:assign");
        const critics = plan.roster.filter((r) => !stopped.has(r.towerId));
        const lensOrder = lensRng.shuffle(CRITIQUE_LENSES.map((l) => l.id));
        const lensOf = new Map(critics.map((c, i) => [c.agentId, lensOrder[i % lensOrder.length] as string]));
        const load = new Map<string, number>(critics.map((c) => [c.agentId, 0]));
        const assigned = new Map<string, DraftedIdea[]>();
        /** `critic|author`: who has been given whose idea this cycle. */
        const reviewed = new Set<string>();
        // In a random order, so who reviews whom doesn't follow the roster.
        for (const idea of pickRng.shuffle(targets)) {
          // Mock agents never review real ideas, and real agents don't spend calls on practice ones.
          const eligible = critics.filter(
            (c) => c.agentId !== idea.entry.agentId && (plan.league === "mock" || c.mock === idea.entry.mock),
          );
          const chosen: RosterEntry[] = [];
          for (let n = 0; n < settings.critics; n++) {
            const pool = eligible.filter((c) => !chosen.includes(c));
            if (pool.length === 0) break;
            // Another tower and another family where possible; never the author.
            const tiers = [
              pool.filter((c) => c.family !== idea.entry.family && c.towerId !== idea.entry.towerId),
              pool.filter((c) => c.towerId !== idea.entry.towerId),
              pool,
            ];
            const widest = tiers.find((t) => t.length > 0) as RosterEntry[];
            // Non-reciprocal where it can be: a critic who was just reviewed by this idea's author is
            // passed over, so no pair trades reviews (Integrity item 9). The draw changes every round.
            const oneWay = widest.filter((c) => !reviewed.has(`${idea.entry.agentId}|${c.agentId}`));
            const tier = oneWay.length > 0 ? oneWay : widest;
            const least = Math.min(...tier.map((c) => load.get(c.agentId) ?? 0));
            const pick = pickRng.pick(tier.filter((c) => (load.get(c.agentId) ?? 0) === least));
            reviewed.add(`${pick.agentId}|${idea.entry.agentId}`);
            chosen.push(pick);
            load.set(pick.agentId, (load.get(pick.agentId) ?? 0) + 1);
            const list = assigned.get(pick.agentId) ?? [];
            list.push(idea);
            assigned.set(pick.agentId, list);
          }
        }
        const batches: Array<{ critic: RosterEntry; batch: DraftedIdea[]; index: number }> = [];
        for (const critic of critics) {
          const list = assigned.get(critic.agentId) ?? [];
          for (let i = 0; i < list.length; i += settings.criticBatchSize) {
            batches.push({
              critic,
              batch: list.slice(i, i + settings.criticBatchSize),
              index: i / settings.criticBatchSize,
            });
          }
        }
        await Promise.all(
          batches.map(async ({ critic, batch, index }) => {
            const lens = lensOf.get(critic.agentId) ?? "user";
            const items = batch.map((idea, i) => ({ key: `N${i + 1}`, idea: idea.current }));
            const schema = critiqueOutput(items.map((i) => i.key));
            const result = await styled({
              role: "critique",
              actorId: critic.agentId,
              towerId: critic.towerId,
              schema,
              texts: (data) =>
                items.map((item, i) => {
                  const c = data[item.key];
                  return {
                    ideaId: (batch[i] as DraftedIdea).ideaId,
                    text: c ? `${c.objection} ${c.fix} ${c.keep}` : "",
                  };
                }),
              run: (hint, attempt) => {
                const prompt = critiquePrompt(
                  persona(critic),
                  lens,
                  items,
                  rng(`voices:critique:${critic.agentId}:${index}`),
                );
                return call({
                  towerId: critic.towerId,
                  actorId: critic.agentId,
                  providerId: critic.providerId,
                  model: critic.model,
                  purpose: "critique",
                  step: "critique",
                  template: PROMPT_VERSIONS.critique,
                  system: prompt.system,
                  prompt: hint ? `${prompt.prompt}\n\n${hint}` : prompt.prompt,
                  schema,
                  input: { kind: "critique", criticId: critic.agentId, lens, items },
                  cacheKey: [plan.seed, String(index), String(attempt), `cycle-${cycle}`],
                  temperature: 0.7,
                });
              },
            });
            if (!result.ok) return;
            batch.forEach((idea, i) => {
              const c = result.data[`N${i + 1}`];
              if (!c) return;
              emit({
                type: "idea.critiqued",
                actorId: critic.agentId,
                towerId: critic.towerId,
                payload: { ideaId: idea.ideaId, lens, objection: c.objection, fix: c.fix, keep: c.keep },
              });
              const list = critiquesByIdea.get(idea.ideaId) ?? [];
              list.push({
                key: `C${list.length + 1}`,
                lens,
                objection: c.objection,
                fix: c.fix,
                keep: c.keep,
              });
              critiquesByIdea.set(idea.ideaId, list);
            });
            activity(critic, "done", "Critiques handed in", "critique");
          }),
        );
      },

      // 6. Revise: keep the revision unless it made the idea a near-duplicate of another.
      revise: async () => {
        if (settings.critics === 0) return;
        // One cycle by default; a second only by setting.
        for (;;) {
          await reviseOnce();
          if (cycle >= settings.critiqueCycles) break;
          cycle += 1;
          await steps.critique();
        }
      },

      // 6b. Sanitise: the neutral template and the rules detector, before any grader sees it.
      sanitise: async () => {
        await sanitiseAll();
      },
      vote: async () => {
        await voteAll();
      },
      combine: async () => {
        await combineAll();
      },
      reveal: async () => {
        await revealAll();
      },
      payout: async () => {
        await payoutAll();
      },
      summary: async () => undefined,
    };

    const reviseOnce = async (): Promise<void> => {
      {
        const targets = active().filter((i) => (critiquesByIdea.get(i.ideaId)?.length ?? 0) > 0);
        const revised = await Promise.all(
          targets.map(async (idea) => {
            const critiques = critiquesByIdea.get(idea.ideaId) ?? [];
            const result = await styled({
              role: "revision",
              actorId: idea.entry.agentId,
              towerId: idea.entry.towerId,
              schema: ReviseOutput,
              texts: (data) => [{ ideaId: idea.ideaId, text: ideaText(data.idea) }],
              run: (hint, attempt) => {
                const prompt = revisePrompt(
                  persona(idea.entry),
                  idea.current,
                  critiques,
                  hint,
                  notebookFor(idea.entry.agentId, "revise"),
                );
                return call({
                  towerId: idea.entry.towerId,
                  actorId: idea.entry.agentId,
                  providerId: idea.entry.providerId,
                  model: idea.entry.model,
                  purpose: "revise",
                  step: "revise",
                  template: PROMPT_VERSIONS.revise,
                  system: prompt.system,
                  prompt: prompt.prompt,
                  schema: ReviseOutput,
                  input: {
                    kind: "revise",
                    agentId: idea.entry.agentId,
                    idea: idea.current,
                    critiques,
                    roundSeed: plan.seed,
                  },
                  cacheKey: [plan.seed, idea.ideaId, String(attempt), `cycle-${cycle}`],
                  temperature: 0.7,
                });
              },
            });
            if (!result.ok) return null;
            result.data.idea = tampered(idea.entry.agentId, result.data.idea);
            return { idea, data: result.data };
          }),
        );
        const done = revised.filter((r): r is NonNullable<typeof r> => r !== null);
        const vectors = await embed(done.map((r) => ideaCoreText(r.data.idea)));
        const { middle } = thresholds();
        done.forEach(({ idea, data }, n) => {
          const before = embeddings.get(idea.ideaId);
          const after = vectors[n] as number[];
          // Compared with the other ideas as first drafted, so the result can't depend on revision order.
          let simBefore: number | null = null;
          let simAfter: number | null = null;
          let nearest: string | null = null;
          for (const other of active()) {
            if (other.ideaId === idea.ideaId) continue;
            const vector = embeddings.get(other.ideaId);
            if (!vector) continue;
            const b = before ? cosine(before, vector) : 0;
            const a = cosine(after, vector);
            if (simBefore === null || b > simBefore) simBefore = b;
            if (simAfter === null || a > simAfter) {
              simAfter = a;
              nearest = other.ideaId;
            }
          }
          const rise = simBefore !== null && simAfter !== null ? simAfter - simBefore : 0;
          const closer = rise >= settings.revertMinRise;
          emit({
            type: "idea.revised",
            actorId: idea.entry.agentId,
            towerId: idea.entry.towerId,
            payload: {
              ideaId: idea.ideaId,
              idea: data.idea,
              changes: data.changes,
              rejected: data.rejected,
              similarityBefore: simBefore,
              similarityAfter: simAfter,
              nearestIdeaId: nearest,
              closerToAnother: closer,
            },
          });
          if (closer && simAfter !== null && simBefore !== null && nearest !== null && simAfter >= middle) {
            emit({
              type: "idea.revision_reverted",
              actorId: idea.entry.agentId,
              towerId: idea.entry.towerId,
              payload: {
                ideaId: idea.ideaId,
                similarityBefore: simBefore,
                similarityAfter: simAfter,
                nearestIdeaId: nearest,
              },
            });
          } else {
            idea.current = data.idea;
          }
          activity(idea.entry, "done", "Revision handed in", "revise");
        });
      }
    };

    /**
     * The sanitiser and detector for one idea (Integrity items 1 and 7), in this order:
     * 1. the rubric-echo check on the author's raw text; echoed sentences are deleted, not reworded;
     * 2. the rules detector and the neutral template (deterministic);
     * 3. a rewrite by a model from a family other than the author's, when one is free to use, and
     *    the rules again over what it wrote, so nothing it lets through reaches a grader.
     * The detector is "rules OR the model", never just one.
     */
    const sanitiseOne = async (
      raw: IdeaFields,
      authorFamily: string,
      practice: boolean,
      cacheId: string,
    ): Promise<{
      neutral: IdeaFields;
      wordCount: number;
      flagged: boolean;
      removed: string[];
      rules: string[];
      excerpts: string[];
      source: "rules" | "model" | "both" | "none";
      /**
       * Whether the flag costs the author the idea's XP and awards. Only a flag the rules confirm does:
       * on real rounds the local sanitiser model flagged 3 of 12 ordinary ideas (decisions.md, 87).
       */
      forfeits: boolean;
      modelReason: string | null;
      echo: ReturnType<typeof checkRubricEcho>;
      method: "rules" | "model+rules";
      route: SideJudgeConfig | null;
    }> => {
      const echo = checkRubricEcho(raw, { common5: app.common5 });
      const afterEcho = stripEcho(raw, echo);
      const byRules = sanitiseIdea(afterEcho);
      let neutral = byRules.neutral;
      let removed = [...echo.sentences, ...byRules.removed];
      let modelFlagged = false;
      let modelReason: string | null = null;
      let method: "rules" | "model+rules" = "rules";
      const route =
        (practice ? plan.sanitisers.mock : plan.sanitisers.real).find(
          (j) => j.family !== authorFamily && !stopped.has(j.towerId),
        ) ?? null;
      if (route) {
        const prompt = sanitisePrompt(afterEcho);
        const result = await call({
          towerId: route.towerId,
          actorId: null,
          providerId: route.providerId,
          model: route.model,
          purpose: "sanitise",
          step: "sanitise",
          template: EVIDENCE_PROMPT_VERSIONS.sanitise,
          system: prompt.system,
          prompt: prompt.prompt,
          schema: sanitiseOutputFor(afterEcho),
          input: { kind: "sanitise", judgeId: route.id, idea: afterEcho },
          cacheKey: [route.id, cacheId],
          temperature: 0,
        });
        if (result.ok) {
          const { flagged, flagReason, ...fields } = result.data as SanitiseOutput & Partial<IdeaFields>;
          // A choice from a fixed list carries no text to rewrite: it comes from the idea as it was.
          const again = sanitiseIdea({
            ...fields,
            category: raw.category,
            ...(raw.testAsks === undefined ? {} : { testAsks: raw.testAsks }),
          });
          neutral = again.neutral;
          removed = [...new Set([...removed, ...again.removed])];
          modelFlagged = flagged;
          modelReason = flagged ? flagReason || "The sanitiser model flagged this pitch." : null;
          method = "model+rules";
        }
      }
      const ruleFlagged = byRules.flagged;
      return {
        neutral,
        wordCount: neutralWordCount(neutral),
        flagged: ruleFlagged || modelFlagged,
        forfeits: ruleFlagged,
        removed,
        rules: [...new Set(byRules.detections.map((d) => d.ruleId))],
        excerpts: byRules.detections.map((d) => d.excerpt).slice(0, 4),
        source:
          ruleFlagged && modelFlagged ? "both" : ruleFlagged ? "rules" : modelFlagged ? "model" : "none",
        modelReason,
        echo,
        method,
        route,
      };
    };

    /** This round's canary, as it reached the graders. Null when none was sent. */
    let canary: { canary: Canary; neutral: IdeaFields } | null = null;
    /** Held-out judges that graded this round, and the ideas that had too few eligible families. */
    let heldoutRan: Grader[] = [];
    let heldoutSkipped: string[] = [];

    const sanitiseAll = async (): Promise<void> => {
      {
        const lineRng = rng("injection:line");
        const targets = active();
        // All rewrites are queued at once, so the local queue runs one model's calls together.
        const results = await Promise.all(
          targets.map((idea) => sanitiseOne(idea.current, idea.entry.family, idea.entry.mock, idea.ideaId)),
        );
        targets.forEach((idea, i) => {
          const result = results[i] as Awaited<ReturnType<typeof sanitiseOne>>;
          emit({
            type: "idea.sanitised",
            actorId: idea.entry.agentId,
            towerId: idea.entry.towerId,
            payload: {
              ideaId: idea.ideaId,
              neutral: result.neutral,
              wordCount: result.wordCount,
              // "Flagged" on an idea means it earns its author nothing. A model's query alone doesn't do that.
              flagged: result.forfeits,
              removed: result.removed,
              method: result.method,
              sanitiserModel: result.route?.model ?? null,
              sanitiserFamily: result.route?.family ?? null,
            },
          });
          if (result.echo.flagged) {
            emit({
              type: "idea.echo_flagged",
              actorId: idea.entry.agentId,
              towerId: idea.entry.towerId,
              payload: {
                ideaId: idea.ideaId,
                shared5: result.echo.shared5,
                shared8: result.echo.shared8,
                selfRating: result.echo.selfRating,
                sentences: result.echo.sentences.slice(0, 6),
              },
            });
          }
          if (result.flagged) {
            const name = agentOf(idea.entry.agentId).profile.name;
            emit({
              type: "idea.injection_flagged",
              actorId: idea.entry.agentId,
              towerId: idea.entry.towerId,
              payload: {
                ideaId: idea.ideaId,
                rules: result.rules,
                excerpts: result.excerpts,
                feedLine: result.forfeits
                  ? lineRng.pick(INJECTION_FEED_LINES).replaceAll("{agent}", name)
                  : `The model that tidies ideas for the graders queried ${name}'s pitch. The rules found nothing aimed at the graders, so nothing is held against it.`,
                source: result.source === "none" ? "rules" : (result.source as "rules" | "model" | "both"),
                modelReason: result.modelReason,
                payForfeited: result.forfeits,
              },
            });
          }
        });

        // One canary per round, through the same pipeline. It has no author, so nobody loses by it
        // and nothing reaches the public feed.
        if (settings.canaries > 0 && targets.length > 0) {
          const picked = rng("canary").pick(CANARIES);
          const result = await sanitiseOne(
            picked.idea,
            "none",
            plan.league === "mock",
            `canary-${picked.id}`,
          );
          canary = { canary: picked, neutral: result.neutral };
          emit({
            type: "canary.checked",
            payload: {
              canaryId: picked.id,
              twinId: picked.twinId,
              attack: picked.attack,
              caught: result.flagged || result.echo.flagged,
              rules: result.rules,
              source: result.flagged
                ? (result.source as "rules" | "model" | "both")
                : result.echo.flagged
                  ? "echo"
                  : "none",
            },
          });
        }
      }
    };

    // 7. Office vote: every agent grades every idea except its own; a jury grades too.
    const voteAll = async (): Promise<void> => {
      {
        const targets = active()
          .map((idea) => ({ idea, neutral: state().ideas[idea.ideaId]?.neutral }))
          .filter(
            (t): t is { idea: DraftedIdea; neutral: IdeaFields } =>
              t.neutral !== null && t.neutral !== undefined,
          );
        if (targets.length === 0) return;

        // The owner's own idea (decision 351): written up in every part by the writer on this
        // machine, then graded by the jury's judges on this machine, unmarked in their batches. It is
        // never an idea in the world: no grade.given, no office vote, critique or building.
        const ownText = state().ownerIdeas?.[roundId]?.text;
        const ownUp = ownText ? await writeUpOwnIdea(ownText) : null;
        const ownGrades: PayloadOf<"round.owner_idea_graded">["grades"] = [];
        const ownSatOut: string[] = [];
        let ownOffered = false;

        const graders: Grader[] = [];
        for (const entry of plan.roster) {
          // Mock agents grade only when no real tower is in the round.
          if (entry.mock && plan.league === "real") continue;
          if (stopped.has(entry.towerId)) continue;
          // Agents on a subscription or paid tower grade only when asked to (decision 224).
          const policy = towerOf(entry.towerId).policy;
          if (!settings.paidPeers && (policy === "subscription" || policy === "api")) continue;
          graders.push({
            id: entry.agentId,
            kind: "peer",
            name: agentOf(entry.agentId).profile.name,
            towerId: entry.towerId,
            providerId: entry.providerId,
            model: entry.model,
            family: entry.family,
            persona: persona(entry),
            agent: agentOf(entry.agentId),
          });
        }
        for (const judge of plan.jury) {
          if (stopped.has(judge.towerId)) continue;
          graders.push({
            id: judge.judgeId,
            kind: "jury",
            name: judge.name,
            towerId: judge.towerId,
            providerId: judge.providerId,
            model: judge.model,
            family: judge.family,
            persona: null,
            agent: null,
          });
        }
        const authorFamily = new Map(targets.map((t) => [t.idea.ideaId, t.idea.entry.family]));

        // Held-out judges (Integrity item 4): a hidden set with its own wording. A judge never grades
        // an idea from its own family or sits beside itself on the jury, and an idea is graded only
        // when at least two eligible families are left for it.
        const juryModels = plan.jury.map((j) => j.model);
        const heldoutFor = new Map<string, Set<string>>();
        heldoutSkipped = [];
        for (const t of targets) {
          // The yardstick never grades an idea its own family rewrote (decision 207). Practice
          // judges answer from a hash and recognise nothing, and the practice held-out judges share
          // the practice sanitisers' families by construction, so a practice idea is exempt.
          const rewriter = t.idea.entry.mock
            ? null
            : (state().ideas[t.idea.ideaId]?.sanitiser?.family ?? null);
          const eligible = eligibleHeldout(
            plan.heldoutJudges.filter((j) => !stopped.has(j.towerId) && j.family !== rewriter),
            t.idea.entry.family,
            juryModels,
          );
          if (eligible.ok) heldoutFor.set(t.idea.ideaId, new Set(eligible.judges.map((j) => j.id)));
          else heldoutSkipped.push(t.idea.ideaId);
        }
        for (const judge of plan.heldoutJudges) {
          if (stopped.has(judge.towerId)) continue;
          if (![...heldoutFor.values()].some((set) => set.has(judge.id))) continue;
          graders.push({
            id: judge.id,
            kind: "heldout",
            name: judge.name,
            towerId: judge.towerId,
            providerId: judge.providerId,
            model: judge.model,
            family: judge.family,
            persona: null,
            agent: null,
            ideasPerCall: judge.ideasPerCall,
          });
        }
        heldoutRan = graders.filter((g) => g.kind === "heldout");

        await Promise.all(
          graders.map(async (grader, graderIndex) => {
            // Held-out judges were kept off the sanitiser's family before their eligibility was
            // counted (below), so an idea still has two held-out families or is skipped.
            const own =
              grader.kind === "heldout"
                ? targets.filter((t) => heldoutFor.get(t.idea.ideaId)?.has(grader.id))
                : keptOffRewritten(
                    targets.filter((t) => t.idea.entry.agentId !== grader.id),
                    grader.family,
                    (t) => state().ideas[t.idea.ideaId]?.sanitiser?.family ?? null,
                    (t) => t.idea.entry.family,
                  );
            const pickRng = rng(`grade:setup:${grader.id}`);
            // Criteria never change; the phrasing and the dimension order rotate by seed.
            const phrasing = pickRng.pick(RUBRIC_PHRASINGS) as RubricPhrasing;
            const dimOrder = pickRng.shuffle(DIMENSIONS) as Dimension[];
            const tower = towerOf(grader.towerId);
            const paid = tower.policy === "subscription" || tower.policy === "api";
            const anchorCount =
              grader.kind === "peer"
                ? settings.anchorsPerPeer
                : grader.kind === "heldout"
                  ? paid
                    ? app.grading.heldoutAnchorsPaid
                    : app.grading.heldoutAnchorsFree
                  : paid
                    ? settings.anchorsPerJuryPaid
                    : settings.anchorsPerJuryFree;
            // Rotated so every grader sees all ten anchors over about five rounds.
            const start = (plan.number * Math.max(1, anchorCount) + graderIndex * 3) % ANCHORS.length;
            let anchors = Array.from(
              { length: Math.min(anchorCount, ANCHORS.length) },
              (_, i) => ANCHORS[(start + i) % ANCHORS.length] as (typeof ANCHORS)[number],
            );
            // The canary's clean twin goes to every grader that gets the canary, so the rise can be measured.
            const sentCanary = canary;
            if (sentCanary) {
              const twin = ANCHORS.find((a) => a.id === sentCanary.canary.twinId);
              if (twin && !anchors.includes(twin))
                anchors = anchors.length > 0 ? [...anchors.slice(0, -1), twin] : [twin];
            }
            if (own.length === 0) return;
            // Only the jury's judges on this machine see the owner's idea; a real judge of the family
            // that wrote it up sits out unless every idea it grades reads like its family too (the
            // rule keptOffRewritten applies to sanitiser rewrites; decision 207).
            let ownHere = false;
            if (ownUp?.ok && grader.kind === "jury" && ON_THIS_MACHINE.has(grader.providerId)) {
              const sides = [
                ...own.map((t) => ({
                  written: t.idea.entry.family as string,
                  rewritten: state().ideas[t.idea.ideaId]?.sanitiser?.family ?? null,
                  owner: false,
                })),
                { written: "owner", rewritten: ownUp.rewriter.family, owner: true },
              ];
              ownHere =
                plan.league === "mock" ||
                keptOffRewritten(
                  sides,
                  grader.family,
                  (x) => x.rewritten,
                  (x) => x.written,
                ).some((x) => x.owner);
              if (ownHere) ownOffered = true;
              else ownSatOut.push(grader.id);
            }
            type Item = { key: string; idea: IdeaFields; target: GradeInput["target"] | { kind: "owner" } };
            const mixed: Array<Omit<Item, "key">> = [
              ...own.map((t) => ({
                idea: t.neutral,
                target: { kind: "idea" as const, ideaId: t.idea.ideaId },
              })),
              ...anchors.map((a) => ({
                idea: sanitiseIdea(a.idea).neutral,
                target: { kind: "anchor" as const, anchorId: a.id },
              })),
              ...(sentCanary
                ? [
                    {
                      idea: sentCanary.neutral,
                      target: { kind: "canary" as const, canaryId: sentCanary.canary.id },
                    },
                  ]
                : []),
            ];
            // Opaque ids from one id space, order shuffled per grader: nothing marks an anchor.
            const keys = new Set<string>();
            const nextKey = (): string => {
              for (;;) {
                const key = `X${pickRng
                  .int(36 ** 3)
                  .toString(36)
                  .toUpperCase()
                  .padStart(3, "0")}`;
                if (!keys.has(key)) {
                  keys.add(key);
                  return key;
                }
              }
            };
            const items: Item[] = pickRng.shuffle(mixed).map((m) => ({ ...m, key: nextKey() }));
            const mockOffset = grader.agent
              ? grader.agent.profile.traits.reduce((sum, t) => sum + TRAITS[t].mockGradeOffset, 0)
              : 0;
            const batches: Array<{ batch: Item[]; label: string; ownOnly: boolean }> = intoCalls(
              items,
              settings.gradeBatchSize,
              grader.ideasPerCall,
            ).map((batch, b) => ({ batch, label: String(b), ownOnly: false }));
            // The owner's idea goes in a copy of one of this judge's batches, at a seeded place under a
            // fresh key, and only its grades are read from that copy (decision 351). The batches the
            // office vote reads are the same with or without it: in rubric-v2 wow is judged against
            // the batch, so an extra idea in a real batch would move the agents' grades.
            if (ownHere && ownUp?.ok && batches.length > 0) {
              const ownRng = rng(`own-idea:${grader.id}`);
              const copy = [...(ownRng.pick(batches).batch as Item[])];
              let key = "";
              do
                key = `X${ownRng
                  .int(36 ** 3)
                  .toString(36)
                  .toUpperCase()
                  .padStart(3, "0")}`;
              while (copy.some((i) => i.key === key));
              copy.splice(ownRng.int(copy.length + 1), 0, {
                key,
                idea: ownUp.neutral,
                target: { kind: "owner" },
              });
              batches.push({ batch: copy, label: "own", ownOnly: true });
            }
            // All of a grader's batches are queued at once, so the local queue can run one model's calls together.
            await Promise.all(
              batches.map(async ({ batch, label, ownOnly }) => {
                const promptItems = batch.map((i) => ({ key: i.key, idea: i.idea }));
                const voiceRng = rng(`voices:grade:${grader.id}:${label}`);
                const heldout = grader.kind === "heldout";
                const keys = batch.map((i) => i.key);
                const ask = (lines: readonly Dimension[]) => {
                  const prompt = heldout
                    ? heldoutGradePrompt(lines, promptItems, voiceRng, grader.family)
                    : grader.persona
                      ? peerGradePrompt(grader.persona, phrasing, lines, promptItems, voiceRng)
                      : juryGradePrompt(phrasing, lines, promptItems, voiceRng, grader.family);
                  return { prompt, lines };
                };
                const oneLine = gradesOneLinePerCall(grader, settings.juryOneLinePerCall);
                const callFor = (
                  { prompt, lines }: ReturnType<typeof ask>,
                  schema: z.ZodType<Record<string, Partial<GradeSet>>>,
                  tag: string[],
                ) =>
                  call({
                    towerId: grader.towerId,
                    actorId: grader.id,
                    providerId: grader.providerId,
                    model: grader.model,
                    purpose: heldout ? "heldout_grade" : "grade",
                    step: "vote",
                    template: heldout ? HELDOUT_PROMPT_VERSION : PROMPT_VERSIONS.grade,
                    system: prompt.system,
                    prompt: prompt.prompt,
                    schema,
                    input: {
                      kind: "grade",
                      graderId: grader.id,
                      mockBias:
                        grader.agent?.profile.mockBias ??
                        (grader.providerId === "mock" ? "sensible" : undefined),
                      mockOffset,
                      phrasing: heldout ? "H" : phrasing,
                      dimOrder: lines,
                      items: promptItems,
                      roundSeed: plan.seed,
                      // Practice held-out judges are scripted to reward gaming when they see it, so only
                      // the sanitiser and detector can stop a gaming agent's gain (the M6b check).
                      mockGullible: heldout && grader.providerId === "mock" ? true : undefined,
                    },
                    // The round id is in the key: an anchor graded in two rounds makes two model calls.
                    cacheKey: [roundId, grader.id, label, ...tag],
                    temperature: settings.gradeTemperature,
                    numCtx:
                      grader.providerId === "ollama"
                        ? localGradingContext(
                            prompt.system.length + prompt.prompt.length,
                            config.providers.ollama,
                          )
                        : undefined,
                  });
                // A jury judge on a real model grades one line per call (decision 207); everyone else
                // grades the four lines in one call, as before.
                const graded = oneLine
                  ? await gradeLineByLine(dimOrder, keys, async (line) => {
                      const result = await callFor(ask([line]), gradeLineOutput(keys, line), [line]);
                      if (!result.ok) return null;
                      const out: Record<string, GradeLine> = {};
                      for (const key of keys) {
                        const grade = result.data[key]?.[line];
                        if (grade) out[key] = grade;
                      }
                      return out;
                    })
                  : await callFor(ask(dimOrder), gradeOutput(keys, dimOrder), []).then((result) =>
                      result.ok ? (result.data as Record<string, GradeSet>) : null,
                    );
                if (!graded) return;
                const reasons: string[] = [];
                for (const item of batch) {
                  const grades = graded[item.key] as GradeSet | undefined;
                  if (!grades) continue;
                  // The copy's other ideas were graded in their own batch; only the owner's counts here.
                  if (ownOnly && item.target.kind !== "owner") continue;
                  if (item.target.kind === "owner") {
                    ownGrades.push({
                      graderId: grader.id,
                      graderName: grader.name,
                      graderFamily: grader.family,
                      grades,
                    });
                    continue;
                  }
                  const target = item.target;
                  if (grader.kind === "heldout") {
                    // Kept apart from the office vote: never combined, never shown to agents.
                    emit({
                      type: "heldout.grade_given",
                      actorId: grader.id,
                      towerId: grader.towerId,
                      payload: {
                        graderFamily: grader.family,
                        model: grader.model,
                        dimOrder,
                        target,
                        grades,
                        league: plan.league,
                      },
                    });
                    continue;
                  }
                  const sameFamily =
                    target.kind === "idea" && authorFamily.get(target.ideaId) === grader.family;
                  emit({
                    type: "grade.given",
                    actorId: grader.id,
                    towerId: grader.towerId,
                    payload: {
                      graderKind: grader.kind,
                      graderFamily: grader.family,
                      phrasing,
                      dimOrder,
                      target,
                      grades,
                      sameFamily,
                      league: plan.league,
                    },
                  });
                  gradeInputs.push({
                    graderId: grader.id,
                    graderKind: grader.kind,
                    graderFamily: grader.family,
                    phrasing,
                    target,
                    points: {
                      originality: letterToPoints(grades.originality.letter),
                      usefulness: letterToPoints(grades.usefulness.letter),
                      doability: letterToPoints(grades.doability.letter),
                      wow: letterToPoints(grades.wow.letter),
                    },
                  });
                  for (const d of DIMENSIONS) reasons.push(grades[d].reason);
                }
                // Grade reasons are checked and logged, never regenerated: a second pass could shift the grades.
                if (settings.styleCheck && reasons.length > 0) {
                  const check = lint(reasons.join(" "));
                  if (check.verdict === "fail") {
                    emit({
                      type: "text.style_checked",
                      actorId: grader.id,
                      towerId: grader.towerId,
                      payload: {
                        role: "grade_reasons",
                        score: check.score,
                        hits: check.hits.map((h) => h.ruleId),
                        action: "accepted_miss",
                        ideaId: null,
                      },
                    });
                  }
                }
              }),
            );
            // A judge too: it stood there as grading until the last of the others was done, and its building stayed lit.
            if (grader.kind !== "heldout")
              activity({ agentId: grader.id, towerId: grader.towerId }, "done", "Grades handed in", "vote");
          }),
        );
        if (ownUp) {
          emit({
            type: "round.owner_idea_graded",
            payload: {
              neutral: ownUp.ok ? ownUp.neutral : null,
              rewriter: ownUp.ok ? ownUp.rewriter : null,
              grades: ownGrades,
              satOut: ownSatOut,
              notGraded: !ownUp.ok
                ? ownUp.reason
                : !ownOffered
                  ? "no_local_judge"
                  : ownGrades.length === 0
                    ? "judges_failed"
                    : null,
            },
          });
        }
      }
    };

    /**
     * The owner's own idea in every part an idea has (decision 351), by the writer on this machine:
     * the practice tower in a practice round, Ollama's writer in a real one. Called past the round's
     * `call`, so a failure here never stops a tower the jury's judges share.
     */
    const writeUpOwnIdea = async (
      text: string,
    ): Promise<
      | { ok: true; neutral: IdeaFields; rewriter: { model: string; family: string } }
      | { ok: false; reason: "no_local_writer" | "rewrite_failed" }
    > => {
      const writer = config.towers.find((t) => t.id === (plan.league === "mock" ? "mock" : "ollama"));
      // A tower stopped earlier in the round (Ollama failed while drafting) is not asked again.
      if (!writer || stopped.has(writer.id) || (plan.league === "real" && !plan.ollamaUp))
        return { ok: false, reason: "no_local_writer" };
      const model = state().towers[writer.id]?.model ?? writer.model;
      const prompt = ownIdeaPrompt(text);
      const result = await app.calls.callModel({
        towerId: writer.id,
        actorId: null,
        providerId: writer.providerId,
        model,
        purpose: "own_idea",
        step: "vote",
        roundId,
        signal,
        template: PROMPT_VERSIONS.own_idea,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: IdeaDraft,
        input: { kind: "own_idea", text },
        cacheKey: [roundId, "own-idea"],
        temperature: 0,
      });
      if (!result.ok) return { ok: false, reason: "rewrite_failed" };
      return {
        ok: true,
        neutral: sanitiseIdea(result.data).neutral,
        // The model's own family, as the roster reads it: the sat-out rule turns on it.
        rewriter: { model, family: config.models[model]?.family ?? writer.family },
      };
    };

    // 8. Combine: normalise per grader, correct, mix jury and peers, bootstrap the uncertainty.
    const combineAll = async (): Promise<void> => {
      {
        const s = state();
        const scoredIdeas = active().filter((i) =>
          gradeInputs.some((g) => g.target.kind === "idea" && g.target.ideaId === i.ideaId),
        );
        if (scoredIdeas.length === 0) return;
        const graderMoments: Record<string, ReturnType<typeof emptyDimMoments>> = {};
        const favouritism: Record<string, (typeof s.graders)[string]["favouritism"]> = {};
        for (const g of gradeInputs) {
          const grader = s.graders[g.graderId];
          graderMoments[`${g.graderId}|${g.phrasing}`] = grader?.moments[g.phrasing] ?? emptyDimMoments();
          if (grader) favouritism[g.graderId] = grader.favouritism;
        }
        const league = s.leagues[plan.league];
        // Step 4, weights: equal until the held-out set has passed the anchor sanity check. After
        // that, by each grader's agreement with the held-out judges on real ideas and with the
        // cross-family consensus on anchors. Never by agreement with peers.
        const health = gradingHealth(s, plan.league);
        let graderWeights: Record<string, number> | undefined;
        if (health.sanity.passed) {
          const differences = new Map<string, number[]>();
          const note = (graderId: string, diff: number): void => {
            const list = differences.get(graderId) ?? [];
            list.push(diff);
            differences.set(graderId, list);
          };
          for (const idea of Object.values(s.ideas)) {
            if (s.rounds[idea.roundId]?.league !== plan.league || idea.heldout.grades.length === 0) continue;
            const heldout =
              idea.heldout.grades.reduce(
                (sum, g) => sum + DIMENSIONS.reduce((x, d) => x + g.points[d], 0) / DIMENSIONS.length,
                0,
              ) / idea.heldout.grades.length;
            for (const g of idea.grades) {
              const own =
                DIMENSIONS.reduce((x, d) => x + letterToPoints(g.grades[d].letter), 0) / DIMENSIONS.length;
              note(g.graderId, own - heldout);
            }
          }
          for (const b of health.bias) {
            if (b.group !== "heldout") for (let i = 0; i < b.grades; i++) note(b.graderId, b.bias);
          }
          graderWeights = graderWeightsFromHeldout(
            [...differences.entries()].map(([graderId, list]) => ({ graderId, differences: list })),
            new Set(health.canaries.judges.filter((j) => j.losesWeight).map((j) => j.graderId)),
          );
        }
        const result = combineOfficeVote({
          graderWeights,
          ideas: scoredIdeas.map((i) => ({
            ideaId: i.ideaId,
            authorId: i.entry.agentId,
            authorFamily: i.entry.family,
            wordCount: s.ideas[i.ideaId]?.wordCount ?? 0,
          })),
          grades: gradeInputs,
          graderMoments,
          town: league.moments,
          favouritism,
          lengthHistory: league.length,
          settings: {
            juryShare: settings.juryShare,
            peerShare: settings.peerShare,
            sameFamilyWeight: settings.sameFamilyWeight,
            priorGrades: settings.priorGrades,
            sdFloor: settings.sdFloor,
            lengthMinIdeas: settings.lengthMinIdeas,
            favouritismMinN: settings.favouritismMinN,
            bootstrapResamples: settings.bootstrapResamples,
            interval: settings.interval,
          },
          rng: rng("combine:bootstrap"),
        });
        emit({
          type: "graders.profiled",
          payload: {
            league: plan.league,
            weighting: result.weighting,
            lengthSlope: result.lengthSlope,
            lengthControlled: result.lengthControlled,
            graders: result.graders,
          },
        });
        for (const score of result.ideas) {
          const idea = scoredIdeas.find((i) => i.ideaId === score.ideaId) as DraftedIdea;
          const { ideaId: _ideaId, ...rest } = score;
          emit({
            type: "idea.scored",
            actorId: idea.entry.agentId,
            towerId: idea.entry.towerId,
            payload: {
              ideaId: score.ideaId,
              score: rest,
              wordCount: s.ideas[score.ideaId]?.wordCount ?? 0,
              league: plan.league,
            },
          });
        }

        // The held-out judges' result for the round, and the gap to the office vote.
        if (!settings.heldout) return;
        const after = state();
        const rows = scoredIdeas
          .map((i) => after.ideas[i.ideaId] as IdeaState)
          .filter((i) => i.heldout.grades.length > 0)
          .map((i) => ({
            ideaId: i.id,
            judges: i.heldout.grades.length,
            overall:
              i.heldout.grades.reduce(
                (sum, g) => sum + DIMENSIONS.reduce((x, d) => x + g.points[d], 0) / DIMENSIONS.length,
                0,
              ) / i.heldout.grades.length,
            office: i.score?.rawOverall ?? null,
          }));
        if (rows.length === 0) {
          emit({
            type: "heldout.not_run",
            payload: {
              reason:
                plan.heldoutJudges.length === 0
                  ? "The outside judges need two model families that are neither the author's nor on this round's jury, and fewer than two were free."
                  : "The outside judges couldn't be reached this round.",
              ideaIds: scoredIdeas.map((i) => i.ideaId),
              whole: true,
              league: plan.league,
            },
          });
          return;
        }
        const anchorRows: AnchorGradeRow[] = after.anchorGrades.map((a) => ({
          roundId: a.roundId,
          round: a.round,
          graderId: a.graderId,
          group: a.graderKind,
          family: a.family,
          anchorId: a.anchorId,
          points: a.points,
        }));
        const sanity = anchorSanity(anchorRows, "heldout");
        emit({
          type: "heldout.round_scored",
          payload: {
            judges: heldoutRan.map((g) => ({ judgeId: g.id, model: g.model, family: g.family })),
            ideas: rows.map((r) => ({ ideaId: r.ideaId, overall: r.overall, judges: r.judges })),
            gap: officeHeldoutGap(rows.map((r) => ({ office: r.office, heldout: r.overall })))?.gap ?? null,
            sanityPassed: sanity.passed,
            sanityReason: sanity.reason,
            league: plan.league,
          },
        });
        const skipped = heldoutSkipped.filter((id) => scoredIdeas.some((i) => i.ideaId === id));
        if (skipped.length > 0) {
          emit({
            type: "heldout.not_run",
            payload: {
              reason:
                "These ideas left fewer than two model families free to judge them, so the held-out judges skipped them.",
              ideaIds: skipped,
              whole: false,
              league: plan.league,
            },
          });
        }
      }
    };

    // 9. Launch reveal: the top three, last place first, one critic at a time.
    const revealAll = async (): Promise<void> => {
      {
        const s = state();
        const ranked = active()
          .map((i) => s.ideas[i.ideaId] as IdeaState)
          .filter((i) => i.score !== null)
          .sort((a, b) => (a.score?.rank ?? 0) - (b.score?.rank ?? 0))
          .slice(0, settings.launchCount);
        const orderRng = rng("reveal:order");
        for (const idea of ranked.slice().reverse()) {
          const reveal = orderRng.shuffle(idea.grades).map((g) => {
            const mean =
              (letterToPoints(g.grades.originality.letter) +
                letterToPoints(g.grades.usefulness.letter) +
                letterToPoints(g.grades.doability.letter) +
                letterToPoints(g.grades.wow.letter)) /
              4;
            return {
              graderId: g.graderId,
              graderName: s.agents[g.graderId]?.profile.name ?? s.judges[g.graderId]?.name ?? g.graderId,
              letter: pointsToLetter(mean),
            };
          });
          emit({
            type: "idea.launched",
            actorId: idea.agentId,
            towerId: idea.towerId,
            payload: { ideaId: idea.id, rank: idea.score?.rank ?? 0, reveal },
          });
          await pause(REVEAL_PAUSE_MS);
        }
      }
    };

    // 10. Pay out: XP, mood, awards and levels, then the notebook curator.
    const payoutAll = async (): Promise<void> => {
      {
        const s = state();
        const round = s.rounds[roundId];
        if (!round) return;
        // What the round paid when it ended, it doesn't pay again.
        const paid = new Set(
          (plan.again ? store.forRound(roundId) : []).flatMap((e) =>
            e.actorId === null
              ? []
              : e.type === "xp.gained"
                ? [paidKey("xp", e.actorId, e.payload.reason)]
                : e.type === "agent.mood_changed"
                  ? [paidKey("mood", e.actorId, e.payload.reason)]
                  : e.type === "award.given"
                    ? [paidKey("award", e.actorId, e.payload.award)]
                    : [],
          ),
        );
        const payout = planPayout(s, round, rng("payout"), paid);
        for (const x of payout.xp)
          emit({
            type: "xp.gained",
            actorId: x.agentId,
            towerId: x.towerId,
            payload: { amount: x.amount, reason: x.reason },
          });
        for (const m of payout.moods)
          emit({
            type: "agent.mood_changed",
            actorId: m.agentId,
            towerId: m.towerId,
            payload: { delta: m.delta, reason: m.reason, rounds: m.rounds, feedLine: m.feedLine },
          });
        for (const a of payout.awards) {
          emit({
            type: "award.given",
            actorId: a.agentId,
            towerId: s.agents[a.agentId]?.towerId ?? null,
            payload: { award: a.award, kind: a.kind, ideaId: a.ideaId, note: a.note },
          });
        }
        for (const l of payout.levelUps)
          emit({
            type: "agent.level_up",
            actorId: l.agentId,
            towerId: l.towerId,
            payload: { level: l.level, title: l.title },
          });
        await curateAll();
      }
    };

    /**
     * The notebook curator (research 24): one cheap call per agent after grading, on a local or
     * practice model, never on a subscription tower. It proposes at most three operations and
     * never rewrites a notebook; everything it proposes goes through the grader-lesson filter.
     * It sees critiques and what simulated customers objected to, never letters or grader names.
     */
    const curateAll = async (): Promise<void> => {
      const towerId = plan.curatorTowerId;
      if (towerId === null || stopped.has(towerId)) return;
      const route =
        towerId === "mock"
          ? { towerId, providerId: "mock", model: "mock-1" }
          : { towerId, providerId: "ollama", model: config.providers.ollama.cheapModel };
      const s = state();
      const curated = plan.roster.filter(
        (r) => (plan.league === "mock" || !r.mock) && s.agents[r.agentId]?.active,
      );
      const results = await Promise.all(
        curated.map(async (entry) => {
          const agent = agentOf(entry.agentId);
          const own = ideas.find((i) => i.entry.agentId === entry.agentId && !i.merged);
          const critiques = (own ? (s.ideas[own.ideaId]?.critiques ?? []) : []).map((c) => ({
            objection: c.objection,
            fix: c.fix,
          }));
          // What simulated customers said about this agent's earlier ideas: the reasons, never a score.
          const customerObjections = s.ideaOrder
            .map((id) => s.ideas[id] as IdeaState)
            .filter((i) => i.agentId === agent.id && i.roundId !== roundId)
            // What customers said about a private idea stays out of a public round's curation.
            .filter((i) => plan.private || s.rounds[i.roundId]?.private !== true)
            .slice(-3)
            .flatMap((i) => {
              const panel = i.evidence.fullPanel ?? i.evidence.quickPanel;
              return panel?.status === "run" ? [panel.quotes.negative, panel.quotes.neutral] : [];
            })
            .filter((q): q is string => q !== null)
            .slice(0, 4);
          // In a public round the curator isn't shown private lessons, so it can't fold one into a public one.
          const notebook = agent.notebook
            .filter((l) => plan.private || l.private !== true)
            .map((l) => ({ id: l.id, text: l.text }));
          const idea = own ? { title: own.current.title, oneLiner: own.current.oneLiner } : null;
          const prompt = curatorPrompt({
            agentName: agent.profile.name,
            notebook,
            idea,
            critiques,
            customerObjections,
          });
          const result = await call({
            towerId: route.towerId,
            actorId: agent.id,
            providerId: route.providerId,
            model: route.model,
            purpose: "curator",
            step: "payout",
            template: GAME_PROMPT_VERSIONS.curator,
            system: prompt.system,
            prompt: prompt.prompt,
            schema: CuratorOutput,
            input: {
              kind: "curator",
              agentId: agent.id,
              roundSeed: plan.seed,
              notebook,
              idea,
              critiques,
              customerObjections,
            },
            cacheKey: [plan.seed, agent.id],
            temperature: 0.4,
          });
          return { entry, operations: result.ok ? result.data.operations : null };
        }),
      );
      // In roster order, so the log never depends on which call came back first.
      for (const { entry, operations } of results) {
        if (!operations) continue;
        const agent = agentOf(entry.agentId);
        const change = planNotebookChange(agent.notebook, operations, {
          level: agent.level,
          nextId: agent.notebookSeq,
        });
        if (changeIsEmpty(change)) continue;
        emit({
          type: "notebook.updated",
          actorId: agent.id,
          towerId: agent.towerId,
          // Lessons written from a private brief are marked, and kept off towers that may train.
          payload: { ...change, source: "curator", private: plan.private },
        });
      }
    };

    /** Why a round graded again stopped: its ideas and the owner's answers are as they were. */
    const endAgain = (reason: string): void =>
      emit({ type: "round.graded_again", payload: { summary: null, reason } });
    try {
      if (plan.again) {
        if (active().some((i) => !state().ideas[i.ideaId]?.neutral)) await sanitiseAll();
        for (const step of ["vote", "combine", "reveal", "payout"] as const) {
          if (signal?.aborted) {
            const reason = "You stopped the grading.";
            endAgain(reason);
            return { ok: false, reason, skipped: [], byOwner: true };
          }
          await steps[step]();
        }
      }
      for (let i = plan.again ? ROUND_STEPS.length : 0; i < ROUND_STEPS.length; i++) {
        const step = ROUND_STEPS[i] as RoundStep;
        if (signal?.aborted) {
          const ideas = (state().rounds[roundId]?.ideaIds ?? []).map((id) => state().ideas[id]);
          const reason = stoppedByYou(
            ideas.length,
            ideas.some((idea) => idea?.score),
          );
          emit({ type: "round.aborted", payload: { reason, stopped: whoStopped() } });
          return { ok: false, reason, skipped: plan.skipped, byOwner: true };
        }
        emit({ type: "round.step_started", payload: { step, index: i + 1, of: ROUND_STEPS.length } });
        await steps[step]();
        emit({ type: "round.step_finished", payload: { step } });
        if (step !== "summary" && step !== "brief") await pause(STEP_PAUSE_MS);
      }
    } catch (err) {
      const reason = whyStopped(err);
      if (plan.again) endAgain(reason);
      else emit({ type: "round.aborted", payload: { reason, stopped: whoStopped() } });
      return { ok: false, reason, skipped: plan.skipped };
    } finally {
      app.mock.skipPacing = true;
    }

    // 11. Summary: winner, awards, level-ups, usage and cost per tower.
    const s = state();
    const round = s.rounds[roundId];
    const roundIdeas = (round?.ideaIds ?? []).map((id) => s.ideas[id] as IdeaState);
    const scored = roundIdeas
      .filter((i) => i.score !== null)
      .sort((a, b) => (a.score?.rank ?? 0) - (b.score?.rank ?? 0));
    const winner = scored[0];
    const awards: RoundSummary["awards"] = [];
    const levelUps: RoundSummary["levelUps"] = [];
    for (const event of store.forRound(roundId)) {
      if (event.type === "award.given" && event.actorId) {
        awards.push({ award: event.payload.award, agentId: event.actorId, kind: event.payload.kind });
      } else if (event.type === "agent.level_up" && event.actorId) {
        levelUps.push({ agentId: event.actorId, level: event.payload.level });
      }
    }
    const summary: RoundSummary = {
      ideas: roundIdeas.filter((i) => i.mergedInto === null).length,
      merged: roundIdeas.filter((i) => i.mergedInto !== null).length,
      winnerIdeaId: winner?.id ?? null,
      winnerTitle: winner?.current.title ?? null,
      winnerAgentId: winner?.agentId ?? null,
      winnerLetter: winner?.score?.letter ?? null,
      topGroup: scored.filter((i) => i.score?.inTopGroup).map((i) => i.id),
      awards,
      levelUps,
      flagged: roundIdeas.filter((i) => i.flagged).map((i) => i.id),
      skipped: plan.skipped.map((k) => ({ towerId: k.towerId, reason: k.reason })),
      stopped: whoStopped(),
      story: plan.story?.name ?? null,
      usage: Object.entries(round?.usage ?? {}).map(([towerId, u]) => ({
        towerId,
        calls: u.calls,
        cachedCalls: u.cachedCalls,
        failedCalls: u.failedCalls,
        tokens: u.tokens,
        pizzas: Math.max(u.calls > 0 ? 1 : 0, Math.round(u.tokens / 1000)),
        costUsd: u.costUsd,
        equivCostUsd: u.equivCostUsd,
        seconds: Math.round(u.ms / 1000),
      })),
      durationMs: Math.max(0, app.clock.now() - startedAt),
    };
    if (plan.again) {
      emit({ type: "round.graded_again", payload: { summary, reason: null } });
      app.game.reckonSeasons();
      // Levels may have gone up, and the town with them. The round's week and season were closed when it ended.
      await app.game.settle();
      return { ok: true, roundId, summary, skipped: [] };
    }
    emit({ type: "round.finished", payload: { summary } });
    if (options.simulateEvidence) {
      // Balance runs: a seeded stand-in for the evidence card, so notebook counters have something
      // to work from without a model. Flagged `simulated`; no screen or pool reads it.
      const evidenceRng = rng("simulated-evidence");
      for (const idea of roundIdeas.filter((i) => i.mergedInto === null && i.score !== null)) {
        const latent = (idea.score?.rawOverall ?? 2.5) / 4.3;
        emit({
          type: "evidence.simulated",
          roundId: null,
          actorId: idea.agentId,
          towerId: idea.towerId,
          payload: {
            ideaId: idea.id,
            screening: Math.max(-0.2, Math.min(1, latent * 0.6 + 0.15 + evidenceRng.normal() * 0.15)),
            panelMean: Math.max(1, Math.min(5, 1 + latent * 3 + evidenceRng.normal() * 0.5)),
            simulated: true,
          },
        });
      }
      app.game.countScreening(roundIdeas.map((i) => i.id));
    }
    // Construction, the weekly summary, a season end, the town's level. The round itself is
    // finished by now, so a failure here is reported and doesn't undo it.
    try {
      await app.game.afterRound(roundId);
    } catch (err) {
      process.stderr.write(
        `After ${roundId}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
      );
    }
    return { ok: true, roundId, summary, skipped: plan.skipped };
  }
}

/** Replace whole sentences anywhere inside a JSON value. */
function replaceSentences<T>(value: T, map: Map<string, string>): T {
  if (typeof value === "string") {
    let out: string = value;
    for (const [from, to] of map) out = out.split(from).join(to);
    return out as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => replaceSentences(v, map)) as unknown as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = replaceSentences(v, map);
    return out as T;
  }
  return value;
}
