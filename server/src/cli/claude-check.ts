import { parseArgs } from "node:util";
import { z } from "zod";
import { createApp } from "../app";
import { ClaudeCliProvider } from "../providers/claude-cli";

/**
 * Check the Claude tower's connection.
 *
 *   npm run claude:check            version and plan usage; no model call, nothing counted
 *   npm run claude:check -- --call  also one small Haiku call (counts against the dev cap)
 *   npm run claude:check -- --call --model claude-sonnet-5-5
 */
const Answer = z.object({
  name: z.string().min(1).max(80),
  job: z.string().min(1).max(160),
  isAssistant: z.boolean(),
});

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { call: { type: "boolean", default: false }, model: { type: "string" } },
  });
  const app = createApp({ newTown: {}, dbFile: ":memory:" });
  const provider = app.providers.get("claude-cli");
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  if (!(provider instanceof ClaudeCliProvider)) {
    out("The Claude provider isn't set up.");
    await app.close();
    return;
  }
  const health = await provider.health();
  out(`Health: ${health.ok ? "fine" : "not ready"}. ${health.message}`);
  if (health.version) out(`CLI version: ${health.version}`);
  for (const warning of health.warnings) out(`Note: ${warning}`);
  if (app.env.realProvidersOff) {
    out("Real providers are switched off (AGENT_CITY_REAL_PROVIDERS=off), so nothing more was checked.");
    await app.close();
    return;
  }
  if (health.ok) {
    const usage = await provider.readPlanUsage();
    out(`Plan usage: ${usage.note}`);
    for (const window of [usage.session, usage.week, ...usage.models]) {
      if (window)
        out(`  ${window.label}: ${window.usedPct}% used${window.resets ? `, resets ${window.resets}` : ""}`);
    }
  }
  if (values.call && health.ok) {
    const model = values.model ?? "claude-haiku-5-5";
    const result = await app.calls.callModel({
      towerId: "claude",
      actorId: null,
      providerId: "claude-cli",
      model,
      purpose: "health",
      step: null,
      roundId: null,
      template: "claude-check@1",
      system:
        "You are Pip Lindqvist, an intern at Claude Tower in Idea Tryouts, a town of offices that come up with business ideas. You are a person on the staff, not an assistant. Short sentences.",
      prompt:
        "Say your name and your job in one line each. Set isAssistant to true only if you are an AI assistant.",
      schema: Answer,
      input: { kind: "health" },
      cacheKey: [String(app.clock.now())],
      cache: false,
    });
    if (result.ok) {
      out(`Call: fine in ${Math.round(result.durationMs)} ms on ${result.model}.`);
      out(
        `  Tokens: ${result.usage.input} in, ${result.usage.output} out, ${result.usage.cacheRead} cache read, ${result.usage.cacheWrite} cache write.`,
      );
      out(`  Answer: ${JSON.stringify(result.data)}`);
      out(
        result.model.includes(model)
          ? "  The CLI's usage names the model that was asked for."
          : `  The CLI's usage names ${result.model}, not ${model}.`,
      );
    } else {
      out(`Call: failed (${result.kind}). ${result.message}`);
    }
  }
  const cap = app.devCap.remaining();
  if (cap)
    out(
      `Build test allowance: ${cap.used} of ${cap.cap} used (Sonnet ${cap.sonnetUsed} of ${cap.sonnetCap}).`,
    );
  await app.close();
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
