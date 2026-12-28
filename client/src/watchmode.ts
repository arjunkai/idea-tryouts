import type { WorldState } from "@agent-city/shared";
import { type RefObject, useEffect, useRef, useState } from "react";
import { IDLE_WATCH_MS, idleWatchDue, idleWatchEnd, movedEnough, townBusy } from "./idle";
import type { Town3DControls } from "./town3d/Town3D";

/** The keys that move the camera (`town3d/camera.tsx`): while the town turns by itself they take it over (decision 398). */
const CAMERA_KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "+",
  "=",
  "-",
  "_",
  "q",
  "Q",
  "e",
  "E",
  "Home",
  "0",
];

/**
 * The town turning by itself (decisions 250, 398, 468): asked for in View, or after two quiet minutes with nothing running.
 * Everything over it goes. A drag, the wheel or a key of the camera takes the view from where it stands; any other key and
 * a click give back the view that was left, and one that began by itself ends as soon as the pointer moves.
 */
export function useWatchMode({
  state,
  controls,
  still,
  covered,
  ready,
}: {
  state: WorldState;
  controls: RefObject<Town3DControls | null>;
  /** Nothing starts to move by itself. */
  still: boolean;
  /** Something stands over the town. */
  covered: boolean;
  /** The 3D town is drawn and on screen. */
  ready: boolean;
}): { watching: boolean; watch: () => void } {
  const [watching, setWatching] = useState(false);
  /** It began by itself. */
  const alone = useRef(false);
  const left = useRef<ReturnType<Town3DControls["view"]> | null>(null);
  const owed = useRef<typeof left.current>(null);
  const lastInput = useRef(Date.now());
  const lastWork = useRef(Date.now());
  const begin = (byItself: boolean): void => {
    left.current = controls.current?.view() ?? null;
    alone.current = byItself;
    setWatching(true);
  };
  const end = useRef<(back: boolean) => void>(() => undefined);
  end.current = (back) => {
    lastInput.current = Date.now();
    owed.current = back ? left.current : null;
    left.current = null;
    setWatching(false);
  };
  // The flight back waits until the scene has ended it: while its tour still has the camera, the flight was taken away.
  useEffect(() => {
    const to = owed.current;
    if (watching || !to) return;
    owed.current = null;
    controls.current?.back(to);
  }, [watching, controls]);

  useEffect(() => {
    if (!watching) return;
    const at = { x: -1, y: -1 };
    let held: { x: number; y: number; dragged: boolean } | null = null;
    const act = (what: "take" | "back" | null): void => {
      if (what) end.current(what === "back");
    };
    // The press goes through to the scene: if it becomes a drag, that carries on from the shot on screen.
    const down = (e: PointerEvent): void => {
      held = { x: e.clientX, y: e.clientY, dragged: false };
    };
    const up = (): void => {
      const was = held;
      held = null;
      if (was) act(alone.current ? idleWatchEnd({ kind: "release", dragged: was.dragged }) : "back");
    };
    const move = (e: PointerEvent): void => {
      if (held) {
        const far = !held.dragged && movedEnough(e.clientX - held.x, e.clientY - held.y);
        if (far) held.dragged = true;
        act(idleWatchEnd({ kind: "move", far, pressed: true }));
      } else if (at.x < 0) {
        at.x = e.clientX;
        at.y = e.clientY;
      } else if (alone.current)
        act(
          idleWatchEnd({
            kind: "move",
            far: movedEnough(e.clientX - at.x, e.clientY - at.y),
            pressed: false,
          }),
        );
    };
    const wheel = (): void => act("take");
    const key = (e: KeyboardEvent): void => {
      // A browser shortcut (Ctrl+R, F5) still works, and ends it as any key does.
      const shortcut = e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key);
      const camera = !shortcut && CAMERA_KEYS.includes(e.key);
      // A key that only ends it does nothing else: Enter must not press whatever has the focus.
      if (!shortcut && !camera) {
        e.preventDefault();
        e.stopPropagation();
      }
      act(camera ? "take" : "back");
    };
    // Not the press that began it.
    const timer = window.setTimeout(() => {
      window.addEventListener("pointerdown", down, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("keydown", key, true);
    }, 0);
    window.addEventListener("pointermove", move);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("wheel", wheel, true);
    };
  }, [watching]);

  // Work that starts ends one that began by itself, and quiet minutes are counted from where work stopped.
  const busy = townBusy(state);
  if (busy) lastWork.current = Date.now();
  useEffect(() => {
    if (busy && watching && alone.current) end.current(true);
  });
  useEffect(() => {
    const at = { x: -1, y: -1 };
    const seen = (): void => {
      lastInput.current = Date.now();
    };
    // Measured from where the pointer last counted, so a slow move adds up.
    const move = (e: PointerEvent): void => {
      if (at.x >= 0 && !movedEnough(e.clientX - at.x, e.clientY - at.y)) return;
      if (at.x >= 0) seen();
      at.x = e.clientX;
      at.y = e.clientY;
    };
    const back = (): void => {
      if (document.visibilityState === "visible") seen();
    };
    const inputs = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    window.addEventListener("pointermove", move, { passive: true });
    for (const i of inputs) window.addEventListener(i, seen, { passive: true });
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("pointermove", move);
      for (const i of inputs) window.removeEventListener(i, seen);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  const look = useRef<() => void>(() => undefined);
  look.current = () => {
    // The world is one object changed in place: read now, it is current even without a drawing.
    const working = townBusy(state);
    if (working) lastWork.current = Date.now();
    const due = idleWatchDue({
      now: Date.now(),
      lastInput: lastInput.current,
      lastWork: lastWork.current,
      enabled: state.settings["town.idleWatch"] !== false,
      still,
      visible: document.visibilityState === "visible",
      ready: ready && controls.current !== null,
      covered,
      watching,
      busy: working,
    });
    if (due) begin(true);
  };
  useEffect(() => {
    const timer = window.setInterval(() => look.current(), Math.min(5_000, IDLE_WATCH_MS / 4));
    return () => window.clearInterval(timer);
  }, []);
  return { watching, watch: () => begin(false) };
}
