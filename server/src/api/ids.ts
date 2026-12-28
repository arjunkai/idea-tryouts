/**
 * Whether a string can be an id in this town. Every id the app makes fits the pattern, and a name
 * every plain object already has ("__proto__", "constructor") never does: looked up as
 * `state.ideas[id]` it would find Object.prototype, and an event naming it would write onto the
 * prototype in every process that replays the log.
 */
export function safeId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length <= 160 &&
    /^[A-Za-z0-9][A-Za-z0-9._:#-]*$/.test(value) &&
    !(value in Object.prototype)
  );
}

/** The ids in a request: its route params, and the body fields that name things in the town. */
export function idsAreSafe(params: unknown, body: unknown): boolean {
  const values: unknown[] = Object.values((params ?? {}) as Record<string, unknown>);
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    for (const [key, value] of Object.entries(body)) {
      if (/Id$/.test(key) && value !== null && value !== undefined) values.push(value);
      if ((/Ids$/.test(key) || key === "towers" || key === "resting") && Array.isArray(value))
        values.push(...value);
      if (key === "staff" && typeof value === "object" && value !== null) values.push(...Object.keys(value));
    }
  }
  return values.every(safeId);
}
