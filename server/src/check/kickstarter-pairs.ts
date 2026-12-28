import type { IdeaFields } from "@agent-city/shared";

/**
 * The Kickstarter matched-pair check of the head-to-head (research 66, section 2; decision 313).
 * Each pair is a funded project and an unfunded one in the same subcategory and country, with goals
 * within a quarter of each other, launched within 30 days, both staff picks or neither, each by a
 * creator seen once in the file. Matching cancels what is known to move funding apart from the idea
 * (goal, category, the front-page pick), so a judge that picks the funded one more than half the
 * time is reading something real in the text. 50% is chance.
 */

export interface KickstarterProject {
  id: string;
  name: string;
  blurb: string;
  /** "technology/gadgets": parent and subcategory. */
  category: string;
  country: string;
  goalUsd: number;
  launchedAt: number;
  staffPick: boolean;
  creatorId: string;
  funded: boolean;
}

export const MATCH_PARENTS = ["technology", "design", "games", "food"] as const;
export const MATCH_GOAL_RATIO = 0.25;
export const MATCH_DAYS = 30;

/** One line of the webrobots file, or null when it is not a finished project in scope. */
export function parseProject(line: string): KickstarterProject | null {
  let row: Record<string, unknown>;
  try {
    row = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  const d = (row.data ?? row) as Record<string, unknown>;
  const state = String(d.state ?? "");
  if (state !== "successful" && state !== "failed") return null;
  const category = String(((d.category ?? {}) as Record<string, unknown>).slug ?? "");
  const creator = (d.creator ?? {}) as Record<string, unknown>;
  const goalUsd = Number(d.goal ?? 0) * Number(d.static_usd_rate ?? d.fx_rate ?? 1);
  const project: KickstarterProject = {
    id: String(d.id ?? ""),
    name: String(d.name ?? "").trim(),
    blurb: String(d.blurb ?? "").trim(),
    category,
    country: String(d.country ?? ""),
    goalUsd,
    launchedAt: Number(d.launched_at ?? 0) * 1000,
    staffPick: d.staff_pick === true,
    creatorId: String(creator.id ?? ""),
    funded: state === "successful",
  };
  if (!project.id || !project.creatorId || project.blurb.length < 30 || !(goalUsd > 0)) return null;
  return project;
}

/**
 * Pairs every funded project with the closest unfunded one that matches, each project used once.
 * In id order and by the nearest goal then the nearest launch, so the same file gives the same pairs.
 */
export function matchPairs(
  projects: readonly KickstarterProject[],
  since: number,
): Array<{ funded: KickstarterProject; unfunded: KickstarterProject }> {
  const creators = new Map<string, number>();
  for (const p of projects) creators.set(p.creatorId, (creators.get(p.creatorId) ?? 0) + 1);
  const inScope = projects.filter(
    (p) =>
      p.launchedAt >= since &&
      (MATCH_PARENTS as readonly string[]).includes(p.category.split("/")[0] ?? "") &&
      creators.get(p.creatorId) === 1,
  );
  const byId = (a: KickstarterProject, b: KickstarterProject) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const funded = inScope.filter((p) => p.funded).sort(byId);
  const unfunded = inScope.filter((p) => !p.funded).sort(byId);
  const used = new Set<string>();
  const pairs: Array<{ funded: KickstarterProject; unfunded: KickstarterProject }> = [];
  for (const f of funded) {
    let best: KickstarterProject | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const u of unfunded) {
      if (
        used.has(u.id) ||
        u.category !== f.category ||
        u.country !== f.country ||
        u.staffPick !== f.staffPick
      )
        continue;
      const goalGap = Math.abs(u.goalUsd - f.goalUsd) / f.goalUsd;
      const days = Math.abs(u.launchedAt - f.launchedAt) / 86_400_000;
      if (goalGap > MATCH_GOAL_RATIO || days > MATCH_DAYS) continue;
      const score = goalGap + days / 1000;
      if (score < bestScore) {
        best = u;
        bestScore = score;
      }
    }
    if (best) {
      used.add(best.id);
      pairs.push({ funded: f, unfunded: best });
    }
  }
  return pairs;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The blurb with the project's name taken out (the name alone can be recognised): the whole name,
 * and its brand before a colon, dash or bar ("Oaketa: Electric Lift Storage" gives "Oaketa").
 */
export function stripName(blurb: string, name: string): string {
  const parts = [name, name.split(/\s*[:|–—-]\s+|\s*[:|]\s*/)[0] ?? ""]
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .sort((a, b) => b.length - a.length);
  let out = blurb;
  // Whole words only: a brand "Ion" must leave "station" alone (the code review, decision 320).
  for (const part of parts)
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(part)}(?![\\p{L}\\p{N}])`, "giu"), "it");
  return out.replace(/\s+/g, " ").trim();
}

/** A project as the head-to-head sees it with no rewrite: the stripped blurb and nothing else stated. */
export function blurbIdea(p: KickstarterProject): IdeaFields {
  const sub = p.category.split("/")[1] ?? p.category;
  return {
    title: `A ${sub.replace(/-/g, " ")} project`,
    oneLiner: stripName(p.blurb, p.name).slice(0, 160),
    whoFor: "Not stated.",
    howItWorks: "Not stated.",
    whyNow: "Not stated.",
    firstTest: "Not stated.",
    category: "other",
    claims: [],
  };
}
