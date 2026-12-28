import type { Route } from "./routes";

/**
 * Unsaved changes (the owner, 2026-12-19): a form with changes not yet
 * saved registers a guard, and leaving it asks "Save your changes?" with Save, Discard changes
 * and Keep editing. It is asked where the form would go away: a change of address (a link, the
 * sidebar, Back). Closing the window gets
 * the browser's own question, which no page can word.
 *
 * No React here, so the rules are tested without a browser; `components/unsaved.tsx` holds the
 * hook and the dialog.
 */

export type Guard = {
  /** Whether the form holds changes not yet saved. */
  dirty: () => boolean;
  /** Saves the form; true when it saved. A failed save keeps the page, with the form's error. */
  save: () => Promise<boolean>;
  /** What was changed, for the question: "your profile". */
  what: string;
  /** Puts the form back as it opened, for a form that stays on screen after a Discard. */
  discard?: () => void;
  /**
   * What is typed is already kept as a draft (`drafts.ts`): the form starts or locks something, so the
   * question keeps the draft and never sends it, and closing the window loses nothing.
   */
  draft?: boolean;
  /** Addresses the form stays on screen for, so going there leaves nothing behind. */
  stays?: (next: Route) => boolean;
};

const guards = new Set<Guard>();

/** The question on screen, if any. */
export type Asking = { guards: readonly Guard[]; saving: boolean };
let asking: Asking | null = null;
let settle: ((leave: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function changed(next: Asking | null): void {
  asking = next;
  for (const l of listeners) l();
}

export function subscribeAsking(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentAsking(): Asking | null {
  return asking;
}

/**
 * For a box that is saved as it is left. The question takes the cursor out of the box, and with that the words were saved
 * while it said that they weren't: "Discard" then threw nothing away, and they went to every AI (2026-12-25).
 */
export function unlessAsking(save: () => void): void {
  if (asking === null) save();
}

let unloadHooked = false;

export function addGuard(guard: Guard): () => void {
  guards.add(guard);
  if (!unloadHooked && typeof window !== "undefined") {
    unloadHooked = true;
    // The browser words this one itself; a page can only ask for it.
    window.addEventListener("beforeunload", (e) => {
      if (closingLoses()) e.preventDefault();
    });
  }
  return () => {
    guards.delete(guard);
  };
}

export function anyDirty(): boolean {
  for (const g of guards) if (g.dirty()) return true;
  return false;
}

/** Whether closing the window would lose something: a draft is there again next time. */
export function closingLoses(): boolean {
  for (const g of guards) if (g.dirty() && !g.draft) return true;
  return false;
}

/** The forms with changes that going to `next` would leave behind. */
export function blockingRoute(next: Route): Guard[] {
  return [...guards].filter((g) => g.dirty() && !(g.stays?.(next) ?? false));
}

/**
 * Asks about `blocking`; resolves true to go on. Nothing to ask goes on at once; a second
 * question while one is open stays where it is.
 */
export function askToLeave(blocking: readonly Guard[]): Promise<boolean> {
  if (blocking.length === 0) return Promise.resolve(true);
  if (asking) return Promise.resolve(false);
  return new Promise((resolve) => {
    settle = resolve;
    changed({ guards: blocking, saving: false });
  });
}

function finish(leave: boolean): void {
  const done = settle;
  settle = null;
  changed(null);
  done?.(leave);
}

/** The owner's answer. Save saves every form asked about, in turn, and stays if one fails. */
export async function answerLeave(choice: "save" | "discard" | "stay"): Promise<void> {
  if (!asking || asking.saving) return;
  if (choice === "discard") for (const g of asking.guards) g.discard?.();
  if (choice !== "save") return finish(choice === "discard");
  const { guards: blocking } = asking;
  changed({ guards: blocking, saving: true });
  let saved = true;
  for (const g of blocking) {
    try {
      saved = (await g.save()) && saved;
    } catch {
      saved = false;
    }
    if (!saved) break;
  }
  finish(saved);
  if (!saved) showWhatIsWrong();
}

/** Save could not save: go to the field that is wrong, which may be off the screen. */
function showWhatIsWrong(): void {
  if (typeof document === "undefined") return;
  window.setTimeout(() => {
    const field = document.querySelector<HTMLElement>('main [aria-invalid="true"]');
    const at = field ?? document.querySelector<HTMLElement>('main .bad[role="alert"]');
    at?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }, 50);
}

/** For tests: forget every guard and any open question. */
export function resetUnsaved(): void {
  guards.clear();
  settle = null;
  asking = null;
}
