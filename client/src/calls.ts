/** A model's name without its maker's prefix: `nvidia/nemotron-3-ultra` reads `nemotron-3-ultra`. */
export function shortModel(model: string): string {
  // The practice models by what they are: "mock" is a programmer's word (the owner, 2026-12-23).
  if (/^mock\b/.test(model)) return "practice";
  const name = model.split("/").pop() ?? model;
  return name.length > 0 ? name : model;
}
