import type { Dimension, IdeaGrade } from "@agent-city/shared";

/** How the graders of an idea stand on one line: under the letter each gave, the best letter first. Pure, and tested. */
export interface Stand {
  band: string;
  grades: IdeaGrade[];
}
const ORDER = "ABCDF";

export function standsOf(grades: readonly IdeaGrade[], line: Dimension): Stand[] {
  const by = new Map<string, IdeaGrade[]>();
  for (const g of grades) {
    const band = g.grades[line].letter.charAt(0);
    by.set(band, [...(by.get(band) ?? []), g]);
  }
  return [...by]
    .sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]))
    .map(([band, its]) => ({ band, grades: its }));
}
