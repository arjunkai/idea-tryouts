/**
 * Whose picture a person has (the new look, 2026-12-25). Everybody the app comes with has their own. Somebody hired later
 * gets one of forty spare faces: five for each of the eight colour sets a new person is made with, so the face wears the
 * coat and hat of its figure in the town. The same person always has the same one, and nobody has an empty place.
 */
const OWN = new Set(
  (
    "abena-sarpong ade-balogun amara-diallo bea-okonkwo clara-bianchi coin-flip-colin dara-novak desmond-ruiz " +
    "felix-andersson generous-gary gus-whitlock hamid-farouk hana-yilmaz harsh-hattie ines-carvalho ines-moreau " +
    "ingrid-solberg june-castellanos kwame-asante lena-hoffmann leon-fischer linus-okafor-byrne marcus-reid " +
    "margot-achebe mei-tanaka noor-haddad otis-mbeki pip-lindqvist priya-ramanathan rafi-castell-moore " +
    "rory-gallagher-nwosu rosa-kim sam-oyelaran sofia-petrova teo-marchetti test-pilot-tess theo-lambert " +
    "tomasz-wren yusuf-demir"
  ).split(" "),
);
/** The coats of the eight sets a new person's look is picked from (`PALETTES` in the hiring rules; a test holds the two together). */
export const SPARE_COATS = [
  "#c8643c",
  "#3b6fd4",
  "#2f5d3a",
  "#6a3fa0",
  "#1f9c9c",
  "#d9a441",
  "#7a1f33",
  "#8a8f98",
];
const EACH = 5;

const numberOf = (text: string): number => {
  let n = 7;
  for (const c of text) n = (n * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return n;
};

/** The name of the picture: `null` is a judge, a grey figure. */
export function faceName(id: string | null, coat?: string): string {
  if (id === null) return "judge";
  if (OWN.has(id)) return id;
  const n = numberOf(id);
  const set = SPARE_COATS.indexOf(coat ?? "");
  return `spare-${set >= 0 ? set : n % SPARE_COATS.length}-${Math.floor(n / SPARE_COATS.length) % EACH}`;
}

export const hasOwnFace = (id: string): boolean => OWN.has(id);
