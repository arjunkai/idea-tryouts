import type { PayloadOf } from "../events";
import { percentileIn } from "../evidence/stats";
import { letterToPoints, pointsToLetter } from "../grades";
import { rngFromString } from "../rng";
import type { AgentState, IdeaState, RoundState, TowerState, WorldState } from "../state";
import { BALANCE } from "./balance";
import { calendarFor, calendarLabel, seasonLabel, seasonRounds } from "./calendar";
import { titleRank } from "./levels";
import { type NotebookAb, notebookAb } from "./notebook";

/**
 * Seasons: the league table, season awards, the notebook-off comparison, and
 * the reports that come out at season end.
 *
 * Every number, grade and superlative here comes from code over recorded
 * stats. Review grades are bands against what is expected at the agent's
 * level, never a ranking: a whole tower can get A's. 360 quotes are real
 * excerpts, never generated.
 */

type ReportPayload = PayloadOf<"report.issued">;
type SeasonEnded = PayloadOf<"season.ended">;
export type SectionLetter = "A" | "B" | "C" | "D" | "F";

/** Rounds of a season that finished, in order. */
export function roundsOfSeason(state: WorldState, season: number): RoundState[] {
  const { first, last } = seasonRounds(season);
  return state.roundOrder
    .map((id) => state.rounds[id] as RoundState)
    .filter((r) => r.number >= first && r.number <= last && r.status === "finished");
}

function ideasOf(state: WorldState, rounds: readonly RoundState[]): IdeaState[] {
  return rounds.flatMap((r) => r.ideaIds.map((id) => state.ideas[id] as IdeaState));
}

function meanOf(xs: readonly number[]): number | null {
  return xs.length > 0 ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

/** A band letter for a value against what was expected: no curve, no ranking. */
export function bandFor(value: number, expected: number): SectionLetter {
  const ratio = expected <= 0 ? (value > 0 ? 2 : 1) : value / expected;
  for (const band of BALANCE.review.bands) if (ratio >= band.atLeast) return band.letter;
  return "F";
}

function letterValue(letter: SectionLetter): number {
  return { A: 4, B: 3, C: 2, D: 1, F: 0 }[letter];
}

export function overallOf(letters: readonly SectionLetter[]): SectionLetter {
  if (letters.length === 0) return "C";
  const mean = letters.reduce((s, l) => s + letterValue(l), 0) / letters.length;
  return mean >= 3.5 ? "A" : mean >= 2.5 ? "B" : mean >= 1.5 ? "C" : mean >= 0.5 ? "D" : "F";
}

export interface Standing {
  towerId: string;
  position: number;
  points: number;
  meanScore: number | null;
  ideas: number;
  headlineAwards: number;
  built: number;
  userPicks: number;
  sharePrice: number;
}

/**
 * Who a season is between: the AIs that played in it, without practice as soon as there is another. Its ideas "never count"
 * and it won a season of ten rounds, five of them for practice, on awards alone (2026-12-26).
 */
function playedIn(state: WorldState, rounds: readonly RoundState[]): string[] {
  const all = [...new Set(rounds.flatMap((r) => r.towers))];
  const real = all.filter((id) => state.towers[id]?.policy !== "mock");
  return real.length > 0 ? real : all;
}

/**
 * The league table for a season: grades, awards, ideas built and the user's
 * picks. Towers that didn't play are left out.
 */
export function leagueTable(state: WorldState, season: number): Standing[] {
  const rounds = roundsOfSeason(state, season);
  const ideas = ideasOf(state, rounds).filter((i) => i.mergedInto === null);
  const towers = playedIn(state, rounds);
  const roundIds = new Set(rounds.map((r) => r.id));
  const rows = towers.map((towerId) => {
    const own = ideas.filter((i) => i.towerId === towerId);
    const scores = own.map((i) => i.score?.overall).filter((s): s is number => s !== undefined);
    const meanScore = meanOf(scores);
    const headlineAwards = Object.values(state.agents)
      .flatMap((a) => a.awards.map((award) => ({ award, towerId: a.towerId })))
      .filter((x) => x.award.kind === "headline" && x.award.roundId !== null && roundIds.has(x.award.roundId))
      .filter((x) => x.towerId === towerId).length;
    const built = own.filter((i) => i.status === "build" || i.buildingId !== null).length;
    const userPicks = own.filter(
      (i) => i.vote === "up" || i.status === "shortlist" || i.decision !== null,
    ).length;
    const points =
      (meanScore ?? 0) * BALANCE.league.perGradePoint +
      headlineAwards * BALANCE.league.perHeadlineAward +
      built * BALANCE.league.perBuilt +
      userPicks * BALANCE.league.perUserPick;
    return {
      towerId,
      position: 0,
      points: Math.round(points * 10) / 10,
      meanScore,
      ideas: own.length,
      headlineAwards,
      built,
      userPicks,
      sharePrice: 0,
    };
  });
  rows.sort((a, b) => b.points - a.points || a.towerId.localeCompare(b.towerId));
  rows.forEach((row, i) => {
    row.position = i + 1;
    row.sharePrice = nextSharePrice(
      { sharePrice: pricesBefore(state, row.towerId, season) },
      row.points,
      previousPoints(state, row.towerId, season),
    );
  });
  return rows;
}

/** A tower's rows in the seasons before this one, oldest first: a season worked out again is never set against itself. */
const rowsBefore = (state: WorldState, towerId: string, season: number): Standing[] =>
  state.game.seasons
    .filter((s) => s.season < season)
    .flatMap((s) => s.standings.filter((row) => row.towerId === towerId));
const previousPoints = (state: WorldState, towerId: string, season: number): number | null =>
  rowsBefore(state, towerId, season).at(-1)?.points ?? null;
const pricesBefore = (state: WorldState, towerId: string, season: number): number[] => [
  BALANCE.sharePrice.start,
  ...rowsBefore(state, towerId, season).map((row) => row.sharePrice),
];

/** A tower's share price after a season: it moves with the change in its league points, capped. */
export function nextSharePrice(
  tower: Pick<TowerState, "sharePrice"> | undefined,
  points: number,
  previous: number | null,
): number {
  const last = tower?.sharePrice[tower.sharePrice.length - 1] ?? BALANCE.sharePrice.start;
  if (previous === null) return last;
  const move = Math.max(
    -BALANCE.sharePrice.maxMove,
    Math.min(BALANCE.sharePrice.maxMove, ((points - previous) * BALANCE.sharePrice.percentPerPoint) / 100),
  );
  return Math.max(BALANCE.sharePrice.floor, Math.round(last * (1 + move) * 100) / 100);
}

/** An idea's panel mean, for the notebook comparison: the real panel, or the balance run's stand-in. */
function panelMeanOf(idea: IdeaState): number | null {
  const panel = [idea.evidence.fullPanel, idea.evidence.quickPanel].find(
    (p) => p?.status === "run" && p.mean !== null,
  );
  if (panel && panel.mean !== null) return panel.mean;
  return idea.simulated ? idea.simulated.panelMean : null;
}

/** The notebook-off control: panel scores of ideas drafted with and without a notebook this season. */
export function seasonNotebookAb(state: WorldState, season: number): NotebookAb {
  const ideas = ideasOf(state, roundsOfSeason(state, season)).filter((i) => i.mergedInto === null);
  const withNotebook: number[] = [];
  const without: number[] = [];
  for (const idea of ideas) {
    const value = panelMeanOf(idea);
    if (value === null) continue;
    (idea.notebookOff ? without : withNotebook).push(value);
  }
  return notebookAb(
    withNotebook,
    without,
    rngFromString(`${state.world?.seed ?? ""}|season-${season}|notebook-ab`),
  );
}

export interface SeasonAward {
  award: string;
  agentId: string | null;
  towerId: string;
  note: string;
}

/** How far a grader's grades sat from the held-out judges' (or, without them, the jury's) on the ideas it graded. */
export function graderGap(
  state: WorldState,
  graderId: string,
  ideas: readonly IdeaState[],
): { gap: number; n: number } | null {
  const gaps: number[] = [];
  const given = (g: IdeaState["grades"][number]): number =>
    (letterToPoints(g.grades.originality.letter) +
      letterToPoints(g.grades.usefulness.letter) +
      letterToPoints(g.grades.doability.letter) +
      letterToPoints(g.grades.wow.letter)) /
    4;
  for (const idea of ideas) {
    const own = idea.grades.find((g) => g.graderId === graderId);
    if (!own) continue;
    const jury = idea.grades.filter((g) => g.graderKind === "jury");
    const reference = idea.heldout.overall ?? (jury.length > 0 ? (meanOf(jury.map(given)) as number) : null);
    if (reference !== null) gaps.push(Math.abs(given(own) - reference));
  }
  if (gaps.length === 0) return null;
  void state;
  return { gap: meanOf(gaps) as number, n: gaps.length };
}

/** Season awards, each a pure function over the season's recorded data. Ties are broken by seed. */
export function seasonAwards(
  state: WorldState,
  season: number,
  standings: readonly Standing[],
): SeasonAward[] {
  const rng = rngFromString(`${state.world?.seed ?? ""}|season-${season}|awards`);
  const rounds = roundsOfSeason(state, season);
  const ideas = ideasOf(state, rounds).filter((i) => i.mergedInto === null);
  const { first } = seasonRounds(season);
  const worked = new Set(rounds.flatMap((r) => r.roster.map((e) => e.agentId)));
  const between = new Set(playedIn(state, rounds));
  const agents = Object.values(state.agents).filter(
    (a) => a.active && worked.has(a.id) && between.has(a.towerId),
  );
  const awards: SeasonAward[] = [];
  const best = <T>(items: readonly T[], value: (item: T) => number | null): T | undefined => {
    const scored = items
      .map((item) => ({ item, v: value(item) }))
      .filter((x): x is { item: T; v: number } => x.v !== null);
    if (scored.length === 0) return undefined;
    const top = Math.max(...scored.map((x) => x.v));
    return rng.pick(scored.filter((x) => x.v >= top - 1e-9)).item;
  };

  const winner = standings[0];
  if (winner) awards.push(towerOfTheSeason(winner));
  const employee = best(agents, (a) => (a.seasonXp > 0 ? a.seasonXp : null));
  if (employee)
    awards.push({
      award: "Employee of the Season",
      agentId: employee.id,
      towerId: employee.towerId,
      note: `${Math.round(employee.seasonXp)} points this season.`,
    });
  const rookie = best(
    agents.filter((a) => a.hiredRound >= first - 1 && a.hiredRound > 0),
    (a) => (a.seasonXp > 0 ? a.seasonXp : null),
  );
  if (rookie)
    awards.push({
      award: "Rookie of the Season",
      agentId: rookie.id,
      towerId: rookie.towerId,
      note: `${Math.round(rookie.seasonXp)} points since joining this season.`,
    });
  // Most Improved: average grade in the second half of the season against the first.
  const half = first + Math.floor(BALANCE.season.length / 2);
  const rise = (agent: AgentState): number | null => {
    const own = ideas.filter((i) => i.agentId === agent.id && i.score !== null);
    const early = own
      .filter((i) => (state.rounds[i.roundId]?.number ?? 0) < half)
      .map((i) => i.score?.overall ?? 0);
    const late = own
      .filter((i) => (state.rounds[i.roundId]?.number ?? 0) >= half)
      .map((i) => i.score?.overall ?? 0);
    if (early.length < 2 || late.length < 2) return null;
    const gain = (meanOf(late) as number) - (meanOf(early) as number);
    return gain > 0 ? gain : null;
  };
  const improved = best(agents, rise);
  if (improved)
    awards.push({
      award: "Most Improved",
      agentId: improved.id,
      towerId: improved.towerId,
      note: `Up ${(rise(improved) ?? 0).toFixed(1)} points from the first half of the season to the second.`,
    });
  const fairest = best(agents, (a) => {
    const gap = graderGap(state, a.id, ideas);
    return gap && gap.n >= 5 ? -gap.gap : null;
  });
  if (fairest)
    awards.push({
      award: "Fairest Grader",
      agentId: fairest.id,
      towerId: fairest.towerId,
      note: `Within ${(graderGap(state, fairest.id, ideas)?.gap ?? 0).toFixed(1)} points of the independent judges, on average.`,
    });
  const builder = best(agents, (a) => builtBy(ideas, a) || null);
  if (builder) awards.push(mostBuilt(builder, builtBy(ideas, builder)));
  return awards;
}

const TOWER_AWARD = "Tower of the Season";
const BUILT_AWARD = "Most Built";
const towerOfTheSeason = (winner: Standing): SeasonAward => ({
  award: TOWER_AWARD,
  agentId: null,
  towerId: winner.towerId,
  note: `Top of the league table with ${winner.points} points.`,
});
const mostBuilt = (who: AgentState, n: number): SeasonAward => ({
  award: BUILT_AWARD,
  agentId: who.id,
  towerId: who.towerId,
  note: `${n} ${n === 1 ? "idea" : "ideas"} you put in the town.`,
});
/** How many of somebody's ideas the owner put in the town. */
const builtBy = (ideas: readonly IdeaState[], a: AgentState): number =>
  ideas.filter((i) => i.agentId === a.id && (i.status === "build" || i.buildingId !== null)).length;

/** What the owner's answers decide of a season: the table, and the two prizes that go by it. */
export type SeasonAgain = Pick<SeasonEnded, "standings" | "awards">;

/**
 * A season that is over, worked out from the owner's answers as they are now; null where that changes nothing. Its rounds
 * are often rated after its end, and every Yes was left out of the prize (13). The prizes for points, grades and grading
 * stay as they were: what they went by is as it was, or was set back to nothing at the end.
 */
export function seasonAgain(state: WorldState, record: SeasonEnded): SeasonAgain | null {
  const { season } = record;
  const standings = leagueTable(state, season);
  const winner = standings[0];
  const ideas = ideasOf(state, roundsOfSeason(state, season)).filter((i) => i.mergedInto === null);
  const wrote = new Set(ideas.map((i) => i.agentId));
  const people = Object.values(state.agents).filter((a) => a.active && wrote.has(a.id));
  const most = Math.max(0, ...people.map((a) => builtBy(ideas, a)));
  const tied = most > 0 ? people.filter((a) => builtBy(ideas, a) === most) : [];
  // Whoever had it keeps it where they still stand first.
  const had = record.awards.find((a) => a.award === BUILT_AWARD)?.agentId;
  const builder = tied.find((a) => a.id === had) ?? tied[0];
  const awards = [
    ...(winner ? [towerOfTheSeason(winner)] : []),
    ...record.awards.filter((a) => a.award !== TOWER_AWARD && a.award !== BUILT_AWARD),
    ...(builder ? [mostBuilt(builder, most)] : []),
  ];
  return asText(standings, awards) === asText(record.standings, record.awards) ? null : { standings, awards };
}
const asText = (standings: readonly Standing[], awards: readonly SeasonAward[]): string =>
  JSON.stringify([
    standings.map((s) => [
      s.towerId,
      s.position,
      s.points,
      s.meanScore,
      s.ideas,
      s.headlineAwards,
      s.built,
      s.userPicks,
      s.sharePrice,
    ]),
    awards.map((a) => [a.award, a.agentId, a.towerId, a.note]),
  ]);

/**
 * The season's reports as they read after it was worked out again. An AI's report keeps what it said of its people, their
 * mood and what they used on the day the season ended: only what goes by the table is written anew.
 */
export function reportsAgain(state: WorldState, record: SeasonEnded, again: SeasonAgain): ReportPayload[] {
  const { season } = record;
  const { standings } = again;
  const papers = standings.flatMap((standing): ReportPayload[] => {
    if (!state.towers[standing.towerId]) return [];
    const now = towerReport(state, season, standing, standings.length);
    const was = state.reports.find((r) => r.reportId === now.reportId);
    if (!was) return [];
    const ofNow = new Map(now.facts.map((f) => [f.label, f.value]));
    const sections = was.sections.map((s) =>
      s.section === "Evidence" ? (now.sections.find((n) => n.section === s.section) ?? s) : s,
    );
    return [
      {
        ...now,
        sections,
        facts: was.facts.map((f) =>
          f.label.startsWith("League ") ? { ...f, value: ofNow.get(f.label) ?? f.value } : f,
        ),
        overall: overallOf(sections.map((s) => s.letter)),
      },
    ];
  });
  return [...papers, seasonReview(state, { ...record, ...again })];
}

/** Everything `season.ended` records. */
export function seasonEndPayload(state: WorldState, season: number): SeasonEnded {
  const standings = leagueTable(state, season);
  const ab = seasonNotebookAb(state, season);
  const { first, last } = seasonRounds(season);
  return {
    season,
    firstRound: first,
    lastRound: last,
    standings,
    awards: seasonAwards(state, season, standings),
    notebookAb: {
      nWith: ab.nWith,
      nWithout: ab.nWithout,
      difference: ab.difference,
      low: ab.low,
      high: ab.high,
      verdict: ab.verdict,
    },
  };
}

function evidenceLine(ideas: readonly IdeaState[]): string {
  const screens = ideas
    .map((i) =>
      i.evidence.checklist?.status === "run"
        ? i.evidence.checklist.screening
        : (i.simulated?.screening ?? null),
    )
    .filter((s): s is number => s !== null);
  if (screens.length === 0) return "No evidence cards yet";
  const passes = ideas.map((i) => i.evidence.checklist).filter((c) => c?.status === "run").length;
  return passes > 0
    ? `${passes} of ${ideas.length} ideas have an evidence card`
    : `${screens.length} ${screens.length === 1 ? "idea" : "ideas"} checked`;
}

/** What a tower's head says about the season, from a template in their own voice. Facts only. */
export function headStatement(input: {
  headName: string | null;
  voice: string;
  position: number;
  towers: number;
  beat: ReportPayload["beat"];
  meanLetter: string | null;
}): string {
  const who = input.headName ?? "The office";
  const place =
    input.position === 1
      ? "We finished top"
      : input.position === input.towers
        ? "We finished last"
        : `We finished ${input.position} of ${input.towers}`;
  const grade = input.meanLetter ? `, with a ${input.meanLetter} average` : "";
  const against =
    input.beat === "beat"
      ? "We have more league points than last season."
      : input.beat === "missed"
        ? "We have fewer league points than last season, and we know why."
        : input.beat === "level"
          ? "Our league points are about where they were last season."
          : "It was our first full season.";
  return `${who}: “${place}${grade}. ${against}”`;
}

/** The tower report at season end: "quarterly earnings". */
export function towerReport(
  state: WorldState,
  season: number,
  standing: Standing,
  towers: number,
): ReportPayload {
  const tower = state.towers[standing.towerId] as TowerState;
  const rounds = roundsOfSeason(state, season).filter((r) => r.towers.includes(tower.id));
  const ideas = ideasOf(state, rounds).filter((i) => i.towerId === tower.id && i.mergedInto === null);
  const wins = rounds.filter((r) => {
    const winner = r.summary?.winnerIdeaId ? state.ideas[r.summary.winnerIdeaId] : undefined;
    return winner?.towerId === tower.id;
  }).length;
  const staff = tower.agentIds.map((id) => state.agents[id]).filter((a): a is AgentState => a !== undefined);
  const morale = meanOf(staff.map((a) => a.mood)) ?? 0;
  const tokens = rounds.reduce((s, r) => s + (r.usage[tower.id]?.tokens ?? 0), 0);
  const previous = previousPoints(state, tower.id, season);
  const beat: ReportPayload["beat"] =
    previous === null
      ? "first"
      : standing.points > previous + 0.5
        ? "beat"
        : standing.points < previous - 0.5
          ? "missed"
          : "level";
  const expectedScore = 2.4;
  const sections: ReportPayload["sections"] = [
    {
      section: "Results",
      letter: bandFor(standing.meanScore ?? 0, expectedScore),
      inputs:
        standing.meanScore === null
          ? "No graded ideas"
          : `Average ${pointsToLetter(standing.meanScore)} in the office vote; won ${wins} of ${rounds.length} rounds`,
    },
    {
      section: "Evidence",
      letter: bandFor(standing.userPicks + standing.built + 1, 2),
      inputs: `${evidenceLine(ideas)}; you saved or rated up ${standing.userPicks} and put ${standing.built} in the town`,
    },
    {
      section: "People",
      letter: bandFor(staff.length, Math.max(1, BALANCE.towers.desksPerFloor)),
      inputs: `${staff.length} on staff across ${tower.floors} ${tower.floors === 1 ? "floor" : "floors"}`,
    },
    {
      section: "Morale",
      letter: bandFor(morale + 10, 10),
      inputs: `Average mood ${morale >= 0 ? "+" : ""}${morale.toFixed(1)}`,
    },
    {
      section: "Efficiency",
      letter: bandFor(tokens > 0 ? ((standing.meanScore ?? 0) * ideas.length) / (tokens / 1000) : 0, 0.25),
      inputs:
        tokens > 0
          ? `${(((standing.meanScore ?? 0) * ideas.length) / (tokens / 1000)).toFixed(2)} grade points per 1,000 tokens`
          : "No usage recorded",
    },
  ];
  const head = staff.find((a) => a.profile.role === "head");
  const employee = staff.slice().sort((a, b) => b.seasonXp - a.seasonXp)[0];
  const meanLetter = standing.meanScore === null ? null : pointsToLetter(standing.meanScore);
  return {
    reportId: `report-tower-${tower.id}-s${season}`,
    kind: "tower",
    season,
    round: seasonRounds(season).last,
    title: `${tower.name}, ${seasonLabel(season)}`,
    line: `${tower.name} finished ${standing.position} of ${towers} with ${standing.points} league points.`,
    sections,
    facts: [
      { label: "League position", value: `${standing.position} of ${towers}` },
      { label: "League points", value: String(standing.points) },
      { label: "Ideas", value: String(ideas.length) },
      ...(employee && employee.seasonXp > 0
        ? [{ label: "Employee of the Season", value: employee.profile.name }]
        : []),
    ],
    quotes: [],
    verdict: null,
    overall: overallOf(sections.map((s) => s.letter)),
    statement: headStatement({
      headName: head?.profile.name ?? null,
      voice: head?.profile.voice ?? "",
      position: standing.position,
      towers,
      beat,
      meanLetter,
    }),
    narrativeBy: "template",
    sharePrice: [...pricesBefore(state, tower.id, season), standing.sharePrice],
    beat,
  };
}

const VERDICTS = ["Exceeds", "Meets", "Needs Improvement", "PIP"] as const;
export type Verdict = (typeof VERDICTS)[number];

export function verdictFor(overall: SectionLetter): Verdict {
  return overall === "A"
    ? "Exceeds"
    : overall === "B" || overall === "C"
      ? "Meets"
      : overall === "D"
        ? "Needs Improvement"
        : "PIP";
}

/** An agent's performance review: six sections against what is expected at their level. */
export function agentReview(state: WorldState, season: number, agent: AgentState): ReportPayload | null {
  const rounds = roundsOfSeason(state, season).filter((r) => r.roster.some((e) => e.agentId === agent.id));
  if (rounds.length === 0) return null;
  const all = ideasOf(state, roundsOfSeason(state, season));
  const own = all.filter((i) => i.agentId === agent.id && i.mergedInto === null);
  const scores = own.map((i) => i.score?.overall).filter((s): s is number => s !== undefined);
  const meanScore = meanOf(scores);
  const rank = titleRank(agent.profile.title);
  const expectedQuality = BALANCE.review.expectedQualityByRank[rank] ?? 2.3;
  const critiques = all.reduce((s, i) => s + i.critiques.filter((c) => c.criticId === agent.id).length, 0);
  // Output against the town median: ideas and critiques per round worked.
  const perRound = (a: AgentState): number | null => {
    const worked = roundsOfSeason(state, season).filter((r) =>
      r.roster.some((e) => e.agentId === a.id),
    ).length;
    if (worked === 0) return null;
    const ideas = all.filter((i) => i.agentId === a.id).length;
    const crits = all.reduce((s, i) => s + i.critiques.filter((c) => c.criticId === a.id).length, 0);
    return (ideas + crits) / worked;
  };
  const outputs = Object.values(state.agents)
    .map(perRound)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const median = outputs.length > 0 ? (outputs[Math.floor(outputs.length / 2)] as number) : 1;
  const output = perRound(agent) ?? 0;
  const gap = graderGap(state, agent.id, all);
  const screens = own
    .map((i) =>
      i.evidence.checklist?.status === "run"
        ? i.evidence.checklist.screening
        : (i.simulated?.screening ?? null),
    )
    .filter((s): s is number => s !== null);
  const helpful = agent.notebook.filter((l) => l.helpful > l.harmful).length;
  const cited = all
    .filter(
      (i) => i.revision && !i.revision.reverted && i.revision.changes.some((c) => c.answers.trim() !== ""),
    )
    .reduce((s, i) => s + i.critiques.filter((c) => c.criticId === agent.id).length, 0);
  const sections: ReportPayload["sections"] = [
    {
      section: "Output",
      letter: bandFor(output, median),
      inputs: `${own.length} ideas and ${critiques} critiques in ${rounds.length} rounds; the town median is ${median.toFixed(1)} a round`,
    },
    {
      section: "Quality",
      letter: meanScore === null ? "C" : bandFor(meanScore, expectedQuality),
      inputs:
        meanScore === null
          ? "No graded ideas this season"
          : `Average ${pointsToLetter(meanScore)} received; ${pointsToLetter(expectedQuality)} is expected of ${agent.profile.title === "Intern" || agent.profile.title === "Associate" ? "an" : "a"} ${agent.profile.title}${screens.length > 0 ? `; ${screens.length} ${screens.length === 1 ? "idea" : "ideas"} with evidence checks` : ""}`,
    },
    {
      section: "Judgement",
      letter:
        gap === null
          ? "C"
          : bandFor(BALANCE.review.graderMaxGap - gap.gap, BALANCE.review.graderMaxGap - 0.6),
      inputs:
        gap === null
          ? "No grades to compare with the independent judges"
          : `${gap.gap.toFixed(1)} points from the independent judges on ${gap.n} ideas; never compared with peers`,
    },
    {
      section: "Growth",
      letter: bandFor(agent.seasonXp, BALANCE.review.expectedXpPerRound * rounds.length),
      inputs: `${Math.round(agent.seasonXp)} points in ${rounds.length} rounds; ${helpful} notebook lessons that proved helpful`,
    },
    {
      section: "Morale",
      letter: bandFor(agent.mood + 10, 10),
      inputs: `Mood ${agent.mood >= 0 ? "+" : ""}${agent.mood}`,
    },
    {
      section: "Teamwork",
      letter: bandFor(cited + 1, Math.max(1, rounds.length * 0.5)),
      inputs: `${cited} critiques that authors acted on in their revisions`,
    },
  ];
  const overall = overallOf(sections.map((s) => s.letter));
  // 360 feedback: real excerpts from critiques and grade reasons others gave this agent's ideas.
  const rng = rngFromString(`${state.world?.seed ?? ""}|season-${season}|quotes|${agent.id}`);
  const excerpts = own.flatMap((i) => [
    ...i.critiques.map((c) => ({
      by: state.agents[c.criticId]?.profile.name ?? "A colleague",
      text: c.objection,
    })),
    ...i.grades
      .filter((g) => g.graderKind === "peer")
      .map((g) => ({
        by: state.agents[g.graderId]?.profile.name ?? "A colleague",
        text: g.grades.usefulness.reason,
      })),
  ]);
  // The same sentence from two colleagues is shown once.
  const said = new Set<string>();
  const quotes = rng
    .shuffle(excerpts)
    .filter((q) => {
      if (said.has(q.text)) return false;
      said.add(q.text);
      return true;
    })
    .slice(0, 3);
  const ranked = own
    .filter((i) => i.score !== null)
    .sort((a, b) => (b.score?.overall ?? 0) - (a.score?.overall ?? 0));
  const bestIdea = ranked[0];
  const worstIdea = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const givenMeans = Object.values(state.graders)
    .filter((g) => g.kind === "peer" && g.rounds > 0)
    .map((g) => g.lastMeanGiven);
  const grader = state.graders[agent.id];
  const superlative =
    grader && givenMeans.length >= 3
      ? percentileIn(grader.lastMeanGiven, givenMeans) >= 85
        ? "Most Generous Grader"
        : percentileIn(grader.lastMeanGiven, givenMeans) <= 15
          ? "Toughest Grader"
          : null
      : null;
  return {
    reportId: `report-review-${agent.id}-s${season}`,
    kind: "agent_review",
    season,
    round: seasonRounds(season).last,
    title: `${agent.profile.name}, ${seasonLabel(season)} review`,
    line: `${agent.profile.name}: ${verdictFor(overall)}.`,
    sections,
    facts: [
      { label: "Title and level", value: `${agent.profile.title}, level ${agent.level}` },
      ...(bestIdea ? [{ label: "Best idea", value: bestIdea.current.title }] : []),
      ...(worstIdea ? [{ label: "Worst idea", value: worstIdea.current.title }] : []),
      ...(superlative ? [{ label: "Superlative", value: superlative }] : []),
    ],
    quotes,
    verdict: verdictFor(overall),
    overall,
    statement: null,
    narrativeBy: "template",
    sharePrice: [],
    beat: null,
  };
}

/** The season review: standings, awards, the top idea by each kind of grade, and what happened. */
export function seasonReview(state: WorldState, payload: SeasonEnded): ReportPayload {
  const rounds = roundsOfSeason(state, payload.season);
  const ideas = ideasOf(state, rounds).filter((i) => i.mergedInto === null);
  const byVote = ideas
    .filter((i) => i.score !== null)
    .sort((a, b) => (b.score?.overall ?? 0) - (a.score?.overall ?? 0))[0];
  // The top idea by evidence: never a practice idea, never by the office vote.
  const byEvidence = ideas
    .filter(
      (i) => !i.mock && i.evidence.checklist?.status === "run" && i.evidence.checklist.screening !== null,
    )
    .sort((a, b) => (b.evidence.checklist?.screening ?? 0) - (a.evidence.checklist?.screening ?? 0))[0];
  const first = payload.standings[0];
  const lastRow = payload.standings[payload.standings.length - 1];
  const nameOf = (towerId: string): string => state.towers[towerId]?.name ?? towerId;
  const story = state.game.story.log.filter(
    (s) => s.round >= payload.firstRound && s.round <= payload.lastRound,
  );
  const picks = ideas.filter(
    (i) => i.decision !== null || i.status === "shortlist" || i.status === "build",
  ).length;
  const built = ideas.filter((i) => i.buildingId !== null).length;
  const ab = payload.notebookAb;
  const abLine =
    ab.verdict === "too_few"
      ? `Too few to tell (${ab.nWith} ideas with a notebook, ${ab.nWithout} without)`
      : `${(ab.difference ?? 0) >= 0 ? "+" : ""}${(ab.difference ?? 0).toFixed(2)} panel points with a notebook (${(ab.low ?? 0).toFixed(2)} to ${(ab.high ?? 0).toFixed(2)})`;
  return {
    reportId: `report-season-s${payload.season}`,
    kind: "season",
    season: payload.season,
    round: payload.lastRound,
    title: `${seasonLabel(payload.season)} as a whole`,
    line: first
      ? `${nameOf(first.towerId)} took ${seasonLabel(payload.season)} with ${first.points} league points.`
      : `${seasonLabel(payload.season)} ended with no tower on the table.`,
    sections: [],
    facts: [
      ...payload.standings.map((s) => ({
        label: `${s.position}. ${nameOf(s.towerId)}`,
        value: `${s.points} points, share price ${s.sharePrice.toFixed(0)}`,
      })),
      ...payload.awards.map((a) => ({
        label: a.award,
        value: a.agentId ? (state.agents[a.agentId]?.profile.name ?? a.agentId) : nameOf(a.towerId),
      })),
      ...(byVote
        ? [
            {
              label: "Top idea by office vote",
              value: byVote.current.title,
            },
          ]
        : []),
      {
        label: "Top idea by evidence",
        value: byEvidence ? byEvidence.current.title : "No real idea has an evidence card yet",
      },
      ...(payload.standings.length > 1 && lastRow && first
        ? [{ label: "Gap from first to last", value: `${(first.points - lastRow.points).toFixed(1)} points` }]
        : []),
      { label: "Your decisions", value: `${picks} saved, ${built} put in the town` },
      { label: "Notebooks on against off", value: abLine },
      ...story
        .slice(-6)
        .map((s) => ({ label: `Week ${((s.round - 1) % BALANCE.season.length) + 1}`, value: s.name })),
    ],
    quotes: [],
    verdict: null,
    overall: null,
    statement: null,
    narrativeBy: "template",
    sharePrice: [],
    beat: null,
  };
}

/** The weekly summary: one line and a few numbers, for the inbox. */
export function weeklyReport(state: WorldState, round: RoundState): ReportPayload {
  const s = round.summary;
  const winner = s?.winnerAgentId ? state.agents[s.winnerAgentId]?.profile.name : null;
  const levelUp = state.town.levelUps.find((l) => l.ts >= round.startedAt);
  const line = s?.winnerTitle
    ? `“${s.winnerTitle}” by ${winner ?? "someone"} came first.`
    : "No idea made it to a grade.";
  const season = Math.floor((round.number - 1) / BALANCE.season.length) + 1;
  return {
    reportId: `report-week-${round.number}`,
    kind: "weekly",
    season,
    round: round.number,
    title: calendarLabel(calendarFor(round.number)),
    line,
    sections: [],
    facts: [
      { label: "Brief", value: round.brief },
      { label: "Ideas", value: String(s?.ideas ?? 0) },
      { label: "Headline awards", value: String(s?.awards.filter((a) => a.kind === "headline").length ?? 0) },
      { label: "Level-ups", value: String(s?.levelUps.length ?? 0) },
      ...(s?.story ? [{ label: "Event", value: s.story }] : []),
      ...(levelUp ? [{ label: "Town", value: `Reached level ${levelUp.level}` }] : []),
    ],
    quotes: [],
    verdict: null,
    overall: null,
    statement: null,
    narrativeBy: "template",
    sharePrice: [],
    beat: null,
  };
}
