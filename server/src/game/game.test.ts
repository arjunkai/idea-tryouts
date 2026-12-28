import {
  type AgentState,
  BALANCE,
  candidatesFor,
  checkLesson,
  type IdeaState,
  lessonsForPrompt,
  notebookCapacity,
  planPayout,
  reduceEvents,
  streamFor,
  townScene,
  type WorldState,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../api/server";
import { RoundRunner } from "../round/run";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { pacingChecks, runBalance } from "./balance";

const apps: TestApp[] = [];
function app(options: Parameters<typeof testApp>[0] = {}): TestApp {
  const a = testApp(options);
  apps.push(a);
  return a;
}

afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

/** Practice rounds with the balance run's stand-in evidence: fast, and no evidence stage to wait for. */
async function play(a: TestApp, rounds: number, runner = new RoundRunner(a)): Promise<RoundRunner> {
  for (let i = 0; i < rounds; i++) {
    const outcome = await runner.run({
      towers: ["mock"],
      evidence: false,
      simulateEvidence: true,
      settings: { bootstrapResamples: 100 },
    });
    if (!outcome.ok) throw new Error(outcome.reason);
  }
  return runner;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("what a practice round gives out", () => {
  it("moves no coins: XP, moods and awards only (decision 496)", async () => {
    const a = app();
    await play(a, 3);
    const events = a.store.all();
    expect(eventsOfType(events, "xp.gained").length).toBeGreaterThan(0);
    for (const gone of [
      "treasury.changed",
      "payment.made",
      "staff.raise_requested",
      "staff.notice_given",
    ] as const)
      expect(eventsOfType(events, gone), gone).toHaveLength(0);
  });

  it("levels agents up, and a title comes only with the level and the grades it asks for", async () => {
    const a = app();
    await play(a, 3);
    const ups = eventsOfType(a.store.all(), "agent.level_up");
    expect(ups.length).toBeGreaterThan(0);
    for (const up of ups) {
      const agent = a.store.state.agents[up.actorId ?? ""] as AgentState;
      expect(agent.level).toBeGreaterThanOrEqual(up.payload.level);
      // Kept with the round it was reached in, for their page.
      const kept = agent.history.find((h) => h.kind === "level" && h.text.includes(` ${up.payload.level}.`));
      expect(a.store.state.rounds[up.roundId ?? ""]?.number).toBe(kept?.round);
    }
    for (const { actorId, payload } of eventsOfType(a.store.all(), "staff.promoted")) {
      const agent = a.store.state.agents[actorId ?? ""] as AgentState;
      expect(agent.level).toBeGreaterThanOrEqual(
        BALANCE.titles.find((t) => t.title === payload.title)?.level ?? Number.POSITIVE_INFINITY,
      );
    }
  });

  it("earns an author nothing for an idea caught writing to the graders", async () => {
    const a = app();
    await play(a, 1);
    const lifted = clone(a.store.state);
    const round = lifted.rounds["round-1"];
    if (!round) throw new Error("no round");
    const idea = Object.values(lifted.ideas).find((i) => i.score !== null) as IdeaState;
    idea.flagged = true;
    const plan = planPayout(lifted, round, streamFor("test-world", "round-1", "payout"));
    expect(plan.xp.some((x) => x.agentId === idea.agentId && x.reason === "Idea graded")).toBe(false);
    expect(plan.moods.some((m) => m.agentId === idea.agentId && m.delta < 0)).toBe(true);
    // The others earn as usual.
    expect(plan.xp.filter((x) => x.reason === "Idea graded")).toHaveLength(3);
  });
});

describe("the storyteller in rounds", () => {
  it("draws the same events for the same world, and records each one", async () => {
    const a = app({ seed: "story-world" });
    const b = app({ seed: "story-world" });
    await play(a, 6);
    await play(b, 6);
    const lines = (x: TestApp): string[] =>
      eventsOfType(x.store.all(), "story.event").map((e) => e.payload.feedLine);
    expect(lines(a)).toEqual(lines(b));
    expect(lines(a).length).toBeGreaterThanOrEqual(2);
    for (const line of lines(a)) expect(line).not.toMatch(/[{}]/);
    expect(a.store.state.game.story.log.length).toBe(lines(a).length);
  });
});

describe("notebooks in rounds", () => {
  it("curates after grading, stores nothing about graders, and names one control agent per tower", async () => {
    const a = app();
    await play(a, 6);
    const events = a.store.all();
    const started = eventsOfType(events, "season.started");
    expect(started).toHaveLength(1);
    const control = started[0]?.payload.notebookOff.mock;
    expect(a.store.state.towers.mock?.agentIds).toContain(control);
    const updates = eventsOfType(events, "notebook.updated");
    expect(updates.length).toBeGreaterThan(8);
    for (const update of updates) {
      const ops = update.payload.added.length + update.payload.edited.length + update.payload.removed.length;
      expect(ops).toBeLessThanOrEqual(BALANCE.notebook.maxOpsPerRound + 1);
    }
    // The practice curator proposes a lesson about judges now and then; the filter drops it every time.
    const dropped = updates.flatMap((u) => u.payload.dropped);
    expect(dropped.some((d) => d.reason === "about_pleasing_graders")).toBe(true);
    for (const agent of Object.values(a.store.state.agents)) {
      for (const lesson of agent.notebook) expect(checkLesson(lesson.text).keep, lesson.text).toBe(true);
    }
    // The control agent drafts without a notebook all season and so never cites a lesson.
    const drafts = eventsOfType(events, "idea.drafted");
    for (const draft of drafts.filter((d) => d.actorId === control)) {
      expect(draft.payload.notebookOff).toBe(true);
      expect(draft.payload.lessonsUsed).toEqual([]);
    }
    expect(drafts.some((d) => d.actorId !== control && d.payload.lessonsUsed.length > 0)).toBe(true);
  });

  it("moves counters from evidence and the user's shortlist only, never from the office vote", async () => {
    const a = app();
    await play(a, 5);
    const counted = eventsOfType(a.store.all(), "notebook.lesson_counted");
    expect(counted.length).toBeGreaterThan(0);
    for (const c of counted) {
      expect(["screening_top", "screening_bottom"]).toContain(c.payload.reason);
      expect(c.payload.helpful + c.payload.harmful).toBe(1);
    }
    // Each idea's citations are counted once.
    const keys = counted.map((c) => `${c.payload.ideaId}|${c.payload.lessonId}`);
    expect(new Set(keys).size).toBe(keys.length);
    // An idea whose cited lesson is still in its author's notebook: a removed lesson has no counter to move.
    const cited = Object.values(a.store.state.ideas).find(
      (i) =>
        i.status === "none" &&
        i.lessonsUsed.some((id) => a.store.state.agents[i.agentId]?.notebook.some((l) => l.id === id)),
    );
    if (!cited) throw new Error("no idea cited a lesson");
    a.store.append({
      type: "idea.status_changed",
      actorId: "user",
      roundId: cited.roundId,
      payload: { ideaId: cited.id, status: "shortlist" },
    });
    a.game.onIdeaStatus(cited, "shortlist", "none");
    const after = eventsOfType(a.store.all(), "notebook.lesson_counted").filter(
      (c) => c.payload.reason === "shortlisted",
    );
    expect(after.length).toBeGreaterThan(0);
    for (const c of after) expect(c.payload).toMatchObject({ helpful: 3, harmful: 0, ideaId: cited.id });
    // Asking twice changes nothing.
    a.game.countLessons(cited.id, "shortlisted");
    expect(
      eventsOfType(a.store.all(), "notebook.lesson_counted").filter(
        (c) => c.payload.reason === "shortlisted",
      ),
    ).toHaveLength(after.length);
  });

  it("keeps a lesson learned from a private brief off towers that may train", async () => {
    const a = app();
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["mock"], private: true, evidence: false });
    expect(outcome.ok).toBe(true);
    const lessons = Object.values(a.store.state.agents).flatMap((agent) => agent.notebook);
    expect(lessons.length).toBeGreaterThan(0);
    expect(lessons.every((l) => l.private === true)).toBe(true);
    expect(lessonsForPrompt(lessons, false)).toEqual([]);
    expect(lessonsForPrompt(lessons, true).length).toBeGreaterThan(0);
    // The same agents in a public round write public lessons, and keep the private ones marked.
    await runner.run({ towers: ["mock"], evidence: false });
    const later = Object.values(a.store.state.agents).flatMap((agent) => agent.notebook);
    expect(later.some((l) => l.private !== true)).toBe(true);
    expect(later.filter((l) => l.private === true).length).toBe(lessons.length);
  });
});

describe("a notebook's lesson history, with restore (decision 108)", () => {
  /** A notebook written by hand: the curator's events, without a round. */
  function scripted() {
    const a = app();
    const agent = Object.values(a.store.state.agents).find((g) => g.active) as AgentState;
    const update = (payload: Record<string, unknown>) =>
      a.store.append({
        type: "notebook.updated",
        actorId: agent.id,
        towerId: agent.towerId,
        payload,
      } as never);
    update({
      added: [
        { lessonId: "L1", text: "Bakers order flour weekly and hate surprise price rises." },
        { lessonId: "L2", text: "Parents plan school runs the night before." },
      ],
    });
    // The curator garbles L1 from a private brief, and the rules take L2 out.
    update({ edited: [{ lessonId: "L1", text: "Bakers flour flour weekly weekly." }], private: true });
    update({ removed: [{ lessonId: "L2", reason: "harmful" }], source: "rule" });
    const now = () => a.store.state.agents[agent.id] as AgentState;
    const history = () => a.game.lessonHistory(agent.id);
    const seqOf = (lessonId: string, at: number) =>
      history().find((r) => r.lessonId === lessonId)?.versions[at]?.seq as number;
    return { a, agent, update, now, history, seqOf };
  }

  it("never offers back a text the lesson didn't have: an edit and a removal in one change", () => {
    const { a, agent, update, history, now } = scripted();
    // The reducer takes L1 out first, so the edit never reaches the notebook.
    update({
      edited: [{ lessonId: "L1", text: "Never in the notebook at all." }],
      removed: [{ lessonId: "L1", reason: "curator" }],
    });
    const l1 = history().find((r) => r.lessonId === "L1");
    expect(l1?.versions.map((v) => v.text)).not.toContain("Never in the notebook at all.");
    expect(a.game.restoreLesson(agent.id, "L1", l1?.versions.at(-1)?.seq as number)).toMatchObject({
      ok: true,
    });
    expect(now().notebook.find((l) => l.id === "L1")?.text).toBe("Bakers flour flour weekly weekly.");
  });

  it("lists every text a lesson has had, and the lessons taken out", () => {
    const { history } = scripted();
    const [l1, l2] = history();
    expect(l1?.versions.map((v) => [v.how, v.private])).toEqual([
      ["added", false],
      ["edited", true],
    ]);
    expect(l1?.removed).toBeNull();
    expect(l2?.removed?.reason).toBe("harmful");
  });

  it("puts an earlier text back, keeping the lesson's counts and taking the text's privacy", () => {
    const { a, agent, now, seqOf } = scripted();
    a.store.append({
      type: "notebook.lesson_counted",
      actorId: agent.id,
      towerId: agent.towerId,
      payload: { lessonId: "L1", helpful: 3, harmful: 0, reason: "shortlisted", ideaId: "none" },
    });
    expect(now().notebook.find((l) => l.id === "L1")?.private).toBe(true);
    expect(a.game.restoreLesson(agent.id, "L1", seqOf("L1", 0))).toMatchObject({ ok: true });
    const l1 = now().notebook.find((l) => l.id === "L1");
    expect(l1?.text).toBe("Bakers order flour weekly and hate surprise price rises.");
    expect(l1?.helpful).toBe(3);
    // The text from before the private brief is not private.
    expect(l1?.private).toBeUndefined();
    // Putting the same text back twice is refused.
    expect(a.game.restoreLesson(agent.id, "L1", seqOf("L1", 0))).toMatchObject({ ok: false });
    // And the restore is itself in the history.
    expect(a.game.lessonHistory(agent.id)[0]?.versions.at(-1)).toMatchObject({ how: "restored", by: "user" });
    expect(reduceEvents(a.store.all())).toEqual(a.store.state);
  });

  it("puts a removed lesson back with fresh counts, if there is room", () => {
    const { a, agent, now, history, seqOf, update } = scripted();
    expect(a.game.restoreLesson(agent.id, "L2", seqOf("L2", 0))).toMatchObject({ ok: true });
    expect(now().notebook.find((l) => l.id === "L2")).toMatchObject({ helpful: 0, harmful: 0, uses: 0 });
    expect(history().find((r) => r.lessonId === "L2")?.removed).toBeNull();
    // Taken out again, into a full notebook: it stays out, and nothing is pushed out for it.
    update({ removed: [{ lessonId: "L2", reason: "curator" }] });
    const room = notebookCapacity(now().level) - now().notebook.length;
    update({
      added: Array.from({ length: room }, (_, i) => ({
        lessonId: `L${10 + i}`,
        text: `Lesson number ${i} about shops.`,
      })),
    });
    const before = now().notebook.map((l) => l.id);
    const refused = a.game.restoreLesson(agent.id, "L2", seqOf("L2", 0));
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? "" : refused.reason).toContain("full");
    expect(now().notebook.map((l) => l.id)).toEqual(before);
  });

  it("refuses a text the filter would refuse now, one another lesson says already, and an unknown one", () => {
    const { a, agent, update, seqOf } = scripted();
    const graderTalk = "The graders give an A to ideas that mention a pilot.";
    expect(checkLesson(graderTalk).keep).toBe(false);
    // Written under a looser filter, then edited away.
    update({ added: [{ lessonId: "L3", text: graderTalk }] });
    update({ edited: [{ lessonId: "L3", text: "Shops pilot new stock in one branch first." }] });
    expect(a.game.restoreLesson(agent.id, "L3", seqOf("L3", 0))).toMatchObject({ ok: false });
    // L4 now says what L1's garbled text said.
    update({ added: [{ lessonId: "L4", text: "Bakers order flour weekly and hate surprise price rises." }] });
    const twin = a.game.restoreLesson(agent.id, "L1", seqOf("L1", 0));
    expect(twin.ok ? "" : twin.reason).toContain("L4");
    expect(a.game.restoreLesson(agent.id, "L1", 999_999)).toMatchObject({ ok: false });
    expect(a.game.restoreLesson("nobody", "L1", seqOf("L1", 0))).toMatchObject({ ok: false });
  });

  it("serves the history and takes a restore through the API", async () => {
    const { a, agent, seqOf, now } = scripted();
    const { server } = await buildServer(a);
    const got = await server.inject({ method: "GET", url: `/api/staff/${agent.id}/lessons` });
    expect(got.statusCode).toBe(200);
    expect(got.json().lessons).toHaveLength(2);
    expect((await server.inject({ method: "GET", url: "/api/staff/nobody/lessons" })).statusCode).toBe(404);
    const bad = await server.inject({
      method: "POST",
      url: `/api/staff/${agent.id}/restore-lesson`,
      payload: { lessonId: "L2" },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await server.inject({
      method: "POST",
      url: `/api/staff/${agent.id}/restore-lesson`,
      payload: { lessonId: "L2", fromSeq: seqOf("L2", 0) },
    });
    expect(ok.statusCode).toBe(200);
    expect(now().notebook.some((l) => l.id === "L2")).toBe(true);
    await server.close();
  });
});

describe("a season", () => {
  it("ends after ten rounds with tower reports, a review for every agent, and a season review", async () => {
    const a = app();
    await play(a, 10);
    const state = a.store.state;
    const ended = eventsOfType(a.store.all(), "season.ended");
    expect(ended).toHaveLength(1);
    const season = ended[0]?.payload;
    expect(season).toMatchObject({ season: 1, firstRound: 1, lastRound: 10 });
    expect(season?.standings.map((s) => s.towerId)).toEqual(["mock"]);
    expect(season?.standings[0]?.position).toBe(1);
    expect(season?.awards.map((x) => x.award)).toContain("Tower of the Season");
    expect(season?.awards.map((x) => x.award)).toContain("Employee of the Season");
    expect(["too_few", "no_clear_difference", "notebooks_help", "rules_out_gain"]).toContain(
      season?.notebookAb.verdict,
    );

    const reports = state.reports;
    expect(reports.filter((r) => r.kind === "weekly")).toHaveLength(10);
    const tower = reports.filter((r) => r.kind === "tower");
    expect(tower).toHaveLength(1);
    expect(tower[0]?.sections.map((s) => s.section)).toEqual([
      "Results",
      "Evidence",
      "People",
      "Morale",
      "Efficiency",
    ]);
    expect(tower[0]?.sharePrice).toHaveLength(2);
    expect(tower[0]?.beat).toBe("first");
    expect(tower[0]?.statement).toContain("Test Pilot Tess");
    const reviews = reports.filter((r) => r.kind === "agent_review");
    expect(reviews).toHaveLength(4);
    for (const review of reviews) {
      expect(review.sections.map((s) => s.section)).toEqual([
        "Output",
        "Quality",
        "Judgement",
        "Growth",
        "Morale",
        "Teamwork",
      ]);
      for (const section of review.sections) {
        expect(["A", "B", "C", "D", "F"]).toContain(section.letter);
        // Each grade shows what it was worked out from.
        expect(section.inputs.length).toBeGreaterThan(5);
      }
      expect(["Exceeds", "Meets", "Needs Improvement", "PIP"]).toContain(review.verdict);
      // 360 quotes are real excerpts from critiques and grade reasons.
      expect(review.quotes.length).toBeGreaterThan(0);
      const everySaid = new Set(
        Object.values(state.ideas).flatMap((i) => [
          ...i.critiques.map((c) => c.objection),
          ...i.grades.map((g) => g.grades.usefulness.reason),
        ]),
      );
      for (const quote of review.quotes) expect(everySaid.has(quote.text), quote.text).toBe(true);
    }
    expect(reports.filter((r) => r.kind === "season")).toHaveLength(1);
    expect(
      eventsOfType(a.store.all(), "award.given").filter((e) => e.payload.kind === "season").length,
    ).toBeGreaterThan(0);
    // The season ends once, and the next round opens the next one.
    expect(state.game.seasons).toHaveLength(1);
    expect(state.towers.mock?.sharePrice).toHaveLength(2);
    await play(a, 1);
    expect(eventsOfType(a.store.all(), "season.started").map((e) => e.payload.season)).toEqual([1, 2]);
    expect(eventsOfType(a.store.all(), "season.ended")).toHaveLength(1);
  });
});

describe("staff", () => {
  it("hires from the pool, and plays them in the next round (decision 220)", async () => {
    const a = app();
    const state = a.store.state;
    for (let i = 0; i < 2; i++) {
      const next = candidatesFor(state)[0];
      if (!next) throw new Error("no candidate");
      expect(a.game.hire("mock", next.id)).toEqual({ ok: true });
      expect(state.agents[next.id]).toMatchObject({ towerId: "mock", active: true, level: 1 });
      expect(candidatesFor(state).map((c) => c.id)).not.toContain(next.id);
    }
    // Six desks on two floors, and six people to an AI: no floor has to be built.
    expect(state.towers.mock?.floors).toBe(2);
    await play(a, 1);
    expect(state.rounds["round-1"]?.roster).toHaveLength(6);
  });

  /** Somebody who has everything the next title asks for. */
  const ready = (a: TestApp, title: string, level: number): AgentState => {
    const agent = a.store.state.agents["test-pilot-tess"] as AgentState;
    agent.profile = { ...agent.profile, title, traits: agent.profile.traits.slice(0, 2) };
    agent.level = level;
    agent.recentScores = [1, 2, 3].map((round) => ({ round: 900 + round, score: 3 }));
    return agent;
  };

  it("gives a title by itself once its rule is met, one after the other (decision 578)", () => {
    const a = app();
    const agent = ready(a, "Intern", 8);
    a.game.titles();
    expect(agent.profile.title).toBe("Senior");
    expect(eventsOfType(a.store.all(), "staff.promoted").map((e) => e.payload.title)).toEqual([
      "Junior",
      "Associate",
      "Senior",
    ]);
    // A title is a title: everybody keeps the two habits they came with (627).
    expect(agent.profile.traits).toHaveLength(2);
    const before = a.store.all().length;
    a.game.titles();
    expect(a.store.all()).toHaveLength(before);
  });

  it("keeps a title back that only hidden grades would give, and one the owner took away until the next level", () => {
    const a = app();
    const agent = ready(a, "Associate", 8);
    agent.recentScores = [{ round: 900, score: 1 }];
    a.game.titles();
    expect(agent.profile.title).toBe("Associate");
    ready(a, "Senior", 8);
    expect(a.game.demote(agent.id)).toEqual({ ok: true });
    a.game.titles();
    expect(agent.profile.title).toBe("Associate");
    agent.level = 9;
    a.game.titles();
    expect(agent.profile.title).toBe("Senior");
  });

  it("takes six people to an AI, and a hire back as if it had never been", () => {
    const a = app();
    const { state } = a.store;
    const tower = state.towers.mock;
    if (!tower) throw new Error("no tower");
    while (tower.agentIds.length < BALANCE.towers.maxStaff)
      expect(a.game.hire("mock", candidatesFor(state)[0]?.id ?? "")).toEqual({ ok: true });
    const next = candidatesFor(state)[0]?.id ?? "";
    expect(a.game.hire("mock", next)).toMatchObject({ ok: false });
    expect(state.agents[next]).toBeUndefined();
    const last = tower.agentIds.at(-1) as string;
    expect(a.game.unhire(last)).toEqual({ ok: true });
    expect(state.agents[last]).toBeUndefined();
    expect(tower.agentIds).not.toContain(last);
    expect(candidatesFor(state).some((c) => c.id === last)).toBe(true);
    expect(a.game.hire("mock", last)).toEqual({ ok: true });
  });

  it("takes nobody back who has worked", async () => {
    const a = app();
    await play(a, 1);
    expect(a.game.unhire("test-pilot-tess")).toMatchObject({ ok: false });
  });

  it("keeps one head per tower when the head is fired or moved", () => {
    const a = app();
    const state = a.store.state;
    expect(a.game.fire("test-pilot-tess", "Budget.")).toEqual({ ok: true });
    expect(state.agents["test-pilot-tess"]?.active).toBe(false);
    const heads = (state.towers.mock?.agentIds ?? []).filter(
      (id) => state.agents[id]?.profile.role === "head",
    );
    expect(heads).toHaveLength(1);
    // Fired people keep their history and their past ideas point at them still.
    expect(state.agents["test-pilot-tess"]?.history.some((h) => h.text.startsWith("Let go"))).toBe(true);
    expect(a.game.move(heads[0] as string, "ollama")).toEqual({ ok: true });
    expect(
      (state.towers.mock?.agentIds ?? []).filter((id) => state.agents[id]?.profile.role === "head"),
    ).toHaveLength(1);
    expect(
      (state.towers.ollama?.agentIds ?? []).filter((id) => state.agents[id]?.profile.role === "head"),
    ).toHaveLength(1);
  });

  it("rests the agents the user names", async () => {
    const a = app();
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["mock"], evidence: false, resting: ["harsh-hattie"] });
    expect(outcome.ok).toBe(true);
    const round = a.store.state.rounds["round-1"];
    expect(round?.roster.map((r) => r.agentId)).not.toContain("harsh-hattie");
    expect(round?.resting).toEqual(["harsh-hattie"]);
    expect(a.store.state.agents["harsh-hattie"]?.roundsInARow).toBe(0);
    expect(a.store.state.agents["generous-gary"]?.roundsInARow).toBe(1);
  });
});

describe("the game never holds the work back (decisions 195 and 496)", () => {
  it("builds a tower to its full height at any level", () => {
    const a = app();
    const state = a.store.state;
    expect(state.town.level).toBeLessThan(7);
    while ((state.towers.mock?.floors ?? 0) < BALANCE.towers.maxFloors)
      expect(a.game.addFloor("mock")).toEqual({ ok: true });
    expect(a.game.addFloor("mock").ok).toBe(false);
  });

  it("founds a tower that opens at once with a head, and plays in the next round", async () => {
    const a = app();
    const state = a.store.state;
    expect(a.game.foundTower({ name: "Spare Tower", providerId: "mock", model: "mock-1" }).ok).toBe(true);
    const id = state.towerOrder[state.towerOrder.length - 1] as string;
    const tower = state.towers[id];
    expect(tower).toMatchObject({ name: "Spare Tower", custom: true, opened: true });
    expect(tower?.agentIds).toHaveLength(1 + BALANCE.towers.newTowerStaff);
    expect(state.agents[tower?.agentIds[0] ?? ""]?.profile.role).toBe("head");
    expect(state.plots[`plot-tower-${id}`]).toBeDefined();
    expect(a.config.towers.some((t) => t.id === id)).toBe(true);
    const outcome = await new RoundRunner(a).run({ towers: ["mock", id], evidence: false });
    expect(outcome.ok && outcome.skipped).toEqual([]);
    expect(state.rounds["round-1"]?.towers).toEqual(["mock", id]);
  });

  it("nobody leaves on their own", async () => {
    const a = app();
    await play(a, 12);
    expect(eventsOfType(a.store.all(), "staff.quit")).toHaveLength(0);
    expect(eventsOfType(a.store.all(), "staff.moved")).toHaveLength(0);
  }, 120_000);
});

describe("a town that kept coins (decision 496)", () => {
  /** What such a town's log holds: the setting on, debts, a raise and a notice open, a building site. */
  function olderTown(): TestApp {
    const a = app();
    const put = (type: string, at: { actorId?: string; towerId?: string }, payload: unknown): void => {
      a.store.append({ type, ...at, payload } as Parameters<typeof a.store.append>[0]);
    };
    put("settings.changed", { actorId: "user" }, { key: "game.forCoins", value: true });
    put("treasury.changed", { towerId: "mock" }, { amount: 600, kind: "opening", note: "Opening balance" });
    put("treasury.changed", { towerId: "mock" }, { amount: -941, kind: "salaries", note: "Salaries" });
    put("payment.made", { actorId: "harsh-hattie", towerId: "mock" }, { amount: 40, reason: "Salary" });
    put("tower.upgraded", { towerId: "mock" }, { upgrade: "air_conditioning", cost: 150 });
    put(
      "staff.raise_requested",
      { actorId: "harsh-hattie", towerId: "mock" },
      { amount: 12, reason: "Promoted" },
    );
    put(
      "staff.notice_given",
      { actorId: "generous-gary", towerId: "mock" },
      { kind: "poached", rivalTowerId: "ollama", counterOffer: 90, line: "A notice." },
    );
    put(
      "tower.founded",
      { towerId: "tower-old" },
      {
        name: "Old Site",
        providerId: "mock",
        family: "mock",
        policy: "mock",
        dataUse: "local",
        colour: "#7a5a3d",
        shape: "slab",
        blurb: "Founded for coins.",
        custom: true,
        model: "mock-1",
        opensAfterRound: 40,
      },
    );
    return a;
  }

  it("hires into a tower whose old balance is below zero", () => {
    const a = olderTown();
    const next = candidatesFor(a.store.state)[0];
    expect(a.game.hire("mock", next?.id ?? "")).toEqual({ ok: true });
    expect(a.store.state.agents[next?.id ?? ""]?.towerId).toBe("mock");
  });

  it("closes what coins left open: the notice, the raise and the building site", () => {
    const a = olderTown();
    const { state } = a.store;
    expect(state.towers["tower-old"]?.opened).toBe(false);
    a.game.prepare();
    expect(state.agents["generous-gary"]).toMatchObject({ notice: null, active: true, towerId: "mock" });
    expect(state.agents["harsh-hattie"]?.pendingRaise).toBeNull();
    expect(state.towers["tower-old"]).toMatchObject({ opened: true, opensAfterRound: null });
    // Once is enough.
    const seq = a.store.lastSeq;
    a.game.prepare();
    expect(a.store.lastSeq).toBe(seq);
  });

  it("leaves the money rows out of a tower report from then", async () => {
    const a = app();
    await play(a, 10);
    const report = eventsOfType(a.store.all(), "report.issued").find((e) => e.payload.kind === "tower");
    if (!report) throw new Error("no tower report");
    a.store.append({
      type: "report.issued",
      towerId: "mock",
      payload: {
        ...report.payload,
        reportId: "report-old",
        sections: [{ section: "Revenue", letter: "B", inputs: "900 coins in" }, ...report.payload.sections],
        facts: [{ label: "Treasury", value: "-341 coins" }, ...report.payload.facts],
      },
    });
    const kept = a.store.state.reports.find((r) => r.reportId === "report-old");
    expect(kept?.sections).toEqual(report.payload.sections);
    expect(JSON.stringify(kept)).not.toMatch(/coins/);
  }, 60_000);

  it("plays on without a coin, and its log rebuilds to the same town", async () => {
    const a = olderTown();
    const before = a.store.lastSeq;
    await play(a, 2);
    const since = a.store.all().filter((e) => e.seq > before);
    expect(since.some((e) => e.type === "treasury.changed" || e.type === "payment.made")).toBe(false);
    expect(a.store.state.agents["generous-gary"]?.active).toBe(true);
    expect(reduceEvents(a.store.all())).toEqual(a.store.state);
  });
});

describe("the town", () => {
  it("opens downtown and names its districts when the world settles", async () => {
    const a = app();
    await a.game.settle();
    const state = a.store.state;
    expect(state.town.blocks).toBe(7);
    expect(state.town.rings).toEqual([0]);
    expect(state.town.districts.downtown?.name).toBe("Downtown");
    // Settling again changes nothing.
    const seq = a.store.lastSeq;
    await a.game.settle();
    expect(a.store.lastSeq).toBe(seq);
  });

  it("turns Build into construction: a plot, a full spec, four rounds of work, then residents", async () => {
    const a = app();
    await play(a, 1);
    const state = a.store.state;
    const idea = Object.values(state.ideas).find((i) => i.score !== null) as IdeaState;
    a.store.append({
      type: "idea.status_changed",
      actorId: "user",
      roundId: idea.roundId,
      payload: { ideaId: idea.id, status: "build" },
    });
    expect(await a.game.planBuilding(idea.id)).toEqual({ ok: true });
    const building = state.buildings[`building-${idea.id}`];
    expect(building).toMatchObject({ stage: "surveyed", progress: 0 });
    expect(building?.spec).toMatchObject({
      sourceIdeaId: idea.id,
      towerId: "mock",
      ring: 0,
      districtId: "downtown",
    });
    expect(idea.buildingId).toBe(building?.id);
    // Asking again doesn't build it twice.
    expect(await a.game.planBuilding(idea.id)).toEqual({ ok: true });
    expect(state.buildingOrder).toHaveLength(1);
    const population = state.town.population;
    const stages: string[] = [];
    for (let i = 0; i < BALANCE.town.constructionRounds; i++) {
      await play(a, 1);
      stages.push(state.buildings[building?.id ?? ""]?.stage ?? "");
    }
    expect(stages).toEqual(["foundation", "frame", "facade", "complete"]);
    expect(state.town.population).toBeGreaterThan(population);
    expect(state.town.pointsLog.some((p) => p.reason === "building")).toBe(true);
    // The scene a renderer reads has it, with a deep link.
    const scene = townScene(state);
    expect(scene.buildings.map((b) => b.id)).toEqual([building?.id]);
    expect(scene.buildings[0]?.link).toBe(`#/town/${building?.id}`);
    expect(scene.towers.find((t) => t.towerId === "mock")?.floors).toBe(2);
    expect(scene.seats.filter((s) => s.towerId === "mock")).toHaveLength(4);
  });

  it("builds an idea that was marked while every lot was taken, once a ring opens", async () => {
    const a = app();
    await play(a, 1);
    const state = a.store.state;
    const idea = Object.values(state.ideas).find((i) => i.score !== null) as IdeaState;
    // Every lot taken: one plot over the whole town.
    state.plots["plot-all"] = { plotId: "plot-all", x: 0, y: 0, w: 999, h: 999 } as never;
    a.store.append({
      type: "idea.status_changed",
      actorId: "user",
      roundId: idea.roundId,
      payload: { ideaId: idea.id, status: "build" },
    });
    const full = await a.game.planBuilding(idea.id);
    expect(full.ok ? "" : full.reason).toContain("built by itself");
    await play(a, 1);
    expect(idea.buildingId).toBeNull();
    delete state.plots["plot-all"];
    await play(a, 1);
    expect(state.buildings[idea.buildingId ?? ""]?.stage).toBe("surveyed");
  });

  it("levels up when the points are there, opens the next ring, and with no score opens them all", async () => {
    const a = app();
    await a.game.settle();
    const state = a.store.state;
    state.town.points = 60;
    await a.game.settle();
    expect(eventsOfType(a.store.all(), "town.level_up").map((e) => e.payload.level)).toEqual([2, 3]);
    expect(state.town.rings).toEqual([0, 1, 2]);
    expect(Object.keys(state.town.districts)).toContain("offices-ne");
    expect(state.plots["plot-landmark-town-hall"]).toBeUndefined();
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "town.noScore", value: true },
    });
    await a.game.settle();
    expect(state.town.rings).toEqual([0, 1, 2, 3]);
    expect(state.plots["plot-landmark-town-hall"]).toBeDefined();
    expect(state.plots["plot-landmark-test-site"]?.kind).toBe("test_site");
    // The pizzeria has moved out to the industrial edge.
    expect(state.plots["plot-pizzeria"]?.x).toBeGreaterThan(40);
    // The level itself is still what was earned.
    expect(state.town.level).toBe(3);
  });

  it("rebuilds to the same state from the log", async () => {
    const a = app();
    await play(a, 3);
    const idea = Object.values(a.store.state.ideas).find((i) => i.score !== null) as IdeaState;
    await a.game.planBuilding(idea.id);
    a.game.hire("mock", candidatesFor(a.store.state)[0]?.id ?? "");
    await play(a, 2);
    const replayed: WorldState = reduceEvents(a.store.all());
    expect(replayed.town).toEqual(a.store.state.town);
    expect(replayed.game).toEqual(a.store.state.game);
    expect(replayed.buildings).toEqual(a.store.state.buildings);
    expect(replayed.towers).toEqual(a.store.state.towers);
    expect(replayed.agents).toEqual(a.store.state.agents);
    expect(replayed.reports).toEqual(a.store.state.reports);
  });
});

describe("holes the code review found", () => {
  it("ends a season whose last round was stopped, before the next season's first round", async () => {
    const a = app();
    const runner = await play(a, 9);
    const stopped = await runner.run({ towers: ["mock"], evidence: false, signal: AbortSignal.abort() });
    expect(stopped.ok).toBe(false);
    expect(a.store.state.roundOrder).toHaveLength(10);
    expect(eventsOfType(a.store.all(), "season.ended")).toHaveLength(0);
    await play(a, 1, runner);
    const ended = eventsOfType(a.store.all(), "season.ended");
    expect(ended.map((e) => e.payload.season)).toEqual([1]);
    // It closed before round 11 began, so season 2's ledger starts clean.
    const started = a.store.all().find((e) => e.type === "round.started" && e.payload.number === 11);
    expect(ended[0]?.seq).toBeLessThan(started?.seq ?? 0);
    expect(a.store.state.reports.filter((r) => r.kind === "tower" && r.season === 1)).toHaveLength(1);
    expect(a.store.state.game.seasons.map((s) => s.season)).toEqual([1]);
  });

  it("pays the author's pick XP once per idea, however often it is shortlisted or built", async () => {
    const a = app();
    await play(a, 1);
    const idea = Object.values(a.store.state.ideas).find((i) => i.score !== null) as IdeaState;
    const picks = (): number =>
      eventsOfType(a.store.all(), "xp.gained").filter((e) => e.payload.ideaId === idea.id).length;
    for (let i = 0; i < 3; i++) {
      a.game.onIdeaStatus(idea, "shortlist", "none");
      a.game.onIdeaStatus(idea, "none", "shortlist");
    }
    expect(picks()).toBe(1);
    expect(a.store.state.ideas[idea.id]?.pickRewarded).toBe(true);
    // Two Build requests at once plan one building, and add no second grant.
    const both = await Promise.all([a.game.planBuilding(idea.id), a.game.planBuilding(idea.id)]);
    expect(both).toEqual([{ ok: true }, { ok: true }]);
    expect(eventsOfType(a.store.all(), "building.planned")).toHaveLength(1);
    expect(picks()).toBe(1);
  });

  it("gives two ideas built at the same moment two different lots", async () => {
    const a = app();
    await play(a, 1);
    const [first, second] = Object.values(a.store.state.ideas).filter((i) => i.score !== null);
    await Promise.all([a.game.planBuilding(first?.id ?? ""), a.game.planBuilding(second?.id ?? "")]);
    const plots = eventsOfType(a.store.all(), "building.planned").map(
      (e) => `${e.payload.spec.plot.x},${e.payload.spec.plot.y}`,
    );
    expect(plots).toHaveLength(2);
    expect(new Set(plots).size).toBe(2);
  });

  it("gives no award to an idea caught telling the graders what to give", async () => {
    const a = app();
    await play(a, 1);
    const lifted = clone(a.store.state);
    const round = lifted.rounds["round-1"];
    if (!round) throw new Error("no round");
    const best = Object.values(lifted.ideas)
      .filter((i) => i.score !== null)
      .sort((x, y) => (y.score?.overall ?? 0) - (x.score?.overall ?? 0))[0] as IdeaState;
    best.flagged = true;
    best.vote = "up";
    const plan = planPayout(lifted, round, streamFor("test-world", "round-1", "payout"));
    // Headline awards are the ones with XP and a mood lift worth gaming. The silly ones are stats.
    expect(plan.awards.filter((x) => x.kind === "headline" && x.ideaId === best.id)).toEqual([]);
    expect(plan.awards.some((x) => x.award === "Idea of the Round" && x.agentId !== best.agentId)).toBe(true);
  });
});

describe("the balance run", () => {
  it("is deterministic over 30 rounds and meets the pacing targets", async () => {
    const options = { seed: "balance-1", rounds: 30, hoursPerRound: 8 };
    const first = await runBalance(options);
    const second = await runBalance(options);
    expect(second.digest).toBe(first.digest);
    expect(second.eventCount).toBe(first.eventCount);
    expect(first.rounds).toBe(30);
    expect(first.seasons).toBe(3);
    expect(first.reports.tower).toBe(3);
    expect(
      pacingChecks(first)
        .filter((c) => !c.met)
        .map((c) => `${c.target}: ${c.measured}`),
    ).toEqual([]);
  }, 120_000);
});
