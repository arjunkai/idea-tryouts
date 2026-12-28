import { BALANCE } from "./game/balance";
import { levelAfterGain, traitClashes } from "./game/levels";
import { EXHAUSTED_REASON, isExhausted, xpMultiplier } from "./game/mood";
import { clashLine } from "./game/storyteller";
import { letterToPoints } from "./grades";
import { countWords, ideaText } from "./idea";
import type { Rng } from "./rng";
import type { AgentState, IdeaState, RoundState, WorldState } from "./state";

/**
 * What one round gives out: who earns XP, who wins what and whose mood moves.
 * A pure function over recorded round data; no model call decides anything
 * here. Every number is in ./game/balance.ts.
 *
 * There is no money in it: coins, pay and notices were taken out (decision
 * 496). An idea caught telling the graders what to give earns its author no XP
 * and wins nothing.
 */

export interface AwardGrant {
  award: string;
  kind: "headline" | "silly";
  agentId: string;
  ideaId: string | null;
  note: string;
}

export interface PayoutPlan {
  xp: Array<{ agentId: string; towerId: string; amount: number; reason: string }>;
  moods: Array<{
    agentId: string;
    towerId: string;
    delta: number;
    reason: string;
    rounds: number;
    feedLine?: string;
  }>;
  awards: AwardGrant[];
  levelUps: Array<{ agentId: string; towerId: string; level: number; title: string }>;
}

export const AWARD_DESCRIPTIONS: Record<string, string> = {
  "Idea of the Round": "The highest combined letter, often by less than the graders can tell apart.",
  "Most Original": "Highest originality among ideas graded B- or better.",
  "Best Comeback": "Biggest jump above the agent's own recent average.",
  "Sharpest Critic": "Critiques cited most often in authors' revision notes.",
  "Your Pick": "The first idea you rated up or saved.",
  "Pizza Hog": "Most tokens used this round.",
  "Cheapest Date": "Best grade per 1,000 tokens.",
  "Grade Inflation Award": "Highest average grade given, at A- or above.",
  "Mean Girl": "Lowest average grade given, at C or below.",
  "Participation Trophy": "Lowest final grade of the round.",
  Copycat: "Second to pitch the same idea.",
  "Wordiest Pitch": "Longest idea text, with a grade no better than the median.",
  "Never Changes Their Mind": "Rejected every critique point in revision.",
  "Hot Take": "The idea the graders disagreed about most.",
  "Blander Than Before": "A revision that moved the idea closer to another one.",
  "Rubber Stamp": "Gave nearly the same letter to everything.",
  "Tower of the Season": "Top of the league table. The tower's roof gets the flag.",
  "Employee of the Season": "Most points earned in the season.",
  "Rookie of the Season": "Most points among people who joined this season.",
  "Most Improved": "Biggest rise in average grade from the first half of the season to the second.",
  "Fairest Grader": "Grades that agreed best with the outside judges and the yardstick ideas.",
  "Most Built": "Most ideas you pressed Build on.",
};

export const ROAST_AWARDS = ["Pizza Hog", "Mean Girl", "Rubber Stamp"];

function overallGiven(grade: IdeaState["grades"][number]): number {
  const g = grade.grades;
  return (
    (letterToPoints(g.originality.letter) +
      letterToPoints(g.usefulness.letter) +
      letterToPoints(g.doability.letter) +
      letterToPoints(g.wow.letter)) /
    4
  );
}

/** One thing somebody was paid, or cheered by, in a round. */
export const paidKey = (what: "xp" | "mood" | "award", agentId: string, reason: string): string =>
  `${what}|${agentId}|${reason}`;

/** Work out who earns XP and who wins what, from the round's recorded data. */
export function planPayout(
  state: WorldState,
  round: RoundState,
  rng: Rng,
  /** What this round has paid already, as `paidKey` names it: a round graded again never pays a thing twice. */
  paid: ReadonlySet<string> = new Set(),
): PayoutPlan {
  const ideas = round.ideaIds.map((id) => state.ideas[id] as IdeaState);
  const scored = ideas.filter((i) => i.mergedInto === null && i.score !== null);
  const plan: PayoutPlan = {
    xp: [],
    moods: [],
    awards: [],
    levelUps: [],
  };
  const towerOf = (agentId: string): string => state.agents[agentId]?.towerId ?? "";
  const nameOf = (agentId: string): string => state.agents[agentId]?.profile.name ?? agentId;
  const story = state.game.story.current?.roundId === round.id ? state.game.story.current : null;
  const roster = round.roster.map((r) => state.agents[r.agentId]).filter((a): a is AgentState => a?.active);
  const flaggedAuthors = new Set(ideas.filter((i) => i.flagged).map((i) => i.agentId));
  const ranked = scored.slice().sort((a, b) => (b.score?.overall ?? 0) - (a.score?.overall ?? 0));

  // ── XP for ideas and critiques ────────────────────────────────────────
  const xp = (agentId: string, amount: number, reason: string): void => {
    const agent = state.agents[agentId];
    if (!agent || amount <= 0 || paid.has(paidKey("xp", agentId, reason))) return;
    const scaled = Math.round(
      amount * xpMultiplier(agent.mood, isExhausted(agent.moodEffects, round.number)),
    );
    plan.xp.push({ agentId, towerId: agent.towerId, amount: Math.max(1, scaled), reason });
  };
  for (const idea of scored) {
    if (idea.flagged) continue;
    xp(
      idea.agentId,
      BALANCE.xp.ideaBase + (idea.score?.overall ?? 0) * BALANCE.xp.ideaPerPoint,
      "Idea graded",
    );
  }
  const critiqueCounts = new Map<string, number>();
  for (const idea of ideas) {
    for (const c of idea.critiques) critiqueCounts.set(c.criticId, (critiqueCounts.get(c.criticId) ?? 0) + 1);
  }
  for (const [criticId, n] of critiqueCounts) xp(criticId, n * BALANCE.xp.perCritique, "Critiques given");
  if (story?.eventId === "mentor_visit" && story.agentId)
    xp(story.agentId, BALANCE.xp.mentor, "Mentor visit");

  // ── Headline awards: the top three by priority, one per agent ─────────
  const headline: AwardGrant[] = [];
  const pickOne = <T>(items: T[]): T | undefined => (items.length > 0 ? rng.pick(items) : undefined);
  // An idea caught telling the graders what to give wins nothing, whatever it scored.
  const clean = scored.filter((i) => !i.flagged);
  const top = ranked.find((i) => !i.flagged);
  if (top) {
    const group = ranked.filter((i) => i.score?.inTopGroup && !i.flagged);
    const shared = group.length > 1;
    headline.push({
      award: "Idea of the Round",
      kind: "headline",
      agentId: top.agentId,
      ideaId: top.id,
      note: shared
        ? `“${top.current.title}” scored highest, in a top group of ${group.length} that can't be told apart.`
        : `“${top.current.title}” scored highest.`,
    });
  }
  const originalPool = clean.filter((i) => (i.score?.overall ?? 0) >= letterToPoints("B-") - 0.15);
  if (originalPool.length > 0) {
    const best = Math.max(...originalPool.map((i) => i.score?.final.originality ?? 0));
    const winner = pickOne(originalPool.filter((i) => (i.score?.final.originality ?? 0) >= best - 1e-9));
    if (winner)
      headline.push({
        award: "Most Original",
        kind: "headline",
        agentId: winner.agentId,
        ideaId: winner.id,
        note: `“${winner.current.title}” had the highest originality grade.`,
      });
  }
  // Best Comeback: this round's grade against the agent's own average over its last five rounds.
  const comebacks = clean
    .map((idea) => {
      const past = (state.agents[idea.agentId]?.recentScores ?? [])
        .filter((s) => s.round < round.number)
        .slice(-5)
        .map((s) => s.score);
      if (past.length < 3) return null;
      return { idea, gap: (idea.score?.overall ?? 0) - past.reduce((s, x) => s + x, 0) / past.length };
    })
    .filter((c): c is { idea: IdeaState; gap: number } => c !== null && c.gap > 0.05);
  if (comebacks.length > 0) {
    const best = Math.max(...comebacks.map((c) => c.gap));
    const winner = pickOne(comebacks.filter((c) => c.gap >= best - 1e-9));
    if (winner)
      headline.push({
        award: "Best Comeback",
        kind: "headline",
        agentId: winner.idea.agentId,
        ideaId: winner.idea.id,
        note: `${winner.gap.toFixed(1)} points above their own recent average.`,
      });
  }
  // Sharpest Critic: critiques answered in revision notes, weighted by the revised idea's grade.
  const cited = new Map<string, number>();
  for (const idea of scored) {
    if (!idea.revision || idea.revision.reverted) continue;
    const answered = idea.revision.changes.filter((c) => c.answers.trim().length > 0).length;
    if (answered === 0) continue;
    for (const c of idea.critiques) {
      cited.set(c.criticId, (cited.get(c.criticId) ?? 0) + answered * (idea.score?.overall ?? 0));
    }
  }
  if (cited.size > 0) {
    const best = Math.max(...cited.values());
    const winner = pickOne(
      [...cited.entries()].filter(([id, v]) => v >= best - 1e-9 && state.agents[id]).map(([id]) => id),
    );
    if (winner)
      headline.push({
        award: "Sharpest Critic",
        kind: "headline",
        agentId: winner,
        ideaId: null,
        note: "Their critiques were answered most in revisions.",
      });
  }
  const picked = ideas.find(
    (i) => !i.flagged && (i.vote === "up" || i.status === "shortlist" || i.status === "build"),
  );
  if (picked)
    headline.push({
      award: "Your Pick",
      kind: "headline",
      agentId: picked.agentId,
      ideaId: picked.id,
      note: `You picked “${picked.current.title}”.`,
    });
  const seen = new Set<string>();
  for (const grant of headline) {
    if (plan.awards.filter((a) => a.kind === "headline").length >= 3) break;
    if (seen.has(grant.agentId)) continue;
    seen.add(grant.agentId);
    plan.awards.push(grant);
  }

  // ── Silly awards: all that apply ──────────────────────────────────────
  const silly = (award: string, agentId: string | undefined, ideaId: string | null, note: string): void => {
    if (!agentId || !state.agents[agentId]) return;
    plan.awards.push({ award, kind: "silly", agentId, ideaId, note });
  };
  const usageByAgent = new Map<string, number>();
  for (const call of state.recentCalls) {
    if (call.roundId !== round.id || !call.agentId || call.cached) continue;
    usageByAgent.set(call.agentId, (usageByAgent.get(call.agentId) ?? 0) + call.tokens);
  }
  if (usageByAgent.size > 0) {
    const most = Math.max(...usageByAgent.values());
    if (most > 0) {
      const hog = pickOne([...usageByAgent.entries()].filter(([, v]) => v === most).map(([id]) => id));
      silly("Pizza Hog", hog, null, `${most.toLocaleString("en-US")} tokens this round.`);
    }
    const perToken = scored
      .filter(
        (i) =>
          (i.score?.overall ?? 0) >= letterToPoints("B-") - 0.15 && (usageByAgent.get(i.agentId) ?? 0) > 0,
      )
      .map((i) => ({
        idea: i,
        value: (i.score?.overall ?? 0) / ((usageByAgent.get(i.agentId) ?? 1) / 1000),
      }));
    if (perToken.length > 1) {
      perToken.sort((a, b) => b.value - a.value);
      const cheapest = perToken[0];
      if (cheapest)
        silly("Cheapest Date", cheapest.idea.agentId, cheapest.idea.id, "Best grade per 1,000 tokens.");
    }
  }
  const givenBy = new Map<string, number[]>();
  for (const idea of ideas) {
    for (const grade of idea.grades) {
      const list = givenBy.get(grade.graderId) ?? [];
      list.push(overallGiven(grade));
      givenBy.set(grade.graderId, list);
    }
  }
  const graderStats = [...givenBy.entries()]
    .filter(([id, list]) => state.agents[id] && list.length >= 2)
    .map(([id, list]) => {
      const mean = list.reduce((s, x) => s + x, 0) / list.length;
      const sd = Math.sqrt(list.reduce((s, x) => s + (x - mean) ** 2, 0) / list.length);
      return { id, mean, sd };
    });
  if (graderStats.length > 0) {
    const high = graderStats.slice().sort((a, b) => b.mean - a.mean)[0];
    if (high && high.mean >= letterToPoints("A-")) {
      silly("Grade Inflation Award", high.id, null, `Average grade given: ${high.mean.toFixed(1)} points.`);
    }
    const low = graderStats.slice().sort((a, b) => a.mean - b.mean)[0];
    if (low && low.mean <= letterToPoints("C")) {
      silly("Mean Girl", low.id, null, `Average grade given: ${low.mean.toFixed(1)} points.`);
    }
    const flat = graderStats.slice().sort((a, b) => a.sd - b.sd)[0];
    if (flat && flat.sd < 0.15 && graderStats.length > 1) {
      silly("Rubber Stamp", flat.id, null, "Gave nearly the same letter to everything.");
    }
  }
  const last = ranked[ranked.length - 1];
  if (last && ranked.length > 1) {
    silly("Participation Trophy", last.agentId, last.id, `“${last.current.title}” came last.`);
  }
  for (const idea of ideas) {
    if (idea.mergedInto) silly("Copycat", idea.agentId, idea.id, "Second with the same idea.");
  }
  if (scored.length > 1) {
    const lengths = scored.map((i) => ({ idea: i, words: countWords(ideaText(i.current)) }));
    lengths.sort((a, b) => b.words - a.words);
    const overalls = scored.map((i) => i.score?.overall ?? 0).sort((a, b) => a - b);
    const median = overalls[Math.floor(overalls.length / 2)] ?? 0;
    const wordiest = lengths[0];
    if (wordiest && (wordiest.idea.score?.overall ?? 0) <= median) {
      silly("Wordiest Pitch", wordiest.idea.agentId, wordiest.idea.id, `${wordiest.words} words.`);
    }
    const hot = scored.slice().sort((a, b) => (b.score?.spread ?? 0) - (a.score?.spread ?? 0))[0];
    if (hot && (hot.score?.spread ?? 0) > 0.5) {
      silly("Hot Take", hot.agentId, hot.id, `“${hot.current.title}” split the graders.`);
    }
  }
  for (const idea of ideas) {
    const rev = idea.revision;
    if (!rev) continue;
    if (idea.critiques.length > 0 && rev.changes.length === 0 && rev.rejected.length > 0) {
      silly("Never Changes Their Mind", idea.agentId, idea.id, "Rejected every critique point.");
    }
    if (rev.closerToAnother) {
      silly("Blander Than Before", idea.agentId, idea.id, "Now closer to another idea.");
    }
  }

  // ── XP and mood from awards ───────────────────────────────────────────
  const mood = (
    agentId: string,
    effect: { delta: number; rounds: number },
    reason: string,
    feedLine?: string,
  ): void => {
    const agent = state.agents[agentId];
    if (!agent?.active || paid.has(paidKey("mood", agentId, reason))) return;
    plan.moods.push({
      agentId,
      towerId: agent.towerId,
      delta: effect.delta,
      reason,
      rounds: effect.rounds,
      feedLine,
    });
  };
  plan.awards = plan.awards.filter((a) => !paid.has(paidKey("award", a.agentId, a.award)));
  const winningTowers = new Set<string>();
  for (const grant of plan.awards) {
    if (grant.kind === "headline") {
      xp(grant.agentId, BALANCE.xp.headlineAward, grant.award);
      mood(grant.agentId, BALANCE.mood.headlineAward, grant.award);
      winningTowers.add(towerOf(grant.agentId));
    } else {
      xp(grant.agentId, BALANCE.xp.sillyAward, grant.award);
      if (ROAST_AWARDS.includes(grant.award) && BALANCE.mood.roast.delta !== 0)
        mood(grant.agentId, BALANCE.mood.roast, grant.award);
    }
  }
  // Coming last stings a little, whatever the trophy says.
  if (last && ranked.length > 1) mood(last.agentId, BALANCE.mood.cameLast, "Came last");
  // Team Players are cheered by a team win, even when the award was someone else's.
  for (const agent of roster) {
    if (
      winningTowers.has(agent.towerId) &&
      agent.profile.traits.includes("Team Player") &&
      !plan.awards.some((a) => a.kind === "headline" && a.agentId === agent.id)
    )
      mood(agent.id, BALANCE.mood.teamWin, "A win for the team");
  }
  for (const authorId of flaggedAuthors)
    mood(authorId, BALANCE.mood.caughtInjecting, "Caught writing to the graders");

  // ── The story event's mood effects ────────────────────────────────────
  if (story) {
    const inTower = (towerId: string | null): AgentState[] => roster.filter((a) => a.towerId === towerId);
    switch (story.eventId) {
      case "heatwave":
        for (const agent of roster) {
          if (!state.towers[agent.towerId]?.upgrades.includes("air_conditioning"))
            mood(agent.id, { delta: -5, rounds: 1 }, "Heatwave");
        }
        break;
      case "free_lunch":
        for (const agent of inTower(story.towerId)) mood(agent.id, { delta: 5, rounds: 2 }, "Free lunch");
        break;
      case "office_cold":
        if (story.agentId) mood(story.agentId, { delta: -3, rounds: 2 }, "Under the weather");
        break;
      case "birthday":
        if (story.agentId) {
          mood(story.agentId, { delta: 3, rounds: 2 }, "Birthday");
          for (const agent of inTower(towerOf(story.agentId)))
            if (agent.id !== story.agentId) mood(agent.id, { delta: 1, rounds: 2 }, "Cake on the floor");
        }
        break;
      case "audit":
        if (story.agentId) mood(story.agentId, { delta: -5, rounds: 2 }, "Audited");
        break;
      case "burnout":
        if (story.agentId) mood(story.agentId, BALANCE.mood.exhausted, EXHAUSTED_REASON);
        break;
      case "holiday_party":
        for (const agent of roster) mood(agent.id, { delta: 4, rounds: 2 }, "Holiday party");
        break;
      case "rival_trash_talk": {
        const average = (towerId: string | null): number | null => {
          const own = scored.filter((i) => i.towerId === towerId);
          return own.length > 0 ? own.reduce((s, i) => s + (i.score?.overall ?? 0), 0) / own.length : null;
        };
        const a = average(story.towerId);
        const b = average(story.rivalTowerId);
        if (a !== null && b !== null) {
          if (a >= b)
            for (const agent of inTower(story.towerId))
              mood(agent.id, { delta: 2, rounds: 2 }, "Bragging rights");
          if (b >= a)
            for (const agent of inTower(story.rivalTowerId))
              mood(agent.id, { delta: 2, rounds: 2 }, "Bragging rights");
        }
        break;
      }
      default:
        break;
    }
  }

  // ── Clashing traits on one team: now and then, a spat ─────────────────
  const clashRng = rng;
  for (const towerId of round.towers) {
    const offsite = state.game.effects.some(
      (e) => e.kind === "offsite" && e.towerId === towerId && e.untilRound >= round.number,
    );
    const team = roster.filter((a) => a.towerId === towerId);
    const clashes = traitClashes(team.map((a) => ({ id: a.id, traits: a.profile.traits })));
    // Every draw is made whether or not the team is away, so an offsite never shifts the stream
    // for the towers after it.
    const happens = clashRng.chance(BALANCE.mood.clashChance);
    const pair = clashes.length > 0 ? clashRng.pick(clashes) : undefined;
    if (!pair || !happens) continue;
    const line = clashLine(clashRng, {
      a: nameOf(pair.a),
      b: nameOf(pair.b),
      traitA: pair.traitA,
      traitB: pair.traitB,
    });
    if (offsite) continue;
    mood(pair.a, BALANCE.mood.traitClash, "A spat with a colleague", line);
    mood(pair.b, BALANCE.mood.traitClash, "A spat with a colleague");
  }

  // ── Level-ups from the XP earned this round. A title changes only by promotion. ──
  const xpGain = new Map<string, number>();
  for (const x of plan.xp) xpGain.set(x.agentId, (xpGain.get(x.agentId) ?? 0) + x.amount);
  for (const [agentId, gain] of xpGain) {
    const agent = state.agents[agentId];
    if (!agent) continue;
    const level = levelAfterGain(agent, gain);
    if (level > agent.level) {
      plan.levelUps.push({ agentId, towerId: agent.towerId, level, title: agent.profile.title });
    }
  }

  return plan;
}
