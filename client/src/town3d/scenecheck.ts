import { type TownLayout, townScene, type WorldState } from "@agent-city/shared";
import { rectToWorld } from "./grid";
import type { ScooterSpot } from "./rides";
import type { Rig } from "./rig";

/**
 * `window.sceneCheck`, the hook a script that looks over the scene reads: every kind of thing the
 * town can draw, every state it can be in, and a camera a script can aim. Development builds only
 * (the owner's yes, 2026-12-23): `Town3D.tsx` loads this file behind `import.meta.env.DEV`, so the
 * built app has none of it. It changes this page's copy of the world and never saves anything.
 */

/** The parts of the town's look tools it works with (`town3dLook` in `Town3D.tsx`). */
export interface SceneTools {
  go: (to: Rig) => void;
  rig: () => Rig | undefined;
  anchors: () => Record<string, { x: number; z: number; w: number; d: number; height: number }>;
  specimens: () => Array<{ id: string; x: number; z: number }>;
  layout: () => TownLayout | null;
  world: () => WorldState;
  spots: () => readonly ScooterSpot[];
  redraw: () => void;
}

interface Place {
  x: number;
  z: number;
  /** How wide it is on the ground, in cells. */
  wide: number;
  /** The compass angle it is best seen from, when that is not the home view's. */
  az?: number;
}

/** The view people open on turns the town this far. */
const AZ = 0.62;
/** From outside the towers looking in: from the home view's side a tower hides whatever stands behind it. */
const outward = (at: { x: number; z: number }): number =>
  Math.hypot(at.x, at.z) > 1 && Math.hypot(at.x, at.z) < 12 ? Math.atan2(at.x, at.z) : AZ;
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const SETTINGS: Readonly<Record<string, string>> = { time: "town.dayNight", season: "town.season" };

export function sceneCheck(tools: SceneTools) {
  const home = tools.rig();
  const places = (): Map<string, Place> => {
    const out = new Map<string, Place>();
    const world = tools.world();
    const layout = tools.layout();
    for (const b of tools.specimens())
      out.set(b.id.replace(/^.*specimen-/, "built "), { x: b.x, z: b.z, wide: 2 });
    for (const b of Object.values(world.buildings)) {
      const name = b.spec.buildingId.replace(/^.*specimen-/, "built ");
      if (layout && !out.has(name)) {
        const at = rectToWorld(layout.size, b.spec.plot);
        out.set(name, { x: at.x, z: at.z, wide: Math.max(at.w, at.d) });
      }
    }
    const people = new Set(Object.keys(world.agents));
    let person = false;
    for (const [id, a] of Object.entries(tools.anchors())) {
      if (people.has(id)) {
        if (!person) out.set("person at a desk", { x: a.x, z: a.z, wide: 1.2 });
        person = true;
      } else if (!id.startsWith("idea:") && !id.includes("specimen-"))
        out.set(id, { x: a.x, z: a.z, wide: Math.max(a.w, a.d) });
    }
    if (layout) {
      for (const landmark of townScene(world).landmarks) {
        const at = rectToWorld(layout.size, landmark.plot);
        out.set(landmark.id, { x: at.x, z: at.z, wide: Math.max(at.w, at.d) });
      }
      // One lot of every use the ground is drawn with, the nearest open one that nothing stands on.
      const used = Object.values(world.buildings).map((b) => b.spec.plot);
      for (const lot of layout.lots) {
        const name = `lot ${lot.ambient ?? "plain"}`;
        if (out.has(name) || !world.town.rings.includes(lot.ring)) continue;
        if (used.some((r) => r.x === lot.x && r.y === lot.y)) continue;
        const at = rectToWorld(layout.size, lot);
        out.set(name, { x: at.x, z: at.z, wide: Math.max(at.w, at.d) });
      }
    }
    return out;
  };
  return {
    kinds: async (): Promise<string[]> => {
      const first = [...places().keys()];
      await wait(900);
      return [...new Set([...first, ...places().keys()])];
    },
    states: { time: ["day", "dusk", "night"], season: ["summer", "autumn", "winter", "spring"] },
    set: async (name: string, value: string): Promise<void> => {
      const key = SETTINGS[name];
      if (!key) return;
      tools.world().settings[key] = value;
      tools.redraw();
      await wait(900);
    },
    look: async (kind: string, view: "near" | "far") => {
      const at = places().get(kind);
      if (!at) return false;
      const dist = view === "near" ? Math.max(9, at.wide * 3.4) : 40;
      tools.go({ tx: at.x, tz: at.z, dist, az: view === "near" ? (at.az ?? outward(at)) : AZ, tilt: 0 });
      await wait(700);
      const side = view === "near" ? 420 : 200;
      return {
        x: innerWidth / 2 - side / 2,
        y: innerHeight / 2 - side * 0.55,
        width: side,
        height: side * 0.9,
      };
    },
    home: async (): Promise<void> => {
      if (home) tools.go(home);
      await wait(900);
    },
    positions: () =>
      tools.spots().map((s) => ({
        id: s.id,
        x: s.x,
        y: s.z,
        height: s.y,
        heading: (Math.atan2(s.dx, s.dz) * 180) / Math.PI,
      })),
  };
}
