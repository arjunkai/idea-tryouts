export function bring(places: {
  from: string;
  to: string;
  copy?: (from: string, to: string) => void;
  running?: (root: string) => Promise<boolean>;
}): Promise<"new" | "newer" | "kept" | "later">;
