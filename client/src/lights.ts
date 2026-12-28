import { useSyncExternalStore } from "react";

/**
 * Which buildings are lit in the town beside a page, while something on it says so: as the grades come in, the town goes
 * dark and each row's letters light the building the idea came from. Null for the rest of the time, when the AIs' own
 * state lights them (`litAis`).
 */
let held: readonly string[] | null = null;
const listeners = new Set<() => void>();
export function holdLights(ids: readonly string[] | null): void {
  held = ids;
  for (const tell of listeners) tell();
}
export const useHeldLights = (): readonly string[] | null =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => held,
    () => null,
  );
