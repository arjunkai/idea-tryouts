import { SPARE_HIRES } from "../content/cast";
import { TRAIT_IDS, TRAITS, type TraitId } from "../content/traits";
import type { AgentProfile } from "../domain";
import { rngFromString } from "../rng";
import type { WorldState } from "../state";

/**
 * Hiring: the spare hires first, then generated
 * candidates that follow the same pattern (a real-sounding job history, a
 * specific habit, a clear angle). Everything is seeded, so the same world
 * always meets the same candidates. Names avoid the stock ones models overuse.
 */

export interface Candidate {
  id: string;
  profile: AgentProfile;
  source: "pool" | "generated";
}

const VOICES: Record<TraitId, string> = {
  Contrarian: "Quick, argues the other side first.",
  "Team Player": "Warm, builds on whatever was said last.",
  "Lone Wolf": "Quiet, then very sure.",
  Perfectionist: "Precise, corrects their own sentences.",
  "Hype Machine": "Loud and fast, sells before thinking.",
  Skeptic: "Dry, asks what breaks.",
  "Penny Pincher": "Blunt, always knows the price.",
  "Big Thinker": "Expansive, talks in maps and millions.",
  "Customer Whisperer": "Gentle, quotes real people.",
  Tinkerer: "Specific, explains with their hands.",
  Storyteller: "Chatty, always has an example.",
  Minimalist: "Short sentences. Few of them.",
  "Night Owl": "Slow before noon, sharp after dark.",
  "Early Bird": "Brisk, done by lunch.",
  Copycat: "Enthusiastic, starts with where they saw it done.",
  Nervous: "Careful, double-checks every number.",
};

const PALETTES: Array<[string, string, string]> = [
  ["#c8643c", "#f4ead6", "#1f2f55"],
  ["#3b6fd4", "#ffffff", "#f0806a"],
  ["#2f5d3a", "#6b4a2f", "#f4ead6"],
  ["#6a3fa0", "#17141c", "#d4a72c"],
  ["#1f9c9c", "#b87333", "#f4ead6"],
  ["#d9a441", "#6b7a3a", "#6b4a2f"],
  ["#7a1f33", "#d4a72c", "#17141c"],
  ["#8a8f98", "#9fe0c4", "#1c1c1c"],
];
const DETAILS = [
  "lanyard of old conference badges",
  "paint on one sleeve",
  "bicycle clip on the trouser leg",
  "thermos that goes everywhere",
  "pencil behind the ear",
  "reading glasses pushed up",
  "canvas tote with a faded logo",
  "watch set five minutes fast",
];

const FIRST_NAMES = [
  "Odile",
  "Barnaby",
  "Chidi",
  "Marta",
  "Tobias",
  "Wren",
  "Ignacio",
  "Saoirse",
  "Dmitri",
  "Folake",
  "Henrik",
  "Yara",
  "Callum",
  "Bronwen",
  "Rafiq",
  "Greta",
];
const LAST_NAMES = [
  "Abara",
  "Lindgren",
  "Okafor",
  "Vasquez",
  "Thackeray",
  "Mwangi",
  "Brennan",
  "Kowalczyk",
  "Sato",
  "Haugen",
  "Pereira",
  "Dlamini",
  "Castellan",
  "Yeo",
  "Marchetti",
  "Underhill",
];
const JOBS: Array<{ bio: string; angle: string }> = [
  { bio: "Ran the returns desk at a furniture warehouse for six years.", angle: "What people send back" },
  { bio: "Drove a mobile library round four villages.", angle: "Places with one bus a day" },
  { bio: "Kept the books for a family garage and two market stalls.", angle: "Cash businesses" },
  { bio: "Worked the night desk at a budget hotel by the motorway.", angle: "People passing through" },
  { bio: "Taught swimming to adults at a council pool.", angle: "Things people are embarrassed to ask" },
  { bio: "Fitted kitchens, and was always the last trade on site.", angle: "The job after the job" },
  { bio: "Ran a school canteen on a budget of pennies a head.", angle: "Feeding many for little" },
  {
    bio: "Sold tickets at a small-town cinema that somehow stayed open.",
    angle: "Reasons to leave the house",
  },
  { bio: "Answered the phones for a locksmith, mostly at 2am.", angle: "Small emergencies" },
  { bio: "Managed a charity shop and priced everything by feel.", angle: "Second lives for old things" },
  { bio: "Delivered post on the same hilly round for a decade.", angle: "What every street needs" },
  { bio: "Booked acts for a pub with a stage the size of a door.", angle: "Small crowds" },
];
const HABITS = [
  "Writes every number on the back of one hand.",
  "Keeps a list of shops that closed and why.",
  "Times everything with a kitchen timer.",
  "Won't pitch anything they haven't tried to break.",
  "Asks the cleaner what they think first.",
  "Draws the queue before drawing the product.",
];

function pickTraits(seed: string): [TraitId, TraitId] {
  const rng = rngFromString(`${seed}|traits`);
  const first = rng.pick(TRAIT_IDS);
  const options = TRAIT_IDS.filter(
    (t) => t !== first && !TRAITS[first].clashesWith.includes(t) && !TRAITS[t].clashesWith.includes(first),
  );
  return [first, rng.pick(options)];
}

function lookFor(seed: string): AgentProfile["look"] {
  const rng = rngFromString(`${seed}|look`);
  return { palette: rng.pick(PALETTES), detail: rng.pick(DETAILS) };
}

/** A generated candidate: the same pattern as the hand-written cast. */
export function generateCandidate(worldSeed: string, index: number): Candidate {
  const seed = `${worldSeed}|hire|${index}`;
  const rng = rngFromString(seed);
  const job = rng.pick(JOBS);
  const traits = pickTraits(seed);
  const name = `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
  return {
    id: `hire-${index}-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`,
    source: "generated",
    profile: {
      name,
      role: "staff",
      title: "Intern",
      level: 1,
      traits,
      angle: job.angle,
      bio: `${job.bio} ${rng.pick(HABITS)}`,
      voice: VOICES[traits[0]],
      look: lookFor(seed),
    },
  };
}

/** A name as it is compared: "Ann Lee", "ann  lee" and "AnnLee" read as one person in a list. */
export const nameKey = (name: string): string => name.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** How many candidates the hiring screen offers at once. */
export const CANDIDATES_SHOWN = 3;

/**
 * Who can be hired now: the spare hires nobody has taken, a few at a time,
 * then generated candidates once the pool has run out.
 */
export function candidatesFor(state: WorldState): Candidate[] {
  const seed = state.world?.seed ?? "agent-city";
  const taken = new Set(Object.keys(state.agents));
  // Two people of one name can't be told apart in a list, a report or a sentence.
  const names = new Set(Object.values(state.agents).map((a) => nameKey(a.profile?.name ?? "")));
  const free = (name: string): boolean => !names.has(nameKey(name));
  const pool: Candidate[] = SPARE_HIRES.filter((h) => !taken.has(h.id) && free(h.name)).map((h) => ({
    id: h.id,
    source: "pool" as const,
    profile: {
      name: h.name,
      role: "staff" as const,
      title: "Intern",
      level: 1,
      traits: h.traits,
      angle: h.angle,
      bio: h.bio,
      voice: VOICES[h.traits[0]],
      look: { ...lookFor(`${seed}|${h.id}`), palette: h.wears },
    },
  }));
  if (pool.length >= CANDIDATES_SHOWN) return pool.slice(0, CANDIDATES_SHOWN);
  const out = [...pool];
  for (let index = 0; out.length < CANDIDATES_SHOWN && index < 500; index++) {
    const candidate = generateCandidate(seed, index);
    if (
      !taken.has(candidate.id) &&
      free(candidate.profile.name) &&
      !out.some((c) => c.profile.name === candidate.profile.name)
    )
      out.push(candidate);
  }
  return out;
}

/** A head for a tower the user founds: the next candidate, promoted to run it. */
export function headFor(candidate: Candidate): AgentProfile {
  return { ...candidate.profile, role: "head", title: "Associate", level: 5 };
}
