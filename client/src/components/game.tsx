import type { Report, WorldState } from "@agent-city/shared";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { type ApiFailure, failed } from "../api";
import { formatShortDay, isoDay } from "../format";
import { world } from "../store";
import { S } from "../strings";
import { say } from "./said";

/**
 * Small pieces the game pages share: an action runner that turns a failed
 * call into a plain sentence, the XP bar, and letter stamps for reports.
 */

/** Run an API call; a failure becomes a sentence under the control that caused it. */
export function useAction(): {
  error: string | null;
  busy: boolean;
  /** `done` is said once the call went through: "Saved." */
  run: <T>(call: Promise<T | ApiFailure>, done?: string) => Promise<T | null>;
  clear: () => void;
} {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The page may be left before a slow answer: a refusal then has no form to stand in, so it is said.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // "The server isn't answering" is not true any more once it does: the line goes when the app is back.
  useEffect(() => {
    let was = world.connection;
    return world.subscribe(() => {
      const back = was !== "connected" && world.connection === "connected";
      was = world.connection;
      if (back) setError((now) => (now?.includes(S.errors.serverUnreachable) ? null : now));
    });
  }, []);
  const run = useCallback(async <T,>(call: Promise<T | ApiFailure>, done?: string): Promise<T | null> => {
    setBusy(true);
    setError(null);
    const result = await call;
    setBusy(false);
    if (failed(result)) {
      if (here.current) setError(S.errors.actionFailed(result.reason));
      else say(S.errors.actionFailed(result.reason));
      return null;
    }
    if (done) say(done);
    return result;
  }, []);
  return { error, busy, run, clear: () => setError(null) };
}

/**
 * For a form that locks what it saves (a decision record, a test's pass bar): Enter in a field does
 * not send it. In the playtest of 2026-12-22, Enter in an optional field locked a record for good,
 * twice out of twice. The button still answers Enter and Space.
 */
export function onlyByButton(e: KeyboardEvent<HTMLFormElement>): void {
  if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
}

export function ActionError({ error }: { error: string | null }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  // Brought into view: hiring without a free tower, or firing during a round, was refused in words that
  // stood below the window, and looked like a button that did nothing.
  useEffect(() => {
    if (error) ref.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return error ? (
    <p className="error" role="alert" ref={ref}>
      {error}
    </p>
  ) : null;
}

/** The season's reports, by kind. */
export function reportsOfSeason(state: WorldState, season: number): Record<Report["kind"], Report[]> {
  const out: Record<Report["kind"], Report[]> = { weekly: [], tower: [], agent_review: [], season: [] };
  for (const report of state.reports) if (report.season === season) out[report.kind].push(report);
  return out;
}

/** A short date for lists: "Nov 27". */
export function shortDate(ms: number): string {
  return formatShortDay(ms);
}

export function isoToday(): string {
  return isoDay(Date.now());
}
