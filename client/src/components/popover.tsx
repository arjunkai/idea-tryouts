import { Check, ChevronDown } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Ic } from "./kit";

/** Closes what is open when the pointer goes down anywhere else. */
function useOutside(open: boolean, box: RefObject<HTMLElement | null>, close: () => void): void {
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (!open) return;
    const outside = (e: globalThis.PointerEvent): void => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) shut.current();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, box]);
}

/** Which way a small box opens: down, unless the window ends there; and from the side of the button that has room. */
function placeOf(button: HTMLElement | null, tall: number, wide: number): string {
  const r = button?.getBoundingClientRect();
  if (!r) return "";
  const up = r.bottom + tall > window.innerHeight && r.top > tall;
  return `${up ? "up" : "down"} ${r.left + wide > window.innerWidth - 16 ? "from-right" : "from-left"}`;
}

/**
 * A button that asks before it does what it says, in a small box at itself: nothing else on the page moves, and what was
 * pressed stays where it was. Escape, a press outside and the first button all leave things as they are.
 */
export function AskUnder({
  label,
  title,
  children,
  keep,
  go,
  onGo,
  quiet = false,
  busy = false,
  lose = false,
  tip,
  also,
}: {
  label: string;
  title: string;
  children: ReactNode;
  /** The safe choice, named, which has the focus. */
  keep: string;
  go: string;
  onGo: () => void;
  /** A link instead of a button. */
  quiet?: boolean;
  busy?: boolean;
  /** Something is lost by it: the button says so in its colour. */
  lose?: boolean;
  /** What a pointer that rests on the button is told. */
  tip?: string;
  /** A third way, between the two. */
  also?: { label: string; onGo: () => void } | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState("");
  const box = useRef<HTMLDivElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const close = (): void => {
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  };
  useOutside(open, box, () => setOpen(false));
  useEffect(() => {
    if (open) safe.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape is heard for whichever of its buttons has focus.
    <div
      className="asks"
      ref={box}
      onKeyDown={(e) => {
        if (!open || e.key !== "Escape") return;
        e.stopPropagation();
        close();
      }}
    >
      <button
        ref={opener}
        type="button"
        className={quiet ? "link" : "btn"}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={busy}
        title={tip}
        onClick={() => {
          setPlace(placeOf(opener.current, 200, also ? 480 : 360));
          setOpen(!open);
        }}
      >
        {label}
      </button>
      {open ? (
        <section className={`pop ask ${also ? "three" : ""} ${place}`} role="dialog" aria-labelledby={id}>
          <h2 id={id}>{title}</h2>
          <p>{children}</p>
          <div className="acts1">
            <button ref={safe} type="button" className="btn" onClick={close}>
              {keep}
            </button>
            {also ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  close();
                  also.onGo();
                }}
              >
                {also.label}
              </button>
            ) : null}
            <button
              type="button"
              className={lose ? "btn lose" : "btn gold"}
              onClick={() => {
                close();
                onGo();
              }}
            >
              {go}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

export interface PickOption<T extends string> {
  value: T;
  label: string;
}

/** One of a few, on a button with the list under it: the arrow keys go through it, Enter takes one, Escape leaves it. */
export function Pick<T extends string>({
  value,
  options,
  onPick,
  label,
  width,
  disabled = false,
  hint,
  slim = false,
}: {
  value: T | null;
  /** As wide as its words: one of several filters on a line. */
  slim?: boolean;
  options: ReadonlyArray<PickOption<T>>;
  onPick: (to: T) => void;
  /** What is chosen here, for somebody who hears the page. */
  label: string;
  width?: number;
  disabled?: boolean;
  /** Stands there while nothing is chosen. */
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState("");
  const box = useRef<HTMLSpanElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const now = options.find((o) => o.value === value);
  const shut = (): void => {
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  };
  useOutside(open, box, () => setOpen(false));
  useLayoutEffect(() => {
    if (!open) return;
    const lines = list.current?.querySelectorAll<HTMLElement>("[role=option]");
    const at = options.findIndex((o) => o.value === value);
    lines?.[Math.max(0, at)]?.focus({ preventScroll: true });
    lines?.[Math.max(0, at)]?.scrollIntoView({ block: "nearest" });
  }, [open, options, value]);
  const step = (by: number): void => {
    const lines = [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const at = lines.indexOf(document.activeElement as HTMLElement);
    lines[(at + by + lines.length) % lines.length]?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are heard for whichever line has focus.
    <span
      className="picker"
      ref={box}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          shut();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          step(e.key === "ArrowDown" ? 1 : -1);
        } else if (e.key === "Tab") setOpen(false);
      }}
    >
      <button
        ref={opener}
        type="button"
        className={slim ? "sel slim" : "sel"}
        style={width ? { minWidth: width } : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}: ${now?.label ?? hint ?? ""}`}
        disabled={disabled}
        onClick={() => {
          setPlace(placeOf(opener.current, Math.min(308, options.length * 36 + 24), 190));
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (open || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {now?.label ?? hint}
        <Ic of={ChevronDown} />
      </button>
      {open ? (
        <div
          className={`pop list ${options.length > 8 ? "long" : ""} ${place}`}
          role="listbox"
          id={id}
          aria-label={label}
          ref={list}
        >
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={o.value === value}
              onClick={() => {
                shut();
                if (o.value !== value) onPick(o.value);
              }}
            >
              {o.label}
              {o.value === value ? <Ic of={Check} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

/** On or off, at once. */
export function Switch({
  on,
  label,
  onFlip,
  disabled = false,
}: {
  on: boolean;
  label: string;
  onFlip: (to: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onFlip(!on)}
    />
  );
}
