import type { IdeaState } from "@agent-city/shared";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { api, failed } from "../api";
import { type Hold, move, press, release, type Side } from "../pill";
import { S } from "../strings";
import { shortName } from "../words";
import { say } from "./said";

const TYPING = "input, textarea, select, dialog, [role='dialog'], [contenteditable='true']";

/**
 * What moved last, the pointer or the focus: Y and N answer that row. The one pressed last keeps the focus, and answered
 * in place of the one pointed at; `:focus-visible` can't tell them apart, since any key press turns it on.
 */
let pointing = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointermove", () => {
    pointing = true;
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Tab" || e.key.startsWith("Arrow")) pointing = false;
    },
    true,
  );
}

/**
 * Yes and No in one pill with a thumb that slides (decision 575). It is one element for as long as the row stands, or the
 * thumb could not slide: from empty it is there at once under the side pressed and only fades in; a change slides. The
 * pointer draws no shape on it. `pill.ts` has what a press does.
 */
export function Pill({
  value,
  label,
  onAnswer,
  row,
  off = false,
  picture = false,
}: {
  value: Side;
  label: string;
  onAnswer: (side: Side) => void;
  /** Y and N answer this one while its row is pointed at or has focus. Not given, the page's only pill. */
  row?: string;
  /** Nothing can be kept just now. */
  off?: boolean;
  /** Only a picture of it, for the eye: it answers a press, and no key comes to it. */
  picture?: boolean;
}) {
  const [hold, setHold] = useState<Hold | null>(null);
  const shown = hold ? hold.at : value;
  // The side the thumb stands on, which it keeps while it fades away; and whether it has only just come.
  const [at, setAt] = useState<Side>(value);
  const [first, setFirst] = useState(false);
  const before = useRef(shown);
  if (before.current !== shown) {
    const was = before.current;
    before.current = shown;
    if (shown !== "") {
      setFirst(was === "");
      setAt(shown);
    }
  }
  const box = useRef<HTMLFieldSetElement | null>(null);
  const upAt = useRef(Number.NEGATIVE_INFINITY);
  const answer = useRef(onAnswer);
  answer.current = onAnswer;
  const now = useRef(value);
  now.current = value;
  const down = (e: PointerEvent): void => {
    if (off || e.button !== 0 || !box.current) return;
    box.current.setPointerCapture(e.pointerId);
    setHold(press(box.current.getBoundingClientRect(), value, e.clientX, e.clientY));
  };
  const moved = (e: PointerEvent): void => {
    const el = box.current;
    if (hold && el) setHold(move(hold, el.getBoundingClientRect(), e.clientX, e.clientY));
  };
  const up = (e: PointerEvent): void => {
    if (!hold) return;
    const next = e.type === "pointercancel" ? hold.was : release(hold, e.timeStamp - upAt.current);
    upAt.current = e.timeStamp;
    setHold(null);
    if (next !== hold.was) onAnswer(next);
  };
  const choose = (side: "yes" | "no"): void => onAnswer(value === side ? "" : side);
  const arrows = (e: KeyboardEvent): void => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    box.current?.querySelectorAll("button")[e.key === "ArrowLeft" ? 0 : 1]?.focus();
  };
  useEffect(() => {
    if (picture) return;
    const onKey = (e: globalThis.KeyboardEvent): void => {
      const key = e.key.toLowerCase();
      if (off || (key !== "y" && key !== "n") || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target instanceof Element && e.target.closest(TYPING)) return;
      if (row !== undefined) {
        const focused = document.activeElement?.closest<HTMLElement>("[data-idea]");
        const under = document.querySelector<HTMLElement>("[data-idea]:hover");
        const its = pointing ? (under ?? focused) : (focused ?? under);
        if (its?.dataset.idea !== row) return;
      }
      const side = key === "y" ? "yes" : "no";
      answer.current(now.current === side ? "" : side);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [row, off, picture]);
  return (
    <fieldset
      ref={box}
      className={first ? "yn first" : "yn"}
      disabled={off}
      data-v={shown === "" ? undefined : shown}
      data-at={at === "" ? "yes" : at}
      onPointerDown={down}
      onPointerMove={moved}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={arrows}
      onMouseDown={picture ? (e) => e.preventDefault() : undefined}
    >
      <legend className="sr">{label}</legend>
      <i aria-hidden="true" />
      {(["yes", "no"] as const).map((side) => (
        <button
          key={side}
          type="button"
          aria-pressed={shown === side}
          tabIndex={picture || (shown !== "" && shown !== side) ? -1 : 0}
          // A press has answered already (the pointer's own events); only a click from the keyboard has work left.
          onClick={(e) => {
            if (e.detail === 0) choose(side);
          }}
        >
          {side === "yes" ? S.labels.yes : S.labels.no}
        </button>
      ))}
    </fieldset>
  );
}

const SAID = { up: "yes", down: "no", none: "" } as const;
const VOTE = { yes: "up", no: "down", "": "none" } as const;

/** "Worth building?" of one idea: what was pressed shows at once, and goes back if the app could not keep it. */
export function YesNo({
  idea,
  alone = false,
  off = false,
}: {
  idea: IdeaState;
  alone?: boolean;
  /** The app can't keep an answer just now. */
  off?: boolean;
}) {
  const kept = SAID[idea.vote];
  const [mine, setMine] = useState<Side | null>(null);
  if (mine !== null && mine === kept) setMine(null);
  return (
    <Pill
      value={mine ?? kept}
      label={S.body.worthBuilding(shortName(idea.current.title))}
      off={off}
      {...(alone ? {} : { row: idea.id })}
      onAnswer={(side) => {
        setMine(side);
        void api.vote(idea.id, VOTE[side]).then((r) => {
          if (!failed(r)) return;
          setMine(null);
          say(S.errors.actionFailed(r.reason));
        });
      }}
    />
  );
}
