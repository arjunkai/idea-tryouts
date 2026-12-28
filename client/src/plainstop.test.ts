import { describe, expect, it } from "vitest";
import { plainRunEnd, plainStop } from "./plainstop";
import { S } from "./strings";

/** Reasons as the server wrote them in a real town, ids and all (2026-12-24). */
const REAL: ReadonlyArray<readonly [string, string]> = [
  ["This tower's free allowance of 50 requests a day is used up.", S.body.whyDay],
  [
    "Groq's free allowance for today is used up. Back by 02:00 UTC. (Rate limit reached for model `m` in organization `org_1`)",
    S.body.whyDay,
  ],
  ["OpenRouter is rate limited. Back in 30 seconds. (Provider returned error)", S.body.whyRate],
  ["Groq turned the request down (400): Failed to validate JSON. Please adjust your prompt.", S.body.whyForm],
  ["Groq turned the request down (413): Request too large for model `m`", S.body.whyLarge],
  [
    "NVIDIA turned the request down (400): Function id 'f': DEGRADED function cannot be invoked",
    S.body.whyDown,
  ],
  [
    "Couldn't reach NVIDIA. Check the internet connection, then retry. (Cannot connect to API: 1.2.3.4:443)",
    S.body.whyReach,
  ],
  ["NVIDIA took too long and the call was stopped.", S.body.whySlow],
  ["Your Claude plan is at 86% of its week. The reserve line is 85%.", S.body.whyPlan],
  ["This tower's limit of 40 calls per round is used up. Raise it on the Usage page.", S.body.whyLimit],
];

/** The other reasons the server can give, as they stand in its code. */
const OTHERS: ReadonlyArray<readonly [string, string]> = [
  ["Your Claude plan's 5-hour session limit is used up.", S.body.whyPlan],
  ["Your Claude plan's weekly Opus limit is used up.", S.body.whyPlan],
  ["Claude is rate limiting requests for a moment.", S.body.whyRate],
  ["Groq Tower's limit for a round is 0. Raise it on the Usage page to let it play.", S.body.whyLimit],
  ["Groq has no key. Add one in Settings, under AI providers.", S.body.whyNoKey],
  ['Ollama is running but is missing qwen3.5:4b. Run "ollama pull qwen3.5:4b", then retry.', S.body.whyModel],
  ["Groq answered, but with nothing the app can read. Try again in a few minutes. (<html>)", S.body.whyForm],
  ["Ollama answered with something that isn't JSON.", S.body.whyForm],
  [
    "The Claude CLI answered in a form this app doesn't know. A newer CLI may have changed print mode.",
    S.body.whyForm,
  ],
  ["Ollama returned an error: model runner has stopped", S.body.whyDown],
  ["Groq answered with an error (500). Try again in a few minutes.", S.body.whyDown],
  [
    "Claude Code isn't installed at ~/.local/bin/claude.exe. Install it and log in, then retry.",
    S.body.whyMissing,
  ],
  ["The Claude CLI isn't logged in. Run claude once in a terminal and log in, then retry.", S.body.whySignIn],
  ["Claude Code couldn't be started: spawn EPERM", S.body.whyOff],
  ["Groq gave no answer.", S.body.whyReach],
];

describe("why something stopped, in a few words", () => {
  it("has its own words for each reason a real town met", () => {
    for (const [reason, said] of [...REAL, ...OTHERS]) expect(plainStop(reason), reason).toBe(said);
  });

  it("never passes on what the provider sent, whatever it is", () => {
    expect(plainStop("Something new happened. Try later. (secret org_9 text)")).toBe(
      "Something new happened",
    );
  });

  it("says why a run of rounds ended without a provider's text or a page that has gone", () => {
    expect(plainRunEnd("NVIDIA Tower hit a limit. Couldn't reach NVIDIA. (Cannot connect: 1.2.3.4)")).toBe(
      "NVIDIA: not answering.",
    );
    expect(plainRunEnd("The season ended. Its reports are on the Reports page.")).not.toContain(
      "Reports page",
    );
  });
});
