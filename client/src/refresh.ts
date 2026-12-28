/**
 * Asks the app to read `/api/config` again. It is read when a setting or the towers change; a key saved
 * or removed changes neither, so its row said "Has a key" after the key had gone, until a reload.
 */
const listeners = new Set<() => void>();

export function refreshConfig(): void {
  for (const l of listeners) l();
}

export function onRefreshConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
