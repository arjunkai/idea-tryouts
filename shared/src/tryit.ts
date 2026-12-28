/**
 * What "Try it" says about a model (research 79, recommendation 7): one plain sentence for each way a
 * small call can end. Never the provider's raw text on its own (NN/g error messages); a refusal's own
 * words go after the app's sentence, cut short.
 */
export type TryOutcome = { ok: true; seconds: number } | { ok: false; kind: string; message: string };

export function trySentence(model: string, outcome: TryOutcome): string {
  if (outcome.ok) return `${model} answered in ${Math.max(1, Math.round(outcome.seconds))} s.`;
  const said = outcome.message.replace(/\s+/g, " ").trim().slice(0, 140);
  switch (outcome.kind) {
    case "usage_limit":
      return `${model}'s allowance is used up for now. ${said}`;
    case "gate_refused":
      return `The app held the call back: ${said}`;
    case "timeout":
      return `${model} didn't answer in time. Try again later, or choose another model.`;
    case "invalid_output":
      return `${model} answered, but not in the form the app needs. Choose another model.`;
    case "unavailable":
      return `${model} can't be reached this way: ${said}`;
    default:
      return `${model} failed: ${said}`;
  }
}

/** A configured model against the provider's list: listed, gone from it, or not known (no list). */
export function listedState(model: string, listed: readonly string[] | null): "listed" | "gone" | "unknown" {
  // An empty list is a provider that names none, not one that has dropped them all.
  if (listed === null || listed.length === 0) return "unknown";
  return listed.includes(model) ? "listed" : "gone";
}
