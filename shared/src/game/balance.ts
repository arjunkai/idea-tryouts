/**
 * Every tunable number of the game layer, in one file. The
 * values are starting points tuned with `npm run balance`; the report in
 * docs/balance.md says what they were tuned to. Rules read from here and
 * nowhere else, so a balance change is a one-file change.
 */
export const BALANCE = {
  season: {
    /** Rounds in a season (a quarter). 1 round = 1 week; 4 seasons = 1 fiscal year. */
    length: 10,
    seasonsPerYear: 4,
  },

  xp: {
    /** xpToNext(L) = round(base · L^exponent). */
    base: 25,
    exponent: 1.2,
    ideaBase: 12,
    ideaPerPoint: 12,
    perCritique: 5,
    headlineAward: 30,
    sillyAward: 4,
    seasonAward: 60,
    yourPick: 10,
    /** The mentor's visit: bonus XP for one junior. */
    mentor: 30,
    /** Mood moves XP gain by this share per mood point, capped either way. */
    moodPerPoint: 0.01,
    moodCap: 0.2,
    /** "Exhausted": XP gain is cut by this share while the effect lasts. */
    exhaustedCut: 0.25,
  },

  titles: [
    { level: 1, title: "Intern" },
    { level: 3, title: "Junior" },
    { level: 5, title: "Associate" },
    { level: 8, title: "Senior" },
    { level: 12, title: "Lead" },
    { level: 16, title: "Principal" },
    { level: 20, title: "Director" },
  ],

  promotion: {
    /** Mean office-vote score (points) over the agent's recent ideas needed for the next title: a C+. */
    qualityBar: 2.3,
    /** How many recent ideas the bar looks at, and the fewest it needs. */
    recentIdeas: 3,
    minIdeas: 2,
  },

  notebook: {
    /** Capacity is base + perLevel × level. */
    base: 20,
    perLevel: 2,
    maxOpsPerRound: 3,
    /** No eviction before this many uses. */
    minUsesBeforeEviction: 3,
    /** Evict when harmful − helpful reaches this. */
    evictAtNetHarm: 2,
    maxLessonLength: 160,
    /** Lessons shown to a drafter. The newest and most helpful come first. */
    shownToDrafter: 12,
  },

  towers: {
    startingFloors: 2,
    desksPerFloor: 3,
    maxFloors: 12,
    /** People one AI runs at most (the owner, 2026-12-25): past about four on one model a person adds little (research 53), and each adds requests to every round. A tower that had more keeps them. */
    maxStaff: 6,
    /** Staff a new tower opens with, besides its head. */
    newTowerStaff: 1,
  },

  mood: {
    headlineAward: { delta: 8, rounds: 3 },
    // A roast is a joke, not a cost (decision 401; Short 2018, cozy games keep social risk low).
    roast: { delta: 0, rounds: 1 },
    seasonAward: { delta: 10, rounds: 5 },
    ideaRejected: { delta: -8, rounds: 3 },
    ideaBuilt: { delta: 6, rounds: 3 },
    ideaShortlisted: { delta: 4, rounds: 3 },
    caughtInjecting: { delta: -6, rounds: 3 },
    promoted: { delta: 10, rounds: 4 },
    promotionDeclined: { delta: -8, rounds: 4 },
    traitClash: { delta: -2, rounds: 2 },
    cameLast: { delta: -3, rounds: 2 },
    pip: { delta: -4, rounds: 3 },
    exhausted: { delta: -10, rounds: 3 },
    /** A Team Player on a tower that won a headline award. */
    teamWin: { delta: 3, rounds: 2 },
    /** A spat between clashing traits on one team happens this often per round. */
    clashChance: 0.25,
    /** Rounds worked in a row before the Burnout event can pick an agent. */
    burnoutRounds: 8,
  },

  story: {
    /** Chance of an event in any round; one is forced after `maxGap` − 1 quiet rounds. */
    chance: 0.45,
    maxGap: 3,
    offsiteRounds: 3,
  },

  league: {
    /** League points: the tower's mean office-vote score × this, */
    perGradePoint: 10,
    /** plus these per headline award, building completed and user pick. */
    perHeadlineAward: 3,
    perBuilt: 5,
    perUserPick: 4,
  },

  sharePrice: {
    start: 100,
    /** A season moves the price by (league points this season − last season) × this percent, capped. */
    percentPerPoint: 1.5,
    maxMove: 0.35,
    floor: 10,
  },

  review: {
    /** Section bands: the share of the expected value needed for each letter. */
    bands: [
      { letter: "A", atLeast: 1.15 },
      { letter: "B", atLeast: 0.95 },
      { letter: "C", atLeast: 0.75 },
      { letter: "D", atLeast: 0.5 },
      { letter: "F", atLeast: 0 },
    ],
    /** Expected office-vote score by title rank: more is expected of a Lead than of an Intern. */
    expectedQualityByRank: [2.1, 2.2, 2.3, 2.45, 2.6, 2.7, 2.8],
    /** A grader's Judgement counts from this many grade points away from the independent judges. */
    graderMaxGap: 1.5,
    /** Expected XP per round worked. */
    expectedXpPerRound: 70,
  },

  town: {
    /** Blocks per side of the grid: enough for downtown, offices, homes and parks, and an industrial edge. */
    blocks: 7,
    points: {
      round: 1,
      buildingCompleted: 5,
      seasonEnd: 10,
      shortlist: 2,
      shortlistsPerSeason: 3,
      profile: 10,
      test: 25,
      outcome: 25,
    },
    /** Rounds, builds and season ends together earn at most this per 7 real days. */
    weeklyActivityCap: 15,
    /** At most this many test logs earn points per 7 real days. */
    testsPerWeek: 2,
    /** An outcome earns points only this many days after its test. */
    outcomeAfterDays: 14,
    /** Rounds from Build to a finished building, one construction stage a round. */
    constructionRounds: 4,
    levels: [
      { level: 1, name: "Hamlet", points: 0, tested: 0, outcomes: 0 },
      { level: 2, name: "Village", points: 15, tested: 0, outcomes: 0 },
      { level: 3, name: "Small town", points: 50, tested: 0, outcomes: 0 },
      { level: 4, name: "Town", points: 120, tested: 0, outcomes: 0 },
      { level: 5, name: "Large town", points: 250, tested: 0, outcomes: 0 },
      { level: 6, name: "City", points: 400, tested: 1, outcomes: 0 },
      { level: 7, name: "Big city", points: 600, tested: 1, outcomes: 1 },
      { level: 8, name: "Metropolis", points: 850, tested: 3, outcomes: 2 },
    ],
    /** Residents per completed building, by archetype. Agents count one each. */
    residents: {
      Cafe: 12,
      Shop: 10,
      Arcade: 16,
      Clinic: 24,
      Schoolhouse: 40,
      Bank: 18,
      "Office block": 60,
      "Hardware store": 10,
      Garage: 8,
      "Community hall": 30,
      Studio: 9,
      Workshop: 12,
      Barn: 6,
      "Plain storefront": 8,
    } as Record<string, number>,
  },

  reminders: {
    /** One repeat this many days after the first showing, then a quiet "waiting" label. */
    repeatAfterDays: 7,
    /** A soft note when more than this many ideas are testing at once. */
    tooManyTesting: 5,
  },

  calls: {
    /** Your calls: bins appear from this many resolved predictions, and a bin says "too few" under `minPerBin`. */
    binsFrom: 10,
    minPerBin: 5,
  },
} as const;

/** Autoplay's most rounds in one run until Settings says otherwise; the page and the server hold to it. */
export const AUTOPLAY_DEFAULT_MAX = 20;

export const DAY_MS = 24 * 3_600_000;
export const WEEK_MS = 7 * DAY_MS;
