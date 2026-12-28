/**
 * Which look the interface wears: the day's or the night's (research 40, decision 168).
 *
 * The choice is this browser's, not the world's: it is kept in `localStorage`, so it is known
 * before the first paint and before the socket has said anything. `index.html` reads the same key
 * in a few lines of its own to set `data-theme` on the page before any style is drawn (a test
 * holds the two together). No three.js here: the menu in the main chunk reads it.
 */

export const THEME_KEY = "agent-city.theme";

/** What can be asked for. "system" follows the computer's own setting. */
export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type Theme = "light" | "dark";

/** What was saved, as a choice: anything not understood follows the system. */
export function themeChoice(saved: string | null | undefined): ThemeChoice {
  return saved === "light" || saved === "dark" ? saved : "system";
}

/** The look to draw for a choice, given whether the computer asks for dark. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === "system") return systemDark ? "dark" : "light";
  return choice;
}

/** The browser's bar takes the page's colour (the `theme-color` meta): each look's page colour. */
export const THEME_COLOUR: Record<Theme, string> = { light: "#ffffff", dark: "#141416" };

// ── The one copy of the choice, shared by every part of the page that shows or changes it ──

type Listener = () => void;
const listeners = new Set<Listener>();

/**
 * The choice made on this page. Storage is asked first only until one is made: a browser that
 * will not store it (a private window, a setting) still has it here until the page goes, so the
 * switch can reach every choice and shows the one in force.
 */
let chosen: ThemeChoice | null = null;

function readSaved(): ThemeChoice {
  if (chosen !== null) return chosen;
  try {
    return themeChoice(globalThis.localStorage?.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

function systemDark(): boolean {
  return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
}

/**
 * Puts a look on the page: the attribute the stylesheet reads, and the browser bar's colour. All of it changes at once:
 * with each button fading on its own the page was light and its buttons still dark for a moment (the owner, 2026-12-26), so
 * nothing fades while `data-swap` stands, for the two pictures it takes.
 */
export function applyTheme(theme: Theme): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (root.dataset.theme !== theme && typeof globalThis.requestAnimationFrame === "function") {
    root.dataset.swap = "";
    const gone = (): void => void delete root.dataset.swap;
    requestAnimationFrame(() => requestAnimationFrame(gone));
    // A hidden window draws nothing, and would keep it.
    globalThis.setTimeout(gone, 300);
  }
  root.dataset.theme = theme;
  globalThis.document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOUR[theme]);
}

export const themeStore = {
  /** The saved choice. */
  choice: readSaved,
  /** The look on the page now. */
  theme: (): Theme => resolveTheme(readSaved(), systemDark()),
  /** Saves a choice and draws it. A browser that will not keep it still draws it until the page goes. */
  set(choice: ThemeChoice): void {
    chosen = choice;
    try {
      if (choice === "system") globalThis.localStorage?.removeItem(THEME_KEY);
      else globalThis.localStorage?.setItem(THEME_KEY, choice);
    } catch {
      // Kept for this page only.
    }
    applyTheme(resolveTheme(choice, systemDark()));
    for (const l of listeners) l();
  },
  /** Called when the choice or the computer's own setting changes; returns how to stop. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    const media = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
    const onSystem = (): void => {
      applyTheme(resolveTheme(readSaved(), systemDark()));
      listener();
    };
    // Another tab of the app changed it.
    const onStorage = (e: StorageEvent): void => {
      if (e.key !== THEME_KEY && e.key !== null) return;
      // Storage works here and holds the newer word: this page's own is let go.
      chosen = null;
      onSystem();
    };
    media?.addEventListener("change", onSystem);
    globalThis.addEventListener?.("storage", onStorage);
    return () => {
      listeners.delete(listener);
      media?.removeEventListener("change", onSystem);
      globalThis.removeEventListener?.("storage", onStorage);
    };
  },
};
