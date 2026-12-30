export const THEIRS: readonly string[];
export function swapFolders(places: {
  root: string;
  next: string;
  old: string;
  tries?: number;
  waitMs?: number;
}): Promise<void>;
export function keepProgram(places: { root: string; old: string }): void;
export function inWords(err: unknown): string;
export function clearOld(old: string): void;
