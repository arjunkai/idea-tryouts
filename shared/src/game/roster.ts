import { gradesHidden } from "../evidence/marking";
import { pairedR } from "../evidence/stats";
import { towerSign } from "../feed";
import { DIMENSIONS, type Letter, letterToPoints, pointsToLetter } from "../grades";
import type { AgentState, IdeaGrade, IdeaState, WorldState } from "../state";
import { neverConnected, STOPPED_STATUSES } from "./hud";

/**
 * Everyone on staff in one list, for the Agents page (research 41, decision 172): what each is
 * doing, the office's grades of their ideas, and how they grade beside the others who graded the
 * same ideas. Pure, from state alone.
 *
 * There is no rank and no overall score here. A place in a list of twelve people with six grades
 * each is mostly noise, and reads as fact (Goldstein and Spiegelhalter 1996; Marshall and
 * Spiegelhalter 1998). So every figure carries how many grades it rests on, a figure on too few
 * is not given at all, and a grader is called harsher or kinder only when the whole interval of
 * the difference lies on one side of nought.
 */

/** Below this many graded ideas a typical grade is not worked out. */
export const ROSTER_MIN = 3;

/**
 * Below this many compared grades a grader is not set beside the others. Five, because five
 * grades all on one side of the others is the fewest a sign test passes at the interval's level;
 * three of three is one in four by chance.
 */
export const ROSTER_GAP_MIN = 5;

/**
 * A grade moves in steps of about 0.3, so a difference is never known more finely than half a
 * step: the spread used for the interval is not let fall below this, or five grades that happen
 * to differ by the same amount would get an interval of no width.
 */
const GAP_SD_FLOOR = 0.15;

/** Student's t for a two-sided 90% interval, by degrees of freedom 1 to 30. */
const T90 = [
  6.314, 2.92, 2.353, 2.132, 2.015, 1.943, 1.895, 1.86, 1.833, 1.812, 1.796, 1.782, 1.771, 1.761, 1.753,
  1.746, 1.74, 1.734, 1.729, 1.725, 1.721, 1.717, 1.714, 1.711, 1.708, 1.706, 1.703, 1.701, 1.699, 1.697,
];
/**
 * How many standard errors wide half the 90% interval is, on so few grades: Student's t and not
 * the normal curve's 1.645, which on five grades draws the bar a quarter too narrow.
 */
export function t90(df: number): number {
  if (df < 1) return Number.POSITIVE_INFINITY;
  return T90[Math.floor(df) - 1] ?? 1.645 + 1.55 / df;
}

/**
 * Where someone stands now. "off" is a person whose tower was never connected: they have never
 * been able to work, which is set-up still to do and not something that went wrong (decision 170).
 */
export type RosterStatus = "working" | "waiting" | "idle" | "blocked" | "off";
export const ROSTER_STATUSES: readonly RosterStatus[] = ["blocked", "waiting", "working", "idle", "off"];

export interface RosterGrade {
  ideaId: string;
  title: string;
  round: number;
  letter: Letter;
  points: number;
}

/** One grade an agent gave: the idea, what it gave, and what the idea's other graders gave. */
export interface RosterGiven {
  ideaId: string;
  title: string;
  authorId: string;
  round: number;
  letter: Letter;
  /** The other graders' mean as a letter, and how many they were. Null when it graded alone. */
  others: Letter | null;
  otherCount: number;
  /** This grade less the others' mean, in grades (1 is a whole letter). */
  gap: number | null;
}

export interface RosterRow {
  agentId: string;
  name: string;
  title: string;
  head: boolean;
  towerId: string;
  towerName: string;
  level: number;
  status: RosterStatus;
  /** What it is doing, in the activity's own words; a stopped tower's sign when that is why. */
  doing: string;
  /** The whole of why it cannot work, when its tower is stopped: said once it is asked for. */
  why: string | null;
  /** Its ideas the office has graded, oldest first. */
  graded: RosterGrade[];
  /** The middle one of those grades. Null under `ROSTER_MIN` graded ideas. */
  typical: Letter | null;
  /** The grades it gave, newest first. */
  gave: RosterGiven[];
  /** How many of those had another grader to set it beside. */
  compared: number;
  /**
   * Its grades less the other graders' on the same ideas, on average, in grades: negative is
   * harsher. Null under `ROSTER_GAP_MIN` compared grades.
   */
  gap: number | null;
  /** Half the width of the 90% interval round `gap`. */
  gapSpread: number | null;
  /** Harsher or kinder only when the whole interval is on one side of nought. */
  lean: "harsher" | "kinder" | "level" | null;
  /**
   * Pearson's r between its grade of each idea and the other graders' mean for it: whether it
   * puts ideas in the same order as the others, apart from grading higher or lower. Null under
   * `ROSTER_GAP_MIN` compared grades, or when either side never varies.
   */
  agreeR: number | null;
}

/**
 * The 90% interval round a correlation from `n` pairs, by Fisher's z (r is not evenly spread round
 * its true value, atanh(r) nearly is). As wide as the one round `gap`. Null under four pairs, where
 * the method has no width.
 */
export function rRange(r: number, n: number): { low: number; high: number } | null {
  if (n < 4 || Math.abs(r) >= 1) return null;
  const z = Math.atanh(r);
  const half = 1.644854 / Math.sqrt(n - 3);
  return { low: Math.tanh(z - half), high: Math.tanh(z + half) };
}

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

function median(xs: readonly number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** One grader's grade of one idea as points: the mean over the rubric's dimensions. */
export function gradePoints(grade: IdeaGrade): number {
  return mean(DIMENSIONS.map((d) => letterToPoints(grade.grades[d].letter)));
}

function statusOf(
  state: WorldState,
  agent: AgentState,
): { status: RosterStatus; doing: string; why: string | null } {
  const tower = state.towers[agent.towerId];
  const act = agent.activity;
  if (act.state === "blocked") return { status: "blocked", doing: act.label, why: null };
  // Between steps an agent of a stopped tower cannot work. The row says so in the two words of
  // the tower's own sign; the sentence of why is the same for everyone there, so it is kept for
  // when one of them is opened.
  if (tower && STOPPED_STATUSES.includes(tower.status) && (act.state === "idle" || act.state === "done"))
    return {
      // A tower that was never connected has not stopped: its people are waiting on set-up.
      status: neverConnected(tower) ? "off" : "blocked",
      doing: towerSign(tower.status, tower.statusReason),
      why: tower.statusReason || null,
    };
  if (act.state === "waiting") return { status: "waiting", doing: act.label, why: null };
  if (act.state === "idle" || act.state === "done") return { status: "idle", doing: act.label, why: null };
  return { status: "working", doing: act.label, why: null };
}

/** Whether any idea of a league has been graded. */
export function rosterHasLeague(state: WorldState, league: "real" | "mock"): boolean {
  return Object.values(state.ideas).some((i) => i.score && state.rounds[i.roundId]?.league === league);
}

/**
 * The league whose grades the list shows: real rounds once any real idea has been graded, else
 * practice ones. The two are never mixed: a practice judge's grade is not a real one.
 */
export function rosterLeague(state: WorldState): "real" | "mock" {
  return Object.values(state.ideas).some((i) => i.score && state.rounds[i.roundId]?.league === "real")
    ? "real"
    : "mock";
}

export function rosterRows(state: WorldState, league: "real" | "mock" = rosterLeague(state)): RosterRow[] {
  // A round waiting for the owner's marks keeps its grades off this page too (decision 221).
  const ideas: IdeaState[] = Object.values(state.ideas).filter(
    (i) => state.rounds[i.roundId]?.league === league && !gradesHidden(state, i.roundId),
  );
  const roundOf = (idea: IdeaState): number => state.rounds[idea.roundId]?.number ?? 0;
  const byAge = (a: IdeaState, b: IdeaState): number => roundOf(a) - roundOf(b) || a.createdAt - b.createdAt;

  // Sorted and sorted out once: asked again for each person, 80 people over 2,300 ideas took two seconds.
  const oldest = [...ideas].sort(byAge);
  const byAuthor = new Map<string, IdeaState[]>();
  const byGrader = new Map<string, IdeaState[]>();
  // Each grade as points, once: everyone's row reads the others' grades of the same ideas.
  const pointsOf = new Map<string, number[]>();
  const add = (map: Map<string, IdeaState[]>, id: string, idea: IdeaState): void => {
    const list = map.get(id);
    if (list) list.push(idea);
    else map.set(id, [idea]);
  };
  for (const idea of oldest) {
    if (idea.score !== null) add(byAuthor, idea.agentId, idea);
    for (const g of idea.grades) add(byGrader, g.graderId, idea);
    pointsOf.set(idea.id, idea.grades.map(gradePoints));
  }

  const rows: RosterRow[] = [];
  for (const towerId of state.towerOrder) {
    const tower = state.towers[towerId];
    if (!tower) continue;
    for (const agentId of tower.agentIds) {
      const agent = state.agents[agentId];
      if (!agent?.active) continue;

      const graded: RosterGrade[] = (byAuthor.get(agent.id) ?? []).map((i) => {
        const letter = (i.score as NonNullable<IdeaState["score"]>).letter;
        return {
          ideaId: i.id,
          title: i.current.title,
          round: roundOf(i),
          letter,
          points: letterToPoints(letter),
        };
      });

      const gave: RosterGiven[] = [];
      const pairs: Array<[number, number]> = [];
      for (const idea of [...(byGrader.get(agent.id) ?? [])].reverse()) {
        const all = pointsOf.get(idea.id) ?? [];
        const at = idea.grades.findIndex((g) => g.graderId === agent.id);
        const points = all[at];
        if (points === undefined) continue;
        const others = all.filter((_, k) => idea.grades[k]?.graderId !== agent.id);
        const othersMean = others.length > 0 ? mean(others) : null;
        if (othersMean !== null) pairs.push([points, othersMean]);
        gave.push({
          ideaId: idea.id,
          title: idea.current.title,
          authorId: idea.agentId,
          round: roundOf(idea),
          letter: pointsToLetter(points),
          others: othersMean === null ? null : pointsToLetter(othersMean),
          otherCount: others.length,
          gap: othersMean === null ? null : points - othersMean,
        });
      }
      const gaps = gave.map((g) => g.gap).filter((g): g is number => g !== null);
      const { gap, gapSpread, lean } = leanOf(gaps);

      rows.push({
        agentId: agent.id,
        name: agent.profile.name,
        title: agent.profile.title,
        head: agent.profile.role === "head",
        towerId: tower.id,
        towerName: tower.name,
        level: agent.level,
        ...statusOf(state, agent),
        graded,
        typical: graded.length >= ROSTER_MIN ? pointsToLetter(median(graded.map((g) => g.points))) : null,
        gave,
        compared: gaps.length,
        gap,
        gapSpread,
        lean,
        agreeR: pairs.length >= ROSTER_GAP_MIN ? pairedR(pairs) : null,
      });
    }
  }
  return rows;
}

export type RosterSortKey = "name" | "tower" | "level" | "status" | "ideas" | "typical" | "gap";
export const ROSTER_SORT_KEYS: readonly RosterSortKey[] = [
  "name",
  "tower",
  "level",
  "status",
  "ideas",
  "typical",
  "gap",
];
export interface RosterSort {
  key: RosterSortKey;
  dir: "up" | "down";
}

/** How far somebody's grades stand from the others' of the same ideas, and whether that is more than chance. */
function leanOf(gaps: readonly number[]): {
  gap: number | null;
  gapSpread: number | null;
  lean: "harsher" | "kinder" | "level" | null;
} {
  if (gaps.length < ROSTER_GAP_MIN) return { gap: null, gapSpread: null, lean: null };
  const gap = mean([...gaps]);
  const sd = Math.max(
    GAP_SD_FLOOR,
    Math.sqrt(gaps.reduce((a, g) => a + (g - gap) ** 2, 0) / (gaps.length - 1)),
  );
  const gapSpread = (t90(gaps.length - 1) * sd) / Math.sqrt(gaps.length);
  return { gap, gapSpread, lean: gap + gapSpread < 0 ? "harsher" : gap - gapSpread > 0 ? "kinder" : "level" };
}

/** Everybody who graded, people and judges: how each stands beside the others, and whose ideas they graded. */
export interface GraderRow {
  id: string;
  name: string;
  /** An agent still on staff, whose page can be opened. */
  person: boolean;
  /** Ideas graded, and how many of them somebody else graded too. */
  ideas: number;
  compared: number;
  /** How many others graded those ideas: whom they are set beside. */
  others: number;
  gap: number | null;
  gapSpread: number | null;
  lean: "harsher" | "kinder" | "level" | null;
  /** Whose ideas, most first. */
  of: Array<{ id: string; name: string; count: number }>;
}
/** Harshest first; whoever has graded too little to say is last. */
export function graderRows(state: WorldState, league: "real" | "mock" = rosterLeague(state)): GraderRow[] {
  const by = new Map<
    string,
    { gaps: number[]; of: Map<string, number>; ideas: number; others: Set<string> }
  >();
  for (const idea of Object.values(state.ideas)) {
    if (state.rounds[idea.roundId]?.league !== league || gradesHidden(state, idea.roundId)) continue;
    const points = idea.grades.map(gradePoints);
    idea.grades.forEach((g, at) => {
      const row = by.get(g.graderId) ?? {
        gaps: [],
        of: new Map<string, number>(),
        ideas: 0,
        others: new Set<string>(),
      };
      by.set(g.graderId, row);
      row.ideas += 1;
      row.of.set(idea.agentId, (row.of.get(idea.agentId) ?? 0) + 1);
      const others = points.filter((_, k) => idea.grades[k]?.graderId !== g.graderId);
      if (others.length > 0) row.gaps.push((points[at] as number) - mean(others));
      for (const o of idea.grades) if (o.graderId !== g.graderId) row.others.add(o.graderId);
    });
  }
  const nameOf = (id: string): string => state.agents[id]?.profile.name ?? state.judges[id]?.name ?? id;
  return [...by.entries()]
    .map(([id, row]) => ({
      id,
      name: nameOf(id),
      person: state.agents[id]?.active === true,
      ideas: row.ideas,
      compared: row.gaps.length,
      others: row.others.size,
      ...leanOf(row.gaps),
      of: [...row.of.entries()]
        .map(([author, count]) => ({ id: author, name: nameOf(author), count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    }))
    .sort(
      (a, b) =>
        Number(a.gap === null) - Number(b.gap === null) ||
        (a.gap ?? 0) - (b.gap ?? 0) ||
        b.ideas - a.ideas ||
        a.name.localeCompare(b.name),
    );
}

/**
 * The rows in a chosen order. A row with no figure in the sorted column goes last whichever way
 * the column runs: "not enough grades yet" is never the top or the bottom of anything. Ties keep
 * the office order the rows came in.
 */
export function sortRoster(
  rows: readonly RosterRow[],
  sort: RosterSort,
  towerOrder: readonly string[],
): RosterRow[] {
  const value = (r: RosterRow): number | string | null => {
    switch (sort.key) {
      case "name":
        return r.name.toLowerCase();
      case "tower":
        return towerOrder.indexOf(r.towerId);
      case "level":
        return r.level;
      case "status":
        return ROSTER_STATUSES.indexOf(r.status);
      case "ideas":
        return r.graded.length;
      case "typical":
        return r.typical === null ? null : letterToPoints(r.typical);
      case "gap":
        return r.gap;
    }
  };
  const sign = sort.dir === "up" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: value(row) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
      if (a.v < b.v) return -sign;
      if (a.v > b.v) return sign;
      return a.i - b.i;
    })
    .map((x) => x.row);
}

/** How many are in each standing, for the line above the list. */
export function rosterCounts(rows: readonly RosterRow[]): Record<RosterStatus, number> {
  const counts: Record<RosterStatus, number> = { working: 0, waiting: 0, idle: 0, blocked: 0, off: 0 };
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

export interface RosterCell {
  /** The middle grade this grader gave this author's ideas; null under `ROSTER_MIN` of them. */
  letter: Letter | null;
  /** How many of this author's ideas the grader graded. */
  count: number;
}

/**
 * Who graded whom: for each grader (staff, then the jury), the middle grade given to each
 * author's ideas, and on how many. A second view, opened when asked for: beyond about twenty
 * names a table of pairs reads better than lines between them (research 41).
 */
export function rosterMatrix(
  state: WorldState,
  league: "real" | "mock" = rosterLeague(state),
): {
  authors: Array<{ id: string; name: string; towerId: string }>;
  graders: Array<{ id: string; name: string; kind: "peer" | "jury"; cells: Record<string, RosterCell> }>;
} {
  const rows = rosterRows(state, league);
  const authors = rows
    .filter((r) => r.graded.length > 0)
    .map((r) => ({ id: r.agentId, name: r.name, towerId: r.towerId }));
  const given = new Map<string, { kind: "peer" | "jury"; byAuthor: Map<string, number[]> }>();
  for (const idea of Object.values(state.ideas)) {
    if (state.rounds[idea.roundId]?.league !== league || gradesHidden(state, idea.roundId)) continue;
    for (const grade of idea.grades) {
      const entry = given.get(grade.graderId) ?? { kind: grade.graderKind, byAuthor: new Map() };
      const list = entry.byAuthor.get(idea.agentId) ?? [];
      list.push(gradePoints(grade));
      entry.byAuthor.set(idea.agentId, list);
      given.set(grade.graderId, entry);
    }
  }
  const nameOf = (id: string): string => state.agents[id]?.profile.name ?? state.judges[id]?.name ?? id;
  const order = [
    ...rows.map((r) => r.agentId).filter((id) => given.has(id)),
    ...[...given.keys()].filter((id) => !rows.some((r) => r.agentId === id)).sort(),
  ];
  return {
    authors,
    graders: order.map((id) => {
      const entry = given.get(id) as NonNullable<ReturnType<typeof given.get>>;
      const cells: Record<string, RosterCell> = {};
      for (const author of authors) {
        const list = entry.byAuthor.get(author.id);
        if (list && list.length > 0)
          cells[author.id] = {
            letter: list.length >= ROSTER_MIN ? pointsToLetter(median(list)) : null,
            count: list.length,
          };
      }
      return { id, name: nameOf(id), kind: entry.kind, cells };
    }),
  };
}
