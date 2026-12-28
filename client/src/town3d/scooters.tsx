import {
  DELIVERY_PREFIX,
  deliveryRoutesKey,
  pizzeriaDriveFor,
  type TownLayout,
  type WorldState,
} from "@agent-city/shared";
import { useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo, useRef } from "react";
import {
  type BufferGeometry,
  Color,
  InstancedBufferAttribute,
  type InstancedMesh,
  type Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { gridToWorld } from "./grid";
import { Bag } from "./kit";
import { C } from "./look";
import { type ProbeRide, probing, readMotion, readProbe, recordProbe, startProbe } from "./probe";
import {
  advanceRides,
  BOX_BACK,
  BOX_UP,
  boxPlace,
  type Dispatch,
  drawnRide,
  inLane,
  PIZZERIA_BAYS,
  type Pulses,
  parkedPlaces,
  type Ride,
  type RidePlace,
  rideHeight,
  rideTip,
  type ScooterSpot,
  stepRides,
  type TowerTrack,
  towerTrack,
  trackOfRide,
} from "./rides";

/**
 * The scooters themselves, moved each frame by the rides in `rides.ts`. Two instanced meshes over
 * the same places: the painted parts, which take the colour of whoever sent the scooter (pizza
 * red from the pizzeria, a tower's own colour from its own kitchen), and the rest. The box on the
 * back is a third, on its own, so it can leave the scooter and arc into the tower's door.
 */

const MOST = 64;
/** Room for the scooters parked beside the drives: the pizzeria's and each kitchen's. */
const PARKED_MOST = 24;
/** How high a scooter with its rider stands, for whatever is pinned over it. */
export const SCOOTER_HEIGHT = 0.26;

interface Parts {
  /** Deck and front shield, in white: the instance gives the colour. */
  paint: BufferGeometry;
  /** Wheels, handlebar and rider, in their own colours. */
  rest: BufferGeometry;
  /** The box, with a pizza-red stripe on its lid, its bottom's middle at the origin. */
  box: BufferGeometry;
  /** All three, the box on the back, for an outline. */
  whole: BufferGeometry;
}

let parts: Parts | null = null;
/** One scooter with its rider and a box on the back, facing +z. */
function scooterParts(): Parts {
  if (parts) return parts;
  // A delivery scooter (decision 467): its rider sits on a seat and holds the handlebar. The
  // rider was a peg standing on the deck with nothing in its hands, which read as someone on a
  // trolley.
  const paint = (b: Bag): void => {
    b.box(0, 0.045, 0, 0.09, 0.03, 0.3, "#ffffff", 0.012);
    b.box(0, 0.06, 0.13, 0.085, 0.12, 0.03, "#ffffff", 0.012);
    // The body under the seat.
    b.box(0, 0.07, -0.025, 0.075, 0.035, 0.1, "#ffffff", 0.012);
  };
  const rest = (b: Bag): void => {
    b.box(0, 0.17, 0.125, 0.14, 0.014, 0.014, C.ink);
    // The headlamp, on the front of the shield.
    b.box(0, 0.125, 0.146, 0.04, 0.03, 0.012, C.cream, 0.005);
    // Wheels.
    b.log(0, 0.0, 0.12, 0.04, 0.035, C.ink, 0, 9);
    b.log(0, 0.0, -0.12, 0.04, 0.035, C.ink, 0, 9);
    // The seat, and the rider on it: a peg in an ink jacket, arms out to the handlebar, a cream
    // helmet.
    b.box(0, 0.105, -0.025, 0.08, 0.012, 0.1, C.ink, 0.005);
    b.cyl(0, 0.115, -0.025, 0.044, 0.09, C.ink, 0.034, 8);
    for (const side of [1, -1]) b.box(side * 0.047, 0.165, 0.05, 0.016, 0.016, 0.15, C.ink);
    b.ball(0, 0.214, -0.025, 0.043, C.cream);
  };
  const box = (b: Bag, z: number, y: number): void => {
    b.box(0, y, z, 0.12, 0.1, 0.11, C.cream, 0.012);
    b.box(0, y + 0.101, z, 0.1, 0.012, 0.09, C.pizza);
  };
  const a = new Bag(2);
  paint(a);
  const b = new Bag(2);
  rest(b);
  const k = new Bag(2);
  box(k, 0, 0);
  const c = new Bag(2);
  paint(c);
  rest(c);
  box(c, -BOX_BACK, BOX_UP);
  parts = {
    paint: a.build() as BufferGeometry,
    rest: b.build() as BufferGeometry,
    box: k.build() as BufferGeometry,
    whole: c.build() as BufferGeometry,
  };
  return parts;
}

/** Room for the scooters fading in or out at one time. */
const FADE_MOST = 32;

/**
 * The material of a scooter fading in or out: solid where it is drawn, with a share of its pixels
 * left out by a fixed hash (three.js's `alphaHash`, Wyman & McGuire 2017), so it dissolves with no
 * transparency to sort. Each instance's share comes from its `instanceAlpha`. It casts no shadow:
 * the shadow pass does not dissolve with it.
 */
function fadingMaterial(vertexColors: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.7, metalness: 0, vertexColors, alphaHash: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float instanceAlpha;\nvarying float vAlpha;\n${shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\n  vAlpha = instanceAlpha;",
    )}`;
    shader.fragmentShader = `varying float vAlpha;\n${shader.fragmentShader.replace(
      "#include <color_fragment>",
      "#include <color_fragment>\n  diffuseColor.a *= vAlpha;",
    )}`;
  };
  return m;
}

/** A copy of a part's shape with a per-instance alpha, for drawing it dissolving. */
function withAlpha(
  g: BufferGeometry,
  count: number,
): { geometry: BufferGeometry; alpha: InstancedBufferAttribute } {
  const geometry = g.clone();
  const alpha = new InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  geometry.setAttribute("instanceAlpha", alpha);
  return { geometry, alpha };
}

/** Draws nothing: an outline is read from its shape. */
const hidden = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/** Room for boxes: one on each scooter, the parked ones' too, or on its way into a door. */
const BOX_MOST = MOST + PARKED_MOST;

export function Scooters({
  state,
  layout,
  still,
  spots,
  pulses,
  marked,
  onMarks,
}: {
  state: WorldState;
  layout: TownLayout;
  still: boolean;
  /** Filled each frame with every scooter that is drawn: what the pointer can find, and where a plate goes. */
  spots?: RefObject<ScooterSpot[]>;
  /**
   * When a box last went into each tower's door, for the door's glow (`doorPulse`). TODO(door-pulse):
   * nothing reads it yet; the door's light is part of the town's one merged glow mesh, so a glow of
   * its own per door needs a mesh or a per-vertex tower index first.
   */
  pulses?: RefObject<Pulses>;
  /** The deliveries to outline, by their town address ids: the one pointed at and the one selected. */
  marked?: ReadonlyArray<string | null>;
  /** The meshes those outlines are read from, given once: one for each place in `marked`. */
  onMarks?: (meshes: Mesh[]) => void;
}) {
  const paint = useRef<InstancedMesh>(null);
  const rest = useRef<InstancedMesh>(null);
  const boxes = useRef<InstancedMesh>(null);
  const markA = useRef<Mesh>(null);
  const markB = useRef<Mesh>(null);
  const rides = useRef(new Map<string, Ride>());
  const seq = useRef(-1);
  const leftAt = useRef<Dispatch>({});
  const doors = useRef<Pulses>({});
  // Turned about the upright first, then tipped about its own side: a scooter on a ramp.
  const o = useMemo(() => {
    const object = new Object3D();
    object.rotation.order = "YXZ";
    return object;
  }, []);
  const colour = useMemo(() => new Color(), []);
  const geometry = useMemo(() => scooterParts(), []);
  // The pair for scooters fading in or out: the same parts with a per-instance alpha. The boxes are
  // drawn in one mesh that dissolves the same way, solid where their alpha is 1.
  const fading = useMemo(() => {
    const paintPart = withAlpha(geometry.paint, FADE_MOST);
    const restPart = withAlpha(geometry.rest, FADE_MOST);
    const boxPart = withAlpha(geometry.box, BOX_MOST);
    return {
      paintPart,
      restPart,
      boxPart,
      paintMat: fadingMaterial(false),
      restMat: fadingMaterial(true),
      boxMat: fadingMaterial(true),
    };
  }, [geometry]);
  const fadePaint = useRef<InstancedMesh>(null);
  const fadeRest = useRef<InstancedMesh>(null);
  // A track is found once per tower and kept until the town's plots change.
  const plotKey = deliveryRoutesKey(state);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what a track depends on.
  const tracks = useMemo(() => new Map<string, TowerTrack>(), [layout, plotKey]);
  const live = useRef({ state, tracks, still, marked });
  live.current = { state, tracks, still, marked };
  const trackFor = (towerId: string): TowerTrack => {
    const all = live.current.tracks;
    let track = all.get(towerId);
    if (!track) {
      track = towerTrack(layout, live.current.state, towerId);
      all.set(towerId, track);
    }
    return track;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what a drive depends on.
  const parkedCache = useMemo(
    () => ({ list: null as Array<{ at: RidePlace; colour: string }> | null }),
    [layout, plotKey],
  );
  /** The scooters parked beside the pizzeria's drive, in pizza red. */
  const parkedFor = (): Array<{ at: RidePlace; colour: string }> => {
    if (parkedCache.list) return parkedCache.list;
    const st = live.current.state;
    const list: Array<{ at: RidePlace; colour: string }> = [];
    const pizzeria = pizzeriaDriveFor(layout, st);
    if (pizzeria) for (const at of parkedPlaces(pizzeria, PIZZERIA_BAYS)) list.push({ at, colour: C.pizza });
    // A tower that cooks its own sends no scooters, so it parks none either.
    parkedCache.list = list.slice(0, PARKED_MOST);
    return parkedCache.list;
  };

  // In a development build, `town3dProbe(seconds)` in the page records the scooters frame by frame
  // and returns what `readProbe` finds: overlaps, passes, pops, blinks and frame times (research 60),
  // and what `readMotion` finds in each scooter's own ride: jerks, snaps and steps up the kerb.
  // `town3dProbe(seconds, true)` gives every frame as well.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { town3dProbe?: (seconds?: number, all?: boolean) => Promise<unknown> };
    w.town3dProbe = async (seconds = 10, all = false) => {
      const { frames } = await startProbe(performance.now(), seconds * 1000);
      return {
        ...readProbe(frames),
        motion: readMotion(frames),
        sample: frames.filter((_, k) => k % 30 === 0).slice(0, 20),
        ...(all ? { all: frames } : {}),
      };
    };
    return () => {
      w.town3dProbe = undefined;
    };
  }, []);
  useEffect(() => {
    if (paint.current) paint.current.count = 0;
    if (rest.current) rest.current.count = 0;
    if (boxes.current) boxes.current.count = 0;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: given once, when the meshes exist.
  useEffect(() => {
    if (markA.current && markB.current) onMarks?.([markA.current, markB.current]);
    return () => onMarks?.([]);
  }, []);

  useFrame((_, delta) => {
    const p = paint.current;
    const r = rest.current;
    const fp = fadePaint.current;
    const fr = fadeRest.current;
    const bx = boxes.current;
    if (!p || !r || !fp || !fr || !bx) return;
    const now = performance.now();
    const s = live.current.state;
    // The state object is changed in place: its sequence number says when to look again.
    if (s.seq !== seq.current) {
      seq.current = s.seq;
      stepRides(rides.current, s, trackFor);
    }
    const marks = [markA.current, markB.current];
    const seen = spots?.current;
    if (seen) seen.length = 0;
    const parked = parkedFor();
    if (rides.current.size === 0 && parked.length === 0) {
      if (p.count !== 0 || fp.count !== 0 || bx.count !== 0) {
        p.count = 0;
        r.count = 0;
        fp.count = 0;
        fr.count = 0;
        bx.count = 0;
        p.instanceMatrix.needsUpdate = true;
        r.instanceMatrix.needsUpdate = true;
      }
      for (const mark of marks) if (mark) mark.visible = false;
      return;
    }
    // A long pause (a hidden tab) is not ridden through in one jump.
    const moved = advanceRides(
      rides.current,
      trackFor,
      Math.min(delta, 0.1),
      now,
      leftAt.current,
      live.current.still,
    );
    leftAt.current = moved.leftAt;
    if (moved.contacts.length > 0) {
      const next = { ...doors.current };
      for (const towerId of moved.contacts) next[towerId] = now;
      doors.current = next;
      if (pulses) pulses.current = next;
    }

    let i = 0;
    let j = 0;
    let k = 0;
    // While a probe runs (development only), each drawn scooter is written down with its phase.
    const probe: ProbeRide[] | null = probing() ? [] : null;
    const wanted = live.current.marked ?? [];
    const found = [false, false];
    /** A box, on a rack or on its way in: its bottom's middle at `x`, `h`, `z` in the world. */
    const putBox = (x: number, h: number, z: number, yaw: number, alpha: number, tip = 0): void => {
      if (k >= BOX_MOST) return;
      o.position.set(x, h, z);
      o.rotation.set(-Math.atan(tip), yaw, 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      bx.setMatrixAt(k, o.matrix);
      fading.boxPart.alpha.setX(k, alpha);
      k++;
    };
    const put = (ride: Ride, at: RidePlace, riding: boolean, alpha: number, lane: boolean): void => {
      probe?.push({
        id: ride.callId,
        x: at.x,
        y: at.y,
        dx: at.dx,
        dy: at.dy,
        alpha,
        lane,
        up: at.up,
        phase: ride.waiting
          ? "line"
          : ride.fadeFrom !== null
            ? "going"
            : ride.handFrom !== null
              ? "handing"
              : ride.parked
                ? "parked"
                : "riding",
      });
      const w = gridToWorld(layout.size, at.x + 0.5, at.y + 0.5);
      // The forecourts and the drive stand a kerb above the road.
      const y = rideHeight(at.up);
      const id = `${DELIVERY_PREFIX}${ride.callId}`;
      // One whose call failed has nothing to say, and one barely there yet or nearly gone is not a
      // thing to point at.
      if (!ride.lost && alpha >= 0.5)
        seen?.push({
          id,
          callId: ride.callId,
          towerId: ride.towerId,
          x: w.x,
          y,
          z: w.z,
          dx: at.dx,
          dz: at.dy,
          speed: riding ? ride.v : 0,
          riding,
        });
      o.position.set(w.x, y, w.z);
      // Turned the way it rides, then tipped to the ramp under its wheels.
      o.rotation.set(-Math.atan(rideTip(at)), Math.atan2(at.dx, at.dy), 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      // A tower's own kitchen sends its scooters out in the tower's colour; the pizzeria's are pizza red.
      colour.set(ride.colour ?? C.pizza);
      // Fading in or out it is drawn by the dissolving pair (`rideAlpha`); whole, by the solid one.
      if (alpha < 0.999 && j < FADE_MOST) {
        fp.setMatrixAt(j, o.matrix);
        fr.setMatrixAt(j, o.matrix);
        fp.setColorAt(j, colour);
        fading.paintPart.alpha.setX(j, alpha);
        fading.restPart.alpha.setX(j, alpha);
        j++;
      } else {
        p.setMatrixAt(i, o.matrix);
        r.setMatrixAt(i, o.matrix);
        p.setColorAt(i, colour);
        i++;
      }
      wanted.forEach((want, m) => {
        const mark = marks[m];
        if (want !== id || !mark) return;
        found[m] = true;
        mark.visible = true;
        mark.position.copy(o.position);
        mark.rotation.copy(o.rotation);
      });
    };
    for (const ride of rides.current.values()) {
      if (i >= MOST) break;
      const track = trackOfRide(ride, trackFor);
      const drawn = drawnRide(ride, track, now, live.current.still);
      if (!drawn) continue;
      put(ride, drawn.place, drawn.riding, drawn.alpha, drawn.riding && inLane(ride, track, drawn.place));
      // Its box: on the rack, or on its way into the door after the call.
      const box = boxPlace(ride, drawn.place, track, now, live.current.still);
      if (box) {
        const w = gridToWorld(layout.size, box.x + 0.5, box.y + 0.5);
        putBox(w.x, box.h, w.z, Math.atan2(box.dx, box.dy), box.progress > 0 ? 1 : drawn.alpha, box.tip);
      }
    }
    // The place's own scooters, parked in the bays: always there, never moving, never pointed at.
    for (const stand of parked) {
      const w = gridToWorld(layout.size, stand.at.x + 0.5, stand.at.y + 0.5);
      const y = rideHeight(stand.at.up);
      o.position.set(w.x, y, w.z);
      o.rotation.set(0, Math.atan2(stand.at.dx, stand.at.dy), 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      p.setMatrixAt(i, o.matrix);
      r.setMatrixAt(i, o.matrix);
      p.setColorAt(i, colour.set(stand.colour));
      i++;
      const back = gridToWorld(
        layout.size,
        stand.at.x - stand.at.dx * BOX_BACK + 0.5,
        stand.at.y - stand.at.dy * BOX_BACK + 0.5,
      );
      putBox(back.x, y + BOX_UP, back.z, Math.atan2(stand.at.dx, stand.at.dy), 1);
    }
    marks.forEach((mark, m) => {
      if (mark && !found[m]) mark.visible = false;
    });
    p.count = i;
    r.count = i;
    p.instanceMatrix.needsUpdate = true;
    r.instanceMatrix.needsUpdate = true;
    if (p.instanceColor) p.instanceColor.needsUpdate = true;
    if (probe) recordProbe({ t: now, rides: probe });
    fp.count = j;
    fr.count = j;
    fp.instanceMatrix.needsUpdate = true;
    fr.instanceMatrix.needsUpdate = true;
    if (fp.instanceColor) fp.instanceColor.needsUpdate = true;
    fading.paintPart.alpha.needsUpdate = true;
    fading.restPart.alpha.needsUpdate = true;
    bx.count = k;
    bx.instanceMatrix.needsUpdate = true;
    fading.boxPart.alpha.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh
        ref={paint}
        args={[geometry.paint, undefined, MOST + PARKED_MOST]}
        frustumCulled={false}
        castShadow
      >
        <meshStandardMaterial roughness={0.7} metalness={0} />
      </instancedMesh>
      <instancedMesh
        ref={rest}
        args={[geometry.rest, undefined, MOST + PARKED_MOST]}
        frustumCulled={false}
        castShadow
      >
        <meshStandardMaterial vertexColors roughness={0.7} metalness={0} />
      </instancedMesh>
      <instancedMesh
        ref={boxes}
        args={[fading.boxPart.geometry, fading.boxMat, BOX_MOST]}
        frustumCulled={false}
        castShadow
      />
      <instancedMesh
        ref={fadePaint}
        args={[fading.paintPart.geometry, fading.paintMat, FADE_MOST]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={fadeRest}
        args={[fading.restPart.geometry, fading.restMat, FADE_MOST]}
        frustumCulled={false}
      />
      <mesh ref={markA} geometry={geometry.whole} material={hidden} visible={false} frustumCulled={false} />
      <mesh ref={markB} geometry={geometry.whole} material={hidden} visible={false} frustumCulled={false} />
    </>
  );
}
