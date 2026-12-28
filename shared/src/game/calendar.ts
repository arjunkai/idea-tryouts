import { BALANCE } from "./balance";

/**
 * The cosmetic calendar. It moves only when rounds
 * run, never with the real clock: 1 round = 1 week, 1 season = 1 quarter,
 * 4 seasons = 1 fiscal year. "Week 7 · Q2 · FY1" is the seventh round of the
 * second season.
 */
export interface CalendarDate {
  /** The round number this date stands for, from 1. */
  round: number;
  /** Week within the quarter, from 1. */
  week: number;
  /** Season number since the town was founded, from 1. */
  season: number;
  quarter: number;
  year: number;
  /** The last week of the quarter: the season ends when this round does. */
  lastWeek: boolean;
}

export function calendarFor(roundNumber: number, seasonLength: number = BALANCE.season.length): CalendarDate {
  const round = Math.max(1, Math.floor(roundNumber));
  const season = Math.floor((round - 1) / seasonLength) + 1;
  const week = ((round - 1) % seasonLength) + 1;
  return {
    round,
    week,
    season,
    quarter: ((season - 1) % BALANCE.season.seasonsPerYear) + 1,
    year: Math.floor((season - 1) / BALANCE.season.seasonsPerYear) + 1,
    lastWeek: week === seasonLength,
  };
}

/** "Season 2, round 7 of 10": the words the pages use. It was "Week 7 · Q2 · FY1" (decision 587). */
export function calendarLabel(date: CalendarDate): string {
  return `${seasonLabel(date.season)}, round ${date.week} of ${BALANCE.season.length}`;
}

/** "Season 2", for report titles. */
export function seasonLabel(season: number): string {
  return `Season ${season}`;
}

/** The first and last round numbers of a season. */
export function seasonRounds(
  season: number,
  seasonLength: number = BALANCE.season.length,
): { first: number; last: number } {
  return { first: (season - 1) * seasonLength + 1, last: season * seasonLength };
}

/**
 * The week the town is in: the round that is running, or the next one to
 * play. Nothing happens while the user is away, so it is always "Monday
 * morning", never "you've been gone 30 days".
 */
export function currentWeek(roundsStarted: number, running: boolean): CalendarDate {
  return calendarFor(running ? roundsStarted : roundsStarted + 1);
}
