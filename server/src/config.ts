import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BALANCE,
  DataUse,
  DEFAULT_STYLE_THRESHOLDS,
  ModelFamily,
  PolicyKind,
  RoundSettings,
  type StyleThresholds,
} from "@agent-city/shared";
import { z } from "zod";

/**
 * Everything that changes without a code change lives in `config/`: towers,
 * providers, model ids and prices, usage limits, embedder thresholds, judges.
 * This module loads and validates it once.
 */

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const TowerConfig = z.object({
  id: z.string(),
  name: z.string(),
  providerId: z.string(),
  family: ModelFamily,
  policy: PolicyKind,
  dataUse: DataUse,
  colour: z.string(),
  shape: z.string(),
  blurb: z.string(),
  enabled: z.boolean().default(true),
  model: z.string(),
  modelByTitle: z.record(z.string(), z.string()).default({}),
  /**
   * Models of the same family to fall back to, in order, when a free provider's allowance for one
   * is used up for the day: the provider counts each model apart, so the day's limits count per
   * model on a tower that has these (research 63, Groq and Gemini). Agents only; judges never move.
   */
  fallbackModels: z.array(z.string()).default([]),
});
export type TowerConfig = z.infer<typeof TowerConfig>;

const OllamaConfig = z.object({
  id: z.literal("ollama"),
  local: z.boolean(),
  docs: z.string(),
  baseUrl: z.string(),
  numCtx: z.number().int(),
  numCtxGrading: z.number().int(),
  keepAlive: z.union([z.number(), z.string()]),
  timeoutMs: z.number(),
  warmTimeoutMs: z.number(),
  embedModel: z.string(),
  cheapModel: z.string(),
  requiredModels: z.array(z.string()),
  /** Models a tower may be set to when they are installed, but that the tower does not need to work. */
  optionalModels: z.array(z.string()).default([]),
});
export type OllamaConfig = z.infer<typeof OllamaConfig>;

const ClaudeCliConfig = z.object({
  id: z.literal("claude-cli"),
  local: z.boolean(),
  docs: z.string(),
  executable: z.string(),
  testedVersion: z.string(),
  effort: z.string(),
  timeoutMs: z.number(),
  overheadInputTokens: z.number(),
  overheadNote: z.string().optional(),
  allowedModels: z.array(z.string()),
});
export type ClaudeCliConfig = z.infer<typeof ClaudeCliConfig>;

/**
 * A cloud provider: who runs it, where its docs are, how the app would call it and under which
 * terms (docs/providers.md). Only official providers: every entry names its operator and its own
 * API docs, and calls go to the model's maker or a licensed host.
 */
export const CloudProviderConfig = z.object({
  id: z.string(),
  name: z.string(),
  operator: z.string().min(1),
  docs: z.string().startsWith("https://"),
  /** Where a person makes a key; `docs` where it isn't known. */
  keyPage: z.string().startsWith("https://").optional(),
  /** The AI SDK adapter that calls it; "none" for an entry kept for its label and docs link only. */
  adapter: z.enum(["google", "groq", "openrouter", "openai-compatible", "none"]),
  /** Keys travel with every request, so only over TLS. */
  baseUrl: z.string().startsWith("https://").optional(),
  /**
   * Where `npm run models:check` asks for the model list, when it isn't the base URL plus
   * `/models` (the adapters that need no base URL). Unverified: written from the docs.
   */
  modelsUrl: z.string().startsWith("https://").optional(),
  /**
   * Where a key is tried when the model list says nothing about it: OpenRouter and NVIDIA show theirs to anybody, so a
   * made-up key was taken (2026-12-27). With `chat`, a model is asked with no words at all, which costs nothing and is turned
   * away before anything else when the key is wrong.
   */
  keyCheck: z.object({ url: z.string().startsWith("https://"), chat: z.string().optional() }).optional(),
  /** Environment variables that may hold the key, first match wins. Read from `.env`. */
  keyEnv: z.array(z.string()).min(1),
  family: ModelFamily,
  dataUse: DataUse,
  dataUseNote: z.string(),
  access: z.enum(["free", "trial", "credit", "paid", "closed"]),
  role: z.enum(["tower", "judge_candidate", "config_only", "do_not_use"]),
  /**
   * How to ask for JSON first: a JSON Schema in the request, JSON mode with the schema in the
   * prompt, or plain text with the schema in the prompt. A refusal steps down to the next.
   */
  structured: z.enum(["json_schema", "json_object", "prompt"]).default("json_schema"),
  /** Extra request headers the provider asks for. */
  headers: z.record(z.string(), z.string()).optional(),
  /**
   * Send the form's output cap as the request's output limit. Off by default: a reasoning model's
   * thinking counts against it and would be cut off (`thinkingAllowance` makes room for it). On where
   * the service's own default is too small for a grading answer (Cloudflare's Workers AI stops at 256
   * tokens; decision 367).
   */
  sendOutputCap: z.boolean().default(false),
  /**
   * Tokens on top of that cap for a model that thinks before it answers, since its thinking counts
   * against the limit too. Groq stops an answer sent with no limit at one of its own, near 3,000
   * tokens and written nowhere, and throws it away (decision 560).
   */
  thinkingAllowance: z.number().int().min(0).default(0),
  /** When a daily allowance comes back. */
  dailyReset: z.enum(["utc_midnight", "pacific_midnight", "rolling"]).default("rolling"),
  freeLimits: z
    .object({
      requestsPerMinute: z.number().optional(),
      requestsPerDay: z.number().optional(),
      tokensPerMinute: z.number().optional(),
      tokensPerDay: z.number().optional(),
      note: z.string().optional(),
    })
    .optional(),
  notes: z.string().optional(),
  /** What nobody has checked against the provider's own page yet, in plain words. */
  unverified: z.array(z.string()).default([]),
  checked: z.string().optional(),
});
export type CloudProviderConfig = z.infer<typeof CloudProviderConfig>;

const ProvidersConfig = z.object({
  mock: z.object({ id: z.literal("mock"), local: z.boolean(), docs: z.string() }),
  ollama: OllamaConfig,
  "claude-cli": ClaudeCliConfig,
});

const Price = z.object({
  validFrom: z.string(),
  inputPerM: z.number(),
  outputPerM: z.number(),
  cacheReadPerM: z.number().default(0),
  cacheWritePerM: z.number().default(0),
  unverified: z.boolean().optional(),
});
export type Price = z.infer<typeof Price>;

const ModelConfig = z.object({
  family: ModelFamily,
  /** ISO date of the model's training cutoff, when the maker states one. */
  trainingCutoff: z.string().optional(),
  tokensPerSecond: z.number().default(0),
  measured: z.string().optional(),
  prices: z.array(Price).default([]),
  /** Overrides the provider's way of asking for JSON, for a model that differs from its siblings. */
  structured: z.enum(["json_schema", "json_object", "prompt"]).optional(),
  /** Passed to the AI SDK as this provider's options (reasoning effort and the like). */
  providerOptions: z.record(z.string(), z.unknown()).optional(),
  /** The date this id was last read on the provider's own model list, or what is unverified about it. */
  checked: z.string().optional(),
  note: z.string().optional(),
});
export type ModelConfig = z.infer<typeof ModelConfig>;

export const TowerLimits = z.object({
  concurrency: z.number().int().min(1).optional(),
  callsPerRound: z.number().int().min(0).optional(),
  callsPerHour: z.number().int().min(0).optional(),
  callsPerWeek: z.number().int().min(0).optional(),
  tokensPerRound: z.number().int().min(0).optional(),
  /** Reserve line: pause when the plan's real weekly or session usage reaches this. */
  pauseAtWeekPct: z.number().min(0).max(100).optional(),
  pauseAtSessionPct: z.number().min(0).max(100).optional(),
  planReadEveryMinutes: z.number().min(1).optional(),
  usdPerRound: z.number().min(0).optional(),
  usdPerDay: z.number().min(0).optional(),
  requestsPerMinute: z.number().int().min(1).optional(),
  requestsPerDay: z.number().int().min(0).optional(),
  tokensPerMinute: z.number().int().min(1).optional(),
  tokensPerDay: z.number().int().min(0).optional(),
});
export type TowerLimits = z.infer<typeof TowerLimits>;

const UsageLimitsConfig = z.object({
  byPolicy: z.record(z.string(), TowerLimits),
  byTower: z.record(z.string(), TowerLimits).default({}),
});

const EmbedderConfig = z.object({
  merge: z.number(),
  middle: z.number(),
  /** Cosine at or above which two ideas share a rarity cluster (the same kind of idea). */
  rarity: z.number().optional(),
  /** Cosine at or above which the nearest real case counts as "this already exists". */
  exists: z.number().optional(),
  measured: z.string().optional(),
});
export type EmbedderConfig = z.infer<typeof EmbedderConfig>;

const JudgeConfig = z.object({
  id: z.string(),
  name: z.string(),
  providerId: z.string(),
  towerId: z.string(),
  model: z.string(),
  family: ModelFamily,
  /** When the judge sits: its provider is up, its tower plays, or only in mock rounds. */
  when: z.enum(["provider-available", "tower-plays", "mock-league"]),
});
export type JudgeConfig = z.infer<typeof JudgeConfig>;

/** What the Grader lab measured for a judge. Absent means "not yet measured". */
const JudgeMeasurement = z.object({
  source: z.string(),
  auc: z.number(),
  low: z.number(),
  high: z.number(),
  items: z.number().int(),
  measured: z.string(),
  /** The metadata baseline's AUC on the same items: the bar is the better of it and chance. */
  baselineAuc: z.number().optional(),
});

/** A judge for the evidence card, the sanitiser, or the held-out set. */
const SideJudgeConfig = z.object({
  id: z.string(),
  name: z.string(),
  providerId: z.string(),
  towerId: z.string(),
  model: z.string(),
  family: ModelFamily,
  /** Practice judges work only on practice ideas; real ones only on real ideas. */
  league: z.enum(["mock", "real"]),
  measurement: JudgeMeasurement.optional(),
  /**
   * Seated only by the measures (`eval:*`), never by a round or the evidence stages: a judge on a
   * trial or a small free allowance that real rounds would use up (decision 316).
   */
  evalOnly: z.boolean().optional(),
  /**
   * Held-out judges: the most ideas in one grading call, where the round's own batch is too large for
   * the service (Groq's free plan counts 8,000 tokens a minute, a call of ten ideas about 7,000 before
   * a word is answered; decision 560).
   */
  ideasPerCall: z.number().int().min(2).max(24).optional(),
});
export type SideJudgeConfig = z.infer<typeof SideJudgeConfig>;

/** One grading profile: `default` ships; `dev` is for the build. */
export const GradingProfile = z.object({
  name: z.string(),
  /** Samples per checklist question when the model gives no token probabilities. */
  checklistSamples: z.number().int().min(1).max(9),
  judgeFamilies: z.number().int().min(1).max(4),
  quickPersonas: z.number().int().min(2).max(60),
  fullPersonas: z.number().int().min(2).max(120),
  samplesPerPersona: z.number().int().min(1).max(4),
  panelTemperature: z.number().min(0).max(2),
  /** Sharpness of the similarity rating: p ∝ (cos − min cos)^k. */
  panelK: z.number().min(0.5).max(8),
  panelTopShare: z.number().min(0.05).max(1),
  panelTopUpTo: z.number().int(),
  bootstrap: z.number().int().min(50).max(5000),
  rankInterval: z.number().min(0.5).max(0.99),
  referenceCases: z.number().int().min(1).max(10),
  /** Cosine at or above which the nearest real case counts as "this already exists". */
  alreadyExistsAt: z.number(),
  /** Cosine at or above which two ideas share a rarity cluster. */
  rarityClusterAt: z.number(),
  heldoutAnchorsFree: z.number().int().min(0).max(10),
  heldoutAnchorsPaid: z.number().int().min(0).max(10),
});
export type GradingProfile = z.infer<typeof GradingProfile>;

export interface AppConfig {
  dir: string;
  towers: TowerConfig[];
  /** How many people a new AI opens with (`config/towers.json` says why). */
  peoplePerAi: number;
  providers: z.infer<typeof ProvidersConfig>;
  /** Cloud providers by id: the ones that can staff a tower and the ones kept as config only. */
  cloud: Record<string, CloudProviderConfig>;
  models: Record<string, ModelConfig>;
  limits: z.infer<typeof UsageLimitsConfig>;
  embedders: Record<string, EmbedderConfig>;
  judges: JudgeConfig[];
  evidenceJudges: SideJudgeConfig[];
  heldoutJudges: SideJudgeConfig[];
  /** Head-to-head judges in their fixed order: until the lab has measured any, the first eligible one is used. */
  headToHeadJudges: SideJudgeConfig[];
  /** Training cutoff used when a model's own is unknown. */
  defaultCutoff: string;
  /** Every grading profile in config/, by name. The active one is `RuntimeEnv.gradingProfile`. */
  gradingProfiles: Record<string, GradingProfile>;
  style: StyleThresholds;
  roundSettings: RoundSettings;
}

export function expandHome(file: string): string {
  return file.startsWith("~") ? path.join(os.homedir(), file.slice(1)) : file;
}

function readJson(dir: string, name: string): unknown {
  const file = path.join(dir, name);
  if (!existsSync(file)) throw new Error(`Missing config file: ${file}`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Config file ${file} isn't valid JSON: ${(err as Error).message}`);
  }
}

export function loadConfig(dir: string = path.join(REPO_ROOT, "config")): AppConfig {
  const { towers, peoplePerAi } = z
    .object({
      towers: z.array(TowerConfig),
      peoplePerAi: z.number().int().min(1).max(BALANCE.towers.maxStaff),
    })
    .parse(readJson(dir, "towers.json"));
  const providers = ProvidersConfig.parse(readJson(dir, "providers.json"));
  // "~" stands for the user's home folder, so no personal path is committed.
  providers["claude-cli"].executable = expandHome(providers["claude-cli"].executable);
  const modelsFile = z
    .object({ models: z.record(z.string(), ModelConfig), defaultCutoff: z.string().default("2026-06-01") })
    .parse(readJson(dir, "models.json"));
  const models = modelsFile.models;
  const limits = UsageLimitsConfig.parse(readJson(dir, "usage-limits.json"));
  const embedders = z
    .object({ embedders: z.record(z.string(), EmbedderConfig) })
    .parse(readJson(dir, "embedders.json")).embedders;
  const judgesFile = z
    .object({
      judges: z.array(JudgeConfig),
      evidenceJudges: z.array(SideJudgeConfig).default([]),
      heldoutJudges: z.array(SideJudgeConfig).default([]),
      headToHeadJudges: z.array(SideJudgeConfig).default([]),
    })
    .parse(readJson(dir, "judges.json"));
  const judges = judgesFile.judges;
  const cloudList = z
    .object({ providers: z.array(CloudProviderConfig) })
    .parse(readJson(dir, "cloud-providers.json")).providers;
  const cloud: Record<string, CloudProviderConfig> = {};
  for (const entry of cloudList) {
    if (cloud[entry.id]) throw new Error(`config/cloud-providers.json lists "${entry.id}" twice.`);
    if (entry.adapter === "openai-compatible" && !entry.baseUrl)
      throw new Error(`config/cloud-providers.json: "${entry.id}" needs a baseUrl.`);
    cloud[entry.id] = entry;
  }
  const gradingProfiles: Record<string, GradingProfile> = {};
  for (const name of ["default", "dev"]) {
    gradingProfiles[name] = GradingProfile.parse(readJson(dir, `grading.${name}.json`));
  }
  const styleRaw = z
    .object({
      fineAt: z.number(),
      failBelow: z.number(),
      minWords: z.number(),
      provisional: z.boolean(),
    })
    .partial()
    .parse(readJson(dir, "style-thresholds.json"));
  const style: StyleThresholds = { ...DEFAULT_STYLE_THRESHOLDS, ...styleRaw };
  const roundSettings = RoundSettings.parse(readJson(dir, "round-settings.json"));
  return {
    dir,
    towers,
    peoplePerAi,
    providers,
    cloud,
    models,
    limits,
    embedders,
    judges,
    evidenceJudges: judgesFile.evidenceJudges,
    heldoutJudges: judgesFile.heldoutJudges,
    headToHeadJudges: judgesFile.headToHeadJudges,
    defaultCutoff: modelsFile.defaultCutoff,
    gradingProfiles,
    style,
    roundSettings,
  };
}

/** The price in force on a date: the latest entry whose `validFrom` isn't in the future. */
export function priceAt(model: ModelConfig | undefined, at: Date): Price | null {
  if (!model || model.prices.length === 0) return null;
  const day = at.toISOString().slice(0, 10);
  const valid = model.prices
    .filter((p) => p.validFrom <= day)
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  return valid[valid.length - 1] ?? null;
}

export interface UsageForCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
}

/** Cost of a call at the table price. Reasoning tokens bill as output. Null without a price. */
export function costAt(model: ModelConfig | undefined, usage: UsageForCost, at: Date): number | null {
  const price = priceAt(model, at);
  if (!price) return null;
  return (
    (usage.input * price.inputPerM +
      (usage.output + usage.reasoning) * price.outputPerM +
      usage.cacheRead * price.cacheReadPerM +
      usage.cacheWrite * price.cacheWritePerM) /
    1_000_000
  );
}

/** Effective limits for a tower: policy defaults, then the tower's own, then the user's changes. */
export function limitsFor(
  config: AppConfig,
  tower: Pick<TowerConfig, "id" | "policy">,
  overrides: unknown,
): TowerLimits {
  const user = TowerLimits.safeParse(overrides ?? {});
  return {
    ...(config.limits.byPolicy[tower.policy] ?? {}),
    ...(config.limits.byTower[tower.id] ?? {}),
    ...(user.success ? user.data : {}),
  };
}

export interface RuntimeEnv {
  /** `off` hard-disables every non-local provider in the gate. */
  realProvidersOff: boolean;
  dataDir: string;
  port: number;
  /** Where the phone's own server listens, on 127.0.0.1 too; the port after the app's when not given. */
  phonePort?: number;
  clientPort: number;
  worldSeed: string | null;
  /** Which grading profile is active: "default" ships, "dev" is for the build. */
  gradingProfile: string;
  /** Practice mode (`npm run dev:mock`): only the practice tower plays, and no local model is touched. */
  mockOnly: boolean;
}

/**
 * Read `.env` from the repository root into the process environment, if the file exists.
 * Values already set in the environment win. Entry points call this; tests never do.
 */
export function loadDotEnv(file: string = path.join(REPO_ROOT, ".env")): boolean {
  if (!existsSync(file)) return false;
  try {
    process.loadEnvFile(file);
    return true;
  } catch (err) {
    process.stderr.write(`Couldn't read ${file}: ${(err as Error).message}
`);
    return false;
  }
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): RuntimeEnv {
  return {
    realProvidersOff: (env.AGENT_CITY_REAL_PROVIDERS ?? "on").toLowerCase() === "off",
    dataDir: env.AGENT_CITY_DATA_DIR ? path.resolve(env.AGENT_CITY_DATA_DIR) : path.join(REPO_ROOT, "data"),
    port: Number(env.AGENT_CITY_PORT ?? 8787),
    phonePort: Number(env.AGENT_CITY_PHONE_PORT ?? Number(env.AGENT_CITY_PORT ?? 8787) + 1),
    clientPort: Number(env.AGENT_CITY_CLIENT_PORT ?? 5173),
    worldSeed: env.AGENT_CITY_SEED ?? null,
    gradingProfile: env.AGENT_CITY_GRADING_PROFILE === "dev" ? "dev" : "default",
    mockOnly: env.AGENT_CITY_MOCK_ONLY === "1",
  };
}
