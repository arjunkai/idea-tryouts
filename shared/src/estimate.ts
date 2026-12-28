import { type CallPurpose, type PolicyKind, pizzasFor } from "./domain";
import type { RoundSettings } from "./settings";

/**
 * The pre-round usage estimate, worked out from the round's steps rather
 * than a fixed number. Shown before a round starts,
 * as calls, tokens and pizzas per tower.
 */

export interface TokenGuess {
  input: number;
  output: number;
}

/** Rough tokens per call by purpose. Replaced by measured averages once rounds have run. */
export const DEFAULT_TOKEN_GUESSES: Record<CallPurpose, TokenGuess> = {
  staffing: { input: 500, output: 200 },
  frame: { input: 1000, output: 550 },
  draft: { input: 900, output: 650 },
  same_idea: { input: 350, output: 20 },
  critique: { input: 800, output: 350 },
  revise: { input: 1000, output: 450 },
  grade: { input: 700, output: 250 },
  span_rewrite: { input: 250, output: 80 },
  health: { input: 30, output: 10 },
  eval: { input: 500, output: 200 },
  sanitise: { input: 450, output: 260 },
  heldout_grade: { input: 700, output: 250 },
  checklist: { input: 330, output: 2 },
  checklist_reason: { input: 360, output: 40 },
  persona: { input: 420, output: 700 },
  panel_answer: { input: 380, output: 60 },
  test_plan: { input: 900, output: 120 },
  normalise: { input: 400, output: 260 },
  leakage_probe: { input: 300, output: 30 },
  own_idea: { input: 700, output: 420 },
  head_to_head: { input: 780, output: 170 },
  curator: { input: 520, output: 120 },
  district_names: { input: 260, output: 90 },
  building_spec: { input: 320, output: 60 },
  report_narrative: { input: 700, output: 260 },
};

/** Per graded item, on top of the grading call's base. */
export const GRADE_TOKENS_PER_ITEM: TokenGuess = { input: 190, output: 140 };

export interface EstimateTower {
  towerId: string;
  policy: PolicyKind;
  /** Agents working this round. */
  agents: number;
  /** Jury judges that run on this tower's provider. */
  juryJudges: number;
  /** Whether the head makes a staffing call (local and free towers). */
  staffingCall: boolean;
  /** Tokens the provider adds to every call (the Claude CLI adds about 1,000). */
  overheadInputTokens: number;
  /** Output tokens per second, measured or guessed. */
  tokensPerSecond: number;
  /** Fixed seconds per call (process start, network). */
  secondsPerCall: number;
  /**
   * The tower's own per-minute caps, when set: a round can't go faster than they let calls start
   * (decision 326; Groq's 8 requests a minute made its rounds several times the estimate).
   */
  requestsPerMinute?: number;
  tokensPerMinute?: number;
  /** Ideas (and the canary) this tower's models rewrite before grading. */
  sanitiseCalls?: number;
  /** Held-out judges that run on this tower's provider, and the anchors each grades. */
  heldoutJudges?: number;
  heldoutAnchors?: number;
  /** The most ideas that judge takes in one call, when it is fewer than the round's batch. */
  heldoutPerCall?: number;
  /** Notebook curator calls this tower's cheap model makes after grading: one per agent with a notebook. */
  curatorCalls?: number;
  /** Ideas this tower's agents draft, when it differs from agents × ideasPerAgent (a hackathon round). */
  ideas?: number;
}

export interface TowerEstimate {
  calls: number;
  tokens: number;
  pizzas: number;
  seconds: number;
  byStep: Partial<Record<CallPurpose, number>>;
}

export function estimateRound(
  towers: readonly EstimateTower[],
  settings: RoundSettings,
  guesses: Record<CallPurpose, TokenGuess> = DEFAULT_TOKEN_GUESSES,
  /** Input tokens the idea focus adds to every drafting prompt, on top of the guess. */
  draftExtraInput = 0,
): Record<string, TowerEstimate> {
  const totalAgents = towers.reduce((s, t) => s + t.agents, 0);
  const ideasOf = (t: EstimateTower): number => t.ideas ?? t.agents * settings.ideasPerAgent;
  const totalIdeas = towers.reduce((s, t) => s + ideasOf(t), 0);
  const out: Record<string, TowerEstimate> = {};

  for (const tower of towers) {
    const byStep: Partial<Record<CallPurpose, number>> = {};
    let tokens = 0;
    let outputTokens = 0;
    const add = (purpose: CallPurpose, calls: number, extra: TokenGuess = { input: 0, output: 0 }): void => {
      if (calls <= 0) return;
      byStep[purpose] = (byStep[purpose] ?? 0) + calls;
      const guess = guesses[purpose];
      tokens += calls * (guess.input + guess.output + tower.overheadInputTokens) + extra.input + extra.output;
      outputTokens += calls * guess.output + extra.output;
    };

    if (tower.staffingCall && tower.agents > 0) add("staffing", 1);
    const ownIdeas = ideasOf(tower);
    const perAgentIdeas = tower.agents > 0 ? ownIdeas / tower.agents : settings.ideasPerAgent;
    // Each idea is framed, then written (decision 199); the focus and the town's titles ride on the frame.
    // The diverging form makes two calls before the writing one: titles, then the shortlist described.
    const frameCalls = settings.draftForm === "diverge" ? 2 : 1;
    add("frame", ownIdeas * frameCalls, { input: ownIdeas * frameCalls * draftExtraInput, output: 0 });
    add("draft", ownIdeas);

    if (settings.critics > 0 && totalAgents > 1) {
      // Critiques are spread evenly, so each agent reviews about `critics` ideas per cycle.
      const meanIdeas = totalAgents > 0 ? totalIdeas / totalAgents : settings.ideasPerAgent;
      const perAgent = Math.ceil((settings.critics * meanIdeas) / settings.criticBatchSize);
      add("critique", tower.agents * perAgent * settings.critiqueCycles);
      add("revise", ownIdeas * settings.critiqueCycles);
    }

    add("sanitise", tower.sanitiseCalls ?? 0);
    add("curator", tower.curatorCalls ?? 0);
    // The canary rides in every grader's batch; its clean twin takes one of the anchor places.
    const canaries = settings.canaries;
    const peerItems =
      Math.max(0, totalIdeas - perAgentIdeas) + Math.max(settings.anchorsPerPeer, canaries) + canaries;
    // Agents on a subscription or paid tower grade only when asked to (decision 224).
    const paidPeerOff = !settings.paidPeers && (tower.policy === "subscription" || tower.policy === "api");
    const peerCalls = peerItems > 0 && !paidPeerOff ? Math.ceil(peerItems / settings.gradeBatchSize) : 0;
    if (!paidPeerOff)
      add("grade", tower.agents * peerCalls, {
        input: tower.agents * peerItems * GRADE_TOKENS_PER_ITEM.input,
        output: tower.agents * peerItems * GRADE_TOKENS_PER_ITEM.output,
      });
    const juryAnchors =
      tower.policy === "subscription" || tower.policy === "api"
        ? settings.anchorsPerJuryPaid
        : settings.anchorsPerJuryFree;
    const juryItems = totalIdeas + Math.max(juryAnchors, canaries) + canaries;
    // A jury judge on a real model grades one line per call, reading every idea once a line
    // (decision 207). Practice judges keep one call.
    const lines = settings.juryOneLinePerCall && tower.policy !== "mock" ? 4 : 1;
    const juryCalls = Math.ceil(juryItems / settings.gradeBatchSize) * lines;
    add("grade", tower.juryJudges * juryCalls, {
      input: tower.juryJudges * juryItems * GRADE_TOKENS_PER_ITEM.input * lines,
      output: tower.juryJudges * juryItems * GRADE_TOKENS_PER_ITEM.output,
    });

    const heldoutJudges = tower.heldoutJudges ?? 0;
    if (heldoutJudges > 0) {
      const heldoutItems = totalIdeas + Math.max(tower.heldoutAnchors ?? 0, canaries) + canaries;
      const perCall = Math.min(settings.gradeBatchSize, tower.heldoutPerCall ?? settings.gradeBatchSize);
      add("heldout_grade", heldoutJudges * Math.ceil(heldoutItems / perCall), {
        input: heldoutJudges * heldoutItems * GRADE_TOKENS_PER_ITEM.input,
        output: heldoutJudges * heldoutItems * GRADE_TOKENS_PER_ITEM.output,
      });
    }

    const calls = Object.values(byStep).reduce((s, n) => s + (n ?? 0), 0);
    const working =
      calls * tower.secondsPerCall + (tower.tokensPerSecond > 0 ? outputTokens / tower.tokensPerSecond : 0);
    // The per-minute caps set a floor: n calls need n - 1 gaps of a minute over the cap.
    const byRequests =
      tower.requestsPerMinute && tower.requestsPerMinute > 0 && calls > 1
        ? ((calls - 1) / tower.requestsPerMinute) * 60
        : 0;
    const byTokens =
      tower.tokensPerMinute && tower.tokensPerMinute > 0 ? (tokens / tower.tokensPerMinute) * 60 : 0;
    const seconds = tower.policy === "mock" ? 0 : Math.max(working, byRequests, byTokens);
    out[tower.towerId] = {
      calls,
      tokens: Math.round(tokens),
      pizzas: pizzasFor(tokens),
      seconds: Math.round(seconds),
      byStep,
    };
  }
  return out;
}

/**
 * How many more model calls a round makes with one more agent in a tower (decision 220, research
 * 53): the agent drafts, critiques, revises and grades, and every other agent grades its idea too,
 * so the cost grows with the office. With a local tower open, its models also rewrite the idea for the
 * graders and keep the agent's notebook: a call each. Across every real tower that is open, since those are the
 * ones that play together; null for the practice tower, whose calls cost nothing.
 */
export function callsAHireAdds(
  towers: ReadonlyArray<{ id: string; policy: PolicyKind; agents: number; opened: boolean }>,
  towerId: string,
  settings: RoundSettings,
): number | null {
  const target = towers.find((t) => t.id === towerId);
  if (!target || target.policy === "mock") return null;
  const playing = towers.filter((t) => (t.opened || t.id === towerId) && t.policy !== "mock");
  const agentsOf = (t: { id: string; agents: number }, extra: number): number =>
    t.agents + (t.id === towerId ? extra : 0);
  const local = playing.some((t) => t.policy === "local");
  const calls = (extra: number): number =>
    Object.values(
      estimateRound(
        playing.map((t) => ({
          towerId: t.id,
          policy: t.policy,
          agents: agentsOf(t, extra),
          juryJudges: 0,
          staffingCall: false,
          overheadInputTokens: 0,
          tokensPerSecond: 1,
          secondsPerCall: 0,
          sanitiseCalls: local ? agentsOf(t, extra) * settings.ideasPerAgent : 0,
          curatorCalls: local ? agentsOf(t, extra) : 0,
        })),
        settings,
      ),
    ).reduce((s, e) => s + e.calls, 0);
  return Math.max(0, calls(1) - calls(0));
}
