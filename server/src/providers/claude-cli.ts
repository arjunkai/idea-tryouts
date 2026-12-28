import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LimitKind, TokenUsage, TowerStatus } from "@agent-city/shared";
import type { ClaudeCliConfig } from "../config";
import { dayIn, isZone, momentIn } from "../day";
import { redactKeys } from "./cloud";
import { findClaude } from "./find-claude";
import {
  type GenerateRequest,
  type GenerateResult,
  type ModelProvider,
  ProviderError,
  type ProviderHealth,
} from "./types";

/**
 * Claude through the user's own Claude Code: the unmodified CLI in print mode
 * (`claude -p`), one process per call. It is paid for with the plan the user is
 * signed in with, or with their own API key once they choose that (629).
 *
 * What keeps a call isolated (research 06, live-tested on CLI 2.1.284):
 * - The executable is spawned directly, with no shell.
 * - The environment is built from scratch: no ANTHROPIC_* (so a key that
 *   happens to be set on this computer is never billed) and no CLAUDECODE or
 *   CLAUDE_CODE_* (this app may itself be running inside Claude Code).
 * - It runs from an empty temp directory that isn't a git repository.
 * - `--safe-mode`, `--setting-sources ""`, `--permission-mode default`,
 *   `--strict-mcp-config`, `--disable-slash-commands`, `--tools ""`,
 *   `--no-session-persistence`.
 * - On the plan never `--bare`: it ignores the subscription login. With the
 *   user's own key always `--bare`: without it CLI 2.1.356 answered a made-up
 *   key through the plan that was signed in (tried 2026-12-27), and with it a
 *   refused or missing key is an error, never a request on the plan.
 *
 * The CLI still adds about 1,000 tokens of its own context to every call,
 * including the user's email address. That goes to Anthropic, as in all of
 * the user's Claude Code use; the README says so. Raw CLI output is never
 * written to the event log or committed.
 */

/** The entry in cloud-providers.json that stands for the person's own Claude key, and the name the key has in `.env`. */
export const CLAUDE_KEY = "anthropic-api";
export const ANTHROPIC_KEY = "ANTHROPIC_API_KEY";

/** The only variables the child process gets. */
const ENV_ALLOW_LIST = [
  "PATH",
  "Path",
  "USERPROFILE",
  "HOME",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
  "SYSTEMROOT",
  "SystemRoot",
  "USERNAME",
  "USER",
  "HOMEDRIVE",
  "HOMEPATH",
  "COMSPEC",
  "ComSpec",
  "LANG",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
];

/** Windows limits a whole command line to 32,767 characters. Stay well under. */
export const COMMAND_LINE_LIMIT = 30_000;

export function buildCleanEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ENV_ALLOW_LIST) {
    const value = source[key];
    if (typeof value === "string" && value.length > 0) env[key] = value;
  }
  // Belt and braces: the allow-list has none of these, but a future edit must not let one through.
  for (const key of Object.keys(env)) {
    if (/^ANTHROPIC_/i.test(key) || /^CLAUDE_CODE_/i.test(key) || /^CLAUDECODE$/i.test(key)) delete env[key];
  }
  return env;
}

/**
 * What Claude Code is signed in with: a plan, something that is paid for by the request (a Console account, a key of its
 * own, another cloud), an account with no plan, or nothing. Null when it doesn't say, as versions from before
 * `claude auth status`.
 */
export type SignIn = "plan" | "paid" | "noPlan" | "none" | null;

/** Reads `claude auth status --json`. Nothing of it is kept: it names the account. */
export function readSignIn(text: string): SignIn {
  let said: Record<string, unknown>;
  try {
    said = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (said.loggedIn === false || said.authMethod === "none") return "none";
  if (["api_key", "api_key_helper", "third_party"].includes(String(said.authMethod))) return "paid";
  if (said.authMethod === "claude.ai" && "subscriptionType" in said)
    return said.subscriptionType ? "plan" : "noPlan";
  return null;
}

/** Whether Anthropic takes a key: its list of models is read, which costs nothing. `ok` is null when nobody could be asked. */
export async function checkAnthropicKey(
  key: string,
  ask: typeof fetch = fetch,
): Promise<
  { ok: true } | { ok: false; status: TowerStatus; message: string } | { ok: null; message: string }
> {
  try {
    const res = await ask("https://api.anthropic.com/v1/models?limit=1", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403)
      return {
        ok: false,
        status: "for_lease",
        message:
          "Anthropic refused this key. Copy it again from your Anthropic account, or make a new one there.",
      };
    return {
      ok: null,
      message: `Anthropic answered with an error (${res.status}). Try again in a few minutes.`,
    };
  } catch {
    return {
      ok: null,
      message: "Anthropic couldn't be reached. Check the internet connection, then try again.",
    };
  }
}

export interface PlanWindow {
  label: string;
  usedPct: number;
  /** The reset time as the CLI printed it. */
  resets: string | null;
  /** The same as a timestamp, when it could be parsed. */
  resetsAt: number | null;
}

export interface PlanUsageReading {
  ok: boolean;
  session: PlanWindow | null;
  week: PlanWindow | null;
  /** Per-model weekly windows ("Current week (Fable)"). */
  models: PlanWindow[];
  note: string;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Turn "Nov 26, 3:59am (America/New_York)" or "3:59am" into a timestamp.
 * Tolerant by design: the CLI's wording isn't a documented format. Returns
 * null when it can't be read, and the status is then shown without a time.
 */
export function parseResetTime(text: string, now: number): number | null {
  const named = /\(([A-Za-z_]+\/[A-Za-z_+\-/]+|UTC|GMT)\)/.exec(text)?.[1] ?? null;
  // No zone, or one this machine has never heard of: its own, which is where the CLI runs.
  const zone = named !== null && isZone(named) ? named : null;
  const time = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (!time) return null;
  let hour = Number(time[1]) % 12;
  if ((time[3] as string).toLowerCase() === "pm") hour += 12;
  const minute = Number(time[2] ?? 0);
  const date = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})/i.exec(text);
  // The day and the year are the ones where the text's clock is, not Greenwich's: at eight in the evening
  // in New York "11pm" was read as tomorrow's, and on New Year's Eve "Dec 31, 11pm" as next year's.
  const moment = (year: number, month: number, day: number): number =>
    momentIn(zone, { year, month, day, hour, minute });
  const today = dayIn(now, zone);
  if (date) {
    const month = MONTHS.indexOf((date[1] as string).toLowerCase());
    const day = Number(date[2]);
    // No year is given: the first that isn't well in the past (December into January).
    const years = [today.year - 1, today.year, today.year + 1].map((year) => moment(year, month, day));
    return years.find((at) => at >= now - 2 * 86_400_000) ?? null;
  }
  const at = moment(today.year, today.month, today.day);
  return at >= now - 60_000 ? at : moment(today.year, today.month, today.day + 1);
}

/**
 * Read the plan's real usage from the text `claude -p "/usage"` prints.
 * Plain text, not a documented format, so every part is optional; when
 * nothing can be read the caller falls back to the app's own accounting and
 * says "plan usage unreadable". Never guesses.
 */
export function parsePlanUsage(text: string, now: number): PlanUsageReading {
  const reading: PlanUsageReading = { ok: false, session: null, week: null, models: [], note: "" };
  // The separator between "used" and "resets" may arrive as a replacement character.
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const used = /(\d{1,3}(?:\.\d+)?)\s*%\s*used/i.exec(line);
    if (!used) continue;
    const label = line.slice(0, line.indexOf(":") === -1 ? used.index : line.indexOf(":")).trim();
    const resetsText = /resets\s+(.+?)\s*$/i.exec(line)?.[1] ?? null;
    const window: PlanWindow = {
      label: label || "Usage",
      usedPct: Math.min(100, Number(used[1])),
      resets: resetsText,
      resetsAt: resetsText ? parseResetTime(resetsText, now) : null,
    };
    if (/session/i.test(label)) reading.session = window;
    else if (/week/i.test(label) && /all models/i.test(label)) reading.week = window;
    else if (/week/i.test(label) && !/\(/.test(label) && !reading.week) reading.week = window;
    else reading.models.push(window);
  }
  reading.ok = reading.session !== null || reading.week !== null;
  reading.note = reading.ok ? "Read from the Claude CLI." : "Plan usage unreadable.";
  return reading;
}

interface LimitMatch {
  kind: LimitKind;
  status: TowerStatus;
  message: string;
  resetsAt: number | null;
}

/** Turn the CLI's limit messages into a usage-limit hit with the right tower status. */
export function detectLimit(text: string, now: number): LimitMatch | null {
  const resets = /resets?\s+(?:at\s+)?([^.\n]+)/i.exec(text)?.[1] ?? null;
  const resetsAt = resets ? parseResetTime(resets, now) : null;
  if (/session limit/i.test(text)) {
    return {
      kind: "session",
      status: "on_break",
      message: "Your Claude plan's 5-hour session limit is used up.",
      resetsAt,
    };
  }
  if (/weekly limit/i.test(text)) {
    return {
      kind: "week",
      status: "closed_week",
      message: "Your Claude plan's weekly limit is used up.",
      resetsAt,
    };
  }
  const model = /\b(opus|sonnet|fable|haiku) limit/i.exec(text);
  if (model) {
    const name = (model[1] as string).charAt(0).toUpperCase() + (model[1] as string).slice(1).toLowerCase();
    return {
      kind: "model_week",
      status: "closed_week",
      message: `Your Claude plan's weekly ${name} limit is used up.`,
      resetsAt,
    };
  }
  if (/usage limit|rate.?limit|too many requests/i.test(text)) {
    return {
      kind: "rate",
      status: "short_staffed",
      message: "Claude is rate limiting requests for a moment.",
      resetsAt,
    };
  }
  return null;
}

/**
 * An account that has to be paid into before Claude answers again, in words of ours. Since November 2026 some apps that run
 * Claude Code are told "Third-party apps now draw from your extra usage, not your plan limits" (its help calls that usage
 * credits by now): Claude rests then and the
 * round goes on without it. Nothing is done to look like another program (the owner's rule, 629).
 */
export function noMoney(text: string): string | null {
  if (/draw from your (extra usage|usage credits)|third-party apps now/i.test(text))
    return "Claude doesn't count this app toward your plan now. Anthropic takes it from usage credits, which are paid for separately.";
  if (/credit balance (is )?too low/i.test(text))
    return "Your Anthropic account has no credit left. Add some, then open Claude again.";
  return null;
}

/**
 * The form as Claude Code gets it: a text's length is asked for in words, never enforced. Claude Code holds an answer to the
 * form by itself and gives up after five tries, so one line 7 characters over its 170 cost six requests' worth and took all of
 * Claude out of the round (the first real round of the download, 2026-12-27). Here a little too much is cut and a lot is
 * sent back once, as for every other AI.
 */
export function withoutLengths(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutLengths);
  if (node === null || typeof node !== "object") return node;
  const { maxLength, ...rest } = node as Record<string, unknown>;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, withoutLengths(v)]));
  // A field may itself be called that: then it holds a form, not a number.
  if (typeof maxLength !== "number")
    return maxLength === undefined ? out : { ...out, maxLength: withoutLengths(maxLength) };
  const said = typeof rest.description === "string" ? `${rest.description} ` : "";
  return { ...out, description: `${said}At most ${maxLength} characters.` };
}

/** What Claude Code says when it gave up on an answer that fits the form: the answer's trouble, not the AI's. */
const GAVE_UP = "error_max_structured_output_retries";

interface CliResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  api_error_status?: number | null;
  result?: string;
  errors?: string[];
  structured_output?: unknown;
  total_cost_usd?: number;
  duration_ms?: number;
  duration_api_ms?: number;
  num_turns?: number;
  modelUsage?: Record<
    string,
    {
      inputTokens?: number;
      outputTokens?: number;
      thinkingTokens?: number;
      cacheReadInputTokens?: number;
      cacheCreationInputTokens?: number;
      costUSD?: number;
    }
  >;
}

/**
 * A path as the user can still follow it, without their account name: the home folder becomes
 * %USERPROFILE% (or ~). The message becomes an event, and an event log may one day be shared.
 */
export function homeShown(file: string, home: string = os.homedir()): string {
  if (!home || !file.toLowerCase().startsWith(home.toLowerCase())) return file;
  return `${process.platform === "win32" ? "%USERPROFILE%" : "~"}${file.slice(home.length)}`;
}

/** Remove the user's email, home paths and keys from CLI output before it is written down. */
export function scrubCliOutput(raw: string): string {
  return redactKeys(raw)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "user@example.com")
    .replace(/[A-Za-z]:\\\\?Users\\\\?[^\\"\s]+/g, "C:\\\\Users\\\\user")
    .replace(/\/(?:home|Users)\/[^/"\s]+/g, "/home/user")
    .replace(/"session_id"\s*:\s*"[^"]*"/g, '"session_id":"00000000-0000-0000-0000-000000000000"')
    .replace(/"uuid"\s*:\s*"[^"]*"/g, '"uuid":"00000000-0000-0000-0000-000000000000"');
}

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return text;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return text;
  }
}

export interface ClaudeCliOptions {
  config: ClaudeCliConfig;
  /**
   * Called just before each spawn of the real executable for a model call.
   * The dev cap counts here, so retries count too. Throw a ProviderError to
   * refuse the spawn.
   */
  onSpawn?: (model: string) => void;
  /**
   * Run `process.execPath <fakeScript>` instead of the real executable (a
   * `.cmd` can't be spawned without a shell). Fake runs are never counted.
   */
  fakeScript?: string;
  /** Extra environment for the fake only (its mode switches). */
  fakeEnv?: Record<string, string>;
  /** Where to pick the allowed variables from. Defaults to process.env. */
  sourceEnv?: NodeJS.ProcessEnv;
  now?: () => number;
  /** How requests are paid for, asked before each one. The plan when not given. */
  pays?: () => { by: "plan" } | { by: "key"; key: string | null };
  /** For asking Anthropic whether it takes a key (tests). */
  ask?: typeof fetch;
}

interface RunOutput {
  stdout: string;
  stderr: string;
  code: number | null;
  durationMs: number;
}

export class ClaudeCliProvider implements ModelProvider {
  readonly id = "claude-cli";
  readonly family = "anthropic" as const;
  readonly local = false;
  private readonly workDir: string;
  private readonly promptDir: string;
  private promptCounter = 0;
  private lastFailure: string | null = null;
  private foundAt: string | null = null;
  private versionSeen: string | null = null;
  /** What Claude Code was signed in with when it was last asked; undefined before that. */
  private signedIn: SignIn | undefined = undefined;

  constructor(private readonly options: ClaudeCliOptions) {
    // An empty directory that isn't a git repo, and a sibling for system prompt files.
    const root = mkdtempSync(path.join(os.tmpdir(), "agent-city-claude-"));
    this.workDir = path.join(root, "cwd");
    this.promptDir = path.join(root, "prompts");
    mkdirSync(this.workDir);
    mkdirSync(this.promptDir);
  }

  /** True when calls go to the real executable (and so count against the dev cap). */
  get isReal(): boolean {
    return !this.options.fakeScript;
  }

  private pays(): { by: "plan" } | { by: "key"; key: string | null } {
    return this.options.pays?.() ?? { by: "plan" };
  }

  /** Whether requests go through the user's plan. Otherwise each one is paid for, and there is no plan to read. */
  get onPlan(): boolean {
    return this.pays().by === "plan";
  }

  /** What Claude Code is signed in with, as far as is known. */
  get signIn(): SignIn {
    return this.signedIn ?? null;
  }

  /** What went wrong under another key or another way to pay says nothing about this one. */
  forget(): void {
    this.lastFailure = null;
    this.signedIn = undefined;
  }

  private async askSignIn(): Promise<SignIn> {
    try {
      this.signedIn = readSignIn((await this.run(["auth", "status", "--json"], "", 20_000)).stdout);
    } catch {
      this.signedIn = null;
    }
    return this.signedIn;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private command(args: string[]): { file: string; args: string[] } {
    if (this.options.fakeScript) return { file: process.execPath, args: [this.options.fakeScript, ...args] };
    return { file: this.executable ?? this.options.config.executable, args };
  }

  /** Looked for until it is found: somebody may install it while the app is open. */
  private get executable(): string | null {
    if (this.foundAt === null || !existsSync(this.foundAt))
      this.foundAt = findClaude({
        configured: this.options.config.executable,
        env: this.options.sourceEnv ?? process.env,
      });
    return this.foundAt;
  }

  private env(key: string | null): Record<string, string> {
    const env = buildCleanEnv(this.options.sourceEnv ?? process.env);
    if (key !== null) env.ANTHROPIC_API_KEY = key;
    if (this.options.fakeScript) Object.assign(env, this.options.fakeEnv ?? {});
    return env;
  }

  private run(
    args: string[],
    stdin: string,
    timeoutMs: number,
    signal?: AbortSignal,
    key: string | null = null,
  ): Promise<RunOutput> {
    return new Promise((resolve, reject) => {
      const { file, args: fullArgs } = this.command(args);
      const started = performance.now();
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(file, fullArgs, {
          cwd: this.workDir,
          env: this.env(key),
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        reject(
          new ProviderError("unavailable", `Claude Code couldn't be started: ${(err as Error).message}`, {
            status: "for_lease",
          }),
        );
        return;
      }
      let stdout = "";
      let stderr = "";
      let settled = false;
      const killTree = (): void => {
        if (child.pid === undefined) return;
        if (process.platform === "win32") {
          execFile(
            "taskkill",
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true },
            () => undefined,
          );
        } else {
          child.kill("SIGKILL");
        }
      };
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        fn();
      };
      const timer = setTimeout(() => {
        killTree();
        finish(() =>
          reject(
            new ProviderError(
              "timeout",
              `Claude took longer than ${Math.round(timeoutMs / 1000)} seconds and was stopped.`,
              {
                retryable: false,
                status: "short_staffed",
              },
            ),
          ),
        );
      }, timeoutMs);
      const onAbort = (): void => {
        killTree();
        finish(() => reject(new ProviderError("aborted", "The call was cancelled.")));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", (err) => {
        finish(() =>
          reject(
            new ProviderError(
              "unavailable",
              `Claude Code couldn't be started at ${homeShown(file)}: ${scrubCliOutput(err.message.split(file).join(homeShown(file)))}. Install it and log in, then retry.`,
              { status: "for_lease" },
            ),
          ),
        );
      });
      child.on("close", (code) => {
        finish(() => resolve({ stdout, stderr, code, durationMs: performance.now() - started }));
      });
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(stdin, "utf8");
    });
  }

  async health(): Promise<ProviderHealth> {
    const { config } = this.options;
    if (this.isReal && this.executable === null) {
      return {
        ok: false,
        status: "for_lease",
        message: "Claude Code isn't installed on this computer. Install it and log in, then retry.",
        warnings: [],
      };
    }
    const warnings: string[] = [];
    if (!this.versionSeen) {
      try {
        const out = await this.run(["--version"], "", 20_000);
        this.versionSeen = /(\d+\.\d+\.\d+)/.exec(out.stdout)?.[1] ?? null;
      } catch (err) {
        return {
          ok: false,
          status: "for_lease",
          message: err instanceof Error ? err.message : "Claude Code couldn't be started.",
          warnings,
        };
      }
    }
    if (this.versionSeen && this.versionSeen !== config.testedVersion) {
      warnings.push(
        `This app was tested with Claude Code ${config.testedVersion}; you have ${this.versionSeen}. If calls fail, check its changelog for changes to print mode.`,
      );
    }
    // Logged out, or an answer that made no sense. Only a call that worked cleared it, and none was let
    // through, so a person who logged in as asked was told to log in until the app was restarted
    // (2026-12-23). The plan's own figures are read instead: free, and only a CLI that is logged in and
    // prints what this app reads can give them.
    const pays = this.pays();
    if (this.lastFailure) {
      const mended =
        pays.by === "plan"
          ? (await this.readPlanUsage()).ok
          : pays.key !== null && (await checkAnthropicKey(pays.key, this.options.ask)).ok === true;
      if (mended) this.lastFailure = null;
    }
    const signIn = await this.askSignIn();
    const refused = this.refusal(pays, signIn);
    if (refused) return { ...refused, ok: false, warnings, version: this.versionSeen ?? undefined };
    if (this.lastFailure) {
      return {
        ok: false,
        status: "maintenance",
        message: this.lastFailure,
        warnings,
        version: this.versionSeen ?? undefined,
      };
    }
    return {
      ok: true,
      status: "open",
      message:
        pays.by === "plan"
          ? "Claude Code is installed. Calls use your Claude subscription."
          : "Claude Code is installed. Each call is paid for with your API key.",
      warnings,
      version: this.versionSeen ?? undefined,
    };
  }

  /**
   * What keeps a request from being sent at all. On the plan, a sign-in that isn't a plan: each request would cost money
   * the user never agreed to here. With the key, that there is neither a key nor such a sign-in.
   */
  private refusal(
    pays: { by: "plan" } | { by: "key"; key: string | null },
    signIn: SignIn,
  ): { status: TowerStatus; message: string } | null {
    if (pays.by === "key")
      return pays.key === null && signIn !== "paid"
        ? { status: "for_lease", message: "Claude has no key yet." }
        : null;
    if (signIn === "paid" || signIn === "noPlan")
      return {
        status: "for_lease",
        message:
          "Claude Code isn't signed in with a plan, so each request would cost money. Choose how to pay in Settings, under AI providers.",
      };
    if (signIn === "none")
      return {
        status: "for_lease",
        message: "Claude Code isn't signed in. Type claude in a terminal, sign in there, then try again.",
      };
    return null;
  }

  /** The flags every model call carries. Exported through `buildArgs` for the isolation test. */
  buildArgs(
    req: Pick<GenerateRequest, "model" | "effort">,
    systemPromptFile: string,
    schema: string | null,
    ownKey = false,
  ): string[] {
    const args = [
      ...(ownKey ? ["--bare"] : []),
      "-p",
      "--safe-mode",
      "--setting-sources",
      "",
      "--permission-mode",
      "default",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--tools",
      "",
      "--no-session-persistence",
      "--model",
      req.model,
      "--effort",
      req.effort ?? this.options.config.effort,
      "--system-prompt-file",
      systemPromptFile,
      "--output-format",
      "json",
    ];
    if (schema !== null) args.push("--json-schema", schema);
    return args;
  }

  async generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    const { config } = this.options;
    if (!config.allowedModels.includes(req.model)) {
      // Never Opus or Fable from the app.
      throw new ProviderError(
        "provider_error",
        `The Claude tower may only use ${config.allowedModels.join(" or ")}, not ${req.model}.`,
        {
          retryable: false,
          status: "budget_frozen",
        },
      );
    }
    const pays = this.pays();
    // With no key of their own it is Claude Code's sign-in that pays: asked before each request, since somebody who signs in
    // with a plan meanwhile would be sending under a promise ("doesn't learn from your words") that a plan doesn't make.
    const known = this.signedIn !== undefined && !(pays.by === "key" && pays.key === null);
    const refused = this.refusal(pays, known ? this.signIn : await this.askSignIn());
    if (refused)
      throw new ProviderError("unavailable", refused.message, { retryable: false, status: refused.status });
    const key = pays.by === "key" ? pays.key : null;
    this.promptCounter += 1;
    const systemFile = path.join(this.promptDir, `system-${this.promptCounter}.txt`);
    writeFileSync(systemFile, req.system, "utf8");

    const schemaText = JSON.stringify(withoutLengths(req.jsonSchema));
    let args = this.buildArgs(req, systemFile, schemaText, key !== null);
    let prompt = req.prompt;
    let schemaInPrompt = false;
    const { file } = this.command([]);
    // Each quote in an argument is escaped on Windows, so count them twice.
    const lineLength = (list: string[]): number =>
      file.length + list.reduce((sum, a) => sum + a.length + (a.match(/"/g)?.length ?? 0) + 3, 0);
    if (lineLength(args) > COMMAND_LINE_LIMIT) {
      // Too long for a Windows command line: the schema moves into the stdin prompt.
      args = this.buildArgs(req, systemFile, null, key !== null);
      prompt = `${req.prompt}\n\nAnswer with one JSON object and nothing else. It must fit this JSON Schema:\n${schemaText}`;
      schemaInPrompt = true;
    }

    if (this.isReal) this.options.onSpawn?.(req.model);
    let out: RunOutput;
    try {
      out = await this.run(args, prompt, config.timeoutMs, signal, key);
    } finally {
      rmSync(systemFile, { force: true });
    }

    let parsed: CliResult | null = null;
    try {
      const value = JSON.parse(out.stdout) as CliResult | CliResult[];
      parsed = Array.isArray(value) ? (value.find((v) => v.type === "result") ?? null) : value;
    } catch {
      parsed = null;
    }
    const allText = [
      parsed?.result ?? "",
      ...(parsed?.errors ?? []),
      parsed ? "" : out.stdout,
      out.stderr,
    ].join("\n");
    const unpaid = noMoney(allText);
    if (unpaid && (!parsed || parsed.is_error))
      throw new ProviderError("usage_limit", unpaid, {
        limitKind: "credit",
        resetsAt: null,
        status: "budget_frozen",
        retryable: false,
      });
    const limit = detectLimit(allText, this.now());
    if (limit && (!parsed || parsed.is_error || parsed.api_error_status === 429)) {
      throw new ProviderError("usage_limit", limit.message, {
        limitKind: limit.kind,
        resetsAt: limit.resetsAt,
        status: limit.status,
      });
    }
    if (parsed?.type !== "result") {
      this.lastFailure =
        "The Claude CLI answered in a form this app doesn't know. A newer CLI may have changed print mode; check its changelog.";
      throw new ProviderError("provider_error", this.lastFailure, {
        retryable: false,
        status: "maintenance",
      });
    }
    const gaveUp = parsed.subtype === GAVE_UP;
    if (parsed.is_error && !gaveUp) {
      const detail = [parsed.result ?? "", ...(parsed.errors ?? [])].join(" ").trim();
      if (/auth|log ?in|credential|unauthori[sz]ed|\b401\b|\b403\b|api key/i.test(detail)) {
        this.lastFailure =
          key === null
            ? "The Claude CLI isn't logged in. Run claude once in a terminal and log in, then retry."
            : "Anthropic refused the key. Change it in Settings, under AI providers, then try again.";
        throw new ProviderError("unavailable", this.lastFailure, { retryable: false, status: "for_lease" });
      }
      if (parsed.api_error_status === 429 || parsed.api_error_status === 529) {
        throw new ProviderError("usage_limit", "Claude is rate limiting requests for a moment.", {
          limitKind: "rate",
          resetsAt: null,
          status: "short_staffed",
        });
      }
      throw new ProviderError(
        "provider_error",
        `Claude returned an error. ${scrubCliOutput(detail || (parsed.subtype ?? "")).slice(0, 200)}`.trim(),
        { retryable: true, status: "maintenance" },
      );
    }
    const modelUsage = parsed.modelUsage ?? {};
    const models = Object.keys(modelUsage);
    if (models.length === 0 && !gaveUp) {
      this.lastFailure =
        "The Claude CLI answered without usage details, so this app can't tell which model ran. A newer CLI may have changed print mode; check its changelog.";
      throw new ProviderError("provider_error", this.lastFailure, {
        retryable: false,
        status: "maintenance",
      });
    }
    this.lastFailure = null;

    const usage: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
    let mainModel = models[0] ?? req.model;
    let mainOutput = -1;
    for (const [model, u] of Object.entries(modelUsage)) {
      usage.input += u.inputTokens ?? 0;
      usage.output += u.outputTokens ?? 0;
      usage.cacheRead += u.cacheReadInputTokens ?? 0;
      usage.cacheWrite += u.cacheCreationInputTokens ?? 0;
      usage.reasoning += u.thinkingTokens ?? 0;
      if ((u.outputTokens ?? 0) > mainOutput) {
        mainOutput = u.outputTokens ?? 0;
        mainModel = model;
      }
    }
    // Thinking tokens count as output; the CLI reports them inside outputTokens, so don't add them twice.
    usage.reasoning = 0;

    let data: unknown;
    if (parsed.structured_output !== undefined && parsed.structured_output !== null) {
      data = parsed.structured_output;
    } else if (schemaInPrompt) {
      data = extractJson(parsed.result ?? "");
    } else {
      // No structured output: hand back the text, and validation turns it into the one retry.
      data = extractJson(parsed.result ?? "");
    }
    const cost = typeof parsed.total_cost_usd === "number" ? parsed.total_cost_usd : null;
    return {
      data,
      usage,
      costUsd: pays.by === "key" ? cost : null,
      equivCostUsd: pays.by === "key" ? null : cost,
      durationMs: parsed.duration_ms ?? out.durationMs,
      model: mainModel.replace(/\[.*\]$/, ""),
    };
  }

  /**
   * Read the plan's real usage with `claude -p "/usage"`: no model call, no
   * cost, and it doesn't count against the dev cap. Slash commands must stay
   * enabled for this one call.
   */
  async readPlanUsage(): Promise<PlanUsageReading> {
    const args = [
      "-p",
      "/usage",
      "--safe-mode",
      "--setting-sources",
      "",
      "--permission-mode",
      "default",
      "--strict-mcp-config",
      "--tools",
      "",
      "--no-session-persistence",
      "--output-format",
      "json",
    ];
    let out: RunOutput;
    try {
      out = await this.run(args, "", 30_000);
    } catch (err) {
      return {
        ok: false,
        session: null,
        week: null,
        models: [],
        note: `Plan usage unreadable. ${err instanceof Error ? err.message : ""}`.trim(),
      };
    }
    let text = out.stdout;
    try {
      const parsed = JSON.parse(out.stdout) as CliResult;
      // A real model call here would mean the command wasn't recognised; don't trust the text then.
      if ((parsed.num_turns ?? 0) > 0 && parsed.modelUsage && Object.keys(parsed.modelUsage).length > 0) {
        return {
          ok: false,
          session: null,
          week: null,
          models: [],
          note: "Plan usage unreadable. The CLI treated /usage as a prompt.",
        };
      }
      text = parsed.result ?? "";
    } catch {
      // Not JSON: try the raw text.
    }
    return parsePlanUsage(text, this.now());
  }

  async dispose(): Promise<void> {
    try {
      rmSync(path.dirname(this.workDir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows can hold the folder of a process that was just killed. The OS clears temp files later.
    }
  }

  /** For the isolation test. */
  get directories(): { workDir: string; promptDir: string } {
    return { workDir: this.workDir, promptDir: this.promptDir };
  }
}
