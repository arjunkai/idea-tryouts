import { BLOCK_SIZE, generateTown, PITCH, townScene, type WorldState } from "@agent-city/shared";
import { openBounds, rectToWorld } from "../town3d/grid";
import { buildingHeight, KERB, roofY } from "../town3d/heights";
import { keptView } from "../town3d/kept";
import { cameraPosition, fitDistance, homeRig, projectPoint, type Rig, wholeRig } from "../town3d/rig";

/**
 * The town's outline while the 3D town opens (research 44): its open blocks
 * and the things that stand in it, as glass, from the camera the scene will
 * open on, so the town fades in over its own outline instead of over a plain
 * ground. No three.js: the camera's maths (`rig.ts`), the grid (`grid.ts`) and
 * the heights (`heights.ts`) are the ones the 3D town uses. The houses and
 * flats that fill the other lots come with the town itself: they are drawn from
 * seeded rolls inside the 3D build, and copying those rolls here would make a
 * second place that has to change with them.
 */

export interface GhostFace {
  /** SVG points, in pixels. */
  points: string;
  /** Which way it faces, for its shade: the top, or a side facing east-west or north-south. */
  side: "top" | "ew" | "ns";
}

export interface GhostSolid {
  id: string;
  /** The tower's colour, for its tint; null for anything else. */
  colour: string | null;
  faces: GhostFace[];
}

export interface Ghost {
  /** The view it is drawn from: the one the scene opens on. */
  rig: Rig;
  blocks: string[];
  /** Farthest first, so nearer glass is laid over what stands behind it. */
  solids: GhostSolid[];
}

interface Box {
  id: string;
  colour: string | null;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

type P3 = { x: number; y: number; z: number };

export function ghostTown(state: WorldState, width: number, height: number): Ghost | null {
  if (!state.world || state.towerOrder.length === 0 || width < 1 || height < 1) return null;
  const scene = townScene(state);
  const layout = generateTown(state.world.seed, state.towerOrder, state.town.blocks);
  const size = layout.size;
  const bounds = openBounds(scene.blocks, scene.rings);

  // What stands in the town, on the footprints the 3D town gives its things.
  const boxes: Box[] = [];
  for (const spec of scene.towers) {
    if (!spec.plot) continue;
    const at = rectToWorld(size, spec.plot);
    // A tower is drawn a little inside its plot, up to its roof; a building site is its scaffold cage.
    boxes.push(
      spec.buildingSite
        ? { id: spec.towerId, colour: spec.colour, ...at, w: 1.85, d: 1.85, h: KERB + 2.1 }
        : {
            id: spec.towerId,
            colour: spec.colour,
            ...at,
            w: at.w - 0.14,
            d: at.d - 0.14,
            h: roofY(spec.floors),
          },
    );
  }
  for (const b of scene.buildings) {
    const at = rectToWorld(size, b.spec.plot);
    const h = b.stage === "complete" ? buildingHeight(b) : Math.max(0.6, buildingHeight(b) * b.progress);
    boxes.push({ id: b.id, colour: null, ...at, w: at.w - 0.3, d: at.d - 0.3, h: KERB + h });
  }
  for (const plot of Object.values(state.plots)) {
    if (plot.kind !== "pizzeria") continue;
    const at = rectToWorld(size, plot);
    boxes.push({
      id: plot.plotId,
      colour: null,
      ...at,
      w: at.w - 0.3,
      d: at.d - 0.3,
      h: plot.kind === "pizzeria" ? 1.2 : 0.6,
    });
  }
  for (const landmark of scene.landmarks) {
    const at = rectToWorld(size, landmark.plot);
    const open = landmark.id === "town-square" || landmark.plot.kind === "test_site";
    boxes.push({
      id: landmark.id,
      colour: null,
      ...at,
      w: at.w - 0.5,
      d: at.d - 0.5,
      h: open ? KERB + 0.05 : 1.2,
    });
  }

  // The camera the scene opens on: the view kept from a visit to the dashboard, or the home view.
  const aspect = width / height;
  const kept = keptView();
  const rig: Rig = kept
    ? kept.whole
      ? wholeRig(bounds, aspect, kept.rig.az)
      : kept.rig
    : homeRig(bounds, aspect);
  const maxDist = fitDistance(bounds, aspect);
  const eye = cameraPosition(rig, maxDist);
  const toPx = (p: P3): string | null => {
    const s = projectPoint(p, rig, maxDist, aspect);
    return s ? `${(((s.x + 1) / 2) * width).toFixed(1)},${(((1 - s.y) / 2) * height).toFixed(1)}` : null;
  };
  const polygon = (points: P3[]): string | null => {
    const out: string[] = [];
    for (const p of points) {
      const px = toPx(p);
      if (!px) return null;
      out.push(px);
    }
    return out.join(" ");
  };

  const blocks: string[] = [];
  const open = new Set(layout.lots.filter((l) => scene.rings.includes(l.ring)).map((l) => `${l.bx},${l.by}`));
  for (let by = 0; by < scene.blocks; by++) {
    for (let bx = 0; bx < scene.blocks; bx++) {
      if (!open.has(`${bx},${by}`)) continue;
      const mid = rectToWorld(size, { x: bx * PITCH + 1, y: by * PITCH + 1, w: BLOCK_SIZE, h: BLOCK_SIZE });
      const h = BLOCK_SIZE / 2;
      const square = polygon([
        { x: mid.x - h, y: KERB, z: mid.z - h },
        { x: mid.x + h, y: KERB, z: mid.z - h },
        { x: mid.x + h, y: KERB, z: mid.z + h },
        { x: mid.x - h, y: KERB, z: mid.z + h },
      ]);
      if (square) blocks.push(square);
    }
  }

  const solids: GhostSolid[] = [];
  const far = (b: Box): number => (b.x - eye.x) ** 2 + (b.z - eye.z) ** 2;
  for (const b of [...boxes].sort((p, q) => far(q) - far(p))) {
    const x0 = b.x - b.w / 2;
    const x1 = b.x + b.w / 2;
    const z0 = b.z - b.d / 2;
    const z1 = b.z + b.d / 2;
    const y0 = KERB;
    const y1 = Math.max(KERB + 0.05, b.h);
    const faces: GhostFace[] = [];
    // A side is seen when the camera stands on its outer side.
    const sides: Array<{ seen: boolean; side: "ew" | "ns"; pts: P3[] }> = [
      {
        seen: eye.x < x0,
        side: "ew",
        pts: [
          { x: x0, y: y0, z: z0 },
          { x: x0, y: y0, z: z1 },
          { x: x0, y: y1, z: z1 },
          { x: x0, y: y1, z: z0 },
        ],
      },
      {
        seen: eye.x > x1,
        side: "ew",
        pts: [
          { x: x1, y: y0, z: z0 },
          { x: x1, y: y0, z: z1 },
          { x: x1, y: y1, z: z1 },
          { x: x1, y: y1, z: z0 },
        ],
      },
      {
        seen: eye.z < z0,
        side: "ns",
        pts: [
          { x: x0, y: y0, z: z0 },
          { x: x1, y: y0, z: z0 },
          { x: x1, y: y1, z: z0 },
          { x: x0, y: y1, z: z0 },
        ],
      },
      {
        seen: eye.z > z1,
        side: "ns",
        pts: [
          { x: x0, y: y0, z: z1 },
          { x: x1, y: y0, z: z1 },
          { x: x1, y: y1, z: z1 },
          { x: x0, y: y1, z: z1 },
        ],
      },
    ];
    for (const s of sides) {
      if (!s.seen) continue;
      const pts = polygon(s.pts);
      if (pts) faces.push({ points: pts, side: s.side });
    }
    const top = polygon([
      { x: x0, y: y1, z: z0 },
      { x: x1, y: y1, z: z0 },
      { x: x1, y: y1, z: z1 },
      { x: x0, y: y1, z: z1 },
    ]);
    if (top) faces.push({ points: top, side: "top" });
    if (faces.length > 0) solids.push({ id: b.id, colour: b.colour, faces });
  }
  return { rig, blocks, solids };
}
