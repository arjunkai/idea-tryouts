import { type MouseEvent, type PointerEvent, useRef } from "react";

/** Whether a press is beside a box and not on it: its padding is the box too, to the eye and to a pointer. */
const isBeside = (e: MouseEvent<HTMLElement> | PointerEvent<HTMLElement>): boolean => {
  if (e.target !== e.currentTarget) return false;
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};

/**
 * Closes a box on a press beside it, and only on one: a press that begins inside, where words are picked with the mouse,
 * and ends outside is a click on the box itself to the browser, and it closed with everything typed in it (2026-12-25).
 */
export function usePressBeside(close: () => void): {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onClick: (e: MouseEvent<HTMLElement>) => void;
} {
  const began = useRef(false);
  return {
    onPointerDown: (e) => {
      began.current = isBeside(e);
    },
    onClick: (e) => {
      const beside = began.current && isBeside(e);
      began.current = false;
      if (beside) close();
    },
  };
}
