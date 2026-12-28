import { useRef } from "react";

/** The order a list had, with what has joined since at its end and what has left taken out. */
export function heldOrder(before: readonly string[], now: readonly string[]): string[] {
  return [...before.filter((id) => now.includes(id)), ...now.filter((id) => !before.includes(id))];
}

/**
 * A list keeps the order it had when its page was opened: one that sorts itself again while a round runs moves its rows
 * under the reader (the owner, 2026-12-25). Another `key`, a head that was pressed, sorts it afresh.
 */
export function useHeldOrder<T>(items: readonly T[], idOf: (item: T) => string, key = ""): T[] {
  const kept = useRef<{ key: string; order: string[] } | null>(null);
  const now = items.map(idOf);
  if (kept.current?.key !== key) kept.current = { key, order: now };
  kept.current.order = heldOrder(kept.current.order, now);
  const { order } = kept.current;
  return [...items].sort((a, b) => order.indexOf(idOf(a)) - order.indexOf(idOf(b)));
}
