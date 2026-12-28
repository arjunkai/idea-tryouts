import { DELIVERY_PREFIX } from "@agent-city/shared";
import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import {
  Box3,
  type BufferGeometry,
  type Fog,
  type Mesh,
  type PerspectiveCamera,
  Ray,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import { nextShot, RIDE_DIST, RIDE_TILT, type Shot, shotOver, shotRig } from "./director";
import type { Bounds, Ground } from "./grid";
import { type KeptView, keepView, keptView } from "./kept";
import type { Anchor } from "./model";
import { drawnSize, MIN_TARGET_PX, type MovingTarget, type PickBox, pick, pickMoving } from "./pick";
import { type PlateSpot, plateAt } from "./plates";
import {
  aroundPoint,
  type BeforePick,
  cameraPosition,
  clampRig,
  fitDistance,
  flightMs,
  flyRig,
  flyRound,
  focusRig,
  HOME_AZ,
  homeRig,
  type Rig,
  screenAxes,
  TURN,
  turnBetween,
  turnMs,
  turnsAbout,
  viewAfterClose,
  viewWidth,
  wholeRig,
  type ZoomEnd,
  zoomAt,
  zoomEnd,
} from "./rig";

/**
 * The town's camera: drag to pan, wheel to zoom towards the cursor, the
 * right button (or Shift and drag) to turn, arrow keys, plus and minus.
 * Every move is clamped to the town's borders. A press that moves more than
 * a few pixels is a drag and never a click, the same rule as the 2D map, so
 * moving the view never selects a thing or closes its sheet.
 *
 * A scooter is the one thing that moves under the pointer. It is found by `pickMoving`, which
 * gives it a target of the size the guideline asks for and a short tail; pointing at one marks it,
 * and the mark is dropped when it has ridden out from under a pointer that stayed where it was.
 */

// ── A line of sight. The town is two shapes of half a million triangles; asked one by one, a single line took eight
// milliseconds. They lie in the order they were built in, so a box round every 128 of them leaves a few hundred to ask.
const BLOCK = 384;
const blocks = new WeakMap<BufferGeometry, Float32Array>();
const corner = [new Vector3(), new Vector3(), new Vector3()] as const;
const spot = new Vector3();
const round = new Box3();
function standsBefore(geometry: BufferGeometry, ray: Ray, near: number, far: number): boolean {
  const place = geometry.getAttribute("position");
  const index = geometry.index;
  const count = index ? index.count : place.count;
  const at = (i: number): number => (index ? index.getX(i) : i);
  let boxes = blocks.get(geometry);
  if (!boxes) {
    boxes = new Float32Array(Math.ceil(count / BLOCK) * 6);
    for (let b = 0; b * BLOCK < count; b++) {
      round.makeEmpty();
      for (let i = b * BLOCK; i < Math.min(count, (b + 1) * BLOCK); i++)
        round.expandByPoint(spot.fromBufferAttribute(place, at(i)));
      round.min.toArray(boxes, b * 6);
      round.max.toArray(boxes, b * 6 + 3);
    }
    blocks.set(geometry, boxes);
  }
  for (let b = 0; b * BLOCK < count; b++) {
    round.min.fromArray(boxes, b * 6);
    round.max.fromArray(boxes, b * 6 + 3);
    if (!ray.intersectsBox(round)) continue;
    for (let i = b * BLOCK; i + 2 < Math.min(count, (b + 1) * BLOCK); i += 3) {
      for (let k = 0; k < 3; k++) (corner[k] as Vector3).fromBufferAttribute(place, at(i + k));
      if (!ray.intersectTriangle(corner[0], corner[1], corner[2], false, spot)) continue;
      const away = spot.distanceTo(ray.origin);
      if (away > near && away < far) return true;
    }
  }
  return false;
}

/** How far a press may move, in screen pixels, and still be a click: the 2D map's `DRAG_PX`. */
export const DRAG_PX = 5;
/** A small thing still has a target this many pixels across (WCAG 2.5.8 asks for 24). */
const NEAR_PX = 14;

export interface CameraControls {
  /** The whole town from its first side, where the view starts. */
  reset(): void;
  zoom(direction: 1 | -1): void;
  /** Where the camera is looking now. */
  rig(): Rig;
  /** Fly to a view kept from earlier: where the camera was before it went off by itself. */
  /** A quarter of the way round: what stands in the middle stays there. */
  turn(): void;
  go(to: Rig): void;
  /** Whether the view is the one `reset` leads to. */
  home(): boolean;
  /** The view as it is, and the way back to it: one of the whole town is fitted anew. */
  view(): KeptView;
  back(to: KeptView): void;
  /** Fly out to the whole town for a look: not the view it keeps. */
  wide(): void;
}

export interface RigProps {
  wrap: RefObject<HTMLDivElement | null>;
  bounds: Bounds;
  still: boolean;
  /**
   * The selected thing's place, to fly to when the selection changes. With `az` the camera also
   * comes round to that side: a trip the camera makes by itself, never a turn the user did not ask for.
   */
  focus: (Anchor & { id: string; az?: number }) | null;
  /** The share of the window's width a sheet covers on the right. */
  clearRight: number;
  /** How much of the canvas the menu stands on, in pixels, at its left: the town's middle is the middle of the rest. */
  menuWidth: number;
  /** The share of the window's height a pick keeps clear at the top. */
  clearTop: number;
  proxies: RefObject<PickBox[]>;
  /** The scooters drawn this frame: the things that move. */
  moving?: RefObject<MovingTarget[]>;
  anchors: RefObject<Map<string, Anchor>>;
  /** The names drawn this frame: a press on one is a press on its thing. */
  plates?: RefObject<PlateSpot[]>;
  onSelect: (id: string) => void;
  onMiss: () => void;
  onHover: (id: string | null) => void;
  /** The camera has come to an end of its zoom, or left it. */
  onEnd: (at: ZoomEnd) => void;
  controls: RefObject<CameraControls | null>;
  /**
   * Watch mode: the camera is the director's (`director.ts`, decision 248). It cuts between the
   * whole town, a tower and a scooter's ride on its own, and the pointer, wheel and keys move nothing.
   */
  orbit: boolean;
  /** The towers watch mode may cut to, in the town's order. */
  watchTowers?: RefObject<string[]>;
  /** Filled with what watch mode's shot is about (a tower's id, a scooter's call id), or null. */
  shotSubject?: RefObject<string | null>;
}

/** How long the town's middle takes to its new place when the menu comes or goes. */
const SHIFT_MS = 700;

export function CameraRig(props: RigProps) {
  const { wrap, bounds, still, focus, clearRight, clearTop, controls, orbit, menuWidth } = props;
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const aspect = Math.max(1, size.width - menuWidth) / Math.max(1, size.height);
  // The canvas keeps the window's own size: only the middle of the picture moves, so that watching the town, which clears
  // the menu away, makes no buffer anew.
  const besides = useRef(menuWidth);
  const shift = useRef<{ from: number; start: number } | null>(null);
  const place = (left: number): void => {
    besides.current = left;
    if (left > 0.5) camera.setViewOffset(size.width, size.height, -left / 2, 0, size.width, size.height);
    else camera.clearViewOffset();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the menu's width and the canvas's size are the triggers.
  useLayoutEffect(() => {
    const now = besides.current;
    if (still || Math.abs(now - menuWidth) < 1 || now === 0) {
      shift.current = null;
      place(menuWidth);
    } else {
      place(now);
      shift.current = { from: now, start: performance.now() };
    }
    invalidate();
  }, [menuWidth, size.width, size.height, camera, still]);
  const live = useRef({ bounds, still, aspect, clearRight, clearTop, orbit });
  live.current = { bounds, still, aspect, clearRight, clearTop, orbit };
  const handlers = useRef(props);
  handlers.current = props;

  const maxDist = (): number => fitDistance(live.current.bounds, live.current.aspect);
  /** The whole town from the side the camera is on, or is on its way to. */
  const wholeHere = (): Rig =>
    wholeRig(live.current.bounds, live.current.aspect, (flight.current?.to ?? rig.current).az);
  // A kept view that was the whole town's opens on the whole town as it is now; the outline shown
  // while the scene opens (`ghostTown`) follows the same rule.
  const opening = keptView();
  const rig = useRef<Rig>(
    opening
      ? opening.whole
        ? wholeRig(bounds, aspect, opening.rig.az)
        : opening.rig
      : homeRig(bounds, aspect),
  );
  /** The whole town is the view, from whichever side: it follows the window's size and the town's. */
  const whole = useRef(opening?.whole ?? true);
  /** With `round` it goes round a point, by an angle; `on` when it takes over from a turn under way. */
  const flight = useRef<{
    from: Rig;
    to: Rig;
    start: number;
    ms: number;
    round?: { about: Ground; by: number; on: boolean };
  } | null>(null);
  const glide = useRef({ vx: 0, vz: 0 });
  // While the pointer holds the ground, only the pointer moves the camera: the glide waits for release.
  const held = useRef(false);
  const ray = useRef(new Raycaster());
  // Where the pointer is while it rests over the town, what it marks, and a way to look again.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const hovered = useRef<string | null>(null);
  const lookAgain = useRef<() => void>(() => undefined);
  // Watch mode's shot, and the angle the ride had a frame ago (so a corner is followed, not snapped).
  const shot = useRef<Shot | null>(null);
  const lastShown = useRef<Rig | null>(null);
  // What stands in the town, for as long as it is watched: a shot looks whether any of it hides its subject.
  const walls = useRef<Mesh[]>([]);

  // The town page is told of an end once, and a page that comes back to a kept town is told where the camera stands.
  const ended = useRef<ZoomEnd>(null);
  const { onEnd } = props;
  useEffect(() => {
    onEnd(ended.current);
  }, [onEnd]);

  /** `paced`: the tour's own frames come thirty a second from the town's pulse, not as many as the card can give. */
  const apply = (paced = false): void => {
    const r = rig.current;
    const max = maxDist();
    const p = cameraPosition(r, max);
    camera.position.set(p.x, p.y, p.z);
    camera.lookAt(r.tx, 0, r.tz);
    camera.updateMatrixWorld();
    // The fog starts behind the town and closes over the bare board beyond it.
    const b = live.current.bounds;
    const reach = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    const fog = scene.fog as Fog | null;
    if (fog) {
      fog.near = r.dist + reach * 0.75;
      fog.far = r.dist + reach * 2.6 + 30;
    }
    // Watch mode's shots are the director's, never kept as the user's own view.
    if (!live.current.orbit) {
      keepView({ rig: { ...r }, whole: whole.current });
      const end = zoomEnd(r.dist, max);
      if (end !== ended.current) {
        ended.current = end;
        handlers.current.onEnd(end);
      }
    }
    if (!paced) invalidate();
  };

  // What is open in the panel: the plus, the minus and a turn keep it where it stands.
  const opened = useRef(focus);
  opened.current = focus;
  const go = (to: Rig, cut = false, round?: { about: Ground; by: number }): void => {
    glide.current = { vx: 0, vz: 0 };
    const target = clampRig(to, live.current.bounds, maxDist());
    if (cut || live.current.still) {
      flight.current = null;
      rig.current = target;
      apply();
      return;
    }
    flight.current = {
      from: { ...rig.current },
      to: target,
      start: performance.now(),
      ms: round ? turnMs(round.by) : flightMs(rig.current, target),
      ...(round ? { round: { ...round, on: flight.current?.round !== undefined } } : {}),
    };
    invalidate();
  };

  /** One press of the plus or the minus, or of their keys. */
  const zoomStep = (direction: 1 | -1): void => {
    const r = flight.current?.to ?? rig.current;
    const dist = r.dist * (direction > 0 ? 0.7 : 1 / 0.7);
    // All the way out is the whole town, in the middle again.
    whole.current = direction < 0 && zoomEnd(dist, maxDist()) === "far";
    if (whole.current) {
      go(wholeHere());
      return;
    }
    // With a building open the view comes closer to that, and not to the middle of the window: two presses had it
    // out of sight (2026-12-26).
    const open = opened.current;
    go(open ? zoomAt(r, dist, { x: open.x, z: open.z }, live.current.bounds, maxDist()) : { ...r, dist });
  };
  /** The point a turn goes round: what is open in the panel, else what stands in the middle. */
  const middleNow = (r: Rig): Ground => opened.current ?? turnsAbout(r, live.current.bounds, maxDist());
  /** Turned by an angle; presses in a row add up. */
  const turnBy = (by: number): void => {
    const from = flight.current?.to ?? rig.current;
    const c = live.current;
    const about = middleNow(from);
    const to = whole.current ? wholeRig(c.bounds, c.aspect, from.az + by) : aroundPoint(from, about, by);
    go(to, false, { about, by: to.az - rig.current.az });
  };
  /** Back to the whole town from its first side: round its middle where all of it is in view already. */
  const goHome = (): void => {
    const c = live.current;
    const to = homeRig(c.bounds, c.aspect);
    const by = turnBetween(rig.current.az, to.az);
    const about = turnsAbout(to, c.bounds, maxDist());
    go(to, false, whole.current && Math.abs(by) > 0.01 ? { about, by } : undefined);
    whole.current = true;
  };

  /**
   * The nearest side a person at a desk can be seen from, low down: nothing stands between the camera and their head.
   * Null when every side is blocked; then the view is the one it was.
   */
  const standing = (): Mesh[] => {
    const solid: Mesh[] = [];
    scene.traverse((o) => {
      const m = o as Mesh & { isInstancedMesh?: boolean };
      if (m.isMesh && m.visible && m.castShadow && !m.isInstancedMesh) solid.push(m);
    });
    return solid;
  };
  /** Whether a scooter on the ground would be seen by the camera of a rig: nothing of the town stands between them. */
  const seenFrom = (at: Ground, from: Rig): boolean => {
    const p = cameraPosition(from, maxDist());
    const eye = new Vector3(p.x, p.y, p.z);
    const to = new Vector3(at.x, 0.35, at.z).sub(eye);
    const far = to.length() - 0.4;
    const look = new Ray(eye, to.normalize());
    return !walls.current.some((m) => standsBefore(m.geometry, look, 0.1, far));
  };
  const sideOf = (at: Anchor): Rig | null => {
    const solid = standing();
    const head = new Vector3(at.x, (at.y ?? 0) + at.height * 0.85, at.z);
    const look = new Ray();
    // Sixteen sides, the nearest first, and where a post stood before each of them the sixteen between.
    const sides = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];
    for (const k of [...sides, ...sides.map((s) => s + 0.5)]) {
      const from = { ...rig.current, az: rig.current.az + (k * Math.PI) / 8, tilt: -1 };
      const c = live.current;
      const max = maxDist();
      const to = focusRig(at, at.radius, at.height, from, c.bounds, max, c.aspect, c.clearRight, c.clearTop);
      const p = cameraPosition(to, max);
      const eye = new Vector3(p.x, p.y, p.z);
      look.set(eye, head.clone().sub(eye).normalize());
      const far = eye.distanceTo(head) - 0.2;
      if (!solid.some((m) => standsBefore(m.geometry, look, 0.1, far))) return from;
    }
    return null;
  };

  const groundUnder = (clientX: number, clientY: number): Ground | null => {
    const el = wrap.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -(((clientY - box.top) / box.height) * 2 - 1),
    );
    ray.current.setFromCamera(ndc, camera);
    const { origin, direction } = ray.current.ray;
    if (direction.y > -1e-4) return null;
    const t = -origin.y / direction.y;
    return { x: origin.x + direction.x * t, z: origin.z + direction.z * t };
  };

  const thingUnder = (clientX: number, clientY: number): string | null => {
    const el = wrap.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    // The names float over everything, so what is named comes before what lies behind.
    const named = plateAt(handlers.current.plates?.current ?? [], clientX - box.left, clientY - box.top);
    if (named) return named;
    const ndc = new Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -(((clientY - box.top) / box.height) * 2 - 1),
    );
    ray.current.setFromCamera(ndc, camera);
    const { origin, direction } = ray.current.ray;
    const fov = camera.fov;
    // A scooter first: it is the smallest thing there is, and it is on a road or a forecourt,
    // where nothing else is a target unless it stands in front.
    const scooter = pickMoving(
      origin,
      direction,
      handlers.current.moving?.current ?? [],
      fov,
      box.height,
      handlers.current.proxies.current ?? [],
    );
    if (scooter) return scooter.id;
    // A person inside a tower is a target once they are drawn big enough to point at; from further
    // out the pointer gets the tower, whose sheet lists its people.
    const hit = pick(origin, direction, handlers.current.proxies.current ?? [], (proxy, at) => {
      if (proxy.priority < 2) return true;
      const size = Math.max(proxy.max.x - proxy.min.x, proxy.max.y - proxy.min.y);
      return drawnSize(size, at, fov, box.height) >= MIN_TARGET_PX;
    });
    if (hit) return hit.id;
    // Nothing under the pointer itself: a small thing close by still counts.
    let best: string | null = null;
    let bestAt = NEAR_PX;
    const v = new Vector3();
    for (const [id, a] of handlers.current.anchors.current ?? []) {
      v.set(a.x, (a.y ?? 0) + Math.min(a.height, 1) / 2, a.z);
      const away = camera.position.distanceTo(v);
      v.project(camera);
      if (v.z > 1) continue;
      // The same rule for what is only close by: too small to point at is not a target.
      if (drawnSize(Math.max(a.w, a.d, a.height), away, fov, box.height) < MIN_TARGET_PX) continue;
      const px = ((v.x + 1) / 2) * box.width + box.left;
      const py = ((1 - v.y) / 2) * box.height + box.top;
      const d = Math.hypot(px - clientX, py - clientY);
      if (d < bestAt) {
        bestAt = d;
        best = id;
      }
    }
    return best;
  };

  // A trip asked for while watch mode still has the camera waits until it hands the camera back:
  // the page leaves watch mode a moment before the scene hears of it (decision 250).
  const afterWatch = useRef<(() => void) | null>(null);
  const whenFree = (move: () => void): void => {
    if (live.current.orbit) afterWatch.current = move;
    else move();
  };
  useEffect(() => {
    if (orbit || !afterWatch.current) return;
    const move = afterWatch.current;
    afterWatch.current = null;
    move();
  }, [orbit]);

  useImperativeHandle(controls, () => ({
    reset: () =>
      whenFree(() => {
        movedByHand();
        goHome();
      }),
    turn: () =>
      whenFree(() => {
        movedByHand();
        turnBy(TURN);
      }),
    zoom: (direction) => {
      movedByHand();
      zoomStep(direction);
    },
    go: (to) =>
      whenFree(() => {
        whole.current = false;
        go(to);
      }),
    home: () => whole.current && Math.abs(turnBetween(rig.current.az, HOME_AZ)) < 0.01,
    view: () => ({ rig: { ...rig.current }, whole: whole.current }),
    back: (to) =>
      whenFree(() => {
        whole.current = to.whole;
        go(to.whole ? wholeRig(live.current.bounds, live.current.aspect, to.rig.az) : to.rig);
      }),
    wide: () => {
      whole.current = false;
      go(wholeHere());
    },
    rig: () => rig.current,
  }));

  // The window or the borders changed: stay inside them, and keep the whole town in view if that was the view. A town that
  // grew is followed out in one movement; a window that is pulled at is followed as it goes.
  const before = useRef(bounds);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bounds are compared by their four numbers.
  useEffect(() => {
    const grew = bounds.maxX !== before.current.maxX || bounds.maxZ !== before.current.maxZ;
    before.current = bounds;
    if (whole.current) {
      const to = wholeHere();
      if (grew) {
        go(to);
        return;
      }
      if (flight.current) flight.current.to = to;
      else rig.current = to;
    } else rig.current = clampRig(rig.current, bounds, maxDist());
    apply();
  }, [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, aspect]);

  // Selecting a thing flies to it: from a click, from the list, or from a link. The first view after
  // the scene mounts is a cut, so a link opens on its thing instead of travelling there.
  const first = useRef(true);
  const focusId = focus?.id ?? null;
  // The view before the first pick of a run of picks, to go back to when the panel closes.
  const beforePick = useRef<BeforePick | null>(null);
  const movedByHand = (): void => {
    if (beforePick.current) beforePick.current.byHand = true;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: fly when the selection changes, not when its numbers are recomputed.
  useEffect(() => {
    const cut = first.current;
    first.current = false;
    if (!focus) {
      const back = viewAfterClose(beforePick.current);
      const wasWhole = beforePick.current?.whole === true;
      beforePick.current = null;
      if (back && !cut && !live.current.orbit) {
        // The whole town is that again: fitted as it is now, and known as such, so that a resize fits it anew and the
        // kept view says so.
        whole.current = wasWhole;
        go(wasWhole ? wholeRig(live.current.bounds, live.current.aspect, back.az) : back);
      }
      return;
    }
    // Picking another thing from a panel keeps the view from before the first.
    if (beforePick.current === null && !cut)
      beforePick.current = {
        rig: { ...(flight.current?.to ?? rig.current) },
        byHand: false,
        whole: whole.current,
      };
    whole.current = false;
    const from =
      focus.az !== undefined
        ? { ...rig.current, az: focus.az }
        : ((focus.y !== undefined ? sideOf(focus) : null) ?? rig.current);
    go(
      focusRig(
        focus,
        focus.radius,
        focus.height,
        from,
        live.current.bounds,
        maxDist(),
        live.current.aspect,
        live.current.clearRight,
        live.current.clearTop,
        focus.outline,
      ),
      cut,
    );
  }, [focusId]);

  useFrame((_, delta) => {
    const s = shift.current;
    if (s) {
      const t = Math.min(1, (performance.now() - s.start) / SHIFT_MS);
      place(s.from + (menuWidth - s.from) * t * t * (3 - 2 * t));
      if (t >= 1) shift.current = null;
      invalidate();
    }
    // A marked scooter rides on: when it is out from under a pointer that has not moved, the mark goes.
    if (hovered.current?.startsWith(DELIVERY_PREFIX) && !held.current) lookAgain.current();
    const f = flight.current;
    if (f) {
      const t = (performance.now() - f.start) / f.ms;
      rig.current =
        t >= 1
          ? { ...f.to, az: HOME_AZ + turnBetween(HOME_AZ, f.to.az) }
          : f.round
            ? flyRound(f.from, f.to, f.round.about, f.round.by, t, f.round.on)
            : flyRig(f.from, f.to, t);
      if (t >= 1) flight.current = null;
      apply();
      return;
    }
    const g = glide.current;
    if (!held.current && Math.abs(g.vx) + Math.abs(g.vz) > 0.02 && !live.current.still) {
      // A drag carries on a little after release, and stops at the border.
      rig.current = clampRig(
        { ...rig.current, tx: rig.current.tx + g.vx * delta, tz: rig.current.tz + g.vz * delta },
        live.current.bounds,
        maxDist(),
      );
      const fade = Math.exp(-7 * delta);
      g.vx *= fade;
      g.vz *= fade;
      apply();
      return;
    }
    if (live.current.orbit) {
      directFrame(delta);
      return;
    }
    shot.current = null;
    if (handlers.current.shotSubject) handlers.current.shotSubject.current = null;
  });

  /** One frame of watch mode: cut when the shot is over, then stand where the shot says. */
  const directFrame = (delta: number): void => {
    const now = performance.now();
    const moving = handlers.current.moving?.current ?? [];
    const subjects = {
      towers: handlers.current.watchTowers?.current ?? [],
      riders: moving.map((m) => ({ id: m.id, x: m.x, z: m.z, dx: m.dx, dz: m.dz, speed: m.speed })),
      place: (id: string) => handlers.current.anchors.current?.get(id) ?? null,
      clear: (at: Ground, az: number) =>
        seenFrom(at, { tx: at.x, tz: at.z, dist: RIDE_DIST, az, tilt: RIDE_TILT }),
    };
    const still = live.current.still;
    let cut = false;
    if (!shot.current || shotOver(shot.current, now, subjects)) {
      if (!shot.current) walls.current = standing();
      shot.current = nextShot(shot.current, now, subjects, still, rig.current.az);
      lastShown.current = null;
      cut = true;
      // A close shot is about one thing: only its plate shows (research 61).
      if (handlers.current.shotSubject) handlers.current.shotSubject.current = shot.current.subject;
    }
    // Under Still view a shot stands still and the town draws only on demand, so a frame is asked
    // for when the shot's time is up: the cuts go on.
    if (still && cut) {
      const s = shot.current;
      window.setTimeout(() => invalidate(), Math.max(0, s.start + s.length - performance.now()) + 20);
    }
    if (still && !cut) return;
    const s = shot.current;
    const place = s.kind === "tower" && s.subject ? subjects.place(s.subject) : null;
    const rider = s.kind === "ride" ? (subjects.riders.find((r) => r.id === s.subject) ?? null) : null;
    const b = live.current;
    const shown = shotRig(
      s,
      now,
      {
        wide: homeRig(b.bounds, b.aspect),
        place,
        places: s.kind === "near" ? subjects.towers.map(subjects.place).filter((p) => p !== null) : [],
        rider,
        hidden: rider !== null && !subjects.clear(rider, s.az),
        last: lastShown.current,
        delta,
      },
      still,
      // One reach for the whole of a tower's shot, so the camera does not move in and out as it turns.
      { aspect: b.aspect, maxDist: maxDist() },
    );
    lastShown.current = shown;
    flight.current = null;
    glide.current = { vx: 0, vz: 0 };
    whole.current = false;
    // The whole town turns round its own middle, as under a press of Turn.
    const next = s.kind === "wide" ? wholeRig(b.bounds, b.aspect, shown.az) : shown;
    rig.current = clampRig(next, b.bounds, maxDist());
    apply(true);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the listeners read the latest props through refs.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let down: {
      x: number;
      y: number;
      button: number;
      turn: boolean;
      grab: Ground | null;
      dragged: boolean;
      /** Pressed while watch mode had the camera: a drag hands it over (decision 398), a click picks nothing. */
      inWatch: boolean;
    } | null = null;
    let last = { x: 0, y: 0, t: 0 };
    let hover: string | null = null;
    const setHover = (id: string | null): void => {
      if (id === hover) return;
      hover = id;
      hovered.current = id;
      el.style.cursor = id ? "pointer" : "";
      handlers.current.onHover(id);
    };
    lookAgain.current = () => {
      const at = pointer.current;
      setHover(at ? thingUnder(at.x, at.y) : null);
    };
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 && e.button !== 2) return;
      // In watch mode a press is kept: if it turns into a drag, the page ends watch mode and the drag
      // carries on from the director's last view (decision 398). It never picks anything.
      const inWatch = live.current.orbit;
      if (!inWatch) {
        flight.current = null;
        glide.current = { vx: 0, vz: 0 };
      }
      down = {
        inWatch,
        x: e.clientX,
        y: e.clientY,
        button: e.button,
        turn: e.button === 2 || e.shiftKey,
        grab: groundUnder(e.clientX, e.clientY),
        dragged: false,
      };
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
      held.current = true;
      el.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent): void => {
      // Watch mode marks nothing under the pointer: a move only shows the Exit button (Home).
      if (live.current.orbit) return;
      // Kept through a press as well: what is looked under again each frame is where the pointer is.
      pointer.current = { x: e.clientX, y: e.clientY };
      if (!down) {
        setHover(thingUnder(e.clientX, e.clientY));
        return;
      }
      if (!down.dragged && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= DRAG_PX) return;
      if (!down.dragged) {
        down.dragged = true;
        el.style.cursor = "grabbing";
        setHover(null);
      }
      whole.current = false;
      movedByHand();
      const r = rig.current;
      if (down.turn) {
        // Sideways turns, about the same point as a press of Turn; up and down tilts, as map views do (decision 200,
        // research 49): dragging up looks further across the town, down looks more from overhead.
        rig.current = clampRig(
          {
            ...aroundPoint(r, middleNow(r), -(e.clientX - last.x) * 0.006),
            tilt: (r.tilt ?? 0) + (e.clientY - last.y) * 0.004,
          },
          live.current.bounds,
          maxDist(),
        );
      } else if (down.grab) {
        // Keep the ground that was grabbed under the pointer.
        const now = groundUnder(e.clientX, e.clientY);
        if (now) {
          const next = clampRig(
            { ...r, tx: r.tx + down.grab.x - now.x, tz: r.tz + down.grab.z - now.z },
            live.current.bounds,
            maxDist(),
          );
          // The speed of the throw is an average over the last few moves: one event's timing is too noisy.
          const dt = Math.max(4, performance.now() - last.t) / 1000;
          const k = Math.min(1, dt / 0.06);
          const g = glide.current;
          glide.current = {
            vx: g.vx + ((next.tx - r.tx) / dt - g.vx) * k,
            vz: g.vz + ((next.tz - r.tz) / dt - g.vz) * k,
          };
          rig.current = next;
        }
      }
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
      apply();
    };
    const onUp = (e: PointerEvent): void => {
      const was = down;
      down = null;
      held.current = false;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.style.cursor = "";
      // A press that began before or during watch mode selects nothing when it ends.
      if (!was || live.current.orbit) return;
      if (was.inWatch && !was.dragged) return;
      if (was.dragged) {
        // A pause before letting go means "stop here", not a throw.
        if (was.turn || performance.now() - last.t > 80) glide.current = { vx: 0, vz: 0 };
        invalidate();
        return;
      }
      glide.current = { vx: 0, vz: 0 };
      if (was.button !== 0) return;
      const id = thingUnder(e.clientX, e.clientY);
      if (id) handlers.current.onSelect(id);
      else handlers.current.onMiss();
    };
    const onCancel = (): void => {
      down = null;
      held.current = false;
      glide.current = { vx: 0, vz: 0 };
      el.style.cursor = "";
    };
    const onLeave = (): void => {
      pointer.current = null;
      if (!down) setHover(null);
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      // Further out than the whole town there is nothing.
      if (live.current.orbit || (whole.current && step > 0)) return;
      flight.current = null;
      glide.current = { vx: 0, vz: 0 };
      movedByHand();
      const r = rig.current;
      const anchor = groundUnder(e.clientX, e.clientY) ?? { x: r.tx, z: r.tz };
      const next = zoomAt(r, r.dist * Math.exp(step * 0.0014), anchor, live.current.bounds, maxDist());
      whole.current = step > 0 && zoomEnd(next.dist, maxDist()) === "far";
      if (whole.current) {
        go(wholeHere());
        return;
      }
      rig.current = next;
      apply();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (live.current.orbit) return;
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const r = flight.current?.to ?? rig.current;
      const { right, up } = screenAxes(r.az);
      const step = viewWidth(r.dist, live.current.aspect) * 0.14;
      let to: Rig | null = null;
      // Shift with up or down tilts a step (decision 200); the arrows alone move the view.
      if (e.shiftKey && e.key === "ArrowUp") to = { ...r, tilt: (r.tilt ?? 0) - 0.08 };
      else if (e.shiftKey && e.key === "ArrowDown") to = { ...r, tilt: (r.tilt ?? 0) + 0.08 };
      else if (e.key === "ArrowLeft") to = { ...r, tx: r.tx - right.x * step, tz: r.tz - right.z * step };
      else if (e.key === "ArrowRight") to = { ...r, tx: r.tx + right.x * step, tz: r.tz + right.z * step };
      else if (e.key === "ArrowUp") to = { ...r, tx: r.tx + up.x * step, tz: r.tz + up.z * step };
      else if (e.key === "ArrowDown") to = { ...r, tx: r.tx - up.x * step, tz: r.tz - up.z * step };
      const does =
        e.key === "+" || e.key === "="
          ? () => zoomStep(1)
          : e.key === "-" || e.key === "_"
            ? () => zoomStep(-1)
            : e.key === "q" || e.key === "Q"
              ? () => turnBy(Math.PI / 8)
              : e.key === "e" || e.key === "E"
                ? () => turnBy(-Math.PI / 8)
                : e.key === "Home" || e.key === "0"
                  ? goHome
                  : null;
      if (!to && !does) return;
      e.preventDefault();
      movedByHand();
      if (does) does();
      else if (to) {
        whole.current = false;
        go(to);
      }
    };
    const noMenu = (e: Event): void => e.preventDefault();
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("keydown", onKey);
    el.addEventListener("contextmenu", noMenu);
    return () => {
      // The rig is going away: what the pointer was over is no longer under it.
      lookAgain.current = () => undefined;
      hovered.current = null;
      handlers.current.onHover(null);
      el.style.cursor = "";
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("contextmenu", noMenu);
    };
  }, []);

  return null;
}

/** The compass angle the camera starts at, for anything that wants to face it. */
export const HOME_ANGLE = HOME_AZ;
