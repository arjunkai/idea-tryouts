import {
  type BuildingState,
  buildingSpecFor,
  CATEGORY_IDS,
  type CategoryId,
  freeLots,
  ROOF_STYLES,
  type RoofStyle,
  type TownLayout,
  type WorldState,
} from "@agent-city/shared";

/**
 * Built ideas for a look pass: one finished building of every kind, one of every roof style and
 * one at every stage of construction, on the free lots nearest the middle of the town.
 *
 * No world in the repository holds more than one built idea, so a pass over the models never saw
 * most of them. These are never events and
 * never saved: a development build adds them to the page's own copy of the world
 * (`town3dLook.specimens()` in the console), and a reload takes them away.
 */

const STAGES: Array<{ stage: BuildingState["stage"]; progress: number }> = [
  { stage: "surveyed", progress: 0.1 },
  { stage: "foundation", progress: 0.3 },
  { stage: "frame", progress: 0.6 },
  { stage: "facade", progress: 0.8 },
];

/** What is asked for, in the order it is stood: every kind finished, then the roofs, then the stages. */
export function specimenList(): Array<{
  key: string;
  category: CategoryId;
  roofStyle?: RoofStyle;
  stage: BuildingState["stage"];
  progress: number;
}> {
  return [
    ...CATEGORY_IDS.map((category) => ({
      key: category,
      category,
      stage: "complete" as const,
      progress: 1,
    })),
    ...ROOF_STYLES.map((roofStyle) => ({
      key: `roof-${roofStyle}`,
      category: "other" as CategoryId,
      roofStyle,
      stage: "complete" as const,
      progress: 1,
    })),
    ...STAGES.map((s) => ({ key: `stage-${s.stage}`, category: "retail" as CategoryId, ...s })),
  ];
}

/**
 * The specimens as buildings, each on a lot of its own: lots of two cells or more first, nearest
 * the middle first, clear of every plot and of what is already built. Fewer than the list where
 * the open rings have no room.
 */
export function specimenBuildings(state: WorldState, layout: TownLayout): BuildingState[] {
  const taken = [
    ...Object.values(state.plots).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
    ...Object.values(state.buildings).map((b) => b.spec.plot),
  ];
  const mid = (layout.size - 1) / 2;
  const far = (lot: { x: number; y: number; w: number; h: number }): number =>
    Math.hypot(lot.x + (lot.w - 1) / 2 - mid, lot.y + (lot.h - 1) / 2 - mid);
  const lots = freeLots(layout, state.town.rings, taken).sort(
    (a, b) => Number(b.w * b.h >= 2) - Number(a.w * a.h >= 2) || far(a) - far(b) || a.id.localeCompare(b.id),
  );
  const towerId = state.towerOrder[0] ?? "";
  const out: BuildingState[] = [];
  for (const [i, want] of specimenList().entries()) {
    const lot = lots[i];
    if (!lot) break;
    const spec = buildingSpecFor({
      worldSeed: state.world?.seed ?? "",
      ideaId: `specimen-${want.key}`,
      title: want.key,
      category: want.category,
      towerId,
      lot,
      layout,
      choices: want.roofStyle ? { roofStyle: want.roofStyle } : undefined,
    });
    out.push({
      id: spec.buildingId,
      spec,
      stage: want.stage,
      progress: want.progress,
      plannedAt: 0,
      plannedRound: 0,
      completedAt: want.stage === "complete" ? 0 : null,
      lastActivityAt: 0,
    });
  }
  return out;
}
