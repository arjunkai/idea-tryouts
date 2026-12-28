type Won = { award: string; roundId: string | null };

/** Each award once, most-won first, with the rounds it was won in. Pure, for the list below. */
export function awardRows(
  awards: readonly Won[],
  roundNumber: (roundId: string) => number | null,
): Array<{ name: string; count: number; rounds: number[]; seasons: number }> {
  const rows = new Map<string, { name: string; count: number; rounds: number[]; seasons: number }>();
  for (const a of awards) {
    const row = rows.get(a.award) ?? { name: a.award, count: 0, rounds: [], seasons: 0 };
    row.count += 1;
    const n = a.roundId === null ? null : roundNumber(a.roundId);
    if (n === null) row.seasons += 1;
    else row.rounds.push(n);
    rows.set(a.award, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, rounds: [...r.rounds].sort((x, y) => x - y) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
