import { towerSites, type WorldState } from "@agent-city/shared";
import { useEffect, useRef } from "react";
import type { ConfigView } from "./api";
import { openingOver } from "./components/opening";
import { drawsInSoftware, readSlow, wants3dAnyway } from "./gpu";
import { makeTownAhead, townIsKept } from "./keeptown";
import { roomNow } from "./memory";
import { TOWN_HOME_QUERY, webglWorks } from "./routes";
import { chosenQuality } from "./town3d/quality";

/**
 * A window that starts on a page (it comes back there after an update, or is loaded again) had no town yet: "Open town" played
 * the app's whole opening, or stood before an outline for 1.5 s. So the opening is over once a page has been looked at, and
 * the town is made while nobody does anything, and parked (`keeptown.tsx`), as it is when the app starts on the town itself
 * (the owner, 2026-12-31; decision 660). Once in each window: given up for want of memory, it isn't made again.
 */
export interface Quiet {
  /** A page is on the screen, in a window wide enough for the town. */
  onPage: boolean;
  /** How long ago anything was pressed, typed or scrolled, in ms. */
  sinceTouch: number;
  /** The window can be seen: in a hidden one no picture is drawn. */
  visible: boolean;
  /** There is a town already, shown or parked. */
  kept: boolean;
  /** This computer draws the town in 3D, and its owner hasn't picked the 2D map. */
  in3d: boolean;
}
/** The making holds the page for a third of a second, and on weak graphics for 0.8: not while somebody is at it. */
export const QUIET_MS = 2500;
/** A page that stood this long, or was pressed, was opened on purpose, and not only until the window had its size. */
const SETTLED_MS = 1500;
const LOOK_MS = 500;

export const mayMakeAhead = (q: Quiet): boolean =>
  q.onPage && q.visible && !q.kept && q.in3d && q.sinceTouch >= QUIET_MS;

export function useTownAhead(state: WorldState, config: ConfigView | null, onPage: boolean): void {
  const latest = useRef({ state, config });
  latest.current = { state, config };
  useEffect(() => {
    if (!onPage) return;
    const timer = window.setTimeout(openingOver, SETTLED_MS);
    const presses = ["pointerdown", "keydown"] as const;
    for (const t of presses) window.addEventListener(t, openingOver, { capture: true, once: true });
    return () => {
      window.clearTimeout(timer);
      for (const t of presses) window.removeEventListener(t, openingOver, { capture: true });
    };
  }, [onPage]);
  const done = useRef(false);
  const ready = state.world !== null && config !== null;
  useEffect(() => {
    if (!onPage || !ready || done.current) return;
    let touched = performance.now();
    let asking = false;
    let gone = false;
    const touch = (): void => {
      touched = performance.now();
    };
    const touches = ["pointerdown", "pointermove", "keydown", "wheel", "scroll"] as const;
    for (const t of touches) window.addEventListener(t, touch, { passive: true, capture: true });
    const quiet = (): boolean => {
      const settings = latest.current.state.settings;
      return mayMakeAhead({
        onPage: window.matchMedia(TOWN_HOME_QUERY).matches,
        sinceTouch: performance.now() - touched,
        visible: document.visibilityState === "visible",
        kept: townIsKept(),
        in3d:
          settings["town.flatMap"] !== true &&
          webglWorks() &&
          (readSlow() === null || chosenQuality(settings["town.picture"]) !== null) &&
          (!drawsInSoftware() || wants3dAnyway()),
      });
    };
    const timer = window.setInterval(() => {
      if (townIsKept()) done.current = true;
      if (done.current) return window.clearInterval(timer);
      if (asking || !quiet()) return;
      asking = true;
      void roomNow().then((room) => {
        asking = false;
        if (gone || done.current || !quiet()) return;
        done.current = true;
        if (room !== "enough") return;
        const now = latest.current;
        makeTownAhead({
          state: now.state,
          sites: towerSites(now.state, now.config?.sites ?? []),
          still: now.state.settings["town.stillView"] === true,
          menuWidth: document.querySelector<HTMLElement>(".menu")?.offsetWidth ?? 0,
        });
      });
    }, LOOK_MS);
    return () => {
      gone = true;
      window.clearInterval(timer);
      for (const t of touches) window.removeEventListener(t, touch, { capture: true });
    };
  }, [onPage, ready]);
}
