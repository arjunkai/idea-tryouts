import type { TraitId } from "../content/traits";
import { TRAITS } from "../content/traits";
import { BALANCE } from "./balance";

/**
 * XP, levels and titles. Pure functions.
 *
 * A level comes from XP by itself. A title ("rank") comes by itself too, once
 * its rule is met: a level and a recent-quality bar (decision 578; the user
 * used to approve each one). A bigger notebook comes with every level. A title brings no habit any
 * more: what a habit does was tried on 2026-12-27, and none makes an idea better (decision 627).
 */

/** XP needed to go from level L to L + 1. */
export function xpToNext(level: number): number {
  return Math.round(BALANCE.xp.base * level ** BALANCE.xp.exponent);
}

export const TITLES: ReadonlyArray<{ level: number; title: string }> = BALANCE.titles;

/** The title a level would carry if the quality bar were always met. */
export function titleForLevel(level: number): string {
  let title = "Intern";
  for (const t of TITLES) if (level >= t.level) title = t.title;
  return title;
}

/** 0 for Intern up to 6 for Director; unknown titles count as Intern. */
export function titleRank(title: string): number {
  const index = TITLES.findIndex((t) => t.title === title);
  return index === -1 ? 0 : index;
}

export function nextTitle(title: string): { level: number; title: string } | null {
  return TITLES[titleRank(title) + 1] ?? null;
}

export function previousTitle(title: string): { level: number; title: string } | null {
  const rank = titleRank(title);
  return rank > 0 ? (TITLES[rank - 1] ?? null) : null;
}

/** XP earned inside the current level, and what the level needs. */
export function xpIntoLevel(agent: { startLevel: number; level: number; xp: number }): {
  into: number;
  need: number;
} {
  let spent = 0;
  for (let l = agent.startLevel; l < agent.level; l++) spent += xpToNext(l);
  return { into: Math.max(0, agent.xp - spent), need: xpToNext(agent.level) };
}

/** The level an agent stands at after gaining `gain` XP. */
export function levelAfterGain(
  agent: { startLevel: number; level: number; xp: number },
  gain: number,
): number {
  let level = agent.level;
  let available = xpIntoLevel(agent).into + gain;
  while (available >= xpToNext(level)) {
    available -= xpToNext(level);
    level += 1;
  }
  return level;
}

/** Notebook capacity: 20 lessons, plus 2 per level. */
export function notebookCapacity(level: number): number {
  return BALANCE.notebook.base + BALANCE.notebook.perLevel * level;
}

export type PromotionBlock = "top_title" | "level" | "too_few_ideas" | "quality";

export interface PromotionStatus {
  eligible: boolean;
  next: { level: number; title: string } | null;
  /** Why not, when not eligible. */
  blockedBy: PromotionBlock | null;
  /** Mean office-vote score over the recent ideas the bar looked at. */
  recentQuality: number | null;
  qualityBar: number;
}

/** Whether the next title is reached: its level, and a recent-quality bar. */
export function promotionStatus(agent: {
  level: number;
  title: string;
  recentScores: readonly number[];
}): PromotionStatus {
  const next = nextTitle(agent.title);
  const recent = agent.recentScores.slice(-BALANCE.promotion.recentIdeas);
  const recentQuality = recent.length > 0 ? recent.reduce((s, x) => s + x, 0) / recent.length : null;
  const base = { next, recentQuality, qualityBar: BALANCE.promotion.qualityBar };
  if (!next) return { ...base, eligible: false, blockedBy: "top_title" };
  if (agent.level < next.level) return { ...base, eligible: false, blockedBy: "level" };
  if (recent.length < BALANCE.promotion.minIdeas || recentQuality === null)
    return { ...base, eligible: false, blockedBy: "too_few_ideas" };
  if (recentQuality < BALANCE.promotion.qualityBar) return { ...base, eligible: false, blockedBy: "quality" };
  return { ...base, eligible: true, blockedBy: null };
}

/** Pairs of agents on one team whose traits clash. */
export function traitClashes(
  team: ReadonlyArray<{ id: string; traits: readonly TraitId[] }>,
): Array<{ a: string; b: string; traitA: TraitId; traitB: TraitId }> {
  const out: Array<{ a: string; b: string; traitA: TraitId; traitB: TraitId }> = [];
  for (let i = 0; i < team.length; i++) {
    for (let j = i + 1; j < team.length; j++) {
      const a = team[i] as (typeof team)[number];
      const b = team[j] as (typeof team)[number];
      for (const traitA of a.traits) {
        const traitB = b.traits.find((t) => TRAITS[traitA].clashesWith.includes(t));
        if (traitB) {
          out.push({ a: a.id, b: b.id, traitA, traitB });
          break;
        }
      }
    }
  }
  return out;
}
