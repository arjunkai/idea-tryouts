import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  type AgentProfile,
  BALANCE,
  CLAUDE_PAYS,
  type ClaudePaysBy,
  candidatesFor,
  castFor,
  claudePaysBy,
  common5From,
  generateTown,
  MARKS_FIRST_KEY,
  type NewEvent,
  type Rng,
  towerPlotOn,
} from "@agent-city/shared";
import { CallRunner } from "./call";
import { type Clock, realSleep, type Sleep, systemClock } from "./clock";
import {
  type AppConfig,
  type GradingProfile,
  loadConfig,
  REPO_ROOT,
  type RuntimeEnv,
  readEnv,
} from "./config";
import { dbFileIn, type OpenDb, openDb } from "./db";
import { setEnvVar } from "./envfile";
import { Game } from "./game/game";
import { siteForNewTower } from "./game/sites";
import { DevCap, UsageGate } from "./gate";
import { KeptState } from "./kept-state";
import { ANTHROPIC_KEY, CLAUDE_KEY, ClaudeCliProvider, checkAnthropicKey } from "./providers/claude-cli";
import { CloudProvider, noKeyReason } from "./providers/cloud";
import { type MockOptions, MockProvider } from "./providers/mock";
import { OllamaProvider } from "./providers/ollama";
import type { ModelProvider } from "./providers/types";
import { EventStore } from "./store";
import { TranscriptStore } from "./transcripts";

/**
 * Wires the pieces together: database, event store, providers, the usage
 * gate and the call function. The CLI, the API server and the tests all
 * build the app through here, so there is one way in.
 */

export interface AppOptions {
  config?: AppConfig;
  env?: Partial<RuntimeEnv>;
  /** Database file; ":memory:" for tests. Defaults to data/agent-city.sqlite. */
  dbFile?: string;
  clock?: Clock;
  sleep?: Sleep;
  mock?: MockOptions;
  /** A fetch for the Ollama provider (the fake server in tests uses the real one with another URL). */
  ollamaBaseUrl?: string;
  /** Free memory on this computer, for letting a local model go in time (decision 548). Tests say their own. */
  freeBytes?: () => number;
  /** Run the fake Claude CLI: `process.execPath <script>`. */
  claudeFakeScript?: string;
  claudeFakeEnv?: Record<string, string>;
  /** Replace or add providers outright (tests). */
  providers?: ModelProvider[];
  /**
   * Keys for the cloud providers, by environment variable name. Defaults to the process
   * environment, which entry points fill from `.env`. Tests pass their own, or none.
   */
  cloudKeys?: Record<string, string | undefined>;
  /** A fetch for the cloud providers: recorded responses in place of the network (tests). */
  cloudFetch?: typeof fetch;
  /** Providers answered from the response cache only: a call that misses fails unsent (`eval:ideas -- --judge-only`). */
  cacheOnlyProviders?: readonly string[];
  /** Keep the town's state beside its log under this build's mark, for a quicker start (the packed app alone). */
  keepState?: string;
  /** The `.env` a key saved from Settings is written to (decision 428). Defaults to the repository's. */
  envFile?: string;
  /** What a town founded now is set to. Tests and measuring runs say their own; the app has `NEW_TOWN`. */
  newTown?: Readonly<Record<string, unknown>>;
}

/**
 * What a town is set to on its first day. The grades wait for the owner's own answer from the first round on, as the
 * welcome promises (decision 591); it was a switch nobody new knew of. A town that is there already keeps what it has.
 */
export const NEW_TOWN: Readonly<Record<string, unknown>> = { [MARKS_FIRST_KEY]: true };

export interface App {
  /**
   * Save a cloud provider's key from Settings (decision 428), or take it out with null: written to
   * `.env`, read into the running server, and the provider made again, so its tower is built
   * without a restart. Returns the last four characters of the key now held, or null.
   */
  setCloudKey: (providerId: string, key: string | null) => { keyEnds: string | null };
  /** Whether a provider would take this key, asked before it is saved; null when it couldn't be asked. */
  tryCloudKey: (
    providerId: string,
    key: string,
  ) => Promise<Awaited<ReturnType<CloudProvider["checkKey"]>> | null>;
  /** Claude on the person's plan, or on their own key (629). Only their own press in Settings chooses the key. */
  setClaudePays: (by: ClaudePaysBy) => void;
  /** Whether there is something to pay with besides a plan: a key of theirs, or a sign-in of Claude Code's that pays. */
  claudeCanPay: () => boolean;
  /** The last four characters of their key, or null. */
  claudeKeyEnds: () => string | null;
  /** What each call was asked and answered, for the Calls page (decision 280). */
  transcripts: TranscriptStore;
  config: AppConfig;
  env: RuntimeEnv;
  /** What a town founded by this app is set to on its first day. */
  newTown: Readonly<Record<string, unknown>>;
  clock: Clock;
  sleep: Sleep;
  open: OpenDb;
  store: EventStore;
  gate: UsageGate;
  devCap: DevCap;
  providers: Map<string, ModelProvider>;
  mock: MockProvider;
  calls: CallRunner;
  /** The active grading profile (config/grading.<name>.json). */
  grading: GradingProfile;
  /** Word 5-grams of the grading wording that also turn up in ordinary product writing; the echo check ignores them. */
  common5: ReadonlySet<string>;
  /** The game layer: staff, buildings, seasons, the town's level. */
  game: Game;
  emit: (event: NewEvent) => void;
  close(): Promise<void>;
}

/** Read the Show HN sample, if it has been downloaded, for the echo check's "ordinary writing" set. */
function loadCommon5(dataDir: string): ReadonlySet<string> {
  const file = path.join(dataDir, "show-hn-style-sample.jsonl");
  if (!existsSync(file)) return new Set();
  const texts: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const text = (JSON.parse(line) as { text?: unknown }).text;
      if (typeof text === "string") texts.push(text);
    } catch {
      // A broken line in a sample file is not worth stopping for.
    }
  }
  return common5From(texts);
}

const endOf = (key: string | null): string | null => (key === null ? null : key.slice(-4));

/** What stands on an AI of this computer until it was looked for the first time. */
const NOT_FOUND_YET = "Not connected yet.";

/** Deliberate delays for a town's first practice round: 3 to 6 seconds a call. */
export function pacedLatency(_purpose: string, rng: Rng): number {
  return 3000 + rng.int(3000);
}

export function createApp(options: AppOptions = {}): App {
  const config = options.config ?? loadConfig();
  const env: RuntimeEnv = { ...readEnv(), ...options.env };
  const clock = options.clock ?? systemClock;
  const sleep = options.sleep ?? realSleep;
  const open = openDb(options.dbFile ?? dbFileIn(env.dataDir));
  const dbFile = options.dbFile ?? dbFileIn(env.dataDir);
  const kept =
    options.keepState && dbFile !== ":memory:"
      ? new KeptState(`${dbFile}.kept`, options.keepState)
      : undefined;
  const store = new EventStore(open, clock, kept);
  const emit = (event: NewEvent): void => {
    store.append(event);
  };
  const devCap = DevCap.in(env.dataDir);
  /** Whether a cloud provider's tower is on a free plan: its own day cap guards it (decision 293). */
  // A free tower's provider, whether the tower stands in the world or only hosts a back-room judge
  // for the measures (decision 323: those are never built, and were held to the build's 400).
  const freeCloud = (providerId: string): boolean =>
    Object.values(store.state.towers).some((t) => t.providerId === providerId && t.policy === "free") ||
    config.towers.some((t) => t.providerId === providerId && t.policy === "free" && !t.enabled);

  const mock = new MockProvider({ latencyMs: pacedLatency, sleep, ...options.mock });
  mock.skipPacing = true;
  const ollamaConfig = options.ollamaBaseUrl
    ? { ...config.providers.ollama, baseUrl: options.ollamaBaseUrl }
    : config.providers.ollama;
  // With real providers off no key is read at all, so practice runs and the build's scripts see the
  // same world whatever the shell has exported.
  const cloudKeys: Record<string, string | undefined> =
    options.cloudKeys ?? (env.realProvidersOff || env.mockOnly ? {} : process.env);
  const anthropicKey = (): string | null => cloudKeys[ANTHROPIC_KEY]?.trim() || null;
  const claude = new ClaudeCliProvider({
    config: config.providers["claude-cli"],
    fakeScript: options.claudeFakeScript,
    fakeEnv: options.claudeFakeEnv,
    onSpawn: (model) => devCap.countSpawn(model),
    now: () => clock.now(),
    pays: () =>
      claudePaysBy(store.state.settings) === "key" ? { by: "key", key: anthropicKey() } : { by: "plan" },
    ask: options.cloudFetch,
  });
  /** The config's Claude towers say how they are paid for now: limits, judges and costs all read it there. */
  const syncClaudePays = (): void => {
    for (const tower of config.towers)
      if (tower.providerId === "claude-cli")
        tower.policy = claudePaysBy(store.state.settings) === "key" ? "api" : "subscription";
  };
  syncClaudePays();
  const providers = new Map<string, ModelProvider>([
    ["mock", mock],
    ["ollama", new OllamaProvider(ollamaConfig, fetch, options.freeBytes)],
    ["claude-cli", claude],
  ]);
  // Cloud providers: every entry the app can call gets a provider, with or without a key.
  // Without one it reports "for lease" and never makes a request.
  const makeCloud = (entry: (typeof config.cloud)[string], keys = cloudKeys): CloudProvider =>
    new CloudProvider({
      config: entry,
      models: config.models,
      keys,
      now: () => clock.now(),
      fetch: options.cloudFetch,
      onRequest: (providerId) => devCap.countCloud(providerId, freeCloud(providerId)),
    });
  for (const entry of Object.values(config.cloud)) {
    if (entry.adapter === "none" || entry.role === "do_not_use") continue;
    providers.set(entry.id, makeCloud(entry));
  }
  for (const provider of options.providers ?? []) providers.set(provider.id, provider);

  const gate = new UsageGate({
    config,
    clock,
    sleep,
    sqlite: open.sqlite,
    state: () => store.state,
    emit,
    devCap,
    realProvidersOff: env.realProvidersOff,
    isLocal: (providerId) => providers.get(providerId)?.local === true,
    countsAgainstDevCap: (providerId) => {
      const provider = providers.get(providerId);
      if (provider instanceof ClaudeCliProvider) return provider.isReal ? "claude" : null;
      return provider instanceof CloudProvider && provider.isReal && !freeCloud(providerId) ? "cloud" : null;
    },
  });
  // Every key the cloud providers could read, so no transcript ever stores one (decision 280).
  const secrets = Object.values(config.cloud)
    .flatMap((entry) => entry.keyEnv ?? [])
    .map((name) => cloudKeys[name])
    .filter((value): value is string => typeof value === "string" && value.length >= 8);
  const transcripts = new TranscriptStore(open.sqlite, secrets);
  const calls = new CallRunner({
    config,
    clock,
    sleep,
    sqlite: open.sqlite,
    gate,
    state: () => store.state,
    providers,
    emit,
    transcripts,
    cacheOnlyProviders: options.cacheOnlyProviders ? new Set(options.cacheOnlyProviders) : undefined,
  });

  const app = {
    config,
    env,
    clock,
    sleep,
    open,
    store,
    gate,
    devCap,
    providers,
    mock,
    calls,
    transcripts,
    common5: loadCommon5(env.dataDir),
    newTown: options.newTown ?? NEW_TOWN,
    emit,
    tryCloudKey: async (providerId: string, key: string) => {
      const entry = config.cloud[providerId];
      const name = entry?.keyEnv[0];
      if (!entry || !name || env.realProvidersOff) return null;
      if (providerId === CLAUDE_KEY) return checkAnthropicKey(key, options.cloudFetch);
      return makeCloud(entry, { ...cloudKeys, [name]: key }).checkKey();
    },
    setCloudKey: (providerId: string, key: string | null): { keyEnds: string | null } => {
      const entry = config.cloud[providerId];
      if (!entry || ((entry.adapter === "none" || entry.role === "do_not_use") && providerId !== CLAUDE_KEY))
        throw new Error("No such provider.");
      const name = entry.keyEnv[0];
      if (!name) throw new Error("This provider takes no key.");
      // The file first: if it cannot be written, nothing changes in the running server either.
      for (const other of entry.keyEnv)
        setEnvVar(options.envFile ?? path.join(REPO_ROOT, ".env"), other, other === name ? key : null);
      for (const other of entry.keyEnv) delete cloudKeys[other];
      if (key !== null) {
        cloudKeys[name] = key;
        transcripts.addSecret(key);
      }
      if (providerId === CLAUDE_KEY) {
        // A key alone changes nothing about who pays; without one it is the plan again, never a guess.
        claude.forget();
        if (key === null) app.setClaudePays("plan");
        return { keyEnds: endOf(anthropicKey()) };
      }
      const provider = makeCloud(entry);
      providers.set(providerId, provider);
      ensureWorld(app, key === null ? undefined : providerId);
      return { keyEnds: provider.keyEnds };
    },
    claudeCanPay: () => anthropicKey() !== null || claude.signIn === "paid",
    claudeKeyEnds: () => endOf(anthropicKey()),
    setClaudePays: (by: ClaudePaysBy): void => {
      if (claudePaysBy(store.state.settings) === by) return;
      store.append({ type: "settings.changed", actorId: "user", payload: { key: CLAUDE_PAYS, value: by } });
      syncClaudePays();
      claude.forget();
      // A limit or an empty account of the one way to pay doesn't hold the other.
      for (const tower of Object.values(store.state.towers))
        if (
          tower.providerId === "claude-cli" &&
          ["on_break", "closed_week", "budget_frozen"].includes(tower.status)
        )
          gate.reopen(tower.id);
    },
    close: async () => {
      for (const provider of providers.values()) await provider.dispose?.();
      open.close();
    },
  } as App;
  // The active grading profile, with the panel sizes the user set in Settings on top.
  const profile = (config.gradingProfiles[env.gradingProfile] ??
    config.gradingProfiles.default) as GradingProfile;
  Object.defineProperty(app, "grading", {
    enumerable: true,
    get: (): GradingProfile => {
      const settings = store.state.settings;
      const size = (key: string, fallback: number): number => {
        const value = settings[key];
        return typeof value === "number" && value >= 2 ? Math.floor(value) : fallback;
      };
      return {
        ...profile,
        quickPersonas: size("evidence.quickPersonas", profile.quickPersonas),
        fullPersonas: size("evidence.fullPersonas", profile.fullPersonas),
      };
    },
  });
  app.game = new Game(app);
  ensureWorld(app);
  return app;
}

/**
 * Found the world on first start: the world itself, a tower per configured
 * provider with its opening roster, and the town's first plots. Later starts
 * found any tower added to config since.
 */
export function ensureWorld(app: App, newKeyFor?: string): void {
  const { store, config, env } = app;
  if (!store.state.world) {
    const seed = env.worldSeed ?? randomUUID();
    store.append({ type: "world.created", payload: { seed, name: "Idea Tryouts" } });
    for (const [key, value] of Object.entries(app.newTown))
      store.append({ type: "settings.changed", payload: { key, value } });
  }
  const seed = store.state.world?.seed ?? "agent-city";
  const newTowers: string[] = [];
  for (const tower of config.towers) {
    if (!tower.enabled || store.state.towers[tower.id]) continue;
    // A cloud tower is built when its key first turns up. Until then it is a row in Settings,
    // not five dark buildings and twenty idle people.
    const provider = app.providers.get(tower.providerId);
    if (provider instanceof CloudProvider && !provider.configured) continue;
    store.append({
      type: "tower.founded",
      towerId: tower.id,
      payload: {
        name: tower.name,
        providerId: tower.providerId,
        family: tower.family,
        policy: tower.policy,
        dataUse: tower.dataUse,
        colour: tower.colour,
        shape: tower.shape,
        blurb: tower.blurb,
      },
    });
    const join = (id: string, profile: AgentProfile): unknown =>
      store.append({ type: "staff.hired", towerId: tower.id, actorId: id, payload: { profile } });
    const cast = castFor(tower.id)?.members ?? [];
    for (const { id, ...profile } of cast.slice(0, config.peoplePerAi)) join(id, profile);
    // An AI whose own cast is smaller gets the rest from the people nobody has yet.
    for (let n = cast.length; n > 0 && n < config.peoplePerAi; n++) {
      const next = candidatesFor(store.state)[0];
      if (next) join(next.id, next.profile);
    }
    store.append({ type: "tower.opened", towerId: tower.id, payload: {} });
    // An AI on this computer is there once it has answered: until it was asked nobody knows (`isSite`).
    if (!(provider instanceof CloudProvider) && tower.policy !== "mock")
      app.gate.reportStatus(tower.id, "power_cut", NOT_FOUND_YET);
    newTowers.push(tower.id);
  }
  // A provider's terms read again can give a tower another label than it was founded with. The
  // server's privacy checks read the config; the world is brought to it, so every page agrees.
  for (const tower of config.towers) {
    const standing = store.state.towers[tower.id];
    if (!standing || standing.custom || standing.dataUse === tower.dataUse) continue;
    store.append({
      type: "tower.data_use_changed",
      towerId: tower.id,
      payload: { dataUse: tower.dataUse, was: standing.dataUse },
    });
  }
  if (newTowers.length > 0) {
    if (store.state.town.blocks !== BALANCE.town.blocks && Object.keys(store.state.plots).length === 0)
      store.append({ type: "town.surveyed", payload: { blocks: BALANCE.town.blocks, shift: 0 } });
    const town = generateTown(seed, store.state.towerOrder, store.state.town.blocks);
    for (const plot of town.plots) {
      if (store.state.plots[plot.plotId]) continue;
      // A tower goes on the site kept for it; with none left, where its place in the list puts it.
      const site = plot.kind === "tower" && plot.ownerId ? siteForNewTower(app, plot.ownerId) : null;
      store.append({
        type: "plot.assigned",
        towerId: plot.kind === "tower" ? plot.ownerId : null,
        payload: site && plot.ownerId ? towerPlotOn(town, plot.ownerId, site) : plot,
      });
    }
  }
  // The grid, the opening balances and any tower the user founded.
  app.game.prepare();
  // A cloud tower whose key has gone is for lease; one whose key is back opens again.
  for (const tower of env.realProvidersOff ? [] : config.towers) {
    const provider = app.providers.get(tower.providerId);
    const current = store.state.towers[tower.id];
    if (!current || !(provider instanceof CloudProvider)) continue;
    if (!provider.configured) {
      app.gate.reportStatus(tower.id, "for_lease", noKeyReason(provider.name));
    } else if (
      current.status === "for_lease" &&
      // One whose key was refused stays shut until it has another: a new start opened it on the same key.
      (tower.providerId === newKeyFor || current.statusReason === noKeyReason(provider.name))
    )
      app.gate.reopen(tower.id);
  }
}
