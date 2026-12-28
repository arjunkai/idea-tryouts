import type { IdeaStatus, LessonRecord, PendingTower, PowerView, RoundSettings } from "@agent-city/shared";
import { S } from "./strings";
import { quotes } from "./words";

/** Calls to the server's REST API. Every failure comes back as a plain sentence. */

export interface ApiFailure {
  ok: false;
  reason: string;
  /** A limit is what stands in the way: the page that shows it says where that is changed. */
  limit?: boolean;
  skipped?: Array<{ towerId: string; code: string; reason: string }>;
}

/** The server's own sentences, set as the page's are. */
function typeset<T>(data: T): T {
  const said = data as { reason?: unknown; message?: unknown } | null;
  if (typeof said?.reason === "string") said.reason = quotes(said.reason);
  if (typeof said?.message === "string") said.message = quotes(said.message);
  return data;
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  body?: unknown,
  /** Headers on top: the key routes want the dashboard's own (decision 428). */
  extra?: Record<string, string>,
  /** Lets go of the request; the server stops what it was doing for it. */
  signal?: AbortSignal,
): Promise<T | ApiFailure> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? extra : { "content-type": "application/json", ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      // A setting typed as the window closes still goes out.
      keepalive: url === "/api/settings",
    });
    const data = typeset((await response.json()) as T | ApiFailure);
    if (!response.ok && (data as ApiFailure).reason === undefined) {
      return { ok: false, reason: S.errors.serverSaid };
    }
    return data;
  } catch {
    return { ok: false, reason: S.errors.serverUnreachable };
  }
}

export interface TowerConfigView {
  id: string;
  name: string;
  providerId: string;
  policy: "mock" | "local" | "subscription" | "api" | "free";
  dataUse: string;
  effectiveDataUse: string;
  model: string;
  /** Models this tower's provider can run here, for "models per rank". */
  models: string[];
  modelByTitle: Record<string, string>;
  docs: string;
  limits: Limits;
}

export interface Limits {
  concurrency?: number;
  callsPerRound?: number;
  callsPerHour?: number;
  callsPerWeek?: number;
  tokensPerRound?: number;
  pauseAtWeekPct?: number;
  pauseAtSessionPct?: number;
  usdPerRound?: number;
  usdPerDay?: number;
  requestsPerMinute?: number;
  requestsPerDay?: number;
  tokensPerMinute?: number;
  tokensPerDay?: number;
}

export interface ConfigView {
  mockOnly: boolean;
  realProvidersOff: boolean;
  towers: TowerConfigView[];
  judges: Array<{ id: string; name: string; family: string; model: string; towerId: string }>;
  roundSettings: RoundSettings;
  grading: { name: string; quickPersonas: number; fullPersonas: number; checklistSamples: number };
  evidenceJudges: SideJudgeView[];
  heldoutJudges: SideJudgeView[];
  headToHeadJudges: SideJudgeView[];
  /** The evidence stages with a judge on a subscription or paid tower, and the lab. */
  paidStages?: string[];
  /** Every cloud provider on file. Empty in practice mode. */
  cloud: CloudProviderView[];
  /** Claude Code itself is signed in with something that pays by the request, so no key of one's own is needed (629). */
  claudeSignInPays?: boolean;
  /** The towers still to come: a cloud tower with no key yet, in the config's order (decision 450). */
  sites?: PendingTower[];
}

/** A new version of the app (server/src/update.ts, decision 584). */
export interface UpdateView {
  version: string;
  /** A release that can replace itself; a copy of the source leads to the download page. */
  packed: boolean;
  latest: { version: string; notes: string[] } | null;
  askedAt: number | null;
  failed: boolean;
  doing: null | { what: "waits" | "copies" | "downloads" | "checks" | "restarts"; share: number | null };
  problem: string | null;
  back: { version: string; copyAt: number | null } | null;
  page: string;
}

export interface CloudProviderView {
  id: string;
  name: string;
  operator: string;
  docs: string;
  /** Where a person makes a key. */
  keyPage: string;
  dataUse: string;
  dataUseNote: string;
  access: "free" | "trial" | "credit" | "paid" | "closed";
  role: "tower" | "judge_candidate" | "config_only" | "do_not_use";
  keyVar: string;
  configured: boolean;
  /** The held key's last four characters; never the key (decision 428). */
  keyEnds: string | null;
  towerId: string | null;
  towerName: string | null;
  model: string | null;
  freeNote: string | null;
  notes: string | null;
  unverified: string[];
}

/** Stage C's estimate: who would be compared, by which judge, in how many calls. */
/** What the local models run on (decision 282). */
export interface MachineView {
  ok: true;
  checked: boolean;
  gpu: { name: string; usedMb: number; totalMb: number } | null;
  models: Array<{
    name: string;
    sizeBytes: number;
    gpuShare: number;
    context: number | null;
    parameters: string | null;
    quantization: string | null;
  }>;
  /** The local models the app needs at once, and how many Ollama keeps loaded (decision 335). */
  needed?: string[];
  loadedCap?: number;
  /** What the app keeps in its data folder, grouped (decision 329). */
  disk?: {
    totalBytes: number;
    parts: Array<{
      label: "world" | "backups" | "lab" | "measures" | "practice" | "logs" | "other";
      bytes: number;
    }>;
  };
  /** Each local model's writing speed over its recent calls (decision 317). */
  speeds?: Array<{
    model: string;
    calls: number;
    outPerSecond: number;
    reloads: number;
    bestPerSecond: number;
    recentPerSecond: number;
    slowed: boolean;
  }>;
}

/** One row of the Calls page, from the calls table (decision 280). */
export interface CallListItem {
  callId: string;
  at: number;
  roundId: string | null;
  towerId: string | null;
  agentId: string | null;
  model: string;
  purpose: string;
  tokensIn: number;
  tokensOut: number;
  durationMs: number;
  cached: boolean;
  ok: boolean;
}
export interface CallListView {
  ok: true;
  calls: CallListItem[];
  purposes: string[];
  agents: string[];
}

/** What one call was asked and answered (decision 280); the server holds back what must stay hidden. */
export interface CallTranscriptView {
  ok: true;
  callId: string;
  kept: boolean;
  attempts: Array<{
    attempt: number;
    purpose: string;
    template: string;
    system: string | null;
    prompt: string | null;
    answer: string | null;
    error: string | null;
    cached: boolean;
    withheld: "heldout" | "grades_hidden" | null;
  }>;
}

export interface HeadToHeadAsked {
  roundId?: string | undefined;
  ideaIds?: string[];
}
export interface HeadToHeadView {
  ok: true;
  canRun: boolean;
  /** Why it can't, in the server's words and as a code. */
  reason: string | null;
  notRun: string | null;
  ideas: Array<{ id: string; title: string }>;
  source: "shortlist" | "top_screening" | "round" | null;
  practice: boolean;
  judges: Array<{
    id: string;
    name: string;
    model: string;
    family: string;
    towerId: string;
    measured: boolean;
  }>;
  measured: boolean;
  pairs: number;
  possiblePairs: number;
  calls: number;
  running: boolean;
}

export interface LabView {
  busy: string | null;
  benchmark: { benchmarkId: string; items: number } | null;
  estimate: {
    calls: number;
    minutes: number;
    items: number;
    towers: Array<{ name: string; calls: number }>;
    leftOut: Array<{ judge: string; tower: string; why: "off" | "stopped" }>;
    /** Only practice judges can sit: Ollama isn't running. */
    practice: boolean;
  };
  /** Calls answered of the job that is going, once its size is known. */
  progress: { done: number; of: number } | null;
  /** The judges that grade something in this town, by id. */
  inUse: string[];
  versions: Record<string, string>;
}

export interface SideJudgeView {
  id: string;
  name: string;
  family: string;
  model: string;
  league: "mock" | "real";
  measurement?: {
    source: string;
    auc: number;
    low: number;
    high: number;
    items: number;
    measured: string;
  } | null;
}

export interface Window {
  calls: number;
  tokens: number;
  costUsd: number;
}

export interface UsageView {
  now: number;
  devCap: {
    used: number;
    cap: number;
    sonnetUsed: number;
    sonnetCap: number;
    left: number;
    /** Real requests to each cloud provider during the build (decision 293). */
    providers?: Record<string, number>;
    providerCap?: number;
  } | null;
  towers: Array<{
    towerId: string;
    policy: string;
    limits: Limits;
    hour: Window;
    day: Window;
    /** A tower with fallback models counts its day per model (decision 304); null otherwise. */
    dayByModel: Array<{ model: string; calls: number; tokens: number }> | null;
    week: Window;
    allTime: Window;
    round: Window;
  }>;
}

export interface EstimateView {
  ok: true;
  towers: string[];
  skipped: Array<{ towerId: string; code: string; reason: string }>;
  roster: Array<{ agentId: string; towerId: string; model: string }>;
  jury: Array<{ judgeId: string; name: string; towerId: string; family: string }>;
  /** The outside judges that would grade it too. */
  outside: Array<{ judgeId: string; name: string; towerId: string }>;
  estimate: Record<string, { calls: number; tokens: number; pizzas: number; seconds: number }>;
  /** The evidence checks after the round, from recent jobs; null before the first (decision 107). */
  evidence: { calls: number; minutes: number; basedOn: number } | null;
  league: "mock" | "real";
  /** No judge sits and no agent may grade another's idea. */
  ungraded: boolean;
  /** An idea of the owner's own would get grades: only judges on this computer may read it. */
  ownGraded: boolean;
  story: { eventId: string; name: string } | null;
}

export interface RoundRequest {
  brief?: string;
  private?: boolean;
  towers?: string[];
  staff?: Record<string, number>;
  settings?: Partial<RoundSettings>;
  resting?: string[];
  queueItemId?: string | null;
  /** The owner's own idea, written before the round's ideas show (decision 338). */
  ownIdea?: string;
}

/** A lesson's history as the page gets it: each text with why it can't be put back today, if it can't. */
export type LessonView = Omit<LessonRecord, "versions"> & {
  versions: Array<LessonRecord["versions"][number] & { cant: string | null }>;
};

export interface FounderProfile {
  knows: string;
  skills: string;
  reach: string;
  affordableLoss: string;
  advantage: string;
  constraints: string;
}

/** Phone access, as Settings shows it (server/src/phone/access.ts). */
export interface PhoneSettings {
  ok: true;
  on: boolean;
  keepRunning: boolean;
  address: string | null;
  login: string | null;
  codeUntil: number | null;
  phones: Array<{ id: string; name: string; pairedAt: number; lastSeen: number }>;
  /** As many as may be paired are. */
  full: boolean;
  port: number;
  listening: boolean;
  problem: string | null;
}

export interface TestResultRequest {
  testLogId?: string;
  testId?: string;
  typedBar?: number;
  counts: Array<{ count: number; sample: number }>;
  knownToFounder?: number;
  money?: number | null;
  notes?: string;
  whatWasDone?: string;
  source?: string;
  dateEnd?: string | null;
}

export interface HealthView {
  ok: boolean;
  status: string;
  message: string;
  warnings: string[];
  version?: string;
}

export interface SetupRow {
  id: string;
  status: "ready" | "not_found" | "optional";
  detail: string;
  /** A fixed line, worded from the dashboard's own strings (the audit's P2-5). */
  code?: string;
  names?: string[];
}

export const api = {
  config: () => request<ConfigView>("GET", "/api/config"),
  usage: () => request<UsageView>("GET", "/api/usage"),
  update: () => request<{ ok: true; update: UpdateView | null }>("GET", "/api/update"),
  updateLook: () => request<{ ok: true; update: UpdateView | null }>("POST", "/api/update/look"),
  updateStart: () => request<{ ok: true; update: UpdateView }>("POST", "/api/update/start"),
  updateStop: () => request<{ ok: true; update: UpdateView | null }>("POST", "/api/update/stop"),
  updateBack: (withCopy: boolean) => request<{ ok: true }>("POST", "/api/update/back", { withCopy }),
  /** How this computer is set to sleep (decision 556); null where it can't be read. */
  power: () => request<{ power: PowerView | null }>("GET", "/api/power"),
  openPower: () => request<{ ok: true }>("POST", "/api/power/open", {}),
  startMenu: () => request<{ there: boolean | null }>("GET", "/api/start-menu"),
  setStartMenu: (on: boolean) => request<{ ok: true; there: boolean }>("POST", "/api/start-menu", { on }),
  setup: () => request<{ rows: SetupRow[] }>("GET", "/api/setup"),
  estimate: (body: RoundRequest) => request<EstimateView>("POST", "/api/round/estimate", body),
  startRound: (body: RoundRequest) =>
    request<{ ok: true; roundId: string }>("POST", "/api/round/start", body),
  stopRound: () => request<{ ok: true }>("POST", "/api/round/stop", {}),
  vote: (ideaId: string, vote: "up" | "down" | "none") =>
    request<{ ok: true }>("POST", `/api/ideas/${ideaId}/vote`, { vote }),
  /** Give a round nobody could grade to the graders again (decision 591). */
  gradeAgain: (roundId: string) => request<{ ok: true }>("POST", `/api/rounds/${roundId}/grade-again`, {}),
  /** Show a round's grades before every idea is marked (decision 221). */
  showGrades: (roundId: string) => request<{ ok: true }>("POST", `/api/rounds/${roundId}/show-grades`, {}),
  /** On Decide, the idea the owner would test first, before the evidence shows (decision 314). */
  pickFirst: (ideaIds: string[], pickedId: string) =>
    request<{ ok: true }>("POST", "/api/shortlist/pick", { ideaIds, pickedId }),
  skipPick: (ideaIds: string[]) =>
    request<{ ok: true }>("POST", "/api/shortlist/pick", { ideaIds, skip: true }),
  setStatus: (ideaId: string, status: IdeaStatus, reason: string | null = null, unsave = false) =>
    request<{ ok: true; note: string | null }>("POST", `/api/ideas/${ideaId}/status`, {
      status,
      reason,
      ...(unsave ? { unsave } : {}),
    }),
  /** Trying an idea out: one person's Yes or No, the last one taken back, and its numbers before anybody was asked. */
  tryCount: (ideaId: string, answer: "yes" | "no") =>
    request<{ ok: true }>("POST", `/api/ideas/${ideaId}/try`, { answer }),
  tryUndo: (ideaId: string) => request<{ ok: true }>("POST", `/api/ideas/${ideaId}/try/undo`, {}),
  tryPlan: (
    ideaId: string,
    plan: { what: string; yes: number; of: number; below: number | null; countsAs: string },
  ) => request<{ ok: true }>("POST", `/api/ideas/${ideaId}/try/plan`, plan),
  startTest: (
    ideaId: string,
    body: {
      testId: string;
      startDate: string;
      typedBar?: number;
      /** The idea's own test: its numbers, as the owner left them. */
      own?: { countsAs: string; yes: number; of: number; below: number | null };
      /** The owner's guess, locked with the test. */
      record?: {
        why: string;
        chanceToPass: number;
        riskiestAssumption: string | null;
        killBy: string | null;
        preMortem: string | null;
      };
      whatWillBeDone?: string;
      source?: string;
    },
  ) => request<{ ok: true; testLogId: string }>("POST", `/api/ideas/${ideaId}/tests/start`, body),
  /** A test planned for a later day starts today; its bar stays as it locked. */
  startTestToday: (ideaId: string, testLogId: string) =>
    request<{ ok: true }>("POST", `/api/ideas/${ideaId}/tests/start-today`, { testLogId }),
  logResult: (ideaId: string, body: TestResultRequest) =>
    request<{ ok: true; testLogId: string; result: "pass" | "fail" | "not enough data" }>(
      "POST",
      `/api/ideas/${ideaId}/tests/result`,
      body,
    ),
  reviewTest: (
    ideaId: string,
    body: { testLogId: string; lesson: string; callWasSound: "yes" | "no" | "not_sure" },
  ) => request<{ ok: true }>("POST", `/api/ideas/${ideaId}/tests/review`, body),
  logOutcome: (ideaId: string, decision: "kept" | "dropped", note: string) =>
    request<{ ok: true; counted: boolean }>("POST", `/api/ideas/${ideaId}/outcome`, { decision, note }),
  answerReminder: (ideaId: string, kind: string, answer: "not_now" | "stop") =>
    request<{ ok: true }>("POST", `/api/ideas/${ideaId}/reminders`, { kind, answer }),
  /** Only what is sent changes: one answer, or who may read them. */
  saveProfile: (part: { profile?: Partial<FounderProfile>; private?: boolean }) =>
    request<{ ok: true; refreshed: number }>("POST", "/api/profile", part),
  lessonHistory: (agentId: string) =>
    request<{ lessons: LessonView[] }>("GET", `/api/staff/${encodeURIComponent(agentId)}/lessons`),
  closeTower: (towerId: string) => request<{ ok: true }>("POST", `/api/towers/${towerId}/close`, {}),
  setLook: (look: string, value: string) => request<{ ok: true }>("POST", "/api/town/look", { look, value }),
  renameBuilding: (buildingId: string, name: string) =>
    request<{ ok: true }>("POST", `/api/buildings/${buildingId}/rename`, { name }),
  phone: () => request<PhoneSettings>("GET", "/api/phone"),
  setPhone: (change: { on?: boolean; keepRunning?: boolean; address?: string }) =>
    request<PhoneSettings>("PUT", "/api/phone", change),
  phoneCode: () => request<{ ok: true; code: string; until: number }>("POST", "/api/phone/code", {}),
  removePhone: (id: string) => request<PhoneSettings>("POST", `/api/phone/${id}/remove`, {}),
  removeNote: (noteId: string) => request<{ ok: true }>("POST", `/api/notes/${noteId}/remove`, {}),
  queueBrief: (brief: string, isPrivate: boolean) =>
    request<{ ok: true; queueItemId: string }>("POST", "/api/briefs", { brief, private: isPrivate }),
  removeBrief: (queueItemId: string) =>
    request<{ ok: true }>("POST", `/api/briefs/${queueItemId}/remove`, {}),
  startAutoplay: (body: RoundRequest & { rounds: number | null; until?: number }) =>
    request<{ ok: true }>("POST", "/api/autoplay/start", body),
  stopAutoplay: () => request<{ ok: true }>("POST", "/api/autoplay/stop", {}),
  readReport: (reportId: string) => request<{ ok: true }>("POST", `/api/reports/${reportId}/read`, {}),
  ceremonyWatched: (season: number, skipped: boolean) =>
    request<{ ok: true }>("POST", `/api/ceremony/${season}/watched`, { skipped }),
  addNote: (ideaId: string, note: string) =>
    request<{ ok: true }>("POST", `/api/ideas/${ideaId}/notes`, { note }),
  /** What this computer has free, for what the town keeps while it is out of sight (memory.ts). */
  memory: () => request<{ freeMb: number; totalMb: number }>("GET", "/api/memory"),
  lab: () => request<LabView>("GET", "/api/lab"),
  labError: () => request<{ error: string | null }>("GET", "/api/lab/error"),
  /** Test the judges on real launches; they are fetched first where a town has none. */
  testJudges: () => request<{ ok: true }>("POST", "/api/lab/test", {}),
  /** Stop the evidence checks and any head-to-head (decision 331). */
  stopEvidence: () => request<{ ok: true }>("POST", "/api/evidence/stop", {}),
  /** Stop a lab run; its answers so far stay cached (decision 321). */
  stopLab: () => request<{ ok: true }>("POST", "/api/lab/stop", {}),
  runEvidence: (body: { ideaIds?: string[]; roundId?: string; fullPanel?: boolean }) =>
    request<{ ok: true; ideas: number }>("POST", "/api/evidence/run", body),
  machine: () => request<MachineView>("GET", "/api/machine"),
  calls: (filter: {
    purpose?: string;
    agent?: string;
    round?: string;
    tower?: string;
    failed?: boolean;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (filter.limit) q.set("limit", String(filter.limit));
    if (filter.purpose) q.set("purpose", filter.purpose);
    if (filter.agent) q.set("agent", filter.agent);
    if (filter.round) q.set("round", filter.round);
    if (filter.tower) q.set("tower", filter.tower);
    if (filter.failed) q.set("failed", "1");
    const qs = q.toString();
    return request<CallListView>("GET", qs ? `/api/calls?${qs}` : "/api/calls");
  },
  callTranscript: (callId: string) =>
    request<CallTranscriptView>("GET", `/api/calls/${encodeURIComponent(callId)}/transcript`),
  clearCalls: () => request<{ ok: true }>("POST", "/api/calls/clear", {}),
  /** Of a round's ideas, of the ones named, or with neither of those saved last. */
  headToHead: (of: HeadToHeadAsked = {}) => {
    const query = new URLSearchParams({
      ...(of.roundId ? { roundId: of.roundId } : {}),
      ...(of.ideaIds ? { ideaIds: of.ideaIds.join(",") } : {}),
    }).toString();
    return request<HeadToHeadView>("GET", `/api/evidence/headtohead${query ? `?${query}` : ""}`);
  },
  runHeadToHead: (of: HeadToHeadAsked = {}) =>
    request<{ ok: true; calls: number }>("POST", "/api/evidence/headtohead", of),
  /** Save a cloud provider's key to .env from Settings, or take it out (decision 428). */
  setCloudKey: (providerId: string, key: string) =>
    /** `checked` is false when the provider couldn't be asked whether it takes the key. */
    request<{ ok: true; keyEnds: string | null; checked?: boolean }>(
      "PUT",
      `/api/cloud/${providerId}/key`,
      { key },
      { "x-agent-city": "1" },
    ),
  /** Who pays for Claude: the plan, or the owner's own key (629). */
  setClaudePays: (by: "plan" | "key") =>
    request<{ ok: true }>("PUT", "/api/claude/pays", { by }, { "x-agent-city": "1" }),
  removeCloudKey: (providerId: string) =>
    request<{ ok: true; keyEnds: null }>(
      "DELETE",
      `/api/cloud/${providerId}/key`,
      {},
      { "x-agent-city": "1" },
    ),
  setSetting: (key: string, value: unknown): Promise<{ ok: true } | ApiFailure> => {
    return request<{ ok: true }>("POST", "/api/settings", { key, value });
  },
  testTower: (towerId: string) => request<HealthView>("POST", `/api/towers/${towerId}/test`, {}),
  /** The models a tower's provider lists for its key; null where there is no list (decision 399). */
  listedModels: (towerId: string) =>
    request<{ ok: true; listed: string[] | null }>("GET", `/api/towers/${towerId}/listed`),
  /** One small call to one of a tower's models, said in one sentence (decision 399). */
  tryModel: (towerId: string, model: string, signal?: AbortSignal) =>
    request<{ ok: true; worked: boolean; sentence: string }>(
      "POST",
      `/api/towers/${towerId}/try`,
      { model },
      undefined,
      signal,
    ),
  reopenTower: (towerId: string) => request<{ ok: true }>("POST", `/api/towers/${towerId}/reopen`, {}),
};

export function failed<T>(result: T | ApiFailure): result is ApiFailure {
  return (result as ApiFailure).ok === false && typeof (result as ApiFailure).reason === "string";
}
