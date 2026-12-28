import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePressBeside } from "./backdrop";

/**
 * "Are you sure?" before an action that loses something and cannot be undone (the owner,
 * 2026-12-20; decision 433): clearing the call history, removing a key, removing a queued brief,
 * stopping a lab run or an evidence check part way. One modal dialog for the whole app, like
 * "Save your changes?": it says what will be lost, the safe choice has the focus and Escape takes
 * it, and the action's button names the action (NN/g, "Confirmation Dialogs Can Prevent User
 * Errors (If Not Overused)": only where work is lost, never for a routine step).
 */
export interface Ask {
  title: string;
  body: string;
  /** The action, named: "Clear call history", never "OK". */
  confirm: string;
  /** The safe choice, named: "Keep the history". */
  cancel: string;
  /** Nothing is lost, but it can't be changed after: the action's button is plain, not red. */
  final?: boolean;
}

let asking: (Ask & { answer: (yes: boolean) => void }) | null = null;
const listeners = new Set<() => void>();
const changed = (): void => {
  for (const listen of listeners) listen();
};

/**
 * A double press on a dialog's button: its second half fell through the closed dialog and opened
 * whatever stood behind it (the recheck of 2026-12-23). Presses are not heard for a moment after.
 */
const SECOND_PRESS_MS = 350;
export function dropSecondPress(e: { detail: number }): void {
  if (e.detail === 0) return; // from the keyboard
  const drop = (click: Event): void => {
    click.preventDefault();
    click.stopPropagation();
  };
  document.addEventListener("click", drop, true);
  window.setTimeout(() => document.removeEventListener("click", drop, true), SECOND_PRESS_MS);
}

/** Ask, and hear yes or no. A second question while one is open answers the first no. */
export function confirmAction(ask: Ask): Promise<boolean> {
  asking?.answer(false);
  return new Promise((resolve) => {
    asking = {
      ...ask,
      answer: (yes) => {
        asking = null;
        changed();
        resolve(yes);
      },
    };
    changed();
  });
}

const subscribe = (listen: () => void): (() => void) => {
  listeners.add(listen);
  return () => listeners.delete(listen);
};
const current = () => asking;

/** The dialog, once for the whole app. */
export function ConfirmDialog() {
  const ask = useSyncExternalStore(subscribe, current);
  const ref = useRef<HTMLDialogElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  const returnTo = useRef<Element | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (ask && !dialog.open) {
      returnTo.current = document.activeElement;
      dialog.showModal();
      safe.current?.focus();
    } else if (!ask && dialog.open) {
      dialog.close();
      if (returnTo.current instanceof HTMLElement) returnTo.current.focus();
    }
  }, [ask]);
  // Asked on one page, it does not stay open over the next (Back while it is open): that is a no.
  useEffect(() => {
    if (!ask) return;
    const no = (): void => ask.answer(false);
    window.addEventListener("hashchange", no);
    return () => window.removeEventListener("hashchange", no);
  }, [ask]);
  const beside = usePressBeside(() => ask?.answer(false));
  return (
    <dialog
      ref={ref}
      className="dlg"
      {...beside}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-text"
      onCancel={(e) => {
        e.preventDefault();
        ask?.answer(false);
      }}
    >
      <h2 id="confirm-title">{ask?.title}</h2>
      <p id="confirm-text">{ask?.body}</p>
      <div className="acts1">
        <button
          type="button"
          ref={safe}
          className="btn"
          onClick={(e) => {
            dropSecondPress(e);
            ask?.answer(false);
          }}
        >
          {ask?.cancel}
        </button>
        <button
          type="button"
          className={ask?.final ? "btn gold" : "btn lose"}
          onClick={(e) => {
            dropSecondPress(e);
            ask?.answer(true);
          }}
        >
          {ask?.confirm}
        </button>
      </div>
    </dialog>
  );
}
