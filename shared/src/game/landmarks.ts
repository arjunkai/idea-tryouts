/**
 * Landmarks that are only scenery (the owner, 2026-12-20; decision 430): drawn in the 3D town as
 * the town grows, but not things to click, point at or name, and not drawn on the 2D map. The
 * Grader lab (its rooms) and the test site (ideas in testing) are places with something in them,
 * so they stay things.
 */
export const SCENERY_LANDMARKS: ReadonlySet<string> = new Set([
  "town-hall",
  "data-centre",
  "town-square",
  "stadium",
  "skyline",
]);

export function isScenery(landmarkId: string): boolean {
  return SCENERY_LANDMARKS.has(landmarkId);
}
