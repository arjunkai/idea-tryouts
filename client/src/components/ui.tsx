import type { WorldState } from "@agent-city/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type Theme, type ThemeChoice, themeStore } from "../theme";

/** The look in force and the choice behind it; redrawn when either changes (decision 168). */
export function useTheme(): { choice: ThemeChoice; theme: Theme } {
  const choice = useSyncExternalStore(themeStore.subscribe, themeStore.choice, themeStore.choice);
  const theme = useSyncExternalStore(themeStore.subscribe, themeStore.theme, themeStore.theme);
  return { choice, theme };
}

/** The time now, refreshed every second, for countdowns and "time in this state". */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // A caller that asks for a faster tick (a sheet that turns to a delivery) reads the time now,
    // not what the slower tick last left.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function nameOf(state: WorldState, id: string | null): string {
  if (!id) return "";
  return state.agents[id]?.profile.name ?? state.judges[id]?.name ?? id;
}

/**
 * A table row that opens what its name opens, by a click anywhere on it (the owner, 2026-12-19). The
 * name stays the keyboard's way in, so the row adds no Tab stop; a click on another control in the
 * row, or one that ends a text selection, is left alone.
 */
export function rowOpens(open: () => void): { onClick: (e: { target: EventTarget }) => void } {
  return {
    onClick: (e) => {
      if (
        e.target instanceof Element &&
        // Yes and No hold the pointer while it is down: the click is then the pill's, not its button's.
        e.target.closest("button, a, input, select, textarea, label, summary, fieldset")
      )
        return;
      if ((window.getSelection()?.toString() ?? "") !== "") return;
      open();
    },
  };
}

export function navigate(page: string, param?: string): void {
  location.hash = param ? `#/${page}/${param}` : `#/${page}`;
}

/**
 * Opens the page at a section named in the address. Some sections load late (Setup, Cloud
 * providers), so it waits for the heading to appear, for a few seconds at most.
 */
export function useJumpTo(section: string | null): void {
  useEffect(() => {
    if (!section) return;
    const go = (): boolean => {
      const heading = document.getElementById(`${section}-title`);
      if (!heading) return false;
      // Inside something folded: that opens first, or there is nothing to go to.
      for (let fold = heading.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null)
        fold.open = true;
      heading.setAttribute("tabindex", "-1");
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
      return true;
    };
    // The same link pressed again changes no address: the press itself goes there.
    const again = (e: MouseEvent): void => {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (link && link.getAttribute("href") === window.location.hash) go();
    };
    document.addEventListener("click", again);
    const off = (): void => document.removeEventListener("click", again);
    if (go()) return off;
    const watch = new MutationObserver(() => {
      if (go()) watch.disconnect();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const stop = window.setTimeout(() => watch.disconnect(), 5000);
    return () => {
      off();
      watch.disconnect();
      window.clearTimeout(stop);
    };
  }, [section]);
}
