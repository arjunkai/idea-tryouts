import type { CallPurpose, WorldState } from "@agent-city/shared";
import { gradesHidden } from "@agent-city/shared";
import type { Statement } from "better-sqlite3";
import type { Sqlite } from "./db";
import { HELDOUT_PROMPT_VERSION } from "./round/heldout";

/**
 * What each model call was asked and what came back, for the Calls page (decision 280). A store
 * beside `response_cache`, never part of the event log: fixtures and replays are built from
 * events, `rebuild` must not need it, and losing it changes nothing in the world. Capped at the
 * last `TRANSCRIPT_KEEP` calls, each text field at `TRANSCRIPT_FIELD_MAX` characters.
 *
 * The rules that keep it safe run when a transcript is written, so nothing that must stay hidden
 * is ever stored: a held-out judge's wording never is (only that the call happened), and every
 * API key, and anything shaped like one, is replaced. Grades of a round whose grades are hidden
 * for blind marking are held back when read (`transcriptView`).
 */

export const TRANSCRIPT_KEEP = 2000;
export const TRANSCRIPT_FIELD_MAX = 64_000;

/** Purposes whose wording is never stored: the held-out judges' phrasing stays hidden. */
const NEVER_STORED: ReadonlySet<CallPurpose> = new Set(["heldout_grade"]);
/**
 * A held-out judge is also known by its prompt's version: the before-and-after measure grades with
 * the held-out phrasing under the purpose `grade` (the review of decision 280).
 */
function heldOut(purpose: CallPurpose, template: string): boolean {
  return NEVER_STORED.has(purpose) || template === HELDOUT_PROMPT_VERSION;
}
/** Purposes whose answer is a grade or a verdict on an idea: held back while the round's grades hide. */
const GRADING: ReadonlySet<CallPurpose> = new Set([
  "grade",
  "eval",
  "checklist",
  "checklist_reason",
  "head_to_head",
]);

/** Things shaped like keys or bearer tokens, replaced even when the key is not one the app knows. */
const KEY_SHAPES: readonly RegExp[] = [
  /\b(?:sk|gsk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bnvapi-[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /([?&](?:key|api_key|apikey|token)=)[^&\s"']+/gi,
];

export const HIDDEN_KEY = "[key removed]";

/** Every known secret, then every key-shaped string, replaced; a field capped at the limit. */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join(HIDDEN_KEY);
  for (const shape of KEY_SHAPES)
    out = out.replace(shape, (match, prefix) =>
      typeof prefix === "string" && match.startsWith(prefix) ? `${prefix}${HIDDEN_KEY}` : HIDDEN_KEY,
    );
  return out.length > TRANSCRIPT_FIELD_MAX
    ? `${out.slice(0, TRANSCRIPT_FIELD_MAX)}\n[cut at 64,000 characters]`
    : out;
}

export interface TranscriptEntry {
  callId: string;
  attempt: number;
  purpose: CallPurpose;
  template: string;
  roundId: string | null;
  system: string;
  prompt: string;
  /** The answer as the provider gave it, as JSON text; null when there was none. */
  answer: string | null;
  error: string | null;
  cached: boolean;
  /** Wall-clock time, for pruning only; never read from the world's clock, which a read would move. */
  at?: number;
}

export interface TranscriptRow {
  callId: string;
  attempt: number;
  purpose: CallPurpose;
  template: string;
  roundId: string | null;
  system: string | null;
  prompt: string | null;
  answer: string | null;
  error: string | null;
  cached: boolean;
  /** Why some text is not shown, in plain words; null when all of it is. */
  withheld: "heldout" | "grades_hidden" | null;
  at: number;
}

export class TranscriptStore {
  private readonly insert: Statement<unknown[]>;
  private readonly select: Statement<unknown[]>;
  private readonly prune: Statement<unknown[]>;
  private readonly wipe: Statement<unknown[]>;
  private readonly dropCall: Statement<unknown[]>;
  private writes = 0;
  private readonly secrets: string[];

  /** A key saved while the server runs (decision 428): hidden from every transcript from now on. */
  addSecret(secret: string): void {
    if (secret.length >= 8 && !this.secrets.includes(secret)) this.secrets.push(secret);
  }

  constructor(sqlite: Sqlite, secrets: readonly string[] = []) {
    this.secrets = [...secrets];
    this.insert = sqlite.prepare<unknown[]>(
      "INSERT OR REPLACE INTO call_transcripts (call_id, attempt, purpose, template, round_id, system, prompt, answer, error, cached, heldout, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    this.select = sqlite.prepare<unknown[]>(
      "SELECT call_id, attempt, purpose, template, round_id, system, prompt, answer, error, cached, heldout, created_at FROM call_transcripts WHERE call_id = ? ORDER BY attempt",
    );
    this.prune = sqlite.prepare<unknown[]>(
      "DELETE FROM call_transcripts WHERE call_id NOT IN (SELECT call_id FROM call_transcripts GROUP BY call_id ORDER BY MAX(created_at) DESC LIMIT ?)",
    );
    this.wipe = sqlite.prepare<unknown[]>("DELETE FROM call_transcripts");
    this.dropCall = sqlite.prepare<unknown[]>("DELETE FROM call_transcripts WHERE call_id = ?");
  }

  /** Store one attempt. A held-out judge's call keeps no text at all. */
  record(entry: TranscriptEntry): void {
    const heldout = heldOut(entry.purpose, entry.template);
    // A call id seen again (another process, another run) starts its record afresh: no earlier try may sit beside it.
    if (entry.attempt === 1) this.dropCall.run(entry.callId);
    const s = (text: string | null): string | null =>
      heldout || text === null ? null : scrub(text, this.secrets);
    this.insert.run(
      entry.callId,
      entry.attempt,
      entry.purpose,
      entry.template,
      entry.roundId,
      s(entry.system),
      s(entry.prompt),
      s(entry.answer),
      // A provider's error can echo a URL with a key in it.
      entry.error === null ? null : scrub(entry.error, this.secrets),
      entry.cached ? 1 : 0,
      heldout ? 1 : 0,
      entry.at ?? Date.now(),
    );
    // Pruning every fiftieth write keeps the cap without a delete on every call.
    this.writes += 1;
    if (this.writes % 50 === 0) this.prune.run(TRANSCRIPT_KEEP);
  }

  /** Every stored attempt of one call, oldest first; empty when it was never kept or was pruned. */
  read(callId: string): Array<Omit<TranscriptRow, "withheld"> & { heldout: boolean }> {
    const rows = this.select.all(callId) as Array<{
      call_id: string;
      attempt: number;
      purpose: CallPurpose;
      template: string;
      round_id: string | null;
      system: string | null;
      prompt: string | null;
      answer: string | null;
      error: string | null;
      cached: number;
      heldout: number;
      created_at: number;
    }>;
    return rows.map((r) => ({
      callId: r.call_id,
      attempt: r.attempt,
      purpose: r.purpose,
      template: r.template,
      roundId: r.round_id,
      system: r.system,
      prompt: r.prompt,
      answer: r.answer,
      error: r.error,
      cached: r.cached === 1,
      heldout: r.heldout === 1,
      at: r.created_at,
    }));
  }

  pruneNow(): void {
    this.prune.run(TRANSCRIPT_KEEP);
  }

  clear(): void {
    this.wipe.run();
  }
}

/** What went wrong and nothing else: a provider's own text may repeat the answer it turned down. */
const WHY =
  /rate.?limited|free allowance|too large for|refused (?:the|this) key|out of credit|didn't fit the form|validate JSON|turned the request down|having trouble|Couldn't reach|isn't running|took too long/i;
const whyFailed = (error: string | null): string | null =>
  error === null ? null : (WHY.exec(error)?.[0] ?? null);

/**
 * A stored attempt as the page may show it. A held-out call shows nothing but that it happened;
 * a grading call of a round whose grades are hidden for blind marking (decision 221) shows what it
 * was asked but not what came back, until the grades show.
 */
export function transcriptView(
  state: WorldState,
  row: Omit<TranscriptRow, "withheld"> & { heldout: boolean },
): TranscriptRow {
  const { heldout, ...rest } = row;
  if (heldout || heldOut(row.purpose, row.template))
    return {
      ...rest,
      system: null,
      prompt: null,
      answer: null,
      error: whyFailed(row.error),
      withheld: "heldout",
    };
  if (GRADING.has(row.purpose) && row.roundId !== null && gradesHidden(state, row.roundId))
    return { ...rest, answer: null, error: whyFailed(row.error), withheld: "grades_hidden" };
  return { ...rest, withheld: null };
}
