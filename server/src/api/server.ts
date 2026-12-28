import os from "node:os";
import path from "node:path";
import {
  type AppEvent,
  AUTOPLAY_DEFAULT_MAX,
  AWAKE_CHOICES,
  AWAKE_KEY,
  BRIEFS_MOST,
  CallPurpose,
  CLAUDE_PAYS_BY,
  countProblem,
  criteriaFor,
  DECIDE_MAX,
  endsTest,
  FIX_STATUSES,
  IDEA_FOCUS_KEY,
  IDEA_STATUSES,
  IdeaFocus,
  LoggedTestId,
  MARKS_FIRST_KEY,
  marksMade,
  OWN_TEST,
  ownCriterion,
  PHONE_COUNTS_MOST,
  type PowerView,
  pickFor,
  RANK_MAX,
  RANK_MIN,
  RoundSettings,
  SETUP_STATUSES,
  STOPPED_STATUSES,
  savedIdeas,
  TestId,
  type TowerStatus,
  testById,
  testResult,
  trySentence,
  validRanking,
} from "@agent-city/shared";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { App } from "../app";
import { limitsFor, TowerLimits } from "../config";
import { dayName, localDay } from "../day";
import { keyLooksRight } from "../envfile";
import { estimateEvidenceJob } from "../evidence/estimate";
import { type HeadToHeadOf, planHeadToHead } from "../evidence/headtohead";
import { isMeasured, judgesInUse, ollamaIsUp, paidStages } from "../evidence/judges";
import { closeLeftOpen, evidenceVersions, recoverAfterRestart } from "../evidence/run";
import type { FrontDoor } from "../frontdoor";
import { Autoplay } from "../game/autoplay";
import type { Done } from "../game/game";
import { pendingTowers } from "../game/sites";
import { LAB_STOPPED_REASON, Lab } from "../lab/lab";
import { modelsNeeded, OLLAMA_DEFAULT_LOADED, readDiskUse, readGpu, recentSpeeds } from "../machine";
import { addressFrom, PhoneAccess } from "../phone/access";
import { PhoneDoor } from "../phone/door";
import { phoneFiles } from "../phone/files";
import { buildPhoneServer } from "../phone/server";
import { CLAUDE_KEY, ClaudeCliProvider } from "../providers/claude-cli";
import { CloudProvider } from "../providers/cloud";
import { OllamaProvider } from "../providers/ollama";
import type { ModelProvider } from "../providers/types";
import { effectiveDataUse, modelsInUse, planRound, type RoundOptions, RoundRunner } from "../round/run";
import type { StartMenu } from "../start-menu";
import { transcriptView } from "../transcripts";
import { CannotSave, TROUBLE_SAID, type TroubleKind, troubleKind, unlessTrouble } from "../trouble";
import { Tryouts } from "../tryout";
import type { Updates } from "../update";
import { serveDashboard } from "./dashboard";
import { idsAreSafe, safeId } from "./ids";

export { idsAreSafe, safeId };

/**
 * The REST and WebSocket API the dashboard talks to. The server binds to
 * 127.0.0.1 only.
 *
 * The dashboard keeps its own copy of the world: it gets a snapshot on
 * connect, then every event, and runs the same pure reducer as the server.
 * The REST routes are for things that aren't derived from events (config,
 * usage windows, provider health) and for the user's actions.
 */

/**
 * `schema.partial()` still fills in a default for every absent key (Zod 4), which would turn
 * "change one setting" into "reset the rest". Keep only the keys the caller sent.
 */
function onlySent<T extends object>(parsed: T | undefined, raw: unknown): Partial<T> | undefined {
  if (!parsed || typeof raw !== "object" || raw === null) return undefined;
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => key in raw)) as Partial<T>;
}

const RoundBody = z.object({
  brief: z.string().trim().max(400).optional(),
  private: z.boolean().optional(),
  towers: z.array(z.string()).max(20).optional(),
  staff: z.record(z.string(), z.number().int().min(0).max(40)).optional(),
  settings: RoundSettings.partial().optional(),
  paced: z.boolean().optional(),
  /** Agents the user is resting this round. */
  resting: z.array(z.string()).max(60).optional(),
  /** Take this queued brief; it leaves the queue when the round starts. */
  queueItemId: z.string().nullable().optional(),
});

const ANSWER = z.string().max(600).optional();
/** The six answers about the owner, and who may read them: only what is sent changes, so one save never undoes another. */
const ProfileBody = z.object({
  profile: z
    .object({
      knows: ANSWER,
      skills: ANSWER,
      reach: ANSWER,
      affordableLoss: ANSWER,
      advantage: ANSWER,
      constraints: ANSWER,
    })
    .optional(),
  private: z.boolean().optional(),
});
const NO_ANSWERS = { knows: "", skills: "", reach: "", affordableLoss: "", advantage: "", constraints: "" };

const SettingBody = z.object({ key: z.string().min(1).max(120), value: z.unknown() });

/** A calendar day that exists: 31 February passed the pattern and was read as 3 March. */
const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const at = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === d;
  });
/** A pass bar in per cent. Nothing passes everything: 0 clicks of 2,000 was a final pass at a bar of 0. */
const TypedBar = z.number().gt(0).max(100);
const BAR_REASON = "The pass bar is a percentage above 0 and up to 100. Check it, then try again.";
const typedBarWrong = (error: z.ZodError): boolean => error.issues.some((i) => i.path[0] === "typedBar");

/** The owner's guess before a test starts: only the chance is asked for (decision 535). */
const DecisionBody = z.object({
  why: z.string().trim().max(300).default(""),
  chanceToPass: z.number().int().min(0).max(100).multipleOf(10),
  riskiestAssumption: z.string().max(300).nullable().optional(),
  killBy: IsoDate.nullable().optional(),
  preMortem: z.string().max(300).nullable().optional(),
});

/** The idea's own test: what counts as a yes, how many it takes, and out of how many. */
const OwnBarBody = z
  .object({
    countsAs: z.string().trim().min(1).max(200),
    yes: z.number().int().min(1),
    of: z.number().int().min(1).max(100_000),
    /** Fewer than this and it is dropped; from here up to `yes` it is the owner's call. */
    below: z.number().int().min(1).nullable().default(null),
  })
  .refine((b) => b.yes <= b.of && (b.below === null || b.below <= b.yes));

const TestStartBody = z.object({
  testId: LoggedTestId.optional(),
  own: OwnBarBody.optional(),
  /** The owner's guess, locked with the bar. */
  record: DecisionBody.optional(),
  startDate: IsoDate,
  /** T2's channel average, typed in as a number; it locks with the bar. */
  typedBar: TypedBar.optional(),
  // As long as what Change takes: the test goes on in the same words.
  whatWillBeDone: z.string().max(600).optional(),
  source: z.string().max(200).optional(),
});

const TestResultBody = z.object({
  testLogId: z.string().optional(),
  testId: TestId.optional(),
  typedBar: TypedBar.optional(),
  /** One entry per condition of the test, in the library's order. */
  counts: z
    .array(z.object({ count: z.number().min(0), sample: z.number().min(0) }))
    .min(1)
    .max(4),
  knownToFounder: z.number().min(0).optional(),
  money: z.number().min(0).nullable().optional(),
  notes: z.string().max(2000).optional(),
  whatWasDone: z.string().max(400).optional(),
  source: z.string().max(200).optional(),
  dateStart: IsoDate.nullable().optional(),
  dateEnd: IsoDate.nullable().optional(),
});

/** The settings the dashboard may change, each with the shape its value must have. */
function settingSchema(key: string): z.ZodType | null {
  if (/^tower\.[a-z0-9-]+\.limits$/.test(key)) return TowerLimits;
  if (/^tower\.[a-z0-9-]+\.privacyConfirmed$/.test(key)) return z.boolean();
  if (key === "welcome.seen") return z.boolean();
  if (key === "setup.dismissed" || key === "firstRun.done" || key === "feed.showDetail") return z.boolean();
  if (key === "sound.on" || key === "sound.music" || key === "town.noScore") return z.boolean();
  if (key === "sound.volume") return z.number().int().min(0).max(100);
  // When the computer is kept awake for a round (decision 556).
  if (key === AWAKE_KEY) return z.enum(AWAKE_CHOICES);
  // Rounds started while it is on keep their grades hidden until the owner has marked each idea (decision 221).
  if (key === MARKS_FIRST_KEY) return z.boolean();
  // Whether the game may hold work back: costs, waits and notices (decision 195). Off unless set.
  // The town home's View menu: draw only on change, and the caption line while a round runs.
  if (key === "town.stillView" || key === "town.captionOff" || key === "town.idleWatch") return z.boolean();
  // The flat 2D map in place of the 3D town, and the hour the town is lit by.
  if (key === "town.flatMap") return z.boolean();
  // "clock" is what towns from before have; it means the look of the app now, as "app" does (decision 605).
  if (key === "town.dayNight") return z.enum(["clock", "day", "dusk", "night"]);
  // The season the town is drawn in: by the date where the browser is, or one held (decision 160).
  if (key === "town.season") return z.enum(["date", "spring", "summer", "autumn", "winter"]);
  // How much the 3D town's picture costs: found by measuring, or picked by the user.
  if (key === "town.picture") return z.enum(["auto", "high", "medium", "low"]);
  // Whether GitHub is asked for a new version once a day, and the version that was skipped.
  if (key === "update.tell") return z.boolean();
  if (key === "update.notNow") return z.string().regex(/^\d{1,6}(\.\d{1,6}){0,3}$/);
  // The last level-up banner the user closed, so it doesn't come back.
  if (key === "town.bannerSeen") return z.number().int().min(0).max(20);
  // The last tower notice the user closed, by its stop (tower, status, since), so a reload keeps it
  // closed; a new stop has another key and shows again (decision 190).
  if (key === "town.noticeClosed") return z.string().max(4000);
  // The round's own tunables: critics, cycles, ideas per agent, the jury's share of the grade and
  // the drafting form (decision 264).
  if (key === "round.settings")
    return RoundSettings.pick({
      ideasPerAgent: true,
      draftForm: true,
      critics: true,
      critiqueCycles: true,
      juryShare: true,
      peerShare: true,
      paidPeers: true,
    }).partial();
  if (/^tower\.[a-z0-9-]+\.modelByTitle$/.test(key)) return z.record(z.string().max(20), z.string().max(60));
  // Who writes: the AIs that are on, and the ones there were when it was set, so that a new one joins by itself. One
  // choice for New round, Usage and Settings, in every window (decision 579).
  if (key === "round.towers")
    return z.object({ on: z.array(z.string().max(80)).max(60), known: z.array(z.string().max(80)).max(60) });
  if (/^jury\.[a-z0-9-]+\.off$/.test(key)) return z.boolean();
  // Off by default: evidence-card stages never use a subscription or paid tower unless enabled per stage.
  if (/^evidence\.allowPaid\.(sanitise|A|B|C|D|heldout|lab)$/.test(key)) return z.boolean();
  if (key === "evidence.quickPersonas") return z.number().int().min(2).max(60);
  if (key === "evidence.fullPersonas") return z.number().int().min(2).max(120);
  if (key === "autoplay.maxRounds") return z.number().int().min(1).max(50);
  if (key === "round.seed") return z.string().trim().max(60);
  if (key === "notebook.mode") return z.enum(["always", "revise_only"]);
  // What kind of ideas the town works on, with the user's own words added. Each round records the one it ran under.
  if (key === IDEA_FOCUS_KEY) return IdeaFocus;
  return null;
}

/** Why the last lab job stopped, if it failed. */
let labError: string | null = null;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Whether something carried this request here for somebody else: a proxy says so in its headers. None
 * stands in front of the dashboard, so such a request is refused whatever its Host says. Tailscale Serve
 * passes on the Host the caller sent, so a phone could have written "127.0.0.1" in it (research 101).
 */
export function cameThroughProxy(headers: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(headers).some((name) =>
    /^(?:forwarded|via|x-forwarded-.*|x-real-ip|tailscale-.*)$/i.test(name),
  );
}

/** Whether a request's Host and Origin show it comes from this machine's own dashboard. */
export function requestAllowed(
  host: string | undefined,
  origin: string | undefined,
  allowedPorts: ReadonlySet<string>,
  fetchSite?: string,
): boolean {
  if (!host || !LOOPBACK_HOSTS.has(host.replace(/:\d+$/, "").toLowerCase())) return false;
  // A browser marks a request another site's page started, even a GET that carries no Origin.
  if (fetchSite === "cross-site") return false;
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return (
      url.protocol === "http:" &&
      LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) &&
      allowedPorts.has(url.port || "80")
    );
  } catch {
    // "null" (a sandboxed page or a file) and anything unparseable.
    return false;
  }
}

export interface ApiOptions {
  /** Only the practice tower plays (`npm run dev:mock`). */
  mockOnly?: boolean;
  /** Serve the built dashboard from this folder (`npm start`); otherwise Vite serves it. */
  dashboardDir?: string;
  /**
   * A recorded fixture is being played back (`npm run replay`). Its rounds come from the recording,
   * so none may be started here: a page that connected before the recording's first round used to
   * start its first-run round under the same id, and the recording then stopped.
   */
  replay?: boolean;
  /** A server that has the port already (frontdoor.ts); otherwise one is made. */
  serverFactory?: FrontDoor["serverFactory"];
  /** The computer's own power settings (`power.ts`). Without it, as in a test, the app says it can't tell. */
  power?: { read: () => Promise<PowerView | null>; open: () => Promise<boolean> };
  /** Windows' Start menu (`start-menu.ts`). Without it, as in a test or practice, it isn't offered. */
  startMenu?: StartMenu;
  /**
   * How long after the last change to the answers about the owner the ideas are held against them again: each answer is
   * saved as its field is left, and six saves asked for six runs. At once when it isn't given, as in a test.
   */
  fitAfterMs?: number;
  /** New versions (update.ts). Without it, as in a test or in practice, nothing is asked and nothing is offered. */
  updates?: Pick<Updates, "view" | "look" | "start" | "stop" | "back">;
  /** Where a line for the server's own log goes: the one-click start keeps it in data/app.log. */
  say?: (text: string) => void;
}

/** The most lines the pages may add to the server's log in one run. */
const PAGE_NOTES_MOST = 300;

const REPLAY_REFUSED =
  "This is a replay: everything in it comes from the recording. Stop the replay and start the app to work in your own town.";

/**
 * What a page may still ask of a replay: reading (the estimate) and how things are seen. Anything
 * else that writes would append events beside the recording's own, under the ids the recording
 * uses next (a round, a hire, a tower), and the recording would then stop on a unique key.
 */
const REPLAY_ALLOWS = new Set([
  "/api/round/estimate",
  "/api/autoplay/stop",
  "/api/settings",
  "/api/town/look",
  "/api/reports/:id/read",
  "/api/ceremony/:season/watched",
  "/api/page/note",
]);

/** What the one-click start needs to know: whether a window is open and whether work is running. */
export interface Presence {
  /** Dashboard WebSockets open now. */
  windows(): number;
  /** A round, an evidence job or a lab job is running or queued. */
  busy(): boolean;
  /** The owner asked for the app to stay for their phone when its window closes, and has one paired. */
  phone(): boolean;
}

/** What stands in the way of keeping the town safe, for every open window's top line (decision 549). */
export interface Trouble {
  /** The daily copy could not be made, in one sentence; null once one was. */
  copy(text: string | null): void;
  /** Looks whether the disk takes writes again and closes what it left open. True when all is well. */
  recover(): boolean;
}

/**
 * What starts work, or ends work that is only marked as going. Each answered "ok" at once and failed on a full
 * disk afterwards, with nobody told.
 */
const NEEDS_THE_DISK = new Set([
  "/api/round/start",
  "/api/rounds/:id/grade-again",
  "/api/round/stop",
  "/api/autoplay/start",
  "/api/lab/:job",
  "/api/evidence/run",
  "/api/evidence/headtohead",
]);

/** How often the disk is asked again while nothing can be saved. */
const ASK_DISK_EVERY_MS = 15_000;

const HOUR = 3_600_000;

export async function buildServer(
  app: App,
  options: ApiOptions = {},
): Promise<{
  server: FastifyInstance;
  runner: RoundRunner;
  autoplay: Autoplay;
  presence: Presence;
  /** The phone's server as it would open now, for tests; and who may use it. */
  phone: { access: PhoneAccess; build: () => FastifyInstance };
  trouble: Trouble;
}> {
  const { serverFactory } = options;
  const server = serverFactory ? Fastify({ logger: false, serverFactory }) : Fastify({ logger: false });
  await server.register(websocket);
  // The built dashboard's id, when this server serves it (`npm start`; set at the end, after the
  // request checks). It goes to every window, so one left open from an older build reloads.
  let build: string | null = null;
  let windows = 0;
  const openWindows = new Set<(message: unknown) => void>();
  // Anything the last process left marked as running is closed off before a page can see it.
  recoverAfterRestart(app);
  const runner = new RoundRunner(app);
  // Ideas that were waiting for a full customer panel when the last process stopped (decision 106).
  runner.evidence.restorePending();
  const lab = new Lab(app, runner.evidence, options.mockOnly === true);
  // A tower that stopped and is back may judge again: the checks its absence cut off are run, once for
  // each time it comes back. A short rate limit is not a stop.
  const stoppedTowers = new Set<string>();
  app.store.subscribe((event) => {
    if (event.type !== "tower.status_changed" || !event.towerId) return;
    if (STOPPED_STATUSES.includes(event.payload.status)) stoppedTowers.add(event.towerId);
    else if (event.payload.status === "open" && stoppedTowers.delete(event.towerId) && !options.replay)
      setImmediate(() => void runner.evidence.runMissing().catch(() => undefined));
  });
  const autoplay = new Autoplay(app, runner);
  const { store, config, gate, game } = app;
  // The town's rings, districts and level, brought up to date before the first page loads.
  await game.settle();

  /**
   * While the disk takes nothing, nothing happens in the town and no event can say so: the windows are told
   * beside the events. What was running then has ended, and is written down as ended once there is room.
   */
  let copyTrouble: string | null = null;
  const troubleSaid = (): string | null => (store.trouble ? TROUBLE_SAID[store.trouble] : copyTrouble);
  const tellTrouble = (): void => {
    for (const tell of openWindows) tell({ type: "trouble", text: troubleSaid() });
  };
  let leftOpen = false;
  let asking: NodeJS.Timeout | null = null;
  const recover = (): boolean => {
    if (!leftOpen) return true;
    if (runner.busy || runner.evidence.busy || lab.busy !== null || autoplay.running) return false;
    if (!store.canSave()) return false;
    try {
      closeLeftOpen(app, "disk");
      autoplay.closeLeftOpen();
    } catch (err) {
      if (troubleKind(err) === null) throw err;
      return false;
    }
    leftOpen = false;
    if (asking) clearInterval(asking);
    asking = null;
    return true;
  };
  store.onTrouble((kind: TroubleKind | null) => {
    tellTrouble();
    if (kind === null) return;
    leftOpen = true;
    options.say?.(`nothing can be saved: ${TROUBLE_SAID[kind]}`);
    if (!asking) asking = setInterval(recover, ASK_DISK_EVERY_MS);
    asking.unref();
  });
  server.addHook("onClose", async () => {
    if (asking) clearInterval(asking);
  });
  server.addHook("preHandler", async (request) => {
    if (!leftOpen || request.method === "GET" || recover()) return;
    if (store.trouble !== null && !runner.busy && NEEDS_THE_DISK.has(request.routeOptions.url ?? ""))
      throw new CannotSave(store.trouble);
  });
  // A route that couldn't save says so in the one sentence, and what it was asked can't be sent as a fault of the page.
  server.setErrorHandler((err: Error & { statusCode?: number }, request, reply) => {
    const kind = troubleKind(err);
    if (kind !== null) return reply.code(507).send({ ok: false, reason: TROUBLE_SAID[kind] });
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500)
      return reply.code(status).send({
        ok: false,
        reason:
          status === 413
            ? "That is more than the app takes at once. Make it shorter, then try again."
            : "The app couldn't read that request. Reload the page, then try again.",
      });
    options.say?.(
      `fault in ${request.method} ${request.routeOptions.url ?? "?"}: ${err.stack ?? err.message}`,
    );
    // No reason: the page says which error it was and where to look.
    return reply.code(500).send({ ok: false });
  });

  /**
   * Only the dashboard may talk to this server. Binding to 127.0.0.1 keeps other
   * machines out, but not other web pages in the user's own browser: a page on any
   * site can open a WebSocket to localhost, and the world state includes private
   * briefs. So every request, the WebSocket upgrade included, must name a loopback
   * Host (which also stops DNS rebinding), and a request that carries an Origin must
   * come from the dashboard's own origin. Tools without an Origin (the CLI, curl)
   * are local programs already and pass on the Host check.
   */
  // The development page has a port of its own, 5173, which is every Vite project's: with the dashboard served from
  // here, a page of another project there could have opened the socket and read the town.
  const allowedPorts = new Set([
    String(app.env.port),
    ...(options.dashboardDir ? [] : [String(app.env.clientPort)]),
  ]);
  server.addHook("onRequest", (request, reply, done) => {
    const fetchSite = request.headers["sec-fetch-site"];
    if (
      !cameThroughProxy(request.headers) &&
      requestAllowed(
        request.headers.host,
        request.headers.origin,
        allowedPorts,
        typeof fetchSite === "string" ? fetchSite : undefined,
      )
    ) {
      done();
      return;
    }
    reply
      .code(403)
      .send({ ok: false, reason: "This server only answers the Idea Tryouts dashboard on this machine." });
  });
  // A replay takes no writes but what changes how it is seen (decision 177).
  if (options.replay)
    server.addHook("onRequest", (request, reply, done) => {
      if (request.method === "GET" || request.method === "HEAD" || request.is404) {
        done();
        return;
      }
      if (REPLAY_ALLOWS.has(request.routeOptions.url ?? "")) {
        done();
        return;
      }
      reply.code(409).send({ ok: false, reason: REPLAY_REFUSED });
    });
  // Ids are checked once, here, before any route looks one up in the world's state.
  server.addHook("preValidation", (request, reply, done) => {
    // An address no route has (the built dashboard's pages, or a 404) looks nothing up.
    if (request.is404 || idsAreSafe(request.params, request.body)) {
      done();
      return;
    }
    reply
      .code(400)
      .send({ ok: false, reason: "That id isn't one this town uses. Reload the page, then try again." });
  });

  /**
   * Whatever the owner says of an idea or a round may count for a season that is over (`reckonSeasons`): looked at once
   * after each such change, whichever route it came by, so that the ceremony shows what is so.
   */
  server.addHook("onSend", (request, reply, _payload, done) => {
    // Refused, it changed nothing.
    const taken = request.method === "POST" && reply.statusCode < 400;
    if (taken && /^\/api\/(ideas|rounds)\//.test(request.url)) unlessTrouble(() => game.reckonSeasons());
    done();
  });

  /** In practice mode only practice towers play: the practice tower, and any the user founded on it. */
  const practiceTowers = (): string[] => config.towers.filter((t) => t.policy === "mock").map((t) => t.id);
  const practiceOnly = (asked: string[] | undefined): string[] => {
    const allowed = (asked ?? ["mock"]).filter((t) => practiceTowers().includes(t));
    return allowed.length > 0 ? allowed : ["mock"];
  };
  const roundOptions = (body: z.infer<typeof RoundBody>, raw: unknown): RoundOptions => {
    // A typed brief wins; otherwise the round takes the first brief in the queue.
    const typed = body.brief !== undefined && body.brief.length > 0;
    const queued = typed
      ? undefined
      : (store.state.briefQueue.find((q) => q.queueItemId === body.queueItemId) ?? store.state.briefQueue[0]);
    const seed = store.state.settings["round.seed"];
    return {
      ...body,
      firstSlowly: true,
      brief: typed ? body.brief : queued?.brief,
      // The box ticked over an empty question is about the brief the round takes: it went out as public.
      private: queued ? queued.private || body.private === true : body.private,
      allPrivate: !typed && body.private === true,
      queueItemId: queued?.queueItemId ?? null,
      towers: options.mockOnly ? practiceOnly(body.towers) : body.towers,
      settings: onlySent(body.settings, (raw as { settings?: unknown } | null)?.settings),
      // A seed set in Settings replaces the world's for round generation. The round appends its
      // own id, so every round of a several-round run still gets its own seed.
      baseSeed: typeof seed === "string" && seed.length > 0 ? seed : undefined,
    };
  };
  const done = (
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: Done,
  ): unknown => (result.ok ? { ok: true } : reply.code(409).send(result));

  server.get("/api/health", async () => ({
    ok: true,
    seq: store.lastSeq,
    mockOnly: options.mockOnly === true,
    realProvidersOff: app.env.realProvidersOff,
    // How `npm start` knows the port is this app's, whether it serves the dashboard, and
    // whether a window is already open.
    app: "agent-city",
    // Whose answer it is, for a second copy that finds this town open (running.ts).
    pid: process.pid,
    build,
    windows,
  }));

  /** The computer's memory, which a page can't read: the town lets go of its buffers when little is free. */
  const memory = (): { freeMb: number; totalMb: number } => ({
    freeMb: Math.round(os.freemem() / 1_048_576),
    totalMb: Math.round(os.totalmem() / 1_048_576),
  });
  server.get("/api/memory", async () => memory());

  // ── New versions (decision 584) ─────────────────────────────────────
  server.get("/api/update", async () => ({ ok: true, update: options.updates?.view() ?? null }));
  server.post("/api/update/look", async () => {
    await options.updates?.look();
    return { ok: true, update: options.updates?.view() ?? null };
  });
  server.post("/api/update/start", async (_request, reply) => {
    const { updates } = options;
    if (!updates)
      return reply
        .code(409)
        .send({ ok: false, reason: "Practice doesn't update itself. Start your own town." });
    const begun = updates.start();
    return begun.ok ? { ok: true, update: updates.view() } : reply.code(409).send(begun);
  });
  server.post("/api/update/stop", async (_request, reply) => {
    const { updates } = options;
    const stopped = (await updates?.stop()) ?? { ok: true };
    return stopped.ok ? { ok: true, update: updates?.view() ?? null } : reply.code(409).send(stopped);
  });
  server.post("/api/update/back", async (request, reply) => {
    const { updates } = options;
    const body = z.object({ withCopy: z.boolean().default(false) }).safeParse(request.body ?? {});
    if (!updates || !body.success)
      return reply
        .code(409)
        .send({ ok: false, reason: "There is no version to go back to. Check again later." });
    // The version gone back from isn't pressed on the owner again by itself. Kept first: the town closes right after.
    store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "update.notNow", value: updates.view().version },
    });
    const gone = await updates.back(body.data.withCopy);
    return gone.ok ? { ok: true } : reply.code(409).send(gone);
  });

  server.get("/api/state", async () => ({ seq: store.lastSeq, state: store.state }));

  /**
   * What held a page up, as the page saw it (client/src/stalls.ts): one line in the server's own
   * log. Never an event, since it says nothing about the world, and never more than a few hundred
   * lines from one run of the server.
   */
  const PageNote = z.object({ text: z.string().min(1).max(400) });
  let pageNotes = 0;
  server.post("/api/page/note", async (request, reply) => {
    const body = PageNote.safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Send the note as text, 400 characters at most." });
    pageNotes += 1;
    if (pageNotes <= PAGE_NOTES_MOST)
      options.say?.(
        `page: ${body.data.text.replace(/\s+/g, " ").trim()}; ${memory().freeMb.toLocaleString("en-GB")} MB free`,
      );
    return { ok: true };
  });

  const claudeCli = (): ClaudeCliProvider | null => {
    const provider = app.providers.get("claude-cli");
    return provider instanceof ClaudeCliProvider ? provider : null;
  };
  /** What the dashboard needs from config: towers, models, labels, defaults. */
  server.get("/api/config", async () => ({
    mockOnly: options.mockOnly === true,
    realProvidersOff: app.env.realProvidersOff,
    towers: config.towers
      // A cloud tower with no key yet isn't built: it is listed under `cloud` instead.
      .filter((t) => t.enabled && store.state.towers[t.id] && (!options.mockOnly || t.policy === "mock"))
      .map((t) => ({
        id: t.id,
        name: t.name,
        providerId: t.providerId,
        policy: t.policy,
        dataUse: t.dataUse,
        effectiveDataUse: effectiveDataUse(store.state, t),
        model: t.model,
        // The models an agent of this tower could run on, for "models per rank" in Settings.
        models: game.foundableModels().find((o) => o.providerId === t.providerId)?.models ?? [t.model],
        modelByTitle: {
          ...t.modelByTitle,
          ...((store.state.settings[`tower.${t.id}.modelByTitle`] as Record<string, string> | undefined) ??
            {}),
        },
        docs:
          (config.providers as Record<string, { docs?: string }>)[t.providerId]?.docs ??
          config.cloud[t.providerId]?.docs ??
          "",
        limits: limitsFor(config, t, store.state.settings[`tower.${t.id}.limits`]),
      })),
    judges: config.judges.map((j) => ({
      id: j.id,
      name: j.name,
      family: j.family,
      model: j.model,
      towerId: j.towerId,
    })),
    // Whether Claude Code itself is signed in with something that pays by the request: then no key of one's own is needed.
    claudeSignInPays: claudeCli()?.signIn === "paid",
    // The towers still to come, each with a building site in the town until its key is saved.
    sites: pendingTowers(app),
    // Every cloud provider on file: the ones with a tower, and the ones kept for their label and docs link.
    cloud: options.mockOnly
      ? []
      : Object.values(config.cloud).map((c) => {
          const provider = app.providers.get(c.id);
          const tower = config.towers.find((t) => t.providerId === c.id);
          return {
            id: c.id,
            name: c.name,
            operator: c.operator,
            docs: c.docs,
            keyPage: c.keyPage ?? c.docs,
            dataUse: c.dataUse,
            dataUseNote: c.dataUseNote,
            access: c.access,
            role: c.role,
            keyVar: c.keyEnv[0] as string,
            configured:
              c.id === CLAUDE_KEY
                ? app.claudeKeyEnds() !== null
                : provider instanceof CloudProvider && provider.configured,
            keyEnds:
              c.id === CLAUDE_KEY
                ? app.claudeKeyEnds()
                : provider instanceof CloudProvider
                  ? provider.keyEnds
                  : null,
            towerId: tower?.id ?? null,
            towerName: tower?.name ?? null,
            model: tower?.model ?? null,
            freeNote: c.freeLimits?.note ?? null,
            notes: c.notes ?? null,
            unverified: c.unverified,
          };
        }),
    headToHeadJudges: config.headToHeadJudges.map((j) => ({
      id: j.id,
      name: j.name,
      family: j.family,
      model: j.model,
      league: j.league,
      measurement: j.measurement ?? null,
    })),
    roundSettings: config.roundSettings,
    style: config.style,
    embedders: config.embedders,
    grading: app.grading,
    paidStages: paidStages(config),
    evidenceJudges: config.evidenceJudges.map((j) => ({
      id: j.id,
      name: j.name,
      family: j.family,
      model: j.model,
      league: j.league,
      measurement: j.measurement ?? null,
    })),
    heldoutJudges: config.heldoutJudges.map((j) => ({
      id: j.id,
      name: j.name,
      family: j.family,
      model: j.model,
      league: j.league,
    })),
  }));

  /** Usage against limits per tower, the dev cap counter and the plan's real usage. */
  server.get("/api/usage", async () => {
    const now = app.clock.now();
    const current = store.state.currentRoundId;
    return {
      now,
      devCap: app.devCap.remaining(),
      planUsage: store.state.planUsage,
      towers: config.towers
        .filter((t) => t.enabled && store.state.towers[t.id] && (!options.mockOnly || t.policy === "mock"))
        .map((t) => ({
          towerId: t.id,
          policy: t.policy,
          limits: gate.limits(t.id),
          hour: gate.window(t.id, now - HOUR),
          day: gate.window(t.id, now - 24 * HOUR),
          dayByModel: gate.dayByModel(t.id, now),
          week: gate.window(t.id, now - 7 * 24 * HOUR),
          allTime: gate.window(t.id, 0),
          round: current ? gate.roundWindow(t.id, current) : { calls: 0, tokens: 0, costUsd: 0 },
        })),
    };
  });

  /** Who can play, who can't and why, and the usage estimate. Shown before a round starts. */
  server.post("/api/round/estimate", async (request, reply) => {
    const body = RoundBody.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ ok: false, reason: "That round request isn't valid." });
    if (runner.busy)
      return {
        ok: false,
        reason: "A round is running. The estimate is ready when it finishes.",
        skipped: [],
      };
    const plan = await planRound(app, roundOptions(body.data, request.body), { look: true });
    if ("error" in plan) return { ok: false, reason: plan.error, skipped: plan.skipped };
    return {
      ok: true,
      towers: plan.towers.map((t) => t.id),
      skipped: plan.skipped,
      roster: plan.roster.map((r) => ({ agentId: r.agentId, towerId: r.towerId, model: r.model })),
      jury: plan.jury.map((j) => ({
        judgeId: j.judgeId,
        name: j.name,
        towerId: j.towerId,
        family: j.family,
      })),
      // They grade as well, beside the round's own judges: New round names them (decision 565).
      outside: plan.heldoutJudges.map((j) => ({ judgeId: j.id, name: j.name, towerId: j.towerId })),
      estimate: plan.estimate,
      // The evidence checks that follow the round, from this town's recent jobs (decision 107).
      evidence: estimateEvidenceJob(app, plan.league, plan.expectedIdeas),
      league: plan.league,
      ungraded: plan.ungraded,
      // Said before Start: an idea of the owner's own is read by judges on this computer alone, and "Not graded: Ollama
      // wasn't running" came after a round of half an hour (2026-12-26).
      ownGraded: plan.league === "mock" || (plan.ollamaUp && plan.jury.some((j) => j.towerId === "ollama")),
      embedder: plan.embedder,
      // The round's story event is drawn by seed, so the estimate can say what is coming.
      story: plan.story ? { eventId: plan.story.eventId, name: plan.story.name } : null,
    };
  });

  server.post("/api/round/start", async (request, reply) => {
    const body = RoundBody.extend({
      /** The owner's own idea, written first (decision 338). Recorded only; no prompt reads it. */
      ownIdea: z.string().trim().max(600).optional(),
    }).safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ ok: false, reason: "That round request isn't valid." });
    const { ownIdea, ...round } = body.data;
    const started = await runner.start(roundOptions(round, request.body));
    if (!started.ok)
      return reply.code(409).send({ ok: false, reason: started.reason, skipped: started.skipped });
    if (ownIdea)
      store.append({
        type: "round.owner_idea",
        actorId: "user",
        roundId: started.roundId,
        payload: { text: ownIdea },
      });
    // The round runs on; the dashboard follows it through events.
    started.done.catch(() => undefined);
    return { ok: true, roundId: started.roundId, skipped: started.skipped };
  });

  /** Stop the round that is running. What it has written stays; it gets no office vote. */
  const stopRound = (): boolean => {
    if (runner.stopRound()) return true;
    // Between two rounds of a run the question is still answered: the run is what was meant.
    if (!store.state.autoplay.on) return false;
    autoplay.stop();
    return true;
  };
  server.post("/api/round/stop", async (_request, reply) => {
    if (stopRound()) return { ok: true };
    return reply.code(409).send({
      ok: false,
      reason:
        "The round had already ended, so there was nothing to stop. Reload the page to see its results.",
    });
  });

  server.post("/api/ideas/:id/vote", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ vote: z.enum(["up", "down", "none"]) }).safeParse(request.body);
    if (!body.success || !store.state.ideas[id])
      return reply.code(400).send({ ok: false, reason: "No such idea, or no such vote." });
    store.append({
      type: "user.voted",
      actorId: "user",
      roundId: store.state.ideas[id]?.roundId,
      payload: { ideaId: id, vote: body.data.vote, waits: true },
    });
    return { ok: true };
  });

  // Grade a round nobody could grade again (decision 591). It goes on by itself; the page follows it through events.
  server.post("/api/rounds/:id/grade-again", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (autoplay.running)
      return reply
        .code(409)
        .send({ ok: false, reason: "Several rounds are playing in a row. Stop them first, or wait." });
    const started = await runner.gradeAgain(id);
    if (!started.ok) return reply.code(409).send(started);
    started.done.catch(() => undefined);
    return { ok: true };
  });

  // Show a round's grades before every idea is marked: the marks made so far still count (decision 221).
  server.post("/api/rounds/:id/show-grades", async (request, reply) => {
    const { id } = request.params as { id: string };
    const round = store.state.rounds[id];
    if (!round) return reply.code(400).send({ ok: false, reason: "No such round." });
    if (!round.gradesHidden) return { ok: true };
    store.append({
      type: "round.grades_shown",
      actorId: "user",
      roundId: id,
      payload: marksMade(store.state, id),
    });
    // Grades nobody had seen count now: a title may come with them.
    game.titles();
    return { ok: true };
  });

  // On Decide, the idea the owner would test first, before the evidence shows, or a skip (decision 314).
  server.post("/api/shortlist/pick", async (request, reply) => {
    const body = z
      .object({
        ideaIds: z.array(z.string()).min(2).max(DECIDE_MAX),
        pickedId: z.string().optional(),
        skip: z.literal(true).optional(),
      })
      .safeParse(request.body);
    if (!body.success || (body.data.pickedId === undefined) === (body.data.skip === undefined))
      return reply
        .code(400)
        .send({ ok: false, reason: "Send the ideas shown and the one picked, or a skip." });
    // Whatever stands on Saved can stand side by side, also one that was tried and kept or dropped (37).
    const saved = new Set(savedIdeas(store.state).map((i) => i.id));
    const { ideaIds, pickedId } = body.data;
    if (new Set(ideaIds).size !== ideaIds.length || ideaIds.some((id) => !saved.has(id)))
      return reply.code(400).send({
        ok: false,
        reason: "What you saved has changed since the page loaded. Reload and pick again.",
      });
    if (pickedId !== undefined && !ideaIds.includes(pickedId))
      return reply.code(400).send({ ok: false, reason: "Pick one of the ideas shown, then try again." });
    // A skip never wipes a pick already made (a second tab, a stale page).
    const before = pickFor(store.state, ideaIds);
    if (body.data.skip && before !== null && !before.skipped) return { ok: true };
    store.append({
      type: "shortlist.picked",
      actorId: "user",
      payload: { ideaIds, pickedId: pickedId ?? null, skipped: body.data.skip === true },
    });
    return { ok: true };
  });

  // The owner's ranking of a round's top ideas, best first, or a skip (decision 265).
  server.post("/api/rounds/:id/rank", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .union([
        z.object({ order: z.array(z.string()).min(RANK_MIN).max(RANK_MAX) }),
        z.object({ skip: z.literal(true) }),
      ])
      .safeParse(request.body);
    const round = store.state.rounds[id];
    if (round?.status !== "finished")
      return reply
        .code(400)
        .send({ ok: false, reason: "That round hasn't finished, so its ideas can't be ranked yet." });
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Send the ideas in order, best first, or a skip." });
    // A skip never wipes a saved ranking (a second tab, a stale page).
    if ("skip" in body.data && round.ranking !== null && !round.ranking.skipped) return { ok: true };
    if ("order" in body.data && !validRanking(store.state, id, body.data.order))
      return reply.code(400).send({
        ok: false,
        reason: "The order must hold each of the round's ideas to rank once. Reload and try again.",
      });
    store.append({
      type: "round.ranked",
      actorId: "user",
      roundId: id,
      payload:
        "order" in body.data ? { order: body.data.order, skipped: false } : { order: [], skipped: true },
    });
    return { ok: true };
  });

  server.post("/api/ideas/:id/status", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        status: z.enum(IDEA_STATUSES),
        reason: z.string().trim().max(300).nullable().optional(),
        unsave: z.boolean().optional(),
      })
      .safeParse(request.body);
    const idea = store.state.ideas[id];
    if (!body.success || !idea)
      return reply.code(400).send({ ok: false, reason: "No such idea, or no such status." });
    const before = idea.status;
    store.append({
      type: "idea.status_changed",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        ideaId: id,
        status: body.data.status,
        reason: body.data.reason?.trim() || null,
        ...(body.data.unsave ? { unsave: true } : {}),
      },
    });
    game.onIdeaStatus(idea, body.data.status, before);
    if (body.data.status === "shortlist") void runner.evidence.runForShortlist(id).catch(() => undefined);
    // Build turns the idea into a building site. If the open rings are full it stays marked and says why.
    let note: string | null = null;
    if (body.data.status === "build") {
      const planned = await game.planBuilding(id);
      if (!planned.ok) note = planned.reason;
    }
    await game.settle();
    return { ok: true, note };
  });

  server.post("/api/ideas/:id/notes", async (request, reply) => {
    const { id } = request.params as { id: string };
    const idea = store.state.ideas[id];
    const body = z.object({ note: z.string().trim().min(1).max(600) }).safeParse(request.body);
    if (!idea?.decision || !body.success)
      return reply.code(400).send({
        ok: false,
        reason: "A note needs some text and an idea that has a decision record. Check both, then try again.",
      });
    store.append({
      type: "decision.note_added",
      actorId: "user",
      roundId: idea.roundId,
      payload: { ideaId: id, note: body.data.note },
    });
    return { ok: true };
  });

  // Trying an idea out, a press at a time (decision 577).
  const tryouts = new Tryouts(store, game, () => app.clock.now());
  server.post("/api/ideas/:id/try", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ answer: z.enum(["yes", "no"]) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ ok: false, reason: "Say yes or no." });
    const said = await tryouts.count(id, body.data.answer);
    return said.ok ? said : reply.code(said.code).send({ ok: false, reason: said.reason });
  });
  server.post("/api/ideas/:id/try/undo", async (request, reply) => {
    const said = tryouts.undo((request.params as { id: string }).id);
    return said.ok ? said : reply.code(said.code).send({ ok: false, reason: said.reason });
  });
  server.post("/api/ideas/:id/try/plan", async (request, reply) => {
    const people = z.number().int().min(1).max(PHONE_COUNTS_MOST);
    const body = z
      .object({
        what: z.string().trim().min(1).max(600),
        yes: people,
        of: people,
        below: people.nullable(),
        countsAs: z.string().trim().min(1).max(200),
      })
      .safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({
        ok: false,
        reason: "Write down what you'll do and how many have to say yes, then try again.",
      });
    const said = tryouts.plan((request.params as { id: string }).id, body.data);
    return said.ok ? said : reply.code(said.code).send({ ok: false, reason: said.reason });
  });

  /** Set a test's start date. This is the moment its pass bar locks. */
  server.post("/api/ideas/:id/tests/start", async (request, reply) => {
    const { id } = request.params as { id: string };
    const idea = store.state.ideas[id];
    const body = TestStartBody.safeParse(request.body);
    if (!idea || !body.success)
      return reply.code(400).send({
        ok: false,
        reason:
          idea && !body.success && typedBarWrong(body.error)
            ? BAR_REASON
            : "A test needs an idea, a test from the library and a start date. Check all three, then try again.",
      });
    const test = body.data.testId ? testById(body.data.testId) : undefined;
    if (!test) return reply.code(400).send({ ok: false, reason: "Pick a test first, then try again." });
    if (test.id === OWN_TEST && !body.data.own)
      return reply.code(400).send({
        ok: false,
        reason:
          "The idea's own test needs what counts as a yes, how many yeses it takes, and out of how many people. Fill in all three, then try again.",
      });
    if (test.typedBar?.required && body.data.typedBar === undefined)
      return reply.code(400).send({
        ok: false,
        reason: `${test.name} needs a number before its bar can lock: ${test.typedBar.label}. Look up the current figure, type it in, then try again.`,
      });
    // The start date locks the bar and can't be moved, so a slip of the year is caught here.
    if (body.data.startDate > localDay(app.clock.now(), 366))
      return reply.code(400).send({
        ok: false,
        reason: "That start date is more than a year away. Check the year, then try again.",
      });
    // The bar is set before anything is known, so a test starts today at the earliest.
    if (body.data.startDate < localDay(app.clock.now()))
      return reply.code(400).send({
        ok: false,
        reason: "That start date has already passed. Pick today or a later day, then try again.",
      });
    // A guess is worth something only while nothing is known, and it is made once.
    const { record } = body.data;
    if (record && (idea.decision || idea.testLogIds.some((t) => store.state.tests[t]?.result)))
      return reply.code(409).send({
        ok: false,
        reason:
          "This idea already has your guess or a result, so a new guess can't be recorded. Empty the guess, then start the test.",
      });
    // It locks when saved, so a quit date already gone would stand for good.
    if (record?.killBy && record.killBy < localDay(app.clock.now()))
      return reply.code(400).send({
        ok: false,
        reason: "The quit date has already passed. Pick today or a later day, then try again.",
      });
    if (record)
      store.append({
        type: "decision.recorded",
        actorId: "user",
        roundId: idea.roundId,
        payload: {
          ideaId: id,
          why: record.why,
          chanceToPass: record.chanceToPass,
          riskiestAssumption: record.riskiestAssumption?.trim() || null,
          killBy: record.killBy ?? null,
          preMortem: record.preMortem?.trim() || null,
        },
      });
    const testLogId = `test-${id}-${test.id}-${idea.testLogIds.length + 1}`;
    store.append({
      type: "test.started",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        testLogId,
        ideaId: id,
        testId: test.id,
        startDate: body.data.startDate,
        whatWillBeDone: body.data.whatWillBeDone ?? "",
        source: body.data.source ?? "",
        criteria:
          body.data.own && test.id === OWN_TEST
            ? [ownCriterion(body.data.own)]
            : criteriaFor(test, body.data.typedBar),
        combine: test.combine,
      },
    });
    return { ok: true, testLogId };
  });

  /**
   * A test planned for a later day starts today: a result waits for the start (decision 523), so someone
   * who began early was stuck with a date they couldn't change. Everything else stays, the locked bar first.
   */
  server.post("/api/ideas/:id/tests/start-today", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ testLogId: z.string() }).safeParse(request.body);
    const log = body.success ? store.state.tests[body.data.testLogId] : undefined;
    if (!log || log.ideaId !== id)
      return reply.code(404).send({ ok: false, reason: "There is no test log with that id for this idea." });
    const today = localDay(app.clock.now());
    if (log.result !== null || log.startDate === null || log.startDate <= today)
      return reply.code(409).send({
        ok: false,
        reason: "This test has already started. Log its result when you have the numbers.",
      });
    store.append({
      type: "test.started",
      actorId: "user",
      roundId: store.state.ideas[id]?.roundId,
      payload: {
        testLogId: log.testLogId,
        ideaId: id,
        testId: LoggedTestId.parse(log.testId),
        startDate: today,
        whatWillBeDone: log.whatWasDone,
        source: log.source,
        criteria: log.criteria,
        combine: log.combine,
      },
    });
    return { ok: true };
  });

  /**
   * Log a test's numbers. The result is worked out from them, never typed in, and the pass bar
   * can't be changed here: it locked when the start date was set, or it locks now.
   */
  server.post("/api/ideas/:id/tests/result", async (request, reply) => {
    const { id } = request.params as { id: string };
    const idea = store.state.ideas[id];
    const body = TestResultBody.safeParse(request.body);
    if (!idea || !body.success)
      return reply.code(400).send({
        ok: false,
        reason:
          idea && !body.success && typedBarWrong(body.error)
            ? BAR_REASON
            : "A result needs an idea and, for each condition of the test, a count and a sample size. Check the numbers, then try again.",
      });
    const existing = body.data.testLogId ? store.state.tests[body.data.testLogId] : undefined;
    if (body.data.testLogId && (!existing || existing.ideaId !== id))
      return reply.code(404).send({ ok: false, reason: "There is no test log with that id for this idea." });
    // A result is final. Only "not enough data" can be added to.
    if (endsTest(existing?.result))
      return reply.code(409).send({
        ok: false,
        reason:
          "This test already has its result, and a result can't be changed. Start the test again to run it a second time.",
      });
    const test = testById(existing?.testId ?? body.data.testId ?? "");
    if (!test)
      return reply
        .code(400)
        .send({ ok: false, reason: "Name a test from the library (T1 to T9), then try again." });
    if (!existing && test.typedBar?.required && body.data.typedBar === undefined)
      return reply.code(400).send({
        ok: false,
        reason: `${test.name} needs a number before its bar can lock: ${test.typedBar.label}. Type it in, then try again.`,
      });
    // The locked bar, with only the counts and samples filled in.
    const locked = existing?.criteria ?? criteriaFor(test, body.data.typedBar);
    if (body.data.counts.length !== locked.length)
      return reply.code(400).send({
        ok: false,
        reason: `${test.name} has ${locked.length} conditions, and each needs a count and a sample size. Enter all of them, then try again.`,
      });
    const problem = countProblem(test, body.data.counts);
    if (problem)
      return reply.code(400).send({
        ok: false,
        reason:
          problem === "over"
            ? "A count can't be higher than the number it is out of. Check the numbers, then try again."
            : "Counts of people are whole numbers. Check them, then try again.",
      });
    const started = existing?.startDate ?? body.data.dateStart ?? null;
    if (started && started > localDay(app.clock.now()))
      return reply.code(409).send({
        ok: false,
        reason: `This test starts on ${dayName(started)}. Log its result from that day on.`,
      });
    // What an earlier "not enough data" saved stays unless this one says otherwise.
    const ended = body.data.dateEnd === undefined ? (existing?.dateEnd ?? null) : body.data.dateEnd;
    if (ended && ((started && ended < started) || ended > localDay(app.clock.now())))
      return reply.code(400).send({
        ok: false,
        reason:
          "The end date has to be on or after the start, and not after today. Check it, then try again.",
      });
    const criteria = locked.map((c, i) => ({
      ...c,
      count: (body.data.counts[i] as { count: number }).count,
      sample: (body.data.counts[i] as { sample: number }).sample,
    }));
    const testLogId = existing?.testLogId ?? `test-${id}-${test.id}-${idea.testLogIds.length + 1}`;
    const result = testResult(criteria, existing?.combine ?? test.combine);
    store.append({
      type: "test.result_logged",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        testLogId,
        ideaId: id,
        testId: test.id,
        whatWasDone: body.data.whatWasDone ?? existing?.whatWasDone ?? "",
        source: body.data.source ?? existing?.source ?? "",
        dateStart: existing?.startDate ?? body.data.dateStart ?? null,
        dateEnd: ended,
        criteria,
        combine: existing?.combine ?? test.combine,
        knownToFounder: body.data.knownToFounder ?? existing?.knownToFounder ?? 0,
        money: body.data.money === undefined ? (existing?.money ?? null) : body.data.money,
        notes: body.data.notes ?? existing?.notes ?? "",
        result,
      },
    });
    // A real result moves the counters of the lessons the idea cited, and can move the town's level.
    if (result === "pass" || result === "fail")
      game.countLessons(id, result === "pass" ? "test_passed" : "test_failed");
    await game.settle();
    return { ok: true, testLogId, result };
  });

  /** The two questions asked after a result, apart from whether it passed. */
  server.post("/api/ideas/:id/tests/review", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        testLogId: z.string(),
        lesson: z.string().trim().max(600),
        callWasSound: z.enum(["yes", "no", "not_sure"]),
      })
      .safeParse(request.body);
    const log = body.success ? store.state.tests[body.data.testLogId] : undefined;
    if (!body.success || !log || log.ideaId !== id || log.result === null)
      return reply.code(400).send({
        ok: false,
        reason:
          "The review needs a test with a result, and an answer to whether the call was sound. Check both, then try again.",
      });
    store.append({
      type: "test.reviewed",
      actorId: "user",
      roundId: store.state.ideas[id]?.roundId,
      payload: { ...body.data, ideaId: id },
    });
    return { ok: true };
  });

  /** What the user did with a tested idea: kept going, or dropped it. Both score the same. */
  server.post("/api/ideas/:id/outcome", async (request, reply) => {
    const { id } = request.params as { id: string };
    const idea = store.state.ideas[id];
    const body = z
      .object({ decision: z.enum(["kept", "dropped"]), note: z.string().trim().max(600).default("") })
      .safeParse(request.body);
    if (!idea || !body.success)
      return reply.code(400).send({
        ok: false,
        reason: "An outcome needs an idea and a choice: kept or dropped. Check both, then try again.",
      });
    if (!idea.testLogIds.some((logId) => store.state.tests[logId]?.result))
      return reply.code(409).send({
        ok: false,
        reason: "An outcome follows a real test. Log a test result for this idea first, then try again.",
      });
    store.append({
      type: "outcome.logged",
      actorId: "user",
      roundId: idea.roundId,
      payload: {
        ideaId: id,
        decision: body.data.decision,
        // The same answer again (it counts from a later day) keeps its line on why.
        note: body.data.note || (idea.outcome?.decision === body.data.decision ? idea.outcome.note : ""),
      },
    });
    await game.settle();
    return { ok: true, counted: store.state.ideas[id]?.outcome?.counted === true };
  });

  server.post("/api/ideas/:id/reminders", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        kind: z.enum(["test_overdue", "kill_by", "outcome_due"]),
        answer: z.enum(["not_now", "stop"]),
      })
      .safeParse(request.body);
    if (!store.state.ideas[id] || !body.success)
      return reply.code(400).send({ ok: false, reason: "Name an idea and a reminder, then try again." });
    store.append({ type: "reminder.answered", actorId: "user", payload: { ideaId: id, ...body.data } });
    return { ok: true };
  });

  /** The founder profile. Private by default; saving it re-runs founder fit on the user's ideas. */
  server.post("/api/profile", async (request, reply) => {
    const body = ProfileBody.safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({
        ok: false,
        reason: "Each part of the profile takes up to 600 characters. Check them, then try again.",
      });
    const kept = store.state.founderProfile;
    const profile = { ...NO_ANSWERS, ...kept?.profile };
    for (const part of Object.keys(NO_ANSWERS) as Array<keyof typeof NO_ANSWERS>)
      profile[part] = body.data.profile?.[part] ?? profile[part];
    store.append({
      type: "founder.profile_changed",
      actorId: "user",
      payload: { profile, private: body.data.private ?? kept?.private ?? true },
    });
    await game.settle();
    if (!options.fitAfterMs) return { ok: true, refreshed: checkFit() };
    if (fitTimer) clearTimeout(fitTimer);
    fitTimer = setTimeout(checkFit, options.fitAfterMs);
    return { ok: true, refreshed: 0 };
  });
  let fitTimer: ReturnType<typeof setTimeout> | null = null;
  server.addHook("onClose", async () => {
    if (fitTimer) clearTimeout(fitTimer);
  });
  /** Founder fit, again, for every idea the user has taken up and the latest round's ideas. How many. */
  const checkFit = (): number => {
    const state = store.state;
    const latest = state.rounds[state.roundOrder[state.roundOrder.length - 1] ?? ""]?.ideaIds ?? [];
    const mine = state.ideaOrder.filter((ideaId) => {
      const idea = state.ideas[ideaId];
      return (
        idea !== undefined &&
        (idea.decision !== null || idea.status === "build" || idea.status === "shortlist")
      );
    });
    const ids = [...new Set([...mine, ...latest])].filter((ideaId) => state.ideas[ideaId]?.neutral);
    if (ids.length > 0) void runner.evidence.run(ids, ["A"]).catch(() => undefined);
    return ids.length;
  };

  // ── Staff and towers ────────────────────────────────────────────────

  /**
   * In practice mode the pages show practice towers and the ones the owner founded. Someone sent to
   * another vanished from Staff and Track record (2026-12-23).
   */
  const notShown = (towerId: string): string | null => {
    const tower = store.state.towers[towerId];
    if (!options.mockOnly || !tower || tower.custom || tower.policy === "mock") return null;
    return `${tower.name} isn't used in practice mode. Pick a tower on this page, then try again.`;
  };

  server.post("/api/staff/hire", async (request, reply) => {
    const body = z.object({ towerId: z.string(), candidateId: z.string() }).safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Name a tower and a candidate, then try again." });
    const hidden = notShown(body.data.towerId);
    if (hidden) return reply.code(409).send({ ok: false, reason: hidden });
    return done(reply, game.hire(body.data.towerId, body.data.candidateId));
  });

  /** An agent's lesson history, read from the log when the drawer's Notebook tab opens (decision 108). */
  server.get("/api/staff/:id/lessons", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!Object.hasOwn(store.state.agents, id))
      return reply.code(404).send({ ok: false, reason: "There is nobody on staff with that id." });
    return { lessons: game.restorable(id) };
  });

  server.post("/api/staff/:id/:action", async (request, reply) => {
    const { id, action } = request.params as { id: string; action: string };
    const raw = (request.body ?? {}) as Record<string, unknown>;
    if (action === "fire") {
      const body = z.object({ reason: z.string().trim().max(300).default("") }).safeParse(raw);
      if (!body.success)
        return reply
          .code(400)
          .send({ ok: false, reason: "The reason takes up to 300 characters. Check it, then try again." });
      return done(reply, game.fire(id, body.data.reason));
    }
    if (action === "unhire") return done(reply, game.unhire(id));
    if (action === "demote") return done(reply, game.demote(id));
    if (action === "move") {
      const body = z.object({ towerId: z.string() }).safeParse(raw);
      if (!body.success)
        return reply.code(400).send({ ok: false, reason: "Name the tower to move them to, then try again." });
      const hidden = notShown(body.data.towerId);
      if (hidden) return reply.code(409).send({ ok: false, reason: hidden });
      return done(reply, game.move(id, body.data.towerId));
    }
    if (action === "restore-lesson") {
      const body = z.object({ lessonId: z.string().max(40), fromSeq: z.number().int() }).safeParse(raw);
      if (!body.success)
        return reply
          .code(400)
          .send({ ok: false, reason: "Name the lesson and the text to put back, then try again." });
      return done(reply, game.restoreLesson(id, body.data.lessonId, body.data.fromSeq));
    }
    if (action === "edit") {
      const body = z
        .object({
          name: z.string().trim().min(1).max(60).optional(),
          angle: z.string().trim().min(1).max(120).optional(),
          bio: z.string().trim().min(1).max(300).optional(),
          voice: z.string().trim().min(1).max(200).optional(),
          role: z.enum(["head", "staff"]).optional(),
        })
        .safeParse(raw);
      if (!body.success)
        return reply.code(400).send({
          ok: false,
          reason:
            "A name takes up to 60 characters, an angle 120, a bio 300 and a voice 200. Check them, then try again.",
        });
      return done(reply, game.edit(id, body.data));
    }
    return reply.code(404).send({ ok: false, reason: "There is no staff action by that name." });
  });

  /** Close a tower the owner founded. */
  server.post("/api/towers/:id/close", async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = game.closeTower(id);
    await game.settle();
    return done(reply, result);
  });

  server.post("/api/town/look", async (request, reply) => {
    const body = z
      .object({ look: z.enum(["palette", "roof", "centrepiece"]), value: z.string().max(40) })
      .safeParse(request.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "Name a look and one of its options, then try again." });
    return done(reply, game.setLook(body.data.look, body.data.value));
  });

  server.post("/api/buildings/:id/rename", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(request.body);
    if (!store.state.buildings[id] || !body.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "A building's name takes 1 to 60 characters. Check it, then try again." });
    store.append({
      type: "building.renamed",
      actorId: "user",
      payload: { buildingId: id, name: body.data.name },
    });
    return { ok: true };
  });

  // ── Briefs and autoplay ─────────────────────────────────────────────

  server.post("/api/briefs", async (request, reply) => {
    const body = z
      .object({ brief: z.string().trim().min(1).max(400), private: z.boolean().default(false) })
      .safeParse(request.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "A question needs 1 to 400 characters. Check it, then try again." });
    if (store.state.briefQueue.length >= BRIEFS_MOST)
      return reply.code(409).send({
        ok: false,
        reason: "30 questions are kept already. Use one or take one out, then try again.",
      });
    const queueItemId = `brief-q${store.lastSeq + 1}`;
    store.append({ type: "brief.queued", actorId: "user", payload: { queueItemId, ...body.data } });
    return { ok: true, queueItemId };
  });

  server.post("/api/briefs/:id/remove", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!store.state.briefQueue.some((q) => q.queueItemId === id))
      return reply.code(404).send({ ok: false, reason: "That question has already gone. Reload to check." });
    store.append({ type: "brief.removed", actorId: "user", payload: { queueItemId: id } });
    return { ok: true };
  });

  /** Take out a note that came from the phone: used, or not wanted. */
  server.post("/api/notes/:id/remove", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!store.state.phoneNotes?.some((n) => n.noteId === id))
      return reply.code(404).send({ ok: false, reason: "That note has already gone. Reload to check." });
    store.append({ type: "note.removed", actorId: "user", payload: { noteId: id } });
    return { ok: true };
  });

  // ── The phone (research 101) ────────────────────────────────────────
  // Its settings are this machine's and not the town's, so they are no events (phone/access.ts).

  const say = options.say ?? ((): void => undefined);
  const access = new PhoneAccess(path.join(app.env.dataDir, "phones.json"), () => app.clock.now());
  const page = options.dashboardDir ? phoneFiles(options.dashboardDir) : null;
  const buildPhone = (): FastifyInstance =>
    buildPhoneServer({
      app,
      access,
      files: page?.files ?? null,
      build: page?.build ?? null,
      stopRound,
      answer: (testLogId, count) => tryouts.answer(testLogId, count),
      say,
    });
  const door = new PhoneDoor(access, app.env.phonePort ?? app.env.port + 1, buildPhone, say);
  // Beside a dashboard server that listens, never beside one that only answers a test.
  const syncDoor = async (): Promise<void> => {
    if (server.server.listening && !options.replay) await door.sync();
  };
  server.addHook("onListen", () => syncDoor());
  server.addHook("onClose", () => door.close());
  const phoneSettings = () => ({
    ok: true,
    ...access.view(),
    port: door.port,
    listening: door.listening,
    problem: door.problem,
    full: access.full,
  });
  server.get("/api/phone", async () => phoneSettings());
  server.put("/api/phone", async (request, reply) => {
    const body = z
      .strictObject({
        on: z.boolean().optional(),
        keepRunning: z.boolean().optional(),
        address: z.string().max(300).optional(),
      })
      .safeParse(request.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "That isn't a phone setting. Reload, then try again." });
    const { address: typed, ...rest } = body.data;
    const address = typed === undefined ? undefined : typed.trim() === "" ? null : addressFrom(typed);
    if (typed !== undefined && typed.trim() !== "" && address === null)
      return reply.code(400).send({
        ok: false,
        reason:
          "The address ends in .ts.net, like studio.tail1234.ts.net. Copy the one tailscale serve prints, then try again.",
      });
    try {
      access.set({ ...rest, ...(address === undefined ? {} : { address }) });
    } catch {
      return reply.code(500).send({
        ok: false,
        reason: "It couldn't be written to data/phones.json. Check the disk, then try again.",
      });
    }
    say(`phone: settings changed (${Object.keys(body.data).join(", ")})`);
    await syncDoor();
    return phoneSettings();
  });
  server.post("/api/phone/code", async (_request, reply) => {
    if (!access.on || access.address === null)
      return reply.code(409).send({
        ok: false,
        reason: "Turn phone access on and save your computer's address first, then try again.",
      });
    if (access.full)
      return reply
        .code(409)
        .send({ ok: false, reason: "Five phones are paired already. Remove one, then try again." });
    return { ok: true, ...access.newCode() };
  });
  server.post("/api/phone/:id/remove", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!access.remove(id))
      return reply.code(404).send({ ok: false, reason: "That phone has already gone. Reload to check." });
    say("phone: removed one");
    return phoneSettings();
  });

  /** Run N rounds, or keep going until something stops it. Each round still passes the usage gate. */
  server.post("/api/autoplay/start", async (request, reply) => {
    const body = RoundBody.extend({
      rounds: z.number().int().min(1).max(50).nullable().default(null),
      /** A night run's stop time, in ms since 1970 (decision 311). */
      until: z.number().int().positive().optional(),
      /** The owner's own idea, recorded with the run's first round (decision 339). */
      ownIdea: z.string().trim().max(600).optional(),
    }).safeParse(request.body ?? {});
    if (!body.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "Autoplay takes 1 to 50 rounds. Check the number, then try again." });
    const { rounds, until, ownIdea, ...round } = body.data;
    // The most rounds in one run, from Settings, holds a typed number too, not only "until something stops it".
    const most = store.state.settings["autoplay.maxRounds"] ?? AUTOPLAY_DEFAULT_MAX;
    if (typeof most === "number" && until === undefined && rounds !== null && rounds > most)
      return reply.code(400).send({
        ok: false,
        reason: `Settings allows ${most} rounds in one run. Type fewer, or change Most rounds in one run, then try again.`,
      });
    const started = autoplay.start(
      rounds,
      roundOptions(round, request.body),
      until === undefined ? undefined : { until },
      ownIdea,
    );
    return started.ok ? { ok: true } : reply.code(409).send(started);
  });

  server.post("/api/autoplay/stop", async () => {
    autoplay.stop();
    return { ok: true };
  });

  // ── Reports ─────────────────────────────────────────────────────────

  server.post("/api/reports/:id/read", async (request) => {
    const { id } = request.params as { id: string };
    const report = store.state.reports.find((r) => r.reportId === id);
    if (report && !report.read)
      store.append({ type: "report.read", actorId: "user", payload: { reportId: id } });
    return { ok: true };
  });

  server.post("/api/ceremony/:season/watched", async (request, reply) => {
    const season = Number((request.params as { season: string }).season);
    const body = z.object({ skipped: z.boolean().default(false) }).safeParse(request.body ?? {});
    if (
      !Number.isInteger(season) ||
      !body.success ||
      !store.state.game.seasons.some((s) => s.season === season)
    )
      return reply.code(404).send({ ok: false, reason: "That season hasn't ended yet. Reload to check." });
    if (!store.state.ceremonies[season])
      store.append({
        type: "ceremony.watched",
        actorId: "user",
        payload: { season, skipped: body.data.skipped },
      });
    return { ok: true };
  });

  /** The Grader lab: whether it is busy, whether a benchmark exists, and what a run would cost. */
  server.get("/api/lab", async () => {
    const benchmark = lab.loadBenchmark();
    return {
      busy: lab.busy,
      progress: lab.progress,
      inUse: judgesInUse(app),
      benchmark: benchmark ? { benchmarkId: benchmark.benchmarkId, items: benchmark.items.length } : null,
      estimate: await lab.estimate(),
      versions: evidenceVersions(),
    };
  });

  /** Start a lab job. It runs on local models only and reports through events. */
  server.post("/api/lab/:job", async (request, reply) => {
    const { job } = request.params as { job: string };
    if (lab.busy)
      return reply.code(409).send({
        ok: false,
        reason: `The judges are being tested already (${lab.busy}). Wait for it to finish, then try again.`,
      });
    const body = z
      .object({ sample: z.number().int().min(8).max(400).optional(), panel: z.boolean().optional() })
      .safeParse(request.body ?? {});
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Check the sample size (8 to 400), then try again." });
    const failed = (err: unknown): void => {
      // A run the owner stopped says so in its own record (decision 321); it is not an error.
      if (err instanceof Error && err.message === LAB_STOPPED_REASON) return;
      labError = err instanceof Error ? err.message : String(err);
    };
    // The page's one button: the launches are fetched first where a town has none, and the judges are tested on them.
    if (job === "test") {
      if ((await lab.estimate()).practice)
        return reply
          .code(409)
          .send({ ok: false, reason: "The judges run on Ollama. Start it, then try again." });
      labError = null;
      const launches = lab.loadBenchmark() ? Promise.resolve() : lab.build().then(() => undefined);
      void launches.then(() => lab.run()).catch(failed);
      return { ok: true };
    }
    labError = null;
    if (job === "selftest") void lab.selfTest().catch(failed);
    else if (job === "build") void lab.build({ sample: body.data.sample }).catch(failed);
    else if (job === "run") {
      if (!lab.loadBenchmark())
        return reply
          .code(409)
          .send({ ok: false, reason: "There are no launches here to test the judges on yet." });
      void lab.run({ panel: body.data.panel }).catch(failed);
    } else return reply.code(404).send({ ok: false, reason: "The lab has no job by that name." });
    return { ok: true };
  });

  server.get("/api/lab/error", async () => ({ error: labError }));

  /** Stop the evidence checks and any head-to-head, running or queued (decision 331). */
  server.post("/api/evidence/stop", async (_request, reply) =>
    runner.evidence.stopAll()
      ? { ok: true }
      : reply
          .code(409)
          .send({ ok: false, reason: "No evidence checks are going, so there is nothing to stop." }),
  );

  /** Stop a lab run: calls in flight are cut, answers so far stay cached (decision 321). */
  server.post("/api/lab/stop", async (_request, reply) =>
    lab.stop()
      ? { ok: true }
      : reply
          .code(409)
          .send({ ok: false, reason: "The judges aren't being tested, so there is nothing to stop." }),
  );

  /** Run the evidence card's cheap stages again for some ideas, or for a round. */
  server.post("/api/evidence/run", async (request, reply) => {
    const body = z
      .object({
        ideaIds: z.array(z.string()).max(60).optional(),
        roundId: z.string().optional(),
        /** Only the full customer panel, for these ideas whether or not they are in the top 30% (decision 106). */
        fullPanel: z.boolean().optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Name some ideas or a round, then try again." });
    const ids = body.data.ideaIds ?? store.state.rounds[body.data.roundId ?? ""]?.ideaIds ?? [];
    if (ids.length === 0)
      return reply.code(400).send({ ok: false, reason: "Name some ideas or a round, then try again." });
    if (body.data.fullPanel) {
      // It came back with no word when nobody could play the customers (2026-12-23).
      const whyNot = await runner.evidence.whyNoFullPanel(ids);
      if (whyNot) return reply.code(409).send({ ok: false, reason: whyNot });
      void runner.evidence.runFullPanel(ids).catch(() => undefined);
    } else void runner.evidence.runCards(ids).catch(() => undefined);
    return { ok: true, ideas: ids.length };
  });

  /**
   * What one call was asked and what came back (decision 280), through `transcriptView`: a
   * held-out judge's wording never shows, and a grade of a round whose grades hide waits.
   */
  server.get("/api/calls/:callId/transcript", async (request, reply) => {
    const { callId } = request.params as { callId: string };
    if (callId.length > 300) return reply.code(400).send({ ok: false, reason: "That call id is too long." });
    const rows = app.transcripts.read(callId).map((row) => transcriptView(store.state, row));
    return { ok: true, callId, attempts: rows, kept: rows.length > 0 };
  });

  /**
   * The newest calls, from the calls table, filtered by what they were doing and by agent: the
   * world's live list keeps only 200, and one evidence run makes more than that (decision 280).
   */
  const CallsQuery = z.object({
    purpose: CallPurpose.optional(),
    agent: z.string().max(120).optional(),
    round: z.string().max(120).optional(),
    tower: z.string().max(120).optional(),
    failed: z.literal("1").optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  });
  server.get("/api/calls", async (request, reply) => {
    const q = CallsQuery.safeParse(request.query ?? {});
    if (!q.success)
      return reply
        .code(400)
        .send({ ok: false, reason: "Pick a kind of call and an agent from the lists, then try again." });
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.data.purpose) {
      where.push("purpose = ?");
      args.push(q.data.purpose);
    }
    if (q.data.agent) {
      where.push("agent_id = ?");
      args.push(q.data.agent);
    }
    if (q.data.round) {
      where.push("round_id = ?");
      args.push(q.data.round);
    }
    if (q.data.tower) {
      where.push("tower_id = ?");
      args.push(q.data.tower);
    }
    // Asked of every call kept, not of the newest two hundred: one round makes five hundred.
    if (q.data.failed) where.push("ok = 0");
    const sql = `SELECT call_id, ts, round_id, tower_id, agent_id, provider_id, model, purpose, tokens_in, tokens_out, duration_ms, cached, ok FROM proj_calls${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY ts DESC, rowid DESC LIMIT ?`;
    const rows = app.open.sqlite.prepare<unknown[]>(sql).all(...args, q.data.limit) as Array<
      Record<string, unknown>
    >;
    const purposes = app.open.sqlite
      .prepare<unknown[]>("SELECT DISTINCT purpose FROM proj_calls")
      .all() as Array<{ purpose: string }>;
    const agents = app.open.sqlite
      .prepare<unknown[]>("SELECT DISTINCT agent_id FROM proj_calls WHERE agent_id IS NOT NULL")
      .all() as Array<{ agent_id: string }>;
    return {
      ok: true,
      calls: rows.map((r) => ({
        callId: r.call_id,
        at: r.ts,
        roundId: r.round_id,
        towerId: r.tower_id,
        agentId: r.agent_id,
        model: r.model,
        purpose: r.purpose,
        tokensIn: r.tokens_in,
        tokensOut: r.tokens_out,
        durationMs: r.duration_ms,
        cached: r.cached === 1,
        ok: r.ok === 1,
      })),
      purposes: purposes.map((p) => p.purpose),
      agents: agents.map((a) => a.agent_id),
    };
  });

  /**
   * What the local models run on (decision 282): the graphics card and each loaded model. Practice
   * mode and tests read neither, so no test touches the real card or the real Ollama.
   */
  server.get("/api/machine", async () => {
    if (app.env.realProvidersOff || app.env.mockOnly)
      return { ok: true, checked: false, gpu: null, models: [] };
    const ollama = app.providers.get("ollama");
    const [gpu, models] = await Promise.all([
      readGpu(),
      ollama instanceof OllamaProvider ? ollama.loaded() : Promise.resolve([]),
    ]);
    // How fast each local model has written lately: its last 300 finished calls among the newest
    // 20,000 events, so the read stays short on a long world (decision 317).
    const rows = app.open.sqlite
      .prepare<unknown[]>(
        `SELECT json_extract(payload, '$.model') AS model,
                json_extract(payload, '$.usage.output') AS output,
                json_extract(payload, '$.timings.outputMs') AS outputMs,
                json_extract(payload, '$.timings.loadMs') AS loadMs
           FROM events
          WHERE seq > (SELECT MAX(seq) FROM events) - 20000
            AND type = 'call.finished'
            AND json_extract(payload, '$.providerId') = 'ollama'
            AND json_extract(payload, '$.timings.outputMs') IS NOT NULL
          ORDER BY seq DESC LIMIT 300`,
      )
      .all() as Array<{ model: string; output: number; outputMs: number; loadMs: number }>;
    return {
      ok: true,
      checked: true,
      gpu,
      models,
      speeds: recentSpeeds(rows),
      // What the app keeps on disk (decision 329).
      disk: readDiskUse(app.env.dataDir, app.clock.now()),
      // The local models the app needs at once, against how many Ollama keeps loaded (decision 335).
      // The cap is read from this server's own environment, which a user variable sets for both.
      needed: modelsNeeded(
        app.config.towers.find((t) => t.id === "ollama")?.model ?? "",
        (store.state.settings["tower.ollama.modelByTitle"] as Record<string, string> | undefined) ?? {},
        app.config.providers.ollama.requiredModels,
      ).filter(Boolean),
      loadedCap: Number(process.env.OLLAMA_MAX_LOADED_MODELS) || OLLAMA_DEFAULT_LOADED,
    };
  });

  /** Forget every stored transcript. The world and its events are untouched. */
  server.post("/api/calls/clear", async () => {
    app.transcripts.clear();
    return { ok: true };
  });

  /** Stage C: who would be compared head to head, by which judge, and in how many calls. No model call. */
  const headToHeadPlan = async (of: HeadToHeadOf) => {
    const plan = planHeadToHead(app, await ollamaIsUp(app), of);
    return {
      ok: true,
      canRun: plan.canRun,
      reason: plan.reason,
      notRun: plan.notRun,
      ideas: (plan.field?.ideas ?? []).map((i) => ({ id: i.id, title: i.current.title })),
      source: plan.field?.source ?? null,
      practice: plan.field?.practice ?? false,
      judges: plan.judges.map((j) => ({
        id: j.id,
        name: j.name,
        model: j.model,
        family: j.family,
        towerId: j.towerId,
        measured: isMeasured(j),
      })),
      measured: plan.measured,
      pairs: plan.pairs,
      possiblePairs: plan.possiblePairs,
      calls: plan.calls,
      running: runner.evidence.headToHeadBusy,
    };
  };
  /** A round named: that round's ideas (decision 273). Ideas named: those, as they stand side by side (decision 593). */
  const HeadToHeadQuery = z.object({
    roundId: z.string().max(80).optional(),
    ideaIds: z
      .preprocess(
        (ids) => (typeof ids === "string" ? ids.split(",") : ids),
        z.array(z.string().max(120)).max(20),
      )
      .optional(),
  });
  const badRound = "That names no round and no ideas. Pick them again, then try again.";
  server.get("/api/evidence/headtohead", async (request, reply) => {
    const query = HeadToHeadQuery.safeParse(request.query ?? {});
    if (!query.success) return reply.code(400).send({ ok: false, reason: badRound });
    return headToHeadPlan(query.data);
  });

  /** Start the head-to-head the estimate describes. Its result arrives as an event. */
  server.post("/api/evidence/headtohead", async (request, reply) => {
    const body = HeadToHeadQuery.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ ok: false, reason: badRound });
    // Checked and taken before anything is awaited, so two requests can't both get through.
    if (runner.evidence.headToHeadBusy)
      return reply.code(409).send({ ok: false, reason: "A head-to-head is running. Wait for it to finish." });
    // With no eligible judge it still runs, to record "not run" with its reason on each idea's card.
    // With fewer than two ideas the job ends at once and records nothing.
    void runner.evidence.runHeadToHead(undefined, body.data).catch(() => undefined);
    const plan = await headToHeadPlan(body.data);
    if (plan.ideas.length < 2) return reply.code(409).send({ ok: false, reason: plan.reason });
    return { ok: true, calls: plan.calls };
  });

  /**
   * A cloud provider's key, saved from Settings or taken out (decision 428; research 82b). Beyond
   * every request's Host, Origin and Sec-Fetch-Site check (above), a key is taken only from the
   * dashboard: a JSON body, the dashboard's own header, an Origin present; never sent back, never
   * logged, never put in an event. Only the variable names config lists are written.
   */
  const keyRequest = (request: FastifyRequest): string | null => {
    if (options.mockOnly) return "Keys are not used in practice mode.";
    if (!String(request.headers["content-type"] ?? "").startsWith("application/json"))
      return "Send the key as JSON.";
    if (request.headers["x-agent-city"] !== "1" || request.headers.origin === undefined)
      return "Only the Idea Tryouts dashboard can change a key.";
    return null;
  };
  /**
   * Every open window reads `/api/config` again. A key is no event, so another window went on saying
   * "Has a key" with the old ending (2026-12-23). Which key it was is not said.
   */
  const tellWindows = (): void => {
    for (const tell of openWindows) tell({ type: "config" });
  };
  server.put("/api/cloud/:id/key", async (request, reply) => {
    const refused = keyRequest(request);
    if (refused) return reply.code(403).send({ ok: false, reason: refused });
    const { id } = request.params as { id: string };
    const body = z.object({ key: z.string() }).safeParse(request.body);
    if (!safeId(id) || !app.config.cloud[id])
      return reply.code(404).send({ ok: false, reason: "No such provider." });
    if (!body.success || !keyLooksRight(body.data.key))
      return reply.code(400).send({
        ok: false,
        reason: "That doesn't look like a key: paste it again without spaces or quotes.",
      });
    // Asked before it is saved: a refused key opened a tower with staff that failed its first round.
    const taken = await app.tryCloudKey(id, body.data.key);
    if (taken?.ok === false) return reply.code(409).send({ ok: false, reason: taken.message });
    try {
      const { keyEnds } = app.setCloudKey(id, body.data.key);
      tellWindows();
      return { ok: true, keyEnds, checked: taken?.ok === true };
    } catch {
      return reply.code(500).send({
        ok: false,
        reason: "The key couldn't be saved to .env. Check the file isn't open elsewhere, then try again.",
      });
    }
  });
  server.delete("/api/cloud/:id/key", async (request, reply) => {
    const refused = keyRequest(request);
    if (refused) return reply.code(403).send({ ok: false, reason: refused });
    const { id } = request.params as { id: string };
    if (!safeId(id) || !app.config.cloud[id])
      return reply.code(404).send({ ok: false, reason: "No such provider." });
    try {
      app.setCloudKey(id, null);
      tellWindows();
      return { ok: true, keyEnds: null };
    } catch {
      return reply.code(500).send({
        ok: false,
        reason: "The key couldn't be taken out of .env. Check the file isn't open elsewhere, then try again.",
      });
    }
  });
  /** Who pays for Claude (629): the plan, or the person's own key. A page elsewhere can't press it, as it can't send a key. */
  server.put("/api/claude/pays", async (request, reply) => {
    const refused = keyRequest(request);
    if (refused) return reply.code(403).send({ ok: false, reason: refused });
    const body = z.object({ by: z.enum(CLAUDE_PAYS_BY) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ ok: false, reason: "Pick your plan or your key." });
    if (body.data.by === "key" && !app.claudeCanPay())
      return reply.code(409).send({ ok: false, reason: "There is no key yet. Paste one first." });
    app.setClaudePays(body.data.by);
    tellWindows();
    return { ok: true };
  });
  server.post("/api/settings", async (request, reply) => {
    const body = SettingBody.safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "A setting needs a key and a value." });
    const schema = settingSchema(body.data.key);
    if (!schema)
      return reply
        .code(400)
        .send({ ok: false, reason: `"${body.data.key}" isn't a setting the dashboard can change.` });
    const value = schema.safeParse(body.data.value);
    if (!value.success)
      return reply.code(400).send({ ok: false, reason: `That value doesn't fit "${body.data.key}".` });
    // A model per rank must be one the tower's provider can run here: never a model the gate would refuse.
    const perRank = /^tower\.([a-z0-9-]+)\.modelByTitle$/.exec(body.data.key);
    if (perRank) {
      const tower = config.towers.find((t) => t.id === perRank[1]);
      const allowed = game.foundableModels().find((o) => o.providerId === tower?.providerId)?.models ?? [];
      const chosen = Object.values(value.data as Record<string, string>).filter((m) => m !== "");
      if (!tower || chosen.some((m) => !allowed.includes(m)))
        return reply.code(400).send({
          ok: false,
          reason: `That model isn't one ${tower?.name ?? "this tower"} can run here. Check the list in Settings, then try again.`,
        });
    }
    // Zod fills defaults in even on a partial schema; only what was sent is a change.
    const next =
      body.data.key === "round.settings" ? onlySent(value.data as object, body.data.value) : value.data;
    // Saving the value a setting already has is not an event.
    if (JSON.stringify(store.state.settings[body.data.key]) === JSON.stringify(next)) return { ok: true };
    store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: body.data.key, value: next },
    });
    // A raised limit takes down the sign the old one put up.
    if (/^tower\..+\.limits$/.test(body.data.key)) gate.recheckCaps();
    // "No score" opens every ring and look at once.
    if (body.data.key === "town.noScore") await game.settle();
    return { ok: true };
  });

  /**
   * The models a cloud tower's provider lists for its key, for Settings' models per rank (research
   * 79, recommendation 6). Read at most every ten minutes a provider; null where there is no list.
   */
  const listedCache = new Map<string, { at: number; ids: string[] }>();
  server.get("/api/towers/:id/listed", async (request, reply) => {
    const { id } = request.params as { id: string };
    const tower = config.towers.find((t) => t.id === id);
    const provider = tower ? app.providers.get(tower.providerId) : undefined;
    if (!tower || !provider)
      return reply.code(404).send({ ok: false, reason: `There is no tower called "${id}".` });
    if (!(provider instanceof CloudProvider) || !provider.configured || app.env.realProvidersOff)
      return { ok: true, listed: null };
    const kept = listedCache.get(provider.id);
    if (kept && Date.now() - kept.at < 10 * 60_000) return { ok: true, listed: kept.ids };
    try {
      const ids = [...new Set((await provider.listedModels()) ?? [])].sort();
      listedCache.set(provider.id, { at: Date.now(), ids });
      return { ok: true, listed: ids };
    } catch (err) {
      return {
        ok: false,
        reason: `${provider.name}'s model list couldn't be read: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  });

  /** One small call to a model. A model turned down is the answer, and says nothing of the tower's own. */
  function tryModel(towerId: string, providerId: string, model: string, signal?: AbortSignal) {
    return app.calls.callModel({
      towerId,
      // No agent makes it: no activity on anyone's desk.
      actorId: null,
      providerId,
      model,
      purpose: "health",
      step: null,
      roundId: null,
      template: "try@1",
      system: "You answer with the JSON asked for and nothing else.",
      prompt: 'Answer {"ok": true}.',
      schema: z.object({ ok: z.boolean() }),
      input: { kind: "health", model },
      cacheKey: ["try", model, String(Date.now())],
      cache: false,
      trial: true,
      // Someone is watching a button: a cold local model needs half a minute, a service that is stuck gets no more.
      timeoutMs: 45_000,
      signal,
    });
  }

  /**
   * "Try it": one small call to one of a tower's models through the call function (so the gate, the
   * allowance and the records all see it), said in one sentence (research 79, recommendation 7).
   */
  server.post("/api/towers/:id/try", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ model: z.string().min(1).max(80) }).safeParse(request.body);
    const tower = config.towers.find((t) => t.id === id);
    if (!tower || !body.success)
      return reply.code(400).send({ ok: false, reason: "Name a tower and one of its models." });
    const allowed = game.foundableModels().find((o) => o.providerId === tower.providerId)?.models ?? [
      tower.model,
    ];
    if (!allowed.includes(body.data.model))
      return reply.code(400).send({ ok: false, reason: `That model isn't one ${tower.name} can run here.` });
    const started = Date.now();
    // "Stop" in Settings drops the request, and so does closing the window: the call goes with it.
    const stop = new AbortController();
    reply.raw.once("close", () => {
      if (!reply.raw.writableEnded) stop.abort();
    });
    const result = await tryModel(tower.id, tower.providerId, body.data.model, stop.signal);
    const outcome = result.ok
      ? { ok: true as const, seconds: (Date.now() - started) / 1000 }
      : { ok: false as const, kind: result.kind, message: result.message };
    return { ok: true, worked: result.ok, sentence: trySentence(body.data.model, outcome) };
  });

  /**
   * Whether a tower's provider would take its calls, asked at no cost, for Test connection and Reopen alike.
   * A refusal goes on the tower's sign. One that couldn't be asked (`asked: false`) leaves it as it was.
   */
  async function askProvider(tower: (typeof config.towers)[number], provider: ModelProvider) {
    const health = await provider.health();
    const refused = (status: TowerStatus, message: string) => {
      gate.reportStatus(tower.id, status, message);
      return { ...health, ok: false, asked: true, status, message };
    };
    if (!health.ok) return refused(health.status, health.message);
    // A cloud tower's health only says that it has a key.
    if (provider instanceof CloudProvider) {
      const asked = await provider.checkKey(modelsInUse(tower, store.state));
      if (asked.ok === false) return refused(asked.status, asked.message);
      if (asked.ok === null)
        return {
          ...health,
          ok: false,
          asked: false,
          status: store.state.towers[tower.id]?.status ?? ("maintenance" as TowerStatus),
          message: asked.message,
        };
    }
    return { ...health, asked: true };
  }

  /** "Test connection": the provider's health, turned into the tower's status sign. */
  server.post("/api/towers/:id/test", async (request, reply) => {
    const { id } = request.params as { id: string };
    const tower = config.towers.find((t) => t.id === id);
    const provider = tower ? app.providers.get(tower.providerId) : undefined;
    if (!tower || !provider)
      return reply.code(404).send({ ok: false, reason: `There is no tower called "${id}".` });
    if (app.env.realProvidersOff && !provider.local) {
      return {
        ok: false,
        status: "budget_frozen",
        message: "Real providers are switched off for this run.",
        warnings: [],
      };
    }
    const { asked, ...health } = await askProvider(tower, provider);
    if (!health.ok && asked) return health;
    let plan = null;
    if (provider instanceof ClaudeCliProvider && provider.onPlan) {
      // No model call: reading the plan's usage is free and isn't counted.
      const reading = await provider.readPlanUsage();
      gate.recordPlanUsage(id, reading);
      plan = reading;
    }
    const current = store.state.towers[id];
    const check = gate.precheck(id, tower.providerId, tower.model, null);
    if (!check.ok) {
      const refusal = check as Extract<typeof check, { ok: false }>;
      gate.reportStatus(id, refusal.status, refusal.message, refusal.resetsAt);
      return {
        ok: false,
        status: refusal.status,
        message: refusal.message,
        warnings: health.warnings,
        version: health.version,
        plan,
      };
    }
    if (!asked) return { ...health, message: `${health.message} The tower's sign is left as it was.` };
    if (current && ["power_cut", "maintenance", "for_lease", "budget_frozen"].includes(current.status))
      gate.reopen(id);
    return { ...health, plan };
  });

  /** The user fixed the cause: reopen a paused tower. */
  server.post("/api/towers/:id/reopen", async (request, reply) => {
    const { id } = request.params as { id: string };
    const tower = store.state.towers[id];
    if (!tower) return reply.code(404).send({ ok: false, reason: `There is no tower called "${id}".` });
    // Marked open without asking, it said Open for five seconds and stopped again, and one whose key had
    // just been refused opened without a word (2026-12-23). Only what costs nothing is asked. A tower a limit
    // stopped has nothing wrong with its connection.
    const provider = app.providers.get(tower.providerId);
    const setUp = app.config.towers.find((t) => t.id === id);
    const down = FIX_STATUSES.includes(tower.status);
    if (
      provider &&
      setUp &&
      (provider.local ? !app.env.mockOnly : down && !app.env.realProvidersOff && !options.mockOnly)
    ) {
      const health = await askProvider(setUp, provider);
      if (!health.ok) return reply.code(409).send({ ok: false, reason: health.message });
    }
    if (provider instanceof CloudProvider && !provider.configured)
      return reply.code(409).send({ ok: false, reason: (await provider.health()).message });
    gate.reopen(id);
    // A limit of the app's own still holds: opened, the tower would stop again at its next call, and the
    // owner took the press for a way past the line (2026-12-23).
    const model = setUp?.model;
    const check = model ? gate.precheck(id, tower.providerId, model, null) : { ok: true as const };
    if (!check.ok) {
      const refusal = check as Extract<typeof check, { ok: false }>;
      gate.reportStatus(id, refusal.status, refusal.message, refusal.resetsAt);
      // Where the limit is changed is for the page to say: Usage told its reader to go to Usage.
      return reply.code(409).send({ ok: false, reason: refusal.message, limit: true });
    }
    return { ok: true };
  });

  /**
   * The rows of the Set up card: what is ready, what wasn't found, what is optional. A fixed line is
   * sent as a `code` the dashboard words from its own strings, so it passes the style linter (the
   * audit's P2-5); `detail` is a provider's own message, or the English for anything else reading.
   */
  server.get("/api/setup", async () => {
    const rows: Array<{
      id: string;
      status: "ready" | "not_found" | "optional";
      detail: string;
      code?: string;
      names?: string[];
    }> = [];
    if (options.mockOnly) {
      rows.push({
        id: "mock",
        status: "ready",
        detail: "Practice mode: only the practice tower plays, and nothing leaves this machine.",
        code: "practice",
      });
      return { rows };
    }
    /**
     * A tower's sign follows what was just found out: a new town called every tower open until a round had failed,
     * so its welcome promised a round no AI was there to play (2026-12-23).
     */
    const signOf = (towerId: string, health: { ok: boolean; status: TowerStatus; message: string }): void => {
      const tower = store.state.towers[towerId];
      if (!tower || tower.closed) return;
      if (!health.ok) {
        if (tower.status === "open" || SETUP_STATUSES.includes(tower.status))
          gate.reportStatus(towerId, health.status, health.message);
      } else if (SETUP_STATUSES.includes(tower.status)) gate.reopen(towerId);
    };
    const ollama = await app.providers.get("ollama")?.health();
    if (ollama) signOf("ollama", ollama);
    rows.push({
      id: "ollama",
      status: ollama?.ok ? "ready" : "not_found",
      detail: ollama?.message ?? "Ollama isn't set up.",
    });
    const claudeProvider = app.providers.get("claude-cli");
    if (app.env.realProvidersOff) {
      rows.push({
        id: "claude",
        status: "optional",
        detail: "Real providers are switched off for this run.",
        code: "providersOff",
      });
    } else {
      const claude = await claudeProvider?.health();
      if (claude) signOf("claude", claude);
      rows.push({
        id: "claude",
        status: claude?.ok ? "ready" : "not_found",
        detail: claude?.message ?? "Claude Code isn't set up.",
      });
    }
    rows.push({
      id: "claude-privacy",
      status: store.state.settings["tower.claude.privacyConfirmed"] === true ? "ready" : "optional",
      detail:
        store.state.settings["tower.claude.privacyConfirmed"] === true
          ? "You confirmed that Claude doesn't train on your chats."
          : "Until you confirm your Claude privacy setting, private briefs skip the Claude tower.",
      code:
        store.state.settings["tower.claude.privacyConfirmed"] === true
          ? "privacyConfirmed"
          : "privacyPending",
    });
    const cloudTowers = Object.values(config.cloud).filter((c) => c.role === "tower");
    const withKey = cloudTowers.filter((c) => {
      const provider = app.providers.get(c.id);
      return provider instanceof CloudProvider && provider.configured;
    });
    rows.push({
      id: "keys",
      status: withKey.length > 0 ? "ready" : "optional",
      detail: app.env.realProvidersOff
        ? "Real providers are switched off for this run."
        : withKey.length > 0
          ? `Cloud towers with a key: ${withKey.map((c) => c.name).join(", ")}.`
          : "No cloud keys yet. Gemini, Groq, OpenRouter and NVIDIA have free tiers: add a key in Settings, under AI providers.",
      code: app.env.realProvidersOff ? "providersOff" : withKey.length > 0 ? "keysWith" : "keysNone",
      names: withKey.map((c) => c.name),
    });
    return { rows };
  });

  // How this computer is set to sleep, read from Windows when a page asks; and Windows' own page for it.
  server.get("/api/start-menu", async () => ({ there: options.startMenu?.there() ?? null }));
  server.post("/api/start-menu", async (request, reply) => {
    const body = z.object({ on: z.boolean() }).safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ ok: false, reason: "Say whether to add it or take it away." });
    if (!((await options.startMenu?.put(body.data.on).catch(() => false)) ?? false))
      return reply.code(409).send({ ok: false, reason: "Windows didn't change the Start menu. Try again." });
    return { ok: true, there: body.data.on };
  });
  server.get("/api/power", async () => ({ power: (await options.power?.read().catch(() => null)) ?? null }));
  server.post("/api/power/open", async (_request, reply) => {
    const opened = (await options.power?.open().catch(() => false)) ?? false;
    if (!opened) return reply.code(409).send({ ok: false, reason: "Windows' power settings didn't open." });
    return { ok: true };
  });

  server.get("/ws", { websocket: true }, (socket) => {
    const send = (message: unknown): void => {
      if (socket.readyState === 1) socket.send(JSON.stringify(message));
    };
    send({ type: "snapshot", seq: store.lastSeq, state: store.state, build, trouble: troubleSaid() });
    const unsubscribe = store.subscribe((event: AppEvent) => send({ type: "event", event }));
    windows += 1;
    openWindows.add(send);
    let open = true;
    const closed = (): void => {
      unsubscribe();
      if (open) windows -= 1;
      openWindows.delete(send);
      open = false;
    };
    socket.on("close", closed);
    socket.on("error", closed);
  });

  if (options.dashboardDir) build = serveDashboard(server, options.dashboardDir);

  const presence: Presence = {
    windows: () => windows,
    busy: () => runner.busy || runner.evidence.busy || lab.busy !== null,
    phone: () => access.holdsOpen,
  };
  const trouble: Trouble = {
    copy: (text) => {
      if (copyTrouble === text) return;
      copyTrouble = text;
      tellTrouble();
    },
    recover,
  };
  return { server, runner, autoplay, presence, phone: { access, build: buildPhone }, trouble };
}
