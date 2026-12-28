import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { usePressBeside } from "./backdrop";
import { dropSecondPress } from "./confirm";

/**
 * A box over the page: the page behind can't be used while it is open and Tab stays inside it, Escape and a press beside it
 * are its safe way out, and what had the keyboard before gets it back.
 */
export function Dialog({
  className = "",
  labelledBy,
  describedBy,
  first,
  onCancel,
  children,
}: {
  className?: string;
  labelledBy: string;
  describedBy?: string;
  /** What has the keyboard when it opens: its safe answer. */
  first?: RefObject<HTMLElement | null>;
  onCancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const beside = usePressBeside(onCancel);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens.
  useEffect(() => {
    const dialog = ref.current;
    const before = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    first?.current?.focus();
    return () => {
      dialog?.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dlg ${className}`}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      {...beside}
    >
      {children}
    </dialog>
  );
}

/** A question with its answers in a row: the one that loses something bare at the left, the safe one, then the one meant. */
export function Question({
  id,
  title,
  text,
  also,
  safe,
  go,
  busy = false,
}: {
  id: string;
  title: string;
  text: ReactNode;
  also?: { label: string; press: () => void };
  safe: { label: string; press: () => void };
  go: { label: string; press: () => void };
  busy?: boolean;
}) {
  const keep = useRef<HTMLButtonElement | null>(null);
  // A double press on an answer: its second half fell through the closed box and opened what stood behind it.
  const press = (what: () => void) => (e: { detail: number }) => {
    dropSecondPress(e);
    what();
  };
  return (
    <Dialog labelledBy={`${id}-title`} describedBy={`${id}-text`} first={keep} onCancel={safe.press}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-text`}>{text}</p>
      <div className="acts1">
        {also ? (
          <button type="button" className="btn bare first" disabled={busy} onClick={press(also.press)}>
            {also.label}
          </button>
        ) : null}
        <button type="button" ref={keep} className="btn" disabled={busy} onClick={press(safe.press)}>
          {safe.label}
        </button>
        <button type="button" className="btn gold" disabled={busy} aria-busy={busy} onClick={press(go.press)}>
          {go.label}
        </button>
      </div>
    </Dialog>
  );
}
