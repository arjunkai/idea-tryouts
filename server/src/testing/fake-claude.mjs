// A stand-in for the Claude Code CLI, run as `process.execPath fake-claude.mjs`
// (a `.cmd` can't be spawned without a shell). It answers in the shape the real
// CLI printed on 2026-11-26 (version 2.1.284), with the user's email, paths and
// session ids scrubbed. Runs of this script are never counted against the dev cap.
//
// Switches, all through the environment:
//   FAKE_CLAUDE_MODE   ok (default) | session_limit | weekly_limit | sonnet_limit |
//                      auth_error | no_model_usage | garbage | invalid_once | hang |
//                      usage_unreadable | extra_usage | no_credit | gave_up
//   FAKE_CLAUDE_SIGNIN what `claude auth status` says: plan (default) | console | free | none | old (a CLI without it)
//   FAKE_CLAUDE_LOG    a file to append one JSON line per run to (args, cwd, env keys)
//   FAKE_CLAUDE_STATE  a file used by invalid_once to remember it already failed
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const mode = process.env.FAKE_CLAUDE_MODE ?? "ok";
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) stdin += chunk;

if (process.env.FAKE_CLAUDE_LOG) {
  let cwdEntries = [];
  try {
    cwdEntries = readdirSync(process.cwd());
  } catch {
    cwdEntries = ["<unreadable>"];
  }
  const systemFile = flag("--system-prompt-file");
  appendFileSync(
    process.env.FAKE_CLAUDE_LOG,
    `${JSON.stringify({
      args,
      cwd: process.cwd(),
      cwdEntries,
      envKeys: Object.keys(process.env).sort(),
      stdin,
      system: systemFile && existsSync(systemFile) ? readFileSync(systemFile, "utf8") : null,
    })}\n`,
  );
}

if (args.includes("--version")) {
  process.stdout.write("2.1.284 (Claude Code)\n");
  process.exit(0);
}

// As the real one on 2026-12-27 (2.1.356): a key alone changes nothing about the sign-in it reports.
if (args[0] === "auth") {
  const signin = process.env.FAKE_CLAUDE_SIGNIN ?? "plan";
  const says = {
    plan: { loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro", email: "user@example.com" },
    console: { loggedIn: true, authMethod: "api_key", subscriptionType: null },
    free: { loggedIn: true, authMethod: "claude.ai", subscriptionType: null },
    none: { loggedIn: false, authMethod: "none" },
  }[signin];
  process.stdout.write(says ? `${JSON.stringify(says)}\n` : "error: unknown command 'auth'\n");
  process.exit(says?.loggedIn ? 0 : 1);
}

const FILLER = [
  "ferry",
  "ladder",
  "bakery",
  "choir",
  "kettle",
  "tailor",
  "harbour",
  "orchard",
  "lantern",
  "pigeon",
  "quarry",
  "saddle",
  "thimble",
  "umbrella",
  "violin",
  "walnut",
  "anchor",
  "bicycle",
  "candle",
  "drum",
  "engine",
  "fiddle",
  "garden",
  "hammer",
  "island",
  "jacket",
  "kitchen",
  "lemon",
  "market",
  "needle",
  "oven",
  "pencil",
  "quilt",
  "river",
  "station",
  "ticket",
  "village",
  "window",
  "yard",
  "zipper",
];
let salt = "";
function pick(hint, n) {
  let h = 5381;
  for (const ch of `${salt}|${hint}|${n}`) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return FILLER[h % FILLER.length];
}

function minimal(schema, hint = "sample") {
  if (schema === null || typeof schema !== "object") return null;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) return minimal(schema.anyOf[0], hint);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "object") {
    const out = {};
    for (const [key, child] of Object.entries(schema.properties ?? {})) out[key] = minimal(child, key);
    return out;
  }
  if (type === "array") {
    const items = [];
    for (let i = 0; i < (schema.minItems ?? 0); i++) items.push(minimal(schema.items, `${hint} ${i + 1}`));
    return items;
  }
  if (type === "string") {
    const min = schema.minLength ?? 1;
    const max = schema.maxLength ?? 200;
    let text = salt
      ? [1, 2, 3, 4, 5, 6].map((n) => pick(hint, n)).join(" ")
      : `A plain ${hint} line from the fake Claude`;
    while (text.length < min) text += " with a few more words";
    return text.slice(0, Math.max(min, Math.min(max, text.length)));
  }
  if (type === "integer" || type === "number") return schema.minimum ?? 0;
  if (type === "boolean") return false;
  return hint;
}

const base = {
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 948,
  duration_api_ms: 747,
  num_turns: 2,
  session_id: "00000000-0000-0000-0000-000000000000",
  stop_reason: "end_turn",
  uuid: "00000000-0000-0000-0000-000000000000",
};
const out = (value) => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exit(0);
};

// `claude -p "/usage"`: no model call, plain text in `result`.
if (args.includes("/usage")) {
  // Logged out, or a CLI whose print mode has changed: no figures here either.
  if (["usage_unreadable", "auth_error", "no_model_usage", "garbage"].includes(mode)) {
    out({ ...base, num_turns: 0, total_cost_usd: 0, result: "Usage is not available right now.", usage: {} });
  }
  const session = process.env.FAKE_CLAUDE_SESSION_PCT ?? "35";
  const week = process.env.FAKE_CLAUDE_WEEK_PCT ?? "23";
  out({
    ...base,
    num_turns: 0,
    total_cost_usd: 0,
    usage: {},
    result: [
      "You are currently using your subscription to power your Claude Code usage",
      "",
      `Current session: ${session}% used � resets Nov 26, 3:59am (America/New_York)`,
      `Current week (all models): ${week}% used � resets Nov 28, 12:59am (America/New_York)`,
      "Current week (Fable): 11% used � resets Nov 28, 12:59am (America/New_York)",
      "",
      "What used it: this machine, 4 sessions",
    ].join("\n"),
  });
}

const model = flag("--model") ?? "claude-haiku-5-5";
const failed = (result, status = null) =>
  out({
    ...base,
    is_error: true,
    api_error_status: status,
    num_turns: 0,
    total_cost_usd: 0,
    result,
    modelUsage: {},
  });

// Bare mode never touches a sign-in: it has the key it is handed, or nothing.
if (args.includes("--bare")) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) failed("Not logged in · Please run /login");
  if (key.includes("refused")) failed("Invalid API key · Fix external API key", 401);
}
if (mode === "extra_usage")
  failed(
    "API Error: 400 Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going.",
    400,
  );
if (mode === "no_credit") failed("Credit balance is too low", 400);
// As 2.1.356 answered on 2026-12-27, when one line was 7 characters over the form's.
if (mode === "gave_up")
  out({
    ...base,
    subtype: "error_max_structured_output_retries",
    is_error: true,
    total_cost_usd: 0.004,
    errors: ["Failed to provide valid structured output after 5 attempts"],
    modelUsage: { [model]: { inputTokens: 10, outputTokens: 4000, costUSD: 0.004 } },
  });

if (mode === "hang") {
  await new Promise((resolve) => setTimeout(resolve, 600_000));
}
if (mode === "garbage") {
  process.stdout.write("this is not json at all\n");
  process.exit(0);
}
if (mode === "session_limit") {
  out({
    ...base,
    subtype: "error_during_execution",
    is_error: true,
    api_error_status: 429,
    num_turns: 0,
    total_cost_usd: 0,
    result: "You've hit your session limit � resets 3:40pm (America/New_York)",
    modelUsage: {},
  });
}
if (mode === "weekly_limit") {
  out({
    ...base,
    subtype: "error_during_execution",
    is_error: true,
    api_error_status: 429,
    num_turns: 0,
    total_cost_usd: 0,
    result: "You've hit your weekly limit � resets Nov 30, 12:59am (America/New_York)",
    modelUsage: {},
  });
}
if (mode === "sonnet_limit") {
  out({
    ...base,
    subtype: "error_during_execution",
    is_error: true,
    num_turns: 0,
    total_cost_usd: 0,
    result: "You've hit your Sonnet limit � resets Nov 30, 12:59am (America/New_York)",
    modelUsage: {},
  });
}
if (mode === "auth_error") {
  out({
    ...base,
    subtype: "error_during_execution",
    is_error: true,
    num_turns: 0,
    total_cost_usd: 0,
    result: "Invalid API key � Please run /login",
    modelUsage: {},
  });
}

// The persona's name salts the strings, so each agent's draft is its own.
{
  const systemFile = flag("--system-prompt-file");
  const system = systemFile && existsSync(systemFile) ? readFileSync(systemFile, "utf8") : "";
  salt = /You are ([^,.\n]+)/.exec(system)?.[1] ?? "";
}

let schema = null;
try {
  schema = JSON.parse(flag("--json-schema") ?? "null");
} catch {
  schema = null;
}
let structured = schema ? minimal(schema) : undefined;
let resultText = "";
if (!schema) {
  // The schema arrived in the prompt instead (the long-command-line fallback).
  const marker = stdin.lastIndexOf("JSON Schema:\n");
  if (marker !== -1) {
    try {
      resultText = JSON.stringify(minimal(JSON.parse(stdin.slice(marker + "JSON Schema:\n".length))));
    } catch {
      resultText = "{}";
    }
  }
}
if (mode === "invalid_once") {
  const stateFile = process.env.FAKE_CLAUDE_STATE;
  if (stateFile && !existsSync(stateFile)) {
    writeFileSync(stateFile, "failed once");
    structured = { not: "what was asked for" };
  }
}

const usage = {
  inputTokens: 1040 + Math.ceil(stdin.length / 4),
  outputTokens: 60 + Math.ceil(JSON.stringify(structured ?? resultText).length / 4),
  thinkingTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  costUSD: 0.0021,
};
out({
  ...base,
  total_cost_usd: 0.0021,
  result: resultText,
  ...(structured === undefined ? {} : { structured_output: structured }),
  usage: {
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
  modelUsage: mode === "no_model_usage" ? {} : { [model]: usage },
});
