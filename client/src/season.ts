/**
 * Which season the town is drawn in (decision 160): by the date where the browser is, or one the
 * user holds. No three.js here: the home screen reads the setting from the main chunk, and the
 * colours are `town3d/seasons.ts`.
 */

export type Season = "spring" | "summer" | "autumn" | "winter";
export const SEASON_SETTINGS = ["date", "spring", "summer", "autumn", "winter"] as const;
export type SeasonSetting = (typeof SEASON_SETTINGS)[number];

/**
 * Time zones south of the equator far enough for the seasons to be the other way round. A time
 * zone is all a page knows of where it is, and asks nobody for more.
 */
const SOUTHERN_PREFIXES = ["Australia/", "Antarctica/", "America/Argentina/"];
const SOUTHERN_ZONES = new Set([
  // Argentina as browsers name it: ICU keeps the older ids, which have no "Argentina/" in them.
  "America/Buenos_Aires",
  "America/Cordoba",
  "America/Mendoza",
  "America/Catamarca",
  "America/Jujuy",
  "America/Rosario",
  // Further south than about ten degrees in South America, Africa and the Pacific.
  "America/La_Paz",
  "America/Lima",
  "America/Campo_Grande",
  "America/Cuiaba",
  "America/Bahia",
  "Africa/Lubumbashi",
  "Indian/Antananarivo",
  "Pacific/Port_Moresby",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "Pacific/Fiji",
  "Pacific/Noumea",
  "Pacific/Tongatapu",
  "America/Santiago",
  "America/Sao_Paulo",
  "America/Montevideo",
  "America/Asuncion",
  "Atlantic/Stanley",
  "Africa/Johannesburg",
  "Africa/Maputo",
  "Africa/Windhoek",
  "Africa/Harare",
  "Africa/Lusaka",
  "Africa/Gaborone",
  "Africa/Maseru",
  "Africa/Mbabane",
  "Indian/Mauritius",
  "Indian/Reunion",
]);

/** Whether a time zone is in the southern hemisphere, where December is summer. */
export function isSouthernZone(timeZone: string): boolean {
  return SOUTHERN_ZONES.has(timeZone) || SOUTHERN_PREFIXES.some((p) => timeZone.startsWith(p));
}

const ORDER: Season[] = ["winter", "spring", "summer", "autumn"];

/**
 * The season by the calendar, as meteorologists count them: whole months, winter being December
 * to February in the north and June to August in the south. `month` is 0 for January.
 */
export function seasonOfMonth(month: number, southern: boolean): Season {
  const m = (((month + (southern ? 6 : 0)) % 12) + 12) % 12;
  return ORDER[Math.floor(((m + 1) % 12) / 3)] as Season;
}

/** The season to draw: the one the setting holds, or the date's. */
export function seasonFor(setting: unknown, month: number, timeZone: string): Season {
  if (setting === "spring" || setting === "summer" || setting === "autumn" || setting === "winter")
    return setting;
  return seasonOfMonth(month, isSouthernZone(timeZone));
}
