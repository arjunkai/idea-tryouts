/**
 * The app's addresses (research 31, part 3). The hash routes stay as they
 * were; what changes is the default and one meaning. On a window at least
 * 900 px wide with a mouse, the empty address, an unknown one and
 * `#/town[/<id>]` are the town, with that thing selected. Anywhere else
 * the app is the dashboard: `#/town` is its Town page (the 2D map), and the
 * empty address opens the dashboard page used last.
 */

/** The board with its rounds to rate open: what "rounds wait for your ratings" links to. */
export const RATE = "rate";

export const PAGE_IDS = [
  "round",
  "briefs",
  "agents",
  "town",
  "board",
  "myideas",
  "lab",
  "usage",
  "settings",
  "how",
] as const;
export type PageId = (typeof PAGE_IDS)[number];

export type Route =
  | { view: "home"; select: string | null }
  | { view: "page"; page: PageId; param: string | null };

/** The window the town is home in: wide enough for a 360 px sheet beside the scene, and a mouse. */
export const TOWN_HOME_QUERY = "(min-width: 900px) and (pointer: fine)";
let webgl: boolean | null = null;
/** Whether this browser can draw the 3D town at all. Asked once. */
export function webglWorks(): boolean {
  if (webgl === null) {
    try {
      webgl = document.createElement("canvas").getContext("webgl2") !== null;
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

const isPage = (id: string | undefined): id is PageId => PAGE_IDS.includes(id as PageId);

/**
 * Pages that went into another (decision 561): every old address, a link kept somewhere, and the last page a browser
 * saved lead to where that page's content is now. Each says the page and, from the old parameter, the new one.
 */
type Now = readonly [page: PageId, param: string | null];
const MOVED: Readonly<Record<string, (param: string | null) => Now>> = {
  office: (id) => ["agents", id],
  staff: (id) => ["agents", id],
  // What the agents know about you is a setting; the town's level and the mayor's card are in the town's own card.
  profile: (part) => (part === "level" || part === "mayor" ? ["town", null] : ["settings", "about"]),
  // Whose they are goes with them: a person's, a round's, an AI's.
  calls: (id) => ["usage", id ? `calls:${id}` : "calls"],
  // Comparing is part of what is saved; a round's ideas compared two at a time keep an address of their own.
  decide: (round) => ["myideas", round ? `round:${round}` : "compare"],
  // Rounds are rated where they are.
  board: (id) => (id === RATE ? ["round", RATE] : ["board", id]),
  // A week's report is on its round, a season's among the seasons.
  reports: (id) => ["round", id ? `report:${id}` : "seasons"],
};
const placeNow = (
  id: string | undefined,
  param: string | null,
): readonly [string | undefined, string | null] =>
  id !== undefined && Object.hasOwn(MOVED, id)
    ? (MOVED[id] as (p: string | null) => Now)(param)
    : [id, param];

/** A part of an address, decoded; a stray "%" from a cut-off link is kept as typed instead of failing. */
function decodePart(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The dashboard's page an address names; for one that names none of them, or Settings, the page of rounds. */
export function pageOf(hash: string | null): { page: PageId; param: string | null } {
  const [, first, raw] = (hash ?? "").split("/");
  const [page, param] = placeNow(first, decodePart(raw));
  return isPage(page) && !NOT_LAST.has(page) ? { page, param } : { page: "round", param: null };
}
/**
 * What "Dashboard" never opens. The town is where it is pressed. Settings has one way out, back to where it was opened:
 * opened from the town, Settings, Back and Dashboard led round and round.
 */
const NOT_LAST: ReadonlySet<PageId> = new Set<PageId>(["town", "settings"]);

/** The page an idea was opened from: closing it leads back there, not to a page nobody was on (a tester, 2026-12-24). */
let openedFrom = "";
/** The address before the grades were explained: a link to that page stands on most of the others. */
let gradesFrom = "";
/** The address Settings was opened from: its menu has one way out, back to there. */
let settingsFrom = "";
let last = "";
export const gradesOpenedFrom = (): string => gradesFrom;
export const settingsOpenedFrom = (): string => settingsFrom || "#/round";
export function sawAddress(hash: string): void {
  if (hash.startsWith("#/settings")) {
    if (!last.startsWith("#/settings")) settingsFrom = last || "#/round";
    last = hash;
    return;
  }
  if (hash.startsWith("#/lab")) {
    if (!last.startsWith("#/lab")) gradesFrom = last;
    last = hash;
    return;
  }
  last = hash;
  if (!/^#\/board\/./.test(hash) && isPage(placeNow(hash.split("/")[1], null)[0])) openedFrom = hash;
}
export const ideaOpenedFrom = (): string => openedFrom;

/**
 * The page an address shows, where one place holds several: People has its list, who graded whom and each person.
 * Another one opens at its top and says its name, as any page does.
 */
export function pageWithin(page: PageId | null, param: string | null): string {
  if (page === null) return "";
  if (param === null || param.startsWith("at:")) return page;
  if (page === "agents") return `agents/${param}`;
  // An open idea is a page of its own, the same one for every idea: going from one to the next opens nothing anew.
  if (page === "board") return "board/idea";
  if (page === "myideas") return param === "compare" ? "myideas/compare" : page;
  return page === "usage" && /^(add|calls)/.test(param) ? `usage/${param}` : page;
}

export function parseRoute(hash: string, townHome: boolean, lastPage: string | null): Route {
  // Anything after the id is ignored: an old "Look in" address (`#/town/<id>/in`) opens that thing.
  const [, first, raw] = hash.split("/");
  const [page, param] = placeNow(first, decodePart(raw));
  if (page === "town" && townHome) return { view: "home", select: param };
  if (page === "town") return { view: "page", page, param };
  if (isPage(page)) return { view: "page", page, param };
  return townHome ? { view: "home", select: null } : { view: "page", ...pageOf(lastPage) };
}

/**
 * Changes the address without a new history entry: a glance at a thing in the town is not a place to
 * go Back to. The entry keeps its place among the ones shown (`useRoute` in App.tsx): the browser's own
 * `location.replace` drops it, and undoing the change then stepped Back out of the town.
 */
export function replaceAddress(hash: string): void {
  if (location.hash === hash) return;
  history.replaceState(history.state, "", hash);
  // As the browser says it for any other change: after what made it is done.
  window.setTimeout(() => window.dispatchEvent(new HashChangeEvent("hashchange")), 0);
}

/** Kept in the browser: the Dashboard button opens the page last used (`#/round` the first time). */
const LAST_PAGE_KEY = "agentCity.lastPage";

export function readLastPage(): string | null {
  try {
    return localStorage.getItem(LAST_PAGE_KEY);
  } catch {
    return null;
  }
}

export function rememberPage(route: Route): void {
  if (route.view !== "page" || NOT_LAST.has(route.page)) return;
  try {
    localStorage.setItem(
      LAST_PAGE_KEY,
      route.param ? `#/${route.page}/${encodeURIComponent(route.param)}` : `#/${route.page}`,
    );
  } catch {
    // A browser that refuses storage opens the Round page each time; nothing else depends on it.
  }
}

/** Where the Dashboard button goes. */
export function dashboardHref(lastPage: string | null): string {
  const { page, param } = pageOf(lastPage);
  return param ? `#/${page}/${encodeURIComponent(param)}` : `#/${page}`;
}
