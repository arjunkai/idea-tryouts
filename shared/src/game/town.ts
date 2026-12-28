import type { BuildingSpec, ConstructionStage, RoofStyle } from "../events";
import type { TestResult } from "../evidence/testplans";
import { CATEGORIES, type CategoryId, clip } from "../idea";
import { rngFromString } from "../rng";
import {
  districtsFor,
  entranceFor,
  type GridPoint,
  generateTown,
  type Lot,
  PITCH,
  type TownLayout,
  type TownPlot,
} from "../town";
import { BALANCE, WEEK_MS } from "./balance";

/**
 * The town on top of the grid: levels and town points, rings, landmarks,
 * districts, building specs and construction.
 *
 * Town points measure what the user decided and did, never tokens, calls or
 * play money. Everything here is a pure function over recorded data, so a
 * replay gives the same town.
 */

// ── Levels and town points ──────────────────────────────────────────────

export type PointReason = "round" | "building" | "season" | "shortlist" | "profile" | "test" | "outcome";

export interface TownLooks {
  palette: string;
  roof: string;
  centrepiece: string;
}

export interface District {
  id: string;
  ring: number;
  name: string;
  theme: string;
  source: "model" | "rule";
}

export interface TownState {
  /** Blocks per side of the grid the plots were laid out on. */
  blocks: number;
  points: number;
  /** Set by `town.level_up`. Never goes down. */
  level: number;
  /** A headline number: agents plus residents of completed buildings. Never shrinks. */
  population: number;
  /** Activity points (rounds, builds, season ends) with their times, for the weekly cap. */
  activity: Array<{ ts: number; points: number }>;
  testPointTimes: number[];
  shortlistSeason: number;
  shortlistsThisSeason: number;
  shortlistIdeas: string[];
  profilePoints: boolean;
  /** Ideas with a real test that reached its minimum sample, and ideas with an outcome logged. */
  testedIdeas: string[];
  outcomeIdeas: string[];
  testPointIdeas: string[];
  outcomePointIdeas: string[];
  /** The last few point events, for the Profile page. */
  pointsLog: Array<{ ts: number; points: number; reason: PointReason; capped: boolean }>;
  rings: number[];
  districts: Record<string, District>;
  looks: TownLooks;
  /** Which of a pick's two options was taken first, by look. The other opens a level later. */
  firstPicks: Partial<Record<keyof TownLooks, string>>;
  levelUps: Array<{ level: number; ts: number }>;
}

export const POINTS_LOG_KEPT = 30;

export function emptyTown(): TownState {
  return {
    blocks: 5,
    points: 0,
    level: 1,
    population: 0,
    activity: [],
    testPointTimes: [],
    shortlistSeason: 1,
    shortlistsThisSeason: 0,
    shortlistIdeas: [],
    profilePoints: false,
    testedIdeas: [],
    outcomeIdeas: [],
    testPointIdeas: [],
    outcomePointIdeas: [],
    pointsLog: [],
    rings: [],
    districts: {},
    looks: { palette: "paper", roof: "flat", centrepiece: "fountain" },
    firstPicks: {},
    levelUps: [],
  };
}

function logPoints(town: TownState, ts: number, points: number, reason: PointReason, capped: boolean): void {
  town.points += points;
  town.pointsLog.push({ ts, points, reason, capped });
  if (town.pointsLog.length > POINTS_LOG_KEPT)
    town.pointsLog.splice(0, town.pointsLog.length - POINTS_LOG_KEPT);
}

/**
 * Rounds, builds and season ends share one cap per 7 real days, counted from
 * event timestamps and not from game weeks: with autoplay a season can pass
 * in a day, and a daily cap would still let heavy use buy levels.
 */
export function grantActivityPoints(
  town: TownState,
  ts: number,
  reason: "round" | "building" | "season",
): number {
  const wanted =
    reason === "round"
      ? BALANCE.town.points.round
      : reason === "building"
        ? BALANCE.town.points.buildingCompleted
        : BALANCE.town.points.seasonEnd;
  town.activity = town.activity.filter((a) => a.ts > ts - WEEK_MS);
  const used = town.activity.reduce((s, a) => s + a.points, 0);
  const granted = Math.max(0, Math.min(wanted, BALANCE.town.weeklyActivityCap - used));
  if (granted > 0) town.activity.push({ ts, points: granted });
  logPoints(town, ts, granted, reason, granted < wanted);
  return granted;
}

/** A shortlist: 2 points, the first 3 per season only, once per idea. */
export function grantShortlistPoints(town: TownState, ts: number, ideaId: string, season: number): number {
  if (town.shortlistIdeas.includes(ideaId)) return 0;
  if (town.shortlistSeason !== season) {
    town.shortlistSeason = season;
    town.shortlistsThisSeason = 0;
  }
  town.shortlistIdeas.push(ideaId);
  if (town.shortlistsThisSeason >= BALANCE.town.points.shortlistsPerSeason) {
    logPoints(town, ts, 0, "shortlist", true);
    return 0;
  }
  town.shortlistsThisSeason += 1;
  logPoints(town, ts, BALANCE.town.points.shortlist, "shortlist", false);
  return BALANCE.town.points.shortlist;
}

/** The founder profile, once. */
export function grantProfilePoints(town: TownState, ts: number): number {
  if (town.profilePoints) return 0;
  town.profilePoints = true;
  logPoints(town, ts, BALANCE.town.points.profile, "profile", false);
  return BALANCE.town.points.profile;
}

/**
 * A real test that reached its minimum sample: 25 points, once per idea, at
 * most two per 7 real days. A fail scores like a pass; "not enough data"
 * earns nothing yet.
 */
export function grantTestPoints(town: TownState, ts: number, ideaId: string, result: TestResult): number {
  if (result === "not enough data") return 0;
  if (!town.testedIdeas.includes(ideaId)) town.testedIdeas.push(ideaId);
  if (town.testPointIdeas.includes(ideaId)) return 0;
  town.testPointTimes = town.testPointTimes.filter((t) => t > ts - WEEK_MS);
  if (town.testPointTimes.length >= BALANCE.town.testsPerWeek) {
    logPoints(town, ts, 0, "test", true);
    return 0;
  }
  town.testPointTimes.push(ts);
  town.testPointIdeas.push(ideaId);
  logPoints(town, ts, BALANCE.town.points.test, "test", false);
  return BALANCE.town.points.test;
}

/** An outcome for a tested idea: 25 points, once per idea, at least 14 days after its test. Dropped scores like kept. */
export function grantOutcomePoints(
  town: TownState,
  ts: number,
  ideaId: string,
  testResultAt: number | null,
): number {
  if (!town.outcomeIdeas.includes(ideaId)) town.outcomeIdeas.push(ideaId);
  if (town.outcomePointIdeas.includes(ideaId)) return 0;
  if (testResultAt === null || ts - testResultAt < BALANCE.town.outcomeAfterDays * (WEEK_MS / 7)) {
    logPoints(town, ts, 0, "outcome", true);
    return 0;
  }
  town.outcomePointIdeas.push(ideaId);
  logPoints(town, ts, BALANCE.town.points.outcome, "outcome", false);
  return BALANCE.town.points.outcome;
}

/** The level the town has earned: points, and for the top levels real tests and outcomes too. */
export function earnedLevel(town: Pick<TownState, "points" | "testedIdeas" | "outcomeIdeas">): number {
  let level = 1;
  for (const l of BALANCE.town.levels) {
    if (
      town.points >= l.points &&
      town.testedIdeas.length >= l.tested &&
      town.outcomeIdeas.length >= l.outcomes
    )
      level = l.level;
    else break;
  }
  return level;
}

export interface LevelInfo {
  level: number;
  name: string;
  points: number;
  tested: number;
  outcomes: number;
  /** What opens at this level, in plain words. */
  opens: string[];
}

// Each item is one thing, with no comma of its own: the banner and the feed join them into one list.
const LEVEL_OPENS: Record<number, string[]> = {
  1: ["Downtown", "The towers", "The pizzeria"],
  2: ["The office ring", "Street names"],
  3: ["The homes and parks ring", "Street lights", "The night view"],
  4: [
    "The industrial edge",
    "A new home for the pizzeria",
    "The Grader lab",
    "The data centre",
    "The town hall with the mayor's card",
  ],
  5: ["A second main road", "The town square with a centrepiece you pick"],
  6: ["The test-site plot, with a small building for each idea you test"],
  7: ["Taller towers", "A stadium for season trophies"],
  8: ["The town's tallest tower"],
};

export function levelInfo(level: number): LevelInfo {
  const row = BALANCE.town.levels.find((l) => l.level === level) ?? BALANCE.town.levels[0];
  return { ...row, opens: LEVEL_OPENS[row.level] ?? [] };
}

export const TOWN_LEVELS: LevelInfo[] = BALANCE.town.levels.map((l) => levelInfo(l.level));

/** What still stands between the town and its next level. Null at the top. */
export function nextLevelNeeds(
  town: Pick<TownState, "points" | "level" | "testedIdeas" | "outcomeIdeas">,
): { next: LevelInfo; points: number; tests: number; outcomes: number } | null {
  const next = TOWN_LEVELS.find((l) => l.level === town.level + 1);
  if (!next) return null;
  return {
    next,
    points: Math.max(0, next.points - town.points),
    tests: Math.max(0, next.tested - town.testedIdeas.length),
    outcomes: Math.max(0, next.outcomes - town.outcomeIdeas.length),
  };
}

/** The ring each level opens: downtown, offices, homes and parks, the industrial edge. */
export const RING_OPENS_AT_LEVEL = [1, 2, 3, 4] as const;

/** Rings open at this level. With "no score" on, every ring is open. */
export function openRings(level: number, noScore: boolean): number[] {
  return RING_OPENS_AT_LEVEL.map((at, ring) => ({ at, ring }))
    .filter((r) => noScore || level >= r.at)
    .map((r) => r.ring);
}

// ── Looks ───────────────────────────────────────────────────────────────

export interface LookOption {
  id: string;
  label: string;
  /** For a menu's narrow state column, where the label is long. */
  short?: string;
}

export const LOOKS: Record<
  keyof TownLooks,
  { label: string; opensAt: number; options: [LookOption, LookOption, ...LookOption[]] }
> = {
  palette: {
    label: "Palette",
    opensAt: 1,
    options: [
      { id: "paper", label: "Map paper" },
      { id: "seaside", label: "Seaside" },
    ],
  },
  roof: {
    label: "Roofs",
    opensAt: 1,
    options: [
      { id: "flat", label: "Flat roofs" },
      { id: "pitched", label: "Pitched roofs" },
    ],
  },
  centrepiece: {
    label: "Centrepiece",
    opensAt: 5,
    options: [
      { id: "fountain", label: "A fountain", short: "Fountain" },
      { id: "clock", label: "A clock", short: "Clock" },
      { id: "statue", label: "A statue of the longest-serving agent", short: "Statue" },
    ],
  },
};

/**
 * The options of a look the user may apply now. Every look is open from the start and free to
 * change (research 51: choosing the look of one's own place is worth something with nobody
 * watching; the level gate and the pick-one-first rule are gone, decision 230). The centrepiece
 * stands in the town square, so it is offered once the square does (`opensAt`, or at once with
 * "No score" on, which opens every landmark).
 */
export function availableLooks(
  look: keyof TownLooks,
  town: Pick<TownState, "level">,
  noScore = false,
): LookOption[] {
  const def = LOOKS[look];
  return town.level < def.opensAt && !noScore ? [] : [...def.options];
}

// ── Landmarks ───────────────────────────────────────────────────────────

export interface Landmark {
  id: string;
  name: string;
  level: number;
  kind: "landmark" | "test_site";
  rect: { x: number; y: number; w: number; h: number };
}

function centreOrigin(blocks: number): number {
  return Math.floor(blocks / 2) * PITCH + 1;
}

/**
 * The fixed sites that open with levels. They are reserved from the start,
 * so no building is ever in the way when one opens.
 */
export function landmarksFor(blocks: number): Landmark[] {
  if (blocks < 7) return [];
  const c = centreOrigin(blocks);
  const east = (blocks - 1) * PITCH + 1;
  return [
    {
      id: "town-hall",
      name: "Town hall",
      level: 4,
      kind: "landmark",
      rect: { x: c - PITCH + 3, y: c + PITCH, w: 3, h: 2 },
    },
    {
      id: "grader-lab",
      name: "Grader lab",
      level: 4,
      kind: "landmark",
      rect: { x: east, y: c - PITCH + 1, w: 3, h: 3 },
    },
    {
      id: "data-centre",
      name: "Data centre",
      level: 4,
      kind: "landmark",
      rect: { x: east, y: c + PITCH + 1, w: 4, h: 3 },
    },
    {
      id: "town-square",
      name: "Town square",
      level: 5,
      kind: "landmark",
      rect: { x: c + PITCH, y: c - PITCH + 2, w: 4, h: 4 },
    },
    {
      id: "test-site",
      name: "Test site",
      level: 6,
      kind: "test_site",
      rect: { x: c, y: (blocks - 1) * PITCH + 1, w: 6, h: 3 },
    },
    { id: "stadium", name: "Stadium", level: 7, kind: "landmark", rect: { x: 1, y: c + 1, w: 5, h: 4 } },
    {
      id: "skyline",
      name: "The spire",
      level: 8,
      kind: "landmark",
      rect: { x: c + 1, y: 2, w: 3, h: 3 },
    },
  ];
}

/** Where the pizzeria stands once the industrial edge is open. */
export function pizzeriaAtTheEdge(blocks: number): { x: number; y: number; w: number; h: number } {
  const c = centreOrigin(blocks);
  return { x: (blocks - 1) * PITCH + 1, y: c + 2, w: 2, h: 2 };
}

/**
 * Map features that come with a level and need no plot: drawn from the level alone. Nothing is
 * drawn outside the town's square: there was a river past its west edge and the town's name on a
 * hill to the north, and both are gone (decision 463).
 */
export function townFeatures(level: number, noScore: boolean): string[] {
  const at = (l: number): boolean => noScore || level >= l;
  return [
    at(2) ? "street_names" : "",
    at(3) ? "street_lights" : "",
    at(5) ? "second_main_road" : "",
    at(7) ? "taller_towers" : "",
  ].filter((f) => f !== "");
}

/** The plot for a landmark, with its road entrance. */
export function landmarkPlot(layout: TownLayout, landmark: Landmark): TownPlot {
  return {
    plotId: `plot-landmark-${landmark.id}`,
    kind: landmark.kind,
    ownerId: landmark.id,
    ...landmark.rect,
    entrance: entranceFor(layout, landmark.rect),
  };
}

// ── Districts ───────────────────────────────────────────────────────────

const DISTRICT_FIRST = [
  "Kiln",
  "Tanner",
  "Orchard",
  "Mill",
  "Quarry",
  "Ferry",
  "Lantern",
  "Saddler",
  "Cooper",
  "Harrow",
  "Barley",
  "Anchor",
];
const DISTRICT_SECOND = ["Row", "Yard", "Quarter", "Green", "Wharf", "Side", "Cross", "Fields"];

/** District names without a model: seeded, so the same world always gets the same names. */
export function ruleDistrictNames(seed: string, blocks: number): Record<string, string> {
  const rng = rngFromString(`${seed}|districts`);
  const firsts = rng.shuffle(DISTRICT_FIRST);
  const out: Record<string, string> = {};
  districtsFor(blocks).forEach((district, i) => {
    out[district.id] =
      district.id === "downtown"
        ? "Downtown"
        : `${firsts[i % firsts.length] as string} ${rng.pick(DISTRICT_SECOND)}`;
  });
  return out;
}

// ── Buildings ───────────────────────────────────────────────────────────

export interface BuildingState {
  id: string;
  spec: BuildingSpec;
  stage: ConstructionStage;
  /** 0 to 1. */
  progress: number;
  plannedAt: number;
  plannedRound: number;
  completedAt: number | null;
  /** The last event that touched it: a stage, completion or a rename. */
  lastActivityAt: number;
}

export const BUILDING_PALETTES: Record<string, [string, string, string]> = {
  brick: ["#b5533c", "#f1e2c6", "#3b3a36"],
  mint: ["#7dbf9d", "#f7f3e3", "#2f4f45"],
  mustard: ["#d9a441", "#fbf1d0", "#5a4420"],
  harbour: ["#3d6f9e", "#e6eef5", "#1d2f44"],
  plum: ["#7a4a70", "#f3e6ee", "#2f1f2c"],
  slate: ["#5b6b7a", "#e6e9ee", "#1d2433"],
  coral: ["#e07a5f", "#fdf0e6", "#5a2a1e"],
  moss: ["#6b7a3a", "#eef0d8", "#2c3317"],
};
export const BUILDING_PALETTE_IDS = Object.keys(BUILDING_PALETTES) as [string, ...string[]];

const ARCHETYPE_DEFAULTS: Record<
  CategoryId,
  { roof: RoofStyle; floors: [number, number]; ring: number; palette: string }
> = {
  "food-drink": { roof: "flat", floors: [1, 2], ring: 0, palette: "coral" },
  retail: { roof: "flat", floors: [1, 2], ring: 0, palette: "mustard" },
  "games-fun": { roof: "dome", floors: [1, 2], ring: 0, palette: "plum" },
  "health-care": { roof: "flat", floors: [2, 3], ring: 2, palette: "mint" },
  education: { roof: "pitched", floors: [1, 2], ring: 2, palette: "brick" },
  "finance-admin": { roof: "terrace", floors: [2, 3], ring: 1, palette: "slate" },
  "work-tools": { roof: "flat", floors: [3, 5], ring: 1, palette: "harbour" },
  "home-property": { roof: "pitched", floors: [1, 2], ring: 2, palette: "moss" },
  "transport-travel": { roof: "sawtooth", floors: [1, 1], ring: 1, palette: "slate" },
  "community-social": { roof: "pitched", floors: [1, 2], ring: 2, palette: "coral" },
  "creative-media": { roof: "sawtooth", floors: [2, 3], ring: 1, palette: "plum" },
  "environment-repair": { roof: "sawtooth", floors: [1, 2], ring: 1, palette: "moss" },
  "pets-animals": { roof: "pitched", floors: [1, 1], ring: 2, palette: "brick" },
  other: { roof: "flat", floors: [2, 2], ring: 0, palette: "slate" },
};

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Every rectangle a building may never stand on: every tower site, both pizzeria sites, the noticeboard, the landmarks. */
export function reservedRects(
  layout: TownLayout,
  blocks: number,
): Array<{ x: number; y: number; w: number; h: number }> {
  // Every possible tower site, whether or not a tower stands there yet.
  const allTowers = generateTown(
    layout.seed,
    Array.from({ length: 12 }, (_, i) => `site-${i}`),
    blocks,
  ).plots;
  return [
    ...allTowers.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
    ...landmarksFor(blocks).map((l) => l.rect),
    ...(blocks >= 7 ? [pizzeriaAtTheEdge(blocks)] : []),
  ];
}

/** Lots a building could take: in an open ring, not a park, and clear of everything reserved or built. */
export function freeLots(
  layout: TownLayout,
  rings: readonly number[],
  taken: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
): Lot[] {
  const blocked = [...reservedRects(layout, layout.blocks), ...taken];
  return layout.lots.filter(
    (lot) => rings.includes(lot.ring) && lot.ambient !== "park" && !blocked.some((r) => overlaps(lot, r)),
  );
}

/**
 * Where a built idea goes: the ring its kind of building prefers when that
 * ring is open, otherwise the innermost open ring with room. Bigger lots
 * first, then by seed. Null when the open rings are full.
 */
export function pickLot(
  layout: TownLayout,
  rings: readonly number[],
  taken: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
  category: CategoryId,
  seed: string,
): Lot | null {
  const free = freeLots(layout, rings, taken);
  if (free.length === 0) return null;
  const preferred = ARCHETYPE_DEFAULTS[category].ring;
  const order = [preferred, ...[0, 1, 2, 3].filter((r) => r !== preferred)];
  for (const ring of order) {
    const here = free.filter((l) => l.ring === ring);
    if (here.length === 0) continue;
    const big = here.filter((l) => l.w * l.h >= 2);
    return rngFromString(`${seed}|lot`).pick(big.length > 0 ? big : here);
  }
  return null;
}

export interface SpecChoices {
  name?: string;
  signText?: string;
  paletteId?: string;
  roofStyle?: RoofStyle;
  floors?: number;
}

/**
 * A complete building spec for a built idea. `choices` are a cheap model's
 * picks, each from an enum; whatever is missing or invalid comes from the
 * deterministic rule, so the spec is always complete.
 */
export function buildingSpecFor(input: {
  worldSeed: string;
  ideaId: string;
  title: string;
  category: CategoryId;
  towerId: string;
  lot: Lot;
  layout: TownLayout;
  choices?: SpecChoices;
}): BuildingSpec {
  const { ideaId, title, category, lot, layout } = input;
  const seed = `${input.worldSeed}|building|${ideaId}`;
  const rng = rngFromString(seed);
  const defaults = ARCHETYPE_DEFAULTS[category];
  const choices = input.choices ?? {};
  const ruleFloors = defaults.floors[0] + rng.int(defaults.floors[1] - defaults.floors[0] + 1);
  const rulePalette = rng.chance(0.6) ? defaults.palette : rng.pick(BUILDING_PALETTE_IDS);
  const paletteId =
    choices.paletteId && BUILDING_PALETTES[choices.paletteId] ? choices.paletteId : rulePalette;
  const fromModel = Object.values(choices).some((v) => v !== undefined);
  const name = clip((choices.name ?? title).trim() || title, 60);
  return {
    buildingId: `building-${ideaId}`,
    plot: { x: lot.x, y: lot.y, w: lot.w, h: lot.h },
    entrance: entranceFor(layout, lot) as GridPoint,
    footprint: Math.min(4, lot.w * lot.h),
    ring: lot.ring,
    districtId: lot.districtId,
    category,
    archetype: CATEGORIES[category].archetype,
    name,
    signText: clip((choices.signText ?? name).trim() || name, 28),
    palette: BUILDING_PALETTES[paletteId] as [string, string, string],
    paletteId,
    floors: Math.max(1, Math.min(5, Math.round(choices.floors ?? ruleFloors))),
    roofStyle: choices.roofStyle ?? defaults.roof,
    seed,
    sourceIdeaId: ideaId,
    towerId: input.towerId,
    plannedBy: fromModel ? "model" : "rule",
  };
}

/** The construction stage for a progress of 0 to 1: surveyed, foundation, frame, facade, complete. */
export function stageFor(progress: number): ConstructionStage {
  if (progress >= 1) return "complete";
  if (progress >= 0.75) return "facade";
  if (progress >= 0.5) return "frame";
  if (progress >= 0.25) return "foundation";
  return "surveyed";
}

/** One round's work on a building site. */
export function advanceConstruction(progress: number): number {
  const next = progress + 1 / BALANCE.town.constructionRounds;
  return next >= 1 - 1e-9 ? 1 : Math.round(next * 1000) / 1000;
}

/** Residents a completed building adds to the population. */
export function residentsOf(archetype: string): number {
  return BALANCE.town.residents[archetype] ?? 8;
}
