import {
  type AgentState,
  advanceConstruction,
  agentReview,
  agentShown,
  availableLooks,
  BALANCE,
  buildingSpecFor,
  buildingStays,
  CATEGORIES,
  calendarFor,
  candidatesFor,
  castFor,
  checkRestore,
  districtsFor,
  earnedLevel,
  entranceFor,
  freeDesks,
  generateTown,
  harmfulLessons,
  headFor,
  type IdeaState,
  judgeSetKey,
  type LessonRecord,
  landmarkPlot,
  landmarksFor,
  leftOut,
  lessonCounterDelta,
  lessonHistory,
  levelAfterGain,
  levelInfo,
  type ModelFamily,
  type NewEvent,
  nameKey,
  nextTitle,
  openRings,
  pickLot,
  pizzeriaAtTheEdge,
  previousTitle,
  promotionStatus,
  reportsAgain,
  roomIn,
  ruleDistrictNames,
  type SpecChoices,
  screeningPercentile,
  seasonAgain,
  seasonEndPayload,
  seasonHeld,
  seasonReview,
  stageFor,
  type TownLooks,
  towerPlotOn,
  towerReport,
  verdictFor,
  type WorldState,
  weeklyReport,
} from "@agent-city/shared";
import type { App } from "../app";
import type { TowerConfig } from "../config";
import { CloudProvider } from "../providers/cloud";
import { BuildingSpecOutput, districtNamesOutput } from "../tasks";
import { buildingSpecPrompt, districtNamesPrompt, GAME_PROMPT_VERSIONS } from "./prompts";
import { pendingTowers, siteForNewTower } from "./sites";

/**
 * The game layer on the server: everything that turns the pure rules in
 * `shared/src/game` into events. Staff actions, buildings, season ends, the
 * town's level and rings, and notebook counters all go through here.
 *
 * Nothing here calls a provider directly: the two cheap planning calls
 * (district names, a building's look) go through `app.calls.callModel`, on a
 * local or practice model only, and each has a deterministic rule behind it
 * for when no model is free.
 */

export type Done = { ok: true } | { ok: false; reason: string };

const fail = (reason: string): Done => ({ ok: false, reason });
const OK: Done = { ok: true };

/** The fewest comparable ideas before a screening percentile moves a notebook counter. */
export const MIN_COUNTER_POOL = 5;

const CUSTOM_COLOURS = ["#8a5a9e", "#b8862b", "#2f7f8f", "#a34a5c", "#4f6f3a", "#6a5acd"];
const CUSTOM_SHAPES = ["block", "slab", "garage"];

export const NO_SITE =
  "Downtown has no tower site left. Close a tower you founded, or hire into one you have, then try again.";

export class Game {
  constructor(private readonly app: App) {}

  private get state(): WorldState {
    return this.app.store.state;
  }

  private emit(event: NewEvent): void {
    this.app.store.append(event);
  }

  private get worldSeed(): string {
    return this.state.world?.seed ?? "agent-city";
  }

  /**
   * What a town that played for coins left open (decision 496): an open notice ends with the person
   * staying, a raise asked for is granted, and a building site opens. Nothing in a newer town.
   */
  private closeWhatCoinsLeftOpen(): void {
    for (const agent of Object.values(this.state.agents)) {
      if (!agent.active) continue;
      const at = { actorId: agent.id, towerId: agent.towerId };
      if (agent.pendingRaise)
        this.emit({
          type: "staff.raise_answered",
          ...at,
          payload: { granted: true, amount: agent.pendingRaise.amount },
        });
      if (agent.notice)
        this.emit({ type: "staff.notice_answered", ...at, payload: { answer: "withdrawn", cost: 0 } });
    }
    for (const towerId of this.state.towerOrder) {
      const tower = this.state.towers[towerId];
      if (tower && !tower.opened && tower.opensAfterRound !== null)
        this.emit({ type: "tower.opened", towerId, payload: {} });
    }
  }

  private get noScore(): boolean {
    return this.state.settings["town.noScore"] === true;
  }

  // ── Start-up ──────────────────────────────────────────────────────────

  /**
   * What must be true before a round can run: the grid is surveyed, user-founded
   * towers are known to the config, and nothing is left open from a town that
   * played for coins. Synchronous, so `createApp` can call it.
   */
  prepare(): void {
    const state = this.state;
    if (state.town.blocks !== BALANCE.town.blocks) {
      // A world laid out on the older, smaller grid: move its plots to the middle of the new one.
      const shift =
        Object.keys(state.plots).length > 0 ? ((BALANCE.town.blocks - state.town.blocks) / 2) * 7 : 0;
      this.emit({ type: "town.surveyed", payload: { blocks: BALANCE.town.blocks, shift } });
    }
    this.syncCustomTowers();
    this.closeWhatCoinsLeftOpen();
    this.titles();
    this.reckonSeasons();
  }

  /** Towers the user founded live in events; the rest of the server reads towers from config. */
  syncCustomTowers(): void {
    const { config } = this.app;
    for (const towerId of this.state.towerOrder) {
      const tower = this.state.towers[towerId];
      if (!tower?.custom || tower.closed || config.towers.some((t) => t.id === towerId)) continue;
      const entry: TowerConfig = {
        id: tower.id,
        name: tower.name,
        providerId: tower.providerId,
        family: tower.family,
        policy: tower.policy,
        dataUse: tower.dataUse,
        colour: tower.colour,
        shape: tower.shape,
        blurb: tower.blurb,
        enabled: true,
        model: tower.model ?? config.towers.find((t) => t.providerId === tower.providerId)?.model ?? "mock-1",
        modelByTitle: {},
        fallbackModels: [],
      };
      config.towers.push(entry);
    }
  }

  // ── Cheap planning calls ──────────────────────────────────────────────

  /** Where cheap planning work goes: the practice model in practice mode, a local model when Ollama is up, else nowhere. */
  private async cheapRoute(
    practice: boolean,
  ): Promise<{ towerId: string; providerId: string; model: string } | null> {
    const { app } = this;
    if (practice || app.env.mockOnly) {
      return app.config.towers.some((t) => t.id === "mock") && this.state.towers.mock
        ? { towerId: "mock", providerId: "mock", model: "mock-1" }
        : null;
    }
    const ollama = app.providers.get("ollama");
    if (!ollama || !this.state.towers.ollama || leftOut(this.state).has("ollama")) return null;
    if (this.state.towers.ollama.status !== "open") return null;
    if (!(await ollama.health()).ok) return null;
    return { towerId: "ollama", providerId: "ollama", model: app.config.providers.ollama.cheapModel };
  }

  // ── The town: levels, rings, districts, landmarks ─────────────────────

  /**
   * Bring the town in line with what the events have earned: level-ups, the
   * rings and landmarks a level opens, district names, and the pizzeria's
   * move to the industrial edge. Idempotent; call it after anything that can
   * earn town points.
   */
  async settle(): Promise<void> {
    this.prepare();
    const state = this.state;
    // Levels never go down, and each one gained is its own event.
    while (earnedLevel(state.town) > state.town.level) {
      const info = levelInfo(state.town.level + 1);
      this.emit({
        type: "town.level_up",
        payload: { level: info.level, name: info.name, opens: info.opens },
      });
    }
    if (state.town.blocks < 7) return;
    const layout = generateTown(this.worldSeed, state.towerOrder, state.town.blocks);
    const rings = openRings(state.town.level, this.noScore);
    for (const ring of rings) {
      if (state.town.rings.includes(ring)) continue;
      this.emit({
        type: "town.ring_opened",
        payload: { ring, reason: this.noScore && state.town.level < ring + 1 ? "no_score" : "level" },
      });
      await this.nameDistricts(ring);
    }
    for (const landmark of landmarksFor(state.town.blocks)) {
      if (!this.noScore && state.town.level < landmark.level) continue;
      const plot = landmarkPlot(layout, landmark);
      if (!state.plots[plot.plotId]) this.emit({ type: "plot.assigned", payload: plot });
    }
    // The pizzeria starts at the downtown edge and moves out when the industrial edge opens.
    if (state.town.rings.includes(3)) {
      const edge = pizzeriaAtTheEdge(state.town.blocks);
      const pizzeria = state.plots["plot-pizzeria"];
      if (pizzeria && (pizzeria.x !== edge.x || pizzeria.y !== edge.y)) {
        this.emit({
          type: "plot.assigned",
          payload: { ...pizzeria, ...edge, entrance: entranceFor(layout, edge) },
        });
      }
    }
    // The notebook-off control ruled a gain out: notebooks now help only when revising, and the report says so.
    const last = state.game.seasons[state.game.seasons.length - 1];
    if (last?.notebookAb.verdict === "rules_out_gain" && state.settings["notebook.mode"] === undefined) {
      this.emit({ type: "settings.changed", payload: { key: "notebook.mode", value: "revise_only" } });
    }
  }

  private async nameDistricts(ring: number): Promise<void> {
    const state = this.state;
    const districts = districtsFor(state.town.blocks).filter(
      (d) => d.ring === ring && !state.town.districts[d.id],
    );
    if (districts.length === 0) return;
    const rule = ruleDistrictNames(this.worldSeed, state.town.blocks);
    let named: Record<string, string> | null = null;
    // Downtown keeps its plain name; the rings beyond it are named by a cheap model when one is free.
    const toName = districts.filter((d) => d.id !== "downtown");
    const route = toName.length > 0 ? await this.cheapRoute(false) : null;
    if (route) {
      const prompt = districtNamesPrompt(toName);
      const result = await this.app.calls.callModel({
        towerId: route.towerId,
        actorId: null,
        providerId: route.providerId,
        model: route.model,
        purpose: "district_names",
        step: null,
        roundId: null,
        template: GAME_PROMPT_VERSIONS.district_names,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: districtNamesOutput(toName.map((d) => d.id)),
        input: { kind: "district_names", worldSeed: this.worldSeed, districts: toName },
        cacheKey: [this.worldSeed, String(ring)],
        temperature: 0.8,
      });
      if (result.ok) named = result.data;
    }
    const used = new Set(Object.values(state.town.districts).map((d) => d.name.toLowerCase()));
    for (const district of districts) {
      const fromModel = named?.[district.id]?.trim();
      const useModel = fromModel !== undefined && fromModel.length > 0 && !used.has(fromModel.toLowerCase());
      const name = useModel ? (fromModel as string) : (rule[district.id] ?? district.id);
      used.add(name.toLowerCase());
      this.emit({
        type: "town.district_named",
        payload: {
          districtId: district.id,
          ring,
          name,
          theme: district.theme,
          source: useModel ? "model" : "rule",
        },
      });
    }
  }

  /** Apply a look: free, and free to change. The centrepiece waits for the square (decision 230). */
  setLook(look: keyof TownLooks, value: string): Done {
    const options = availableLooks(look, this.state.town, this.noScore);
    if (!options.some((o) => o.id === value))
      return fail(
        look === "centrepiece"
          ? "The centrepiece stands in the town square, which comes at town level 5."
          : "That isn't one of the town's looks.",
      );
    this.emit({ type: "town.look_changed", actorId: "user", payload: { look, value } });
    return OK;
  }

  // ── Buildings ─────────────────────────────────────────────────────────

  /** Build turns an idea into a building site: a plot, a full spec, and construction that takes a few rounds. */
  async planBuilding(ideaId: string): Promise<Done> {
    // One at a time: planning waits on a model call, and two plans at once could take the same
    // lot, or plan one idea twice.
    const run = this.planning.then(() => this.planBuildingNow(ideaId));
    this.planning = run.catch(() => undefined);
    return run;
  }

  private planning: Promise<unknown> = Promise.resolve();

  /** Ideas marked to build while every lot was taken: each gets one as soon as a ring opens. */
  private async buildWaiting(): Promise<void> {
    const waiting = Object.values(this.state.ideas).filter(
      (i) => i.status === "build" && !i.buildingId && i.mergedInto === null,
    );
    for (const idea of waiting) if (!(await this.planBuilding(idea.id)).ok) return;
  }

  private async planBuildingNow(ideaId: string): Promise<Done> {
    const state = this.state;
    const idea = state.ideas[ideaId];
    if (!idea) return fail("There is no idea with that id.");
    if (idea.buildingId) return OK;
    const marked = idea.status === "build";
    await this.settle();
    const category = idea.current.category;
    const pick = () => {
      const now = this.state;
      const layout = generateTown(this.worldSeed, now.towerOrder, now.town.blocks);
      const taken = [
        ...Object.values(now.buildings).map((b) => b.spec.plot),
        ...Object.values(now.plots).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
      ];
      return { layout, lot: pickLot(layout, now.town.rings, taken, category, `${this.worldSeed}|${ideaId}`) };
    };
    const full = (): Done =>
      fail(
        "Every lot in the open rings is taken. This one is built by itself once the next ring opens, with the town's next level.",
      );
    // Checked before the model call, so a full town costs no call.
    if (!pick().lot) return full();
    let choices: SpecChoices | undefined;
    const route = await this.cheapRoute(idea.mock);
    if (route) {
      const archetype = CATEGORIES[category].archetype;
      const prompt = buildingSpecPrompt({
        title: idea.current.title,
        oneLiner: idea.current.oneLiner,
        archetype,
      });
      const result = await this.app.calls.callModel({
        towerId: route.towerId,
        actorId: null,
        providerId: route.providerId,
        model: route.model,
        purpose: "building_spec",
        step: null,
        roundId: null,
        template: GAME_PROMPT_VERSIONS.building_spec,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: BuildingSpecOutput,
        input: {
          kind: "building_spec",
          ideaId,
          title: idea.current.title,
          oneLiner: idea.current.oneLiner,
          archetype,
        },
        cacheKey: [ideaId],
        temperature: 0.6,
      });
      if (result.ok) choices = result.data;
    }
    // A round can finish during the call and give a landmark or the pizzeria a lot: pick again now.
    if (this.state.ideas[ideaId]?.buildingId) return OK;
    // Build may have been taken back while the plan was drawn.
    if (marked && this.state.ideas[ideaId]?.status !== "build") return OK;
    const { layout, lot } = pick();
    if (!lot) return full();
    const spec = buildingSpecFor({
      worldSeed: this.worldSeed,
      ideaId,
      title: idea.current.title,
      category,
      towerId: idea.towerId,
      lot,
      layout,
      choices,
    });
    this.emit({ type: "building.planned", actorId: idea.agentId, towerId: idea.towerId, payload: { spec } });
    this.cheer(idea.agentId, BALANCE.mood.ideaBuilt, "Their idea is being built");
    this.rewardPick(idea);
    return OK;
  }

  // ── After a round ─────────────────────────────────────────────────────

  /** What follows every finished round: construction, towers opening, the weekly summary, and the season end. */
  async afterRound(roundId: string): Promise<void> {
    const state = this.state;
    const round = state.rounds[roundId];
    if (round?.status !== "finished") return;
    for (const id of state.buildingOrder) {
      const building = state.buildings[id];
      if (!building || building.stage === "complete") continue;
      const progress = advanceConstruction(building.progress);
      if (progress >= 1)
        this.emit({
          type: "building.completed",
          roundId,
          towerId: building.spec.towerId,
          payload: { buildingId: id },
        });
      else
        this.emit({
          type: "building.progressed",
          roundId,
          towerId: building.spec.towerId,
          payload: { buildingId: id, stage: stageFor(progress), progress },
        });
    }
    // A level gained this round goes in the weekly summary, so settle first.
    await this.settle();
    await this.buildWaiting();
    this.emit({ type: "report.issued", roundId, payload: weeklyReport(state, round) });
    if (calendarFor(round.number).lastWeek) await this.endSeason(calendarFor(round.number).season, roundId);
  }

  /**
   * End any season that began and was never closed, before a round of a later one starts. A
   * season's last round can be stopped or cut short by a limit; without this its reports, awards
   * and league table would never be written and its ledgers would run on into the next.
   */
  async closeSeasonsBefore(season: number): Promise<void> {
    const { startedSeason, seasons } = this.state.game;
    for (let s = 1; s < season && s <= startedSeason; s += 1) {
      if (!seasons.some((done) => done.season === s)) await this.endSeason(s, null);
    }
  }

  private async endSeason(season: number, roundId: string | null): Promise<void> {
    const state = this.state;
    if (state.game.seasons.some((s) => s.season === season)) return;
    const payload = seasonEndPayload(state, season);
    // Reports first: they read this season's ledgers and XP, which the season-end event clears.
    const towerReports = payload.standings.map((standing) => ({
      towerId: standing.towerId,
      report: towerReport(state, season, standing, payload.standings.length),
    }));
    const reviews = Object.values(state.agents)
      .filter((a) => a.active)
      .map((agent) => ({ agent, report: agentReview(state, season, agent) }))
      .filter(
        (r): r is { agent: AgentState; report: NonNullable<ReturnType<typeof agentReview>> } =>
          r.report !== null,
      );
    for (const award of payload.awards) {
      if (!award.agentId) continue;
      this.emit({
        type: "award.given",
        roundId,
        actorId: award.agentId,
        towerId: award.towerId,
        payload: { award: award.award, kind: "season", ideaId: null, note: award.note },
      });
      this.grantXp(award.agentId, BALANCE.xp.seasonAward, award.award, roundId);
      this.cheer(award.agentId, BALANCE.mood.seasonAward, award.award, roundId);
    }
    this.emit({ type: "season.ended", roundId, payload });
    for (const { towerId, report } of towerReports)
      this.emit({ type: "report.issued", roundId, towerId, payload: report });
    for (const { agent, report } of reviews) {
      this.emit({
        type: "report.issued",
        roundId,
        actorId: agent.id,
        towerId: agent.towerId,
        payload: report,
      });
      // PIP is a joke tier: a mild mood dip, nothing worse.
      if (report.verdict === verdictFor("F"))
        this.cheer(agent.id, BALANCE.mood.pip, "A performance plan", roundId);
    }
    this.emit({ type: "report.issued", roundId, payload: seasonReview(state, payload) });
    await this.settle();
  }

  /**
   * The owner's picks count for the season they were in, also when they come after its end (decision 593): each season whose
   * rounds are all rated, and whose ceremony nobody has watched yet, is worked out again from the answers as they are now.
   * One that was watched stays as it was.
   */
  reckonSeasons(): void {
    const { state } = this;
    for (const record of state.game.seasons) {
      const { season } = record;
      if (state.ceremonies[season] || seasonHeld(state, season)) continue;
      const again = seasonAgain(state, record);
      if (!again) continue;
      const had = new Set(record.awards.map((a) => `${a.award}|${a.agentId}`));
      const reports = reportsAgain(state, record, again);
      this.emit({ type: "season.reckoned", payload: { season, ...again, reports } });
      for (const { award, agentId, towerId, note } of again.awards) {
        if (!agentId || had.has(`${award}|${agentId}`)) continue;
        this.emit({
          type: "award.given",
          actorId: agentId,
          towerId,
          payload: { award, kind: "season", ideaId: null, note },
        });
        this.emit({
          type: "xp.gained",
          actorId: agentId,
          towerId,
          payload: { amount: BALANCE.xp.seasonAward, reason: award, late: true },
        });
      }
    }
  }

  // ── XP and mood outside a round ───────────────────────────────────────

  grantXp(
    agentId: string,
    amount: number,
    reason: string,
    roundId: string | null = null,
    ideaId?: string,
  ): void {
    const agent = this.state.agents[agentId];
    if (!agent?.active || amount <= 0) return;
    const level = levelAfterGain(agent, amount);
    this.emit({
      type: "xp.gained",
      roundId,
      actorId: agentId,
      towerId: agent.towerId,
      payload: ideaId ? { amount, reason, ideaId } : { amount, reason },
    });
    if (level > agent.level)
      this.emit({
        type: "agent.level_up",
        roundId,
        actorId: agentId,
        towerId: agent.towerId,
        payload: { level, title: agent.profile.title },
      });
  }

  cheer(
    agentId: string,
    effect: { delta: number; rounds: number },
    reason: string,
    roundId: string | null = null,
  ): void {
    const agent = this.state.agents[agentId];
    if (!agent?.active) return;
    this.emit({
      type: "agent.mood_changed",
      roundId,
      actorId: agentId,
      towerId: agent.towerId,
      payload: { delta: effect.delta, reason, rounds: effect.rounds },
    });
  }

  /** What the user's verdict on an idea does to its author, and to the lessons the idea cited. */
  onIdeaStatus(idea: IdeaState, status: IdeaState["status"], before: IdeaState["status"]): void {
    if (status === before) return;
    // Taken back out of the town: the site went on being built, and the idea won an award for it (the
    // playtest of 2026-12-22). A finished building stays; so does one whose idea is in a test.
    const building = idea.buildingId ? this.state.buildings[idea.buildingId] : undefined;
    if (before === "build" && building && !buildingStays(this.state, idea))
      this.emit({
        type: "building.cancelled",
        roundId: idea.roundId,
        payload: { buildingId: building.id },
      });
    if (status === "reject") this.cheer(idea.agentId, BALANCE.mood.ideaRejected, "Idea rejected");
    if (status === "shortlist") {
      // One press saves and unsaves, so its writer is cheered once an idea, not once a press.
      if (!this.state.ideas[idea.id]?.pickRewarded)
        this.cheer(idea.agentId, BALANCE.mood.ideaShortlisted, "Idea saved");
      this.rewardPick(idea);
      this.countLessons(idea.id, "shortlisted");
    }
  }

  /** The author's XP for an idea the user picked: once per idea, however often its status changes. */
  private rewardPick(idea: IdeaState): void {
    if (this.state.ideas[idea.id]?.pickRewarded) return;
    this.grantXp(idea.agentId, BALANCE.xp.yourPick, "Your pick", null, idea.id);
  }

  // ── Notebook counters ─────────────────────────────────────────────────

  /**
   * Move the counters of the lessons an idea cited. Set by code, from the
   * screening score and from the user's own decisions: never from the office
   * vote, never from the held-out judges, never by a model.
   */
  countLessons(ideaId: string, reason: "shortlisted" | "test_passed" | "test_failed" | "screening"): void {
    const state = this.state;
    const idea = state.ideas[ideaId];
    const agent = idea ? state.agents[idea.agentId] : undefined;
    if (!idea || !agent || idea.lessonsUsed.length === 0) return;
    let delta: { helpful: number; harmful: number };
    let tag: "screening_top" | "screening_bottom" | "shortlisted" | "test_passed" | "test_failed";
    if (reason === "screening") {
      const percentile = this.screeningPercentileOf(idea);
      if (percentile === null) return;
      delta = lessonCounterDelta({ kind: "screening", percentile });
      tag = delta.helpful > 0 ? "screening_top" : "screening_bottom";
    } else if (reason === "shortlisted") {
      delta = lessonCounterDelta({ kind: "shortlisted" });
      tag = "shortlisted";
    } else {
      delta = lessonCounterDelta({ kind: "test", result: reason === "test_passed" ? "pass" : "fail" });
      tag = reason;
    }
    if (delta.helpful === 0 && delta.harmful === 0) return;
    if (
      idea.lessonsCounted.includes(tag) ||
      (reason === "screening" && idea.lessonsCounted.some((t) => t.startsWith("screening")))
    )
      return;
    for (const lessonId of idea.lessonsUsed) {
      if (!agent.notebook.some((l) => l.id === lessonId)) continue;
      this.emit({
        type: "notebook.lesson_counted",
        actorId: agent.id,
        towerId: agent.towerId,
        payload: { lessonId, helpful: delta.helpful, harmful: delta.harmful, reason: tag, ideaId },
      });
    }
    // A lesson that has done more harm than good, over at least three uses, goes.
    const out = harmfulLessons(agent.notebook);
    if (out.length > 0)
      this.emit({
        type: "notebook.updated",
        actorId: agent.id,
        towerId: agent.towerId,
        payload: {
          removed: out.map((l) => ({ lessonId: l.id, reason: "harmful" as const })),
          source: "rule",
        },
      });
  }

  /** Count every idea of a round once its evidence is in. */
  countScreening(ideaIds: readonly string[]): void {
    for (const id of ideaIds) this.countLessons(id, "screening");
  }

  /**
   * Where an idea sits in its brief's pool by screening score, among ideas
   * checked by the same judges. Practice ideas are compared with practice
   * ideas only. Null under five comparable ideas.
   */
  private screeningPercentileOf(idea: IdeaState): number | null {
    const state = this.state;
    const scoreOf = (i: IdeaState): { value: number; set: string } | null => {
      const c = i.evidence.checklist;
      if (c?.status === "run" && c.screening !== null)
        return { value: c.screening, set: judgeSetKey(c.judges.map((j) => j.judgeId)) };
      return i.simulated ? { value: i.simulated.screening, set: "simulated" } : null;
    };
    const mine = scoreOf(idea);
    if (!mine) return null;
    const pool = state.ideaOrder
      .map((id) => state.ideas[id] as IdeaState)
      .filter((i) => i.briefId === idea.briefId && i.mock === idea.mock && i.mergedInto === null)
      .map(scoreOf)
      .filter((s): s is { value: number; set: string } => s !== null && s.set === mine.set)
      .map((s) => s.value);
    return screeningPercentile(mine.value, pool, MIN_COUNTER_POOL);
  }

  // ── Staff ─────────────────────────────────────────────────────────────

  private agentOrFail(agentId: string): AgentState | null {
    const agent = this.state.agents[agentId];
    return agent?.active ? agent : null;
  }

  /** A tower always has one head, as long as it has anyone: the highest level steps up. */
  private ensureHead(towerId: string): void {
    const tower = this.state.towers[towerId];
    if (!tower) return;
    const staff = tower.agentIds
      .map((id) => this.state.agents[id])
      .filter((a): a is AgentState => a !== undefined);
    if (staff.length === 0 || staff.some((a) => a.profile.role === "head")) return;
    const next = staff
      .slice()
      .sort((a, b) => b.level - a.level || a.hiredAt - b.hiredAt || a.id.localeCompare(b.id))[0];
    if (next) this.emit({ type: "staff.edited", actorId: next.id, towerId, payload: { role: "head" } });
  }

  hire(towerId: string, candidateId: string): Done {
    const state = this.state;
    const tower = state.towers[towerId];
    const candidate = candidatesFor(state).find((c) => c.id === candidateId);
    if (!tower) return fail("There is no tower with that id.");
    if (!candidate) return fail("That candidate has taken another job. Pick one from the current list.");
    if (!tower.opened) return fail(`${tower.name} is still a building site. Hire once it opens.`);
    if (roomIn(tower) === 0)
      return fail(
        `${tower.name} has ${BALANCE.towers.maxStaff} people, and that is the most. Let somebody go first, or try another.`,
      );
    // A full tower takes the floor the hire needs (decision 220, research 53): asking for it first
    // was a step with nothing to decide.
    if (freeDesks(tower) === 0) {
      const added = this.addFloor(towerId);
      if (!added.ok) return added;
    }
    this.emit({
      type: "staff.hired",
      actorId: candidate.id,
      towerId,
      payload: { profile: candidate.profile, source: candidate.source },
    });
    this.ensureHead(towerId);
    return OK;
  }

  /** Takes a hire back, as long as they haven't worked: nothing of them is left, and they can be hired again. */
  unhire(agentId: string): Done {
    const agent = this.agentOrFail(agentId);
    if (!agent) return fail("There is nobody on staff with that id.");
    if (Object.values(this.state.rounds).some((r) => r.roster.some((p) => p.agentId === agentId)))
      return fail(
        `${agent.profile.name} has worked in a round already. Try letting them go, on their own page.`,
      );
    const { towerId } = agent;
    this.emit({ type: "staff.hire_undone", actorId: agentId, towerId, payload: {} });
    this.ensureHead(towerId);
    return OK;
  }

  fire(agentId: string, reason: string): Done {
    const agent = this.agentOrFail(agentId);
    if (!agent) return fail("There is nobody on staff with that id.");
    const current = this.state.currentRoundId;
    if (current && this.state.rounds[current]?.status === "running")
      return fail("A round is running. Wait for it to finish, then try again.");
    const towerId = agent.towerId;
    this.emit({ type: "staff.fired", actorId: agentId, towerId, payload: { reason: reason.trim() } });
    this.ensureHead(towerId);
    return OK;
  }

  /**
   * Titles go up by themselves (decision 578): whoever has the level and the recent grades for the next one gets it, after a
   * round, when its grades are asked for and as the app starts. Only grades the owner can see count, so a title never tells
   * how a round went that they haven't rated. Somebody the owner moved back stays there until their next level.
   */
  titles(): void {
    for (const agent of Object.values(this.state.agents)) {
      if (!agent.active || (agent.movedBackAt !== undefined && agent.level <= agent.movedBackAt)) continue;
      const recentScores = agentShown(this.state, agent).recentScores;
      for (;;) {
        const { title } = agent.profile;
        const status = promotionStatus({ level: agent.level, title, recentScores });
        if (!status.eligible || !status.next) break;
        this.emit({
          type: "staff.promoted",
          actorId: agent.id,
          towerId: agent.towerId,
          payload: { title: status.next.title, fromTitle: title },
        });
        this.cheer(agent.id, BALANCE.mood.promoted, "A new title");
      }
    }
  }

  /** Every lesson the agent's notebook has held, with each text it had (decision 108). */
  lessonHistory(agentId: string): LessonRecord[] {
    return lessonHistory(
      this.app.store.forActor(agentId, ["notebook.updated", "notebook.lesson_restored"]),
      agentId,
    );
  }

  /** The same, each text with why it can't be put back today, if it can't. */
  restorable(agentId: string): Array<
    Omit<LessonRecord, "versions"> & {
      versions: Array<LessonRecord["versions"][number] & { cant: string | null }>;
    }
  > {
    const agent = this.agentOrFail(agentId);
    const history = this.lessonHistory(agentId);
    return history.map((r) => ({
      ...r,
      versions: r.versions.map((v) => {
        const check = agent ? checkRestore(agent, history, r.lessonId, v.seq) : null;
        return { ...v, cant: check && !check.ok ? check.reason : null };
      }),
    }));
  }

  /** Put an earlier text of a lesson back, or a removed lesson back in the notebook. */
  restoreLesson(agentId: string, lessonId: string, fromSeq: number): Done {
    const agent = this.agentOrFail(agentId);
    if (!agent) return fail("There is nobody on staff with that id.");
    const check = checkRestore(agent, this.lessonHistory(agentId), lessonId, fromSeq);
    if (!check.ok) return fail(check.reason);
    this.emit({
      type: "notebook.lesson_restored",
      actorId: agentId,
      towerId: agent.towerId,
      payload: {
        lessonId: check.lessonId,
        text: check.text,
        fromSeq: check.fromSeq,
        wasRemoved: check.wasRemoved,
        private: check.private,
      },
    });
    return OK;
  }

  demote(agentId: string): Done {
    const agent = this.agentOrFail(agentId);
    if (!agent) return fail("There is nobody on staff with that id.");
    const previous = previousTitle(agent.profile.title);
    if (!previous)
      return fail(`${agent.profile.name} is an Intern already. There is no title below that one to try.`);
    this.emit({
      type: "staff.demoted",
      actorId: agentId,
      towerId: agent.towerId,
      payload: { title: previous.title, fromTitle: agent.profile.title },
    });
    this.cheer(agentId, BALANCE.mood.promotionDeclined, "Demoted");
    return OK;
  }

  move(agentId: string, toTowerId: string): Done {
    const agent = this.agentOrFail(agentId);
    const to = this.state.towers[toTowerId];
    if (!agent || !to) return fail("Name someone on staff and a tower to move them to, then try again.");
    if (to.id === agent.towerId)
      return fail(`${agent.profile.name} already works at ${to.name}. Pick another tower to try.`);
    if (!to.opened)
      return fail(`${to.name} is still a building site. Move people in once it opens, then try again.`);
    const current = this.state.currentRoundId;
    if (current && this.state.rounds[current]?.status === "running")
      return fail("A round is running. Wait for it to finish, then try again.");
    if (roomIn(to) === 0)
      return fail(
        `${to.name} has ${BALANCE.towers.maxStaff} people, and that is the most. Let somebody go first, or try another.`,
      );
    // A full tower takes the floor it needs, as it does for a hire.
    if (freeDesks(to) === 0) {
      const added = this.addFloor(toTowerId);
      if (!added.ok) return added;
    }
    const from = agent.towerId;
    this.emit({
      type: "staff.moved",
      actorId: agentId,
      towerId: to.id,
      payload: { fromTowerId: from, reason: "user" },
    });
    this.ensureHead(from);
    this.ensureHead(to.id);
    return OK;
  }

  edit(
    agentId: string,
    patch: { name?: string; angle?: string; bio?: string; voice?: string; role?: "head" | "staff" },
  ): Done {
    const agent = this.agentOrFail(agentId);
    if (!agent) return fail("There is nobody on staff with that id.");
    if (patch.role === "staff" && agent.profile.role === "head")
      return fail("A tower needs a head. Make someone else head instead, and this one steps down.");
    // Two of one name can't be told apart in a list or the feed. Two who share one already may keep it.
    if (patch.name !== undefined && nameKey(patch.name) !== nameKey(agent.profile.name)) {
      const key = nameKey(patch.name);
      const holder = Object.values(this.state.agents).find(
        (a) => a.active && a.id !== agentId && nameKey(a.profile.name) === key,
      );
      if (holder)
        return fail(
          `${holder.profile.name} at ${this.state.towers[holder.towerId]?.name ?? "another tower"} has that name already. Pick another, so the two can be told apart.`,
        );
      // Someone on their way counts too: they arrive with their tower's first key, and nobody checks names then.
      const toCome = pendingTowers(this.app)
        .flatMap((t) => (castFor(t.towerId)?.members ?? []).map((m) => ({ name: m.name, tower: t.name })))
        .find((m) => nameKey(m.name) === key);
      if (toCome)
        return fail(
          `${toCome.name} comes with ${toCome.tower}, which hasn't opened yet. Pick another name, so the two can be told apart.`,
        );
    }
    this.emit({ type: "staff.edited", actorId: agentId, towerId: agent.towerId, payload: patch });
    return OK;
  }

  addFloor(towerId: string): Done {
    const tower = this.state.towers[towerId];
    if (!tower) return fail("There is no tower with that id.");
    if (tower.floors >= BALANCE.towers.maxFloors)
      return fail(`${tower.name} is as tall as towers get. Try a new tower instead.`);
    this.emit({ type: "tower.floor_added", towerId, payload: { floors: tower.floors + 1 } });
    return OK;
  }

  /** Models a new tower can run on, by provider. Only providers that are set up on this machine. */
  foundableModels(): Array<{ providerId: string; models: string[] }> {
    const { config, env } = this.app;
    const out: Array<{ providerId: string; models: string[] }> = [{ providerId: "mock", models: ["mock-1"] }];
    if (env.mockOnly) return out;
    out.push({
      providerId: "ollama",
      // The models it needs, and the larger ones it may run when they are installed (a 9B writes better ideas).
      models: [...config.providers.ollama.requiredModels, ...config.providers.ollama.optionalModels].filter(
        (m) => m !== config.providers.ollama.embedModel,
      ),
    });
    if (!env.realProvidersOff) {
      out.push({ providerId: "claude-cli", models: config.providers["claude-cli"].allowedModels });
      // A cloud provider with a key: the models its tower and its judges are set up with.
      for (const cloud of Object.values(config.cloud)) {
        const provider = this.app.providers.get(cloud.id);
        if (!(provider instanceof CloudProvider) || !provider.configured) continue;
        const models = new Set<string>();
        for (const tower of config.towers)
          if (tower.providerId === cloud.id && !tower.id.startsWith("tower-"))
            // The ones it falls back to are set up as well, and are what is left when its own is retired.
            for (const m of [tower.model, ...tower.fallbackModels]) models.add(m);
        for (const judge of [...config.judges, ...config.heldoutJudges, ...config.headToHeadJudges])
          if (judge.providerId === cloud.id) models.add(judge.model);
        if (models.size > 0) out.push({ providerId: cloud.id, models: [...models] });
      }
    }
    return out;
  }

  /** What stops a tower being founded as asked, or null: read before its model is tried. */
  foundProblem(input: { name: string; providerId: string; model: string }): string | null {
    const name = input.name.trim();
    const option = this.foundableModels().find((o) => o.providerId === input.providerId);
    if (!option?.models.includes(input.model))
      return "That provider or model isn't set up on this machine. Check Settings, then try again.";
    if (name.length < 2 || name.length > 40)
      return "A tower's name needs 2 to 40 characters. Check it, then try again.";
    if (
      Object.values(this.state.towers).some((t) => !t.closed && t.name.toLowerCase() === name.toLowerCase())
    )
      return "There is already a tower with that name. Try another name.";
    return siteForNewTower(this.app, null) ? null : NO_SITE;
  }

  /** Found a new tower: it opens at once, with a head and one member of staff from the hiring pool. */
  foundTower(input: { name: string; providerId: string; model: string }): Done {
    const state = this.state;
    const name = input.name.trim();
    const problem = this.foundProblem(input);
    if (problem) return fail(problem);
    const layout = generateTown(this.worldSeed, state.towerOrder, state.town.blocks);
    // The first free site after those kept for towers still waiting for a key (decision 450).
    const site = siteForNewTower(this.app, null);
    if (!site) return fail(NO_SITE);
    const like = this.app.config.towers.find((t) => t.providerId === input.providerId);
    // By every tower there has been: one closed since would hand its number, and so its id, to another.
    const id = `tower-${Object.keys(state.towers).length + 1}-${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}`;
    const index = state.towerOrder.filter((t) => state.towers[t]?.custom).length;
    this.emit({
      type: "tower.founded",
      towerId: id,
      payload: {
        name,
        providerId: input.providerId,
        family: (this.app.config.models[input.model]?.family ?? like?.family ?? "other") as ModelFamily,
        policy: like?.policy ?? "local",
        dataUse: like?.dataUse ?? "local",
        colour: CUSTOM_COLOURS[index % CUSTOM_COLOURS.length] as string,
        shape: CUSTOM_SHAPES[index % CUSTOM_SHAPES.length] as string,
        blurb: "Founded by the mayor. Still smells of fresh paint.",
        custom: true,
        model: input.model,
      },
    });
    // Open before anyone is hired.
    this.emit({ type: "tower.opened", towerId: id, payload: {} });
    this.syncCustomTowers();
    const candidates = candidatesFor(this.state);
    const head = candidates[0];
    if (head)
      this.emit({
        type: "staff.hired",
        actorId: head.id,
        towerId: id,
        payload: { profile: headFor(head), source: head.source },
      });
    for (const staff of candidatesFor(this.state).slice(0, BALANCE.towers.newTowerStaff)) {
      this.emit({
        type: "staff.hired",
        actorId: staff.id,
        towerId: id,
        payload: { profile: staff.profile, source: staff.source },
      });
    }
    this.emit({ type: "plot.assigned", towerId: id, payload: towerPlotOn(layout, id, site) });
    return OK;
  }

  /**
   * Close a tower the owner founded. Its people leave and its site is free again; its ideas, grades and
   * calls stay, under its name. A tower from the config is not theirs to close: a stopped one says why.
   */
  closeTower(towerId: string): Done {
    const tower = this.state.towers[towerId];
    if (!tower || tower.closed) return fail("There is no tower with that id.");
    if (!tower.custom)
      return fail("Only a tower you founded can be closed. To rest this one, untick it on New round.");
    const current = this.state.currentRoundId;
    if (current && this.state.rounds[current]?.status === "running")
      return fail("A round is running. Wait for it to finish or stop it, then try again.");
    this.emit({ type: "tower.closed", towerId, payload: {} });
    const { towers } = this.app.config;
    const at = towers.findIndex((t) => t.id === towerId);
    if (at !== -1) towers.splice(at, 1);
    return OK;
  }

  /** The promotion the next title would be, for the Staff page. */
  nextTitleFor(agent: AgentState): string | null {
    return nextTitle(agent.profile.title)?.title ?? null;
  }
}
