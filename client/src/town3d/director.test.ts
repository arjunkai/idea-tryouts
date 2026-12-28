import { describe, expect, it } from "vitest";
import {
  clearAz,
  NEAR_TILT,
  nextShot,
  RIDE_HIGH,
  RIDE_TILT,
  rideAz,
  SHOT_MS,
  type Shot,
  shotOver,
  shotRig,
  TOWER_FILL,
  TOWER_TILT,
  TURN,
  towerFraming,
  towersMiddle,
  watchTowers,
} from "./director";
import { elevationOf, FOV, HOME_AZ, MIN_DIST, projectPoint, type Rig } from "./rig";

const rider = (id: string, speed = 2) => ({ id, x: 10, z: 5, dx: 0, dz: -1, speed });
const wide: Rig = { tx: 20, tz: 20, dist: 60, az: 0.62 };

/** Every shot a director would cut to over n cuts, from the first. */
function run(n: number, subjects: Parameters<typeof nextShot>[2], still = false): Shot[] {
  const shots: Shot[] = [];
  let prev: Shot | null = null;
  for (let i = 0; i < n; i++) {
    prev = nextShot(prev, i * 20_000, subjects, still);
    shots.push(prev);
  }
  return shots;
}

describe("watch mode's director (decision 248)", () => {
  it("opens on the whole town as it was seen, then a tower, a ride, another tower and the town's middle", () => {
    const shots = run(9, { towers: ["claude", "ollama"], riders: [rider("d1")] });
    expect(shots.map((s) => s.kind)).toEqual([
      "wide",
      "tower",
      "ride",
      "tower",
      "near",
      "tower",
      "ride",
      "tower",
      "near",
    ]);
    expect(shots.every((s) => s.length >= 9_000)).toBe(true);
    // The tower shots take the towers in turn.
    expect(shots.filter((s) => s.kind === "tower").map((s) => s.subject)).toEqual([
      "claude",
      "ollama",
      "claude",
      "ollama",
    ]);
    expect(shots.find((s) => s.kind === "ride")?.subject).toBe("d1");
    // It goes on from the side the town was looked at from: no cut as it begins.
    expect(nextShot(null, 0, { towers: [], riders: [] }, false, 2.2).az).toBe(2.2);
  });

  it("skips a shot with nothing to show: no ride without a scooter on the move, none under Still view", () => {
    expect(run(6, { towers: ["mock"], riders: [rider("d1", 0)] }).map((s) => s.kind)).not.toContain("ride");
    expect(run(6, { towers: ["mock"], riders: [rider("d1")] }, true).map((s) => s.kind)).not.toContain(
      "ride",
    );
    expect(run(4, { towers: [], riders: [] }).map((s) => s.kind)).toEqual(["wide", "near", "near", "near"]);
  });

  it("ends a shot when its time is up or what it follows has gone", () => {
    const ride: Shot = { kind: "ride", subject: "d1", start: 0, length: SHOT_MS.ride, az: 0, n: 3 };
    expect(shotOver(ride, 1_000, { towers: [], riders: [rider("d1")] })).toBe(false);
    // One that arrives at once is no reason to cut a shot that has hardly begun.
    expect(shotOver(ride, 1_000, { towers: [], riders: [] })).toBe(false);
    expect(shotOver(ride, 7_000, { towers: [], riders: [] })).toBe(true);
    expect(shotOver(ride, SHOT_MS.ride, { towers: [], riders: [rider("d1")] })).toBe(true);
    const tower: Shot = { kind: "tower", subject: "groq", start: 0, length: SHOT_MS.tower, az: 0, n: 1 };
    expect(shotOver(tower, 1_000, { towers: ["mock"], riders: [] })).toBe(true);
  });

  it("follows a scooter from one side and from above, a little each frame, and stays when it has arrived", () => {
    const shot: Shot = { kind: "ride", subject: "d1", start: 0, length: SHOT_MS.ride, az: 1.4, n: 1 };
    const first = shotRig(shot, 0, { wide, rider: rider("d1") }, false);
    expect(first).toMatchObject({ tx: 10, tz: 5, az: 1.4, tilt: RIDE_TILT });
    const on = shotRig(shot, 16, { wide, rider: { ...rider("d1"), z: 4 }, last: first, delta: 0.016 }, false);
    expect(on.az).toBe(1.4);
    expect(on.tz).toBeLessThan(5);
    expect(on.tz).toBeGreaterThan(4.8);
    expect(shotRig(shot, 32, { wide, rider: null, last: on, delta: 0.016 }, false)).toEqual(on);
  });

  it("looks from higher up while something stands between, and comes down again, both by and by", () => {
    const shot: Shot = { kind: "ride", subject: "d1", start: 0, length: SHOT_MS.ride, az: 0, n: 1 };
    let last = shotRig(shot, 0, { wide, rider: rider("d1") }, false);
    const step = (hidden: boolean) => {
      const next = shotRig(shot, 0, { wide, rider: rider("d1"), hidden, last, delta: 1 / 30 }, false);
      expect(Math.abs((next.tilt ?? 0) - (last.tilt ?? 0))).toBeLessThan(0.05);
      last = next;
    };
    for (let k = 0; k < 60; k++) step(true);
    expect(last.tilt).toBeCloseTo(RIDE_HIGH, 1);
    for (let k = 0; k < 60; k++) step(false);
    expect(last.tilt).toBeCloseTo(RIDE_TILT, 1);
  });

  it("takes the side with the least before the way the scooter is going", () => {
    const from = rider("d1");
    expect(rideAz(from, undefined)).toBeCloseTo(HOME_AZ);
    // A wall along the whole of the first two sides; from the third everything is seen.
    const third = HOME_AZ + Math.PI;
    expect(rideAz(from, (_, az) => Math.abs(az - third) < 0.01)).toBeCloseTo(third);
    // Seen now and lost further on is worth less than seen all the way.
    expect(rideAz(from, (at, az) => az > HOME_AZ + 4 || at.z > 3)).toBeCloseTo(HOME_AZ + 1.5 * Math.PI);
  });

  it("shows the towers together from near, lower than the whole town, never further off than that", () => {
    const places = [
      { x: 0, z: 0 },
      { x: 6, z: 0 },
      { x: 3, z: 6 },
    ];
    expect(towersMiddle([])).toBeNull();
    expect(towersMiddle(places)).toMatchObject({ x: 3, z: 2 });
    const shot: Shot = { kind: "near", subject: null, start: 0, length: SHOT_MS.near, az: 1, n: 3 };
    const r = shotRig(shot, 2_000, { wide, places }, false);
    expect(r).toMatchObject({ tx: 3, tz: 2, tilt: NEAR_TILT });
    expect(r.dist).toBeLessThan(wide.dist * 0.71);
    expect(r.az).toBeGreaterThan(1);
    const spread = places.map((p) => ({ x: p.x * 20, z: p.z * 20 }));
    expect(shotRig(shot, 0, { wide, places: spread }, false).dist).toBeCloseTo(wide.dist * 0.7, 6);
    // Nothing built yet: the whole town.
    expect(shotRig(shot, 0, { wide }, false).dist).toBe(wide.dist);
  });

  it("turns slowly on the wide and tower shots, and stands still under Still view", () => {
    const tower: Shot = { kind: "tower", subject: "mock", start: 0, length: SHOT_MS.tower, az: 1, n: 1 };
    const moving = shotRig(tower, 5_000, { wide, place: { x: 3, z: 4 } }, false);
    const still = shotRig(tower, 5_000, { wide, place: { x: 3, z: 4 } }, true);
    // Aimed past the tower, on the far side from the camera, so the tower's middle is the window's.
    const past = { x: 3 - moving.tx, z: 4 - moving.tz };
    expect(past.x * Math.sin(moving.az) + past.z * Math.cos(moving.az)).toBeGreaterThan(1.6);
    expect(moving.az).toBeGreaterThan(1);
    expect(moving.az - 1).toBeLessThan(0.5);
    expect(still.az).toBe(1);
    const w: Shot = { kind: "wide", subject: null, start: 0, length: SHOT_MS.wide, az: 0.4, n: 0 };
    expect(shotRig(w, 10_000, { wide }, false).dist).toBe(wide.dist);
  });

  it("looks only at towers with a place in the town", () => {
    expect(watchTowers(["a", "b", "c"], (id) => id !== "b")).toEqual(["a", "c"]);
  });
});

describe("watch mode's tower shot: the tower whole, in the middle, from a clear side", () => {
  const MAX = 80;
  const frame = (aspect: number) => ({ aspect, maxDist: MAX });
  /** The share of the window a tower's box takes, and where its middle lands, for a shot from `az`. */
  function seen(
    place: { x: number; z: number; height: number; w: number; d: number },
    az: number,
    aspect: number,
  ) {
    const shot: Shot = { kind: "tower", subject: "t", start: 0, length: SHOT_MS.tower, az, n: 1 };
    const rig = shotRig(shot, 0, { wide, place }, false, frame(aspect));
    let x0 = 9;
    let x1 = -9;
    let y0 = 9;
    let y1 = -9;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        for (const y of [0, place.height]) {
          const p = projectPoint(
            { x: place.x + (sx * place.w) / 2, y, z: place.z + (sz * place.d) / 2 },
            rig,
            MAX,
            aspect,
          );
          expect(p).not.toBeNull();
          if (!p) continue;
          x0 = Math.min(x0, p.x);
          x1 = Math.max(x1, p.x);
          y0 = Math.min(y0, p.y);
          y1 = Math.max(y1, p.y);
        }
    return { high: (y1 - y0) / 2, wide: (x1 - x0) / 2, midY: (y0 + y1) / 2, midX: (x0 + x1) / 2, rig };
  }

  it("keeps a tower of any height whole, with room round it, at every angle and window shape", () => {
    for (const height of [2.2, 3.26, 6, 10.5])
      for (const aspect of [1.6, 2.67, 1])
        for (const az of [0, 0.9, 2.4, 4.1, 5.6]) {
          const s = seen({ x: 3, z: -4, height, w: 2.86, d: 2.86 }, az, aspect);
          const about = `${height} high, ${aspect} wide, from ${az}`;
          // Whole: its corners a little over the share the drum inside it is given, never against an edge.
          expect(s.high, about).toBeLessThan(TOWER_FILL + 0.14);
          expect(s.high, about).toBeGreaterThan(0.3);
          expect(s.wide, about).toBeLessThan(0.74);
          expect(Math.abs(s.midY) + s.high, about).toBeLessThan(0.95);
          // In the middle of the window.
          expect(Math.abs(s.midX), about).toBeLessThan(0.05);
          expect(Math.abs(s.midY), about).toBeLessThan(0.12);
          // Never nearer than the shot's own least.
          expect(s.rig.dist, about).toBeGreaterThanOrEqual(MIN_DIST * 1.15 - 1e-9);
        }
  });

  it("stands further off for a taller tower, and no nearer than before for a low one", () => {
    const low = towerFraming({ x: 0, z: 0, height: 1.2, w: 2, d: 2 }, 0.7, frame(1.6));
    const mid = towerFraming({ x: 0, z: 0, height: 3.26, w: 2.86, d: 2.86 }, 0.7, frame(1.6));
    const tall = towerFraming({ x: 0, z: 0, height: 10.5, w: 2.86, d: 2.86 }, 0.7, frame(1.6));
    // The same from every side: the camera does not move in and out as the shot turns.
    expect(towerFraming({ x: 0, z: 0, height: 3.26, w: 2.86, d: 2.86 }, 2.9, frame(1.6)).dist).toBeCloseTo(
      mid.dist,
      6,
    );
    expect(elevationOf({ tx: 0, tz: 0, dist: mid.dist, az: 0, tilt: TOWER_TILT }, MAX)).toBeGreaterThan(0.3);
    expect(low.dist).toBeCloseTo(MIN_DIST * 1.15, 6);
    expect(mid.dist).toBeGreaterThan(low.dist);
    expect(tall.dist).toBeGreaterThan(mid.dist * 1.8);
    expect(tall.beyond).toBeGreaterThan(mid.beyond);
    // The view's height at that distance holds the tower: FOV is the window's own.
    expect(FOV).toBe(30);
  });

  it("looks from the side no neighbour stands on, for the whole of its turn", () => {
    // The owner's town: four towers on adjoining plots, and one more beyond two of them.
    const towers = {
      claude: { x: -1.5, z: -1.5 },
      ollama: { x: 1.5, z: -1.5 },
      mock: { x: -1.5, z: 1.5 },
      gemini: { x: 1.5, z: 1.5 },
      groq: { x: -5.5, z: -1.5 },
      openrouter: { x: -1.5, z: -5.5 },
      nvidia: { x: 5.5, z: -1.5 },
    };
    const sweep = (TURN.tower * SHOT_MS.tower) / 1000;
    for (const [id, at] of Object.entries(towers)) {
      const others = Object.entries(towers)
        .filter(([other]) => other !== id)
        .map(([, p]) => p);
      for (const prefer of [0.4, 2.5, 4.6]) {
        const az = clearAz(at, others, prefer);
        expect(az).toBeGreaterThanOrEqual(0);
        expect(az).toBeLessThan(Math.PI * 2);
        // Through the whole turn, no neighbour stands across the line from the tower to the camera:
        // each is at least its own half-width, as seen from the tower, to one side of it.
        for (let s = 0; s <= 8; s++) {
          const a = az + (sweep * s) / 8;
          for (const o of others) {
            const far = Math.hypot(o.x - at.x, o.z - at.z);
            if (far > 7) continue;
            const to = Math.atan2(o.x - at.x, o.z - at.z);
            const apart = Math.abs(Math.atan2(Math.sin(a - to), Math.cos(a - to)));
            const blocks = Math.atan2(Math.hypot(2.6, 2.6) / 2, far);
            expect(apart - blocks, `${id} from ${az.toFixed(2)}`).toBeGreaterThan(-0.06);
          }
        }
      }
    }
    // A tower with nothing near it keeps the angle it was given.
    expect(clearAz({ x: 0, z: 0 }, [{ x: 30, z: 0 }], 1.3)).toBe(1.3);
    expect(clearAz({ x: 0, z: 0 }, [], 1.3)).toBe(1.3);
  });

  it("is given that side by the director when it knows where the towers stand", () => {
    const place = (id: string) => ({ claude: { x: -1.5, z: -1.5 }, ollama: { x: 1.5, z: -1.5 } })[id] ?? null;
    const shots = run(8, { towers: ["claude", "ollama"], riders: [], place }).filter(
      (s) => s.kind === "tower",
    );
    expect(shots.length).toBeGreaterThan(0);
    for (const s of shots) {
      const at = place(s.subject ?? "");
      const other = place(s.subject === "claude" ? "ollama" : "claude");
      expect(at && other).toBeTruthy();
      if (!at || !other) continue;
      const to = Math.atan2(other.x - at.x, other.z - at.z);
      const apart = Math.abs(Math.atan2(Math.sin(s.az - to), Math.cos(s.az - to)));
      expect(apart).toBeGreaterThan(1);
    }
  });
});
