import { LAB_FAILED_MOST, type WorldState } from "@agent-city/shared";

/** Real launches come from two places, each with its own record of what went well. */
const PLACE: Record<string, string> = { kickstarter: "Kickstarter", show_hn: "Hacker News" };

/** Fewer launches than this say little: the difference between two judges is lost in chance. */
export const LAUNCHES_ENOUGH = 200;

export interface JudgeTest {
  /** How many launches each judge read. */
  items: number;
  places: string[];
  /** How often each judge put a launch that went well above one that didn't, in percent, by place. */
  rows: Array<{ name: string; shares: Array<number | "unfinished" | null> }>;
  /** The same of a guess that sees only the length of a title and its like: never under a coin's 50. */
  guess: Array<number | null>;
  /** How long it took, in minutes; null for one from before that was kept. */
  took: number | null;
}

/** "Qwen" of "Qwen checker: checklist screening". */
const judgeOf = (label: string): string => label.split(":")[0]?.replace(/ checker\b/, "") ?? label;

/** What the last test of the judges on real launches found; null when there was none. */
export function judgeTest(state: Pick<WorldState, "lab">): JudgeTest | null {
  const run = state.lab.runs.at(-1);
  const first = run?.setups[0];
  if (!run || !first) return null;
  const sources = [...new Set(run.setups.map((s) => s.source))];
  const of = (label: string, source: string) =>
    run.setups.find((s) => s.source === source && s.label === label);
  return {
    items: run.setups.filter((s) => s.label === first.label).reduce((n, s) => n + s.items, 0),
    places: sources.map((s) => PLACE[s] ?? s),
    rows: [...new Set(run.setups.map((s) => s.label))].map((label) => ({
      name: judgeOf(label),
      shares: sources.map((source) => {
        const s = of(label, source);
        if (!s) return null;
        // Too many of its answers never came: what is left of them is no measure (decision 291).
        if ((s.failedShare ?? 0) > LAB_FAILED_MOST) return "unfinished";
        return s.auc.value === null ? null : Math.round(s.auc.value * 100);
      }),
    })),
    guess: sources.map((source) => {
      const value = run.setups.find((s) => s.source === source)?.baselineAuc.value ?? null;
      return value === null ? null : Math.round(Math.max(0.5, value) * 100);
    }),
    took: run.startedAt === undefined ? null : Math.max(1, Math.round((run.at - run.startedAt) / 60_000)),
  };
}

/**
 * The minutes a job has left: at the pace it has gone so far, once a twentieth of it is done; before that, what was
 * expected of it.
 */
export function minutesToGo(
  share: number,
  startedAt: number | null,
  now: number,
  expected: number | null,
): number | null {
  if (share >= 0.05 && startedAt !== null) return ((now - startedAt) / 60_000) * ((1 - share) / share);
  return expected === null ? null : expected * (1 - share);
}
