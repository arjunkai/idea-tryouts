import {
  type AppEvent,
  applyEvent,
  EVENT_PAYLOADS,
  EVENT_SCHEMA_VERSION,
  type EventType,
  initialState,
  letterToPoints,
  type NewEvent,
  parsePayload,
  totalTokens,
  type WorldState,
} from "@agent-city/shared";
import { eq, sql } from "drizzle-orm";
import type { Clock } from "./clock";
import {
  events,
  type OpenDb,
  PROJECTION_TABLES,
  projAgents,
  projCalls,
  projGrades,
  projIdeas,
  projRounds,
  projTowers,
} from "./db";
import type { KeptState } from "./kept-state";
import { CannotSave, DamagedEntry, type TroubleKind, troubleKind } from "./trouble";

/**
 * The event store. `append` validates the payload, writes the event and
 * updates the SQL read models in one transaction, then applies the event to
 * the in-memory world state and tells subscribers.
 *
 * Nothing else writes to the world. `npm run rebuild` clears the read models
 * and replays the log through the same projector.
 */

type Listener = (event: AppEvent) => void;

/** Events past the kept state before a start writes a new one. */
const KEEP_AFTER = 100;

interface EventRow {
  seq: number;
  ts: number;
  round_id: string | null;
  type: string;
  actor_id: string | null;
  tower_id: string | null;
  payload: string;
  v: number;
}

function payloadOf(row: EventRow): unknown {
  try {
    return JSON.parse(row.payload);
  } catch (err) {
    throw new DamagedEntry(row.seq, err);
  }
}

function rowToEvent(row: EventRow): AppEvent {
  return {
    seq: row.seq,
    ts: row.ts,
    roundId: row.round_id,
    type: row.type as EventType,
    actorId: row.actor_id,
    towerId: row.tower_id,
    v: row.v,
    payload: payloadOf(row),
  } as AppEvent;
}

export class EventStore {
  readonly state: WorldState;
  /** How many events this start applied: all of them, or those after a kept state. */
  readonly replayed: number;
  private readonly listeners = new Set<Listener>();
  private seq = 0;
  /** Why the last event couldn't be saved; null once one has been again. */
  trouble: TroubleKind | null = null;
  private readonly troubleListeners = new Set<(kind: TroubleKind | null) => void>();

  constructor(
    private readonly open: OpenDb,
    private readonly clock: Clock,
    kept?: KeptState,
  ) {
    const from = kept?.read(open) ?? null;
    this.state = from?.state ?? initialState();
    this.seq = from?.seq ?? 0;
    const events = this.since(this.seq);
    for (const event of events) {
      // Passed over, a round whose end had one wrong letter came back as stopped, and that was then saved.
      if (!Object.hasOwn(EVENT_PAYLOADS, event.type)) throw new DamagedEntry(event.seq);
      applyEvent(this.state, event);
      this.seq = event.seq;
    }
    this.replayed = events.length;
    // Now, while the state is the log's and nothing else's. A few events more are not worth a write.
    if (events.length >= KEEP_AFTER) kept?.write(open, this.seq, this.state);
  }

  /**
   * Append one event. Throws on an invalid payload: that is a bug in the caller. Throws `CannotSave` when the
   * disk won't take it, and then nothing has happened: not in the file, not in the state, nobody told.
   */
  append(input: NewEvent): AppEvent {
    const payload = parsePayload(input.type, input.payload);
    const event = {
      seq: this.seq + 1,
      ts: this.clock.now(),
      roundId: input.roundId ?? null,
      type: input.type,
      actorId: input.actorId ?? null,
      towerId: input.towerId ?? null,
      v: EVENT_SCHEMA_VERSION,
      payload,
    } as AppEvent;
    this.save(event);
    this.seq = event.seq;
    applyEvent(this.state, event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (a closed socket) must never break the log.
      }
    }
    return event;
  }

  private save(event: AppEvent): void {
    const { sqlite } = this.open;
    const write = sqlite.transaction(() => {
      this.open.db
        .insert(events)
        .values({
          seq: event.seq,
          ts: event.ts,
          roundId: event.roundId,
          type: event.type,
          actorId: event.actorId,
          towerId: event.towerId,
          payload: JSON.stringify(event.payload),
          v: event.v,
        })
        .run();
      this.project(event);
    });
    // What a person did is on the disk itself before they are told it is saved: a power cut a moment later can
    // take the last events otherwise, since SQLite leaves them with Windows for a while. The rest can be made again.
    const byHand = event.actorId === "user" && !sqlite.inTransaction;
    try {
      if (byHand) sqlite.pragma("synchronous = FULL");
      write();
    } catch (err) {
      const kind = troubleKind(err);
      if (kind === null) throw err;
      this.noteTrouble(kind);
      throw new CannotSave(kind, err);
    } finally {
      if (byHand) sqlite.pragma("synchronous = NORMAL");
    }
    this.noteTrouble(null);
  }

  private noteTrouble(kind: TroubleKind | null): void {
    if (this.trouble === kind) return;
    this.trouble = kind;
    for (const listener of this.troubleListeners) listener(kind);
  }

  /** Told when saving stops working, and when it works again. */
  onTrouble(listener: (kind: TroubleKind | null) => void): () => void {
    this.troubleListeners.add(listener);
    return () => this.troubleListeners.delete(listener);
  }

  /** Whether the disk takes a write again, asked with one that is no event and is taken out at once. */
  canSave(): boolean {
    try {
      this.open.sqlite.transaction(() => {
        this.open.sqlite
          .prepare("INSERT OR REPLACE INTO response_cache VALUES ('can-save', '', '', '', '', ?, '{}', 0)")
          .run("x".repeat(65_536));
      })();
      this.open.sqlite.prepare("DELETE FROM response_cache WHERE key = 'can-save'").run();
    } catch (err) {
      this.noteTrouble(troubleKind(err) ?? "disk");
      return false;
    }
    this.noteTrouble(null);
    return true;
  }

  appendAll(inputs: readonly NewEvent[]): AppEvent[] {
    return inputs.map((input) => this.append(input));
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get lastSeq(): number {
    return this.seq;
  }

  all(): AppEvent[] {
    const rows = this.open.sqlite.prepare("SELECT * FROM events ORDER BY seq").all() as EventRow[];
    return rows.map(rowToEvent);
  }

  since(seq: number): AppEvent[] {
    const rows = this.open.sqlite
      .prepare("SELECT * FROM events WHERE seq > ? ORDER BY seq")
      .all(seq) as EventRow[];
    return rows.map(rowToEvent);
  }

  forRound(roundId: string): AppEvent[] {
    const rows = this.open.sqlite
      .prepare("SELECT * FROM events WHERE round_id = ? ORDER BY seq")
      .all(roundId) as EventRow[];
    return rows.map(rowToEvent);
  }

  /**
   * The events of the given types, in order, read through the type index: what a scan for a few kinds
   * of event should use instead of `all()`, which parses the whole log (about a second at 24 rounds,
   * and growing with every round; the audit of 2026-12-20).
   */
  ofTypes(types: readonly EventType[]): AppEvent[] {
    if (types.length === 0) return [];
    const rows = this.open.sqlite
      .prepare<unknown[]>(
        `SELECT * FROM events WHERE type IN (${types.map(() => "?").join(", ")}) ORDER BY seq`,
      )
      .all(...types) as EventRow[];
    return rows.map(rowToEvent);
  }

  /** One actor's events of the given types, in order: an agent's notebook history, say. */
  forActor(actorId: string, types: readonly EventType[]): AppEvent[] {
    if (types.length === 0) return [];
    const rows = this.open.sqlite
      .prepare<unknown[]>(
        `SELECT * FROM events WHERE actor_id = ? AND type IN (${types.map(() => "?").join(", ")}) ORDER BY seq`,
      )
      .all(actorId, ...types) as EventRow[];
    return rows.map(rowToEvent);
  }

  /** Clear the read models and replay the whole log through the projector. */
  rebuildProjections(): { events: number } {
    const all = this.all();
    this.open.sqlite.transaction(() => {
      for (const table of PROJECTION_TABLES) this.open.sqlite.prepare(`DELETE FROM ${table}`).run();
      for (const event of all) this.project(event);
    })();
    return { events: all.length };
  }

  /** Every read model as plain rows, for the rebuild test. */
  dumpProjections(): Record<string, unknown[]> {
    const out: Record<string, unknown[]> = {};
    for (const table of PROJECTION_TABLES) {
      out[table] = this.open.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
    }
    return out;
  }

  /** The SQL read models. Runs inside the append transaction. */
  private project(event: AppEvent): void {
    const { db } = this.open;
    switch (event.type) {
      case "tower.founded":
        db.insert(projTowers)
          .values({
            towerId: event.towerId as string,
            name: event.payload.name,
            status: "open",
            reason: "",
            backAt: null,
          })
          .onConflictDoUpdate({ target: projTowers.towerId, set: { name: event.payload.name } })
          .run();
        break;
      case "tower.status_changed":
        db.update(projTowers)
          .set({ status: event.payload.status, reason: event.payload.reason, backAt: event.payload.backAt })
          .where(eq(projTowers.towerId, event.towerId as string))
          .run();
        break;
      case "staff.hired":
        db.insert(projAgents)
          .values({
            agentId: event.actorId as string,
            towerId: event.towerId as string,
            name: event.payload.profile.name,
            level: event.payload.profile.level,
            xp: 0,
            money: 0,
          })
          .onConflictDoNothing()
          .run();
        break;
      case "staff.hire_undone":
        db.delete(projAgents)
          .where(eq(projAgents.agentId, event.actorId as string))
          .run();
        break;
      case "xp.gained":
        db.update(projAgents)
          .set({ xp: sql`${projAgents.xp} + ${Math.round(event.payload.amount)}` })
          .where(eq(projAgents.agentId, event.actorId as string))
          .run();
        break;
      case "payment.made":
        db.update(projAgents)
          .set({ money: sql`${projAgents.money} + ${Math.round(event.payload.amount)}` })
          .where(eq(projAgents.agentId, event.actorId as string))
          .run();
        break;
      case "agent.level_up":
        db.update(projAgents)
          .set({ level: event.payload.level })
          .where(eq(projAgents.agentId, event.actorId as string))
          .run();
        break;
      case "round.started":
        db.insert(projRounds)
          .values({
            roundId: event.roundId as string,
            number: event.payload.number,
            briefId: event.payload.briefId,
            brief: event.payload.brief,
            status: "running",
            league: event.payload.league,
            startedAt: event.ts,
            finishedAt: null,
            winnerIdeaId: null,
            ideas: 0,
          })
          .run();
        break;
      case "round.finished":
        db.update(projRounds)
          .set({
            status: "finished",
            finishedAt: event.ts,
            winnerIdeaId: event.payload.summary.winnerIdeaId,
            ideas: event.payload.summary.ideas,
          })
          .where(eq(projRounds.roundId, event.roundId as string))
          .run();
        break;
      case "round.aborted":
        db.update(projRounds)
          .set({ status: "aborted", finishedAt: event.ts })
          .where(eq(projRounds.roundId, event.roundId as string))
          .run();
        break;
      case "idea.drafted": {
        const round = db
          .select({ briefId: projRounds.briefId })
          .from(projRounds)
          .where(eq(projRounds.roundId, event.roundId as string))
          .get();
        db.insert(projIdeas)
          .values({
            ideaId: event.payload.ideaId,
            roundId: event.roundId as string,
            briefId: round?.briefId ?? "",
            towerId: event.towerId as string,
            agentId: event.actorId as string,
            title: event.payload.idea.title,
            category: event.payload.idea.category,
            mock: event.payload.mock ? 1 : 0,
            mergedInto: null,
            flagged: 0,
            overall: null,
            letter: null,
            band: null,
            inTopGroup: 0,
            status: "none",
            vote: "none",
            createdAt: event.ts,
          })
          .run();
        break;
      }
      case "idea.merged":
        db.update(projIdeas)
          .set({ mergedInto: event.payload.intoIdeaId })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "idea.revised":
        db.update(projIdeas)
          .set({ title: event.payload.idea.title, category: event.payload.idea.category })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "idea.sanitised":
        db.update(projIdeas)
          .set({ flagged: event.payload.flagged ? 1 : 0 })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "idea.scored":
        db.update(projIdeas)
          .set({
            overall: event.payload.score.overall,
            letter: event.payload.score.letter,
            band: event.payload.score.band,
            inTopGroup: event.payload.score.inTopGroup ? 1 : 0,
          })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "idea.status_changed":
        db.update(projIdeas)
          .set({ status: event.payload.status })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "user.voted":
        db.update(projIdeas)
          .set({ vote: event.payload.vote })
          .where(eq(projIdeas.ideaId, event.payload.ideaId))
          .run();
        break;
      case "grade.given": {
        const target = event.payload.target;
        const g = event.payload.grades;
        db.insert(projGrades)
          .values({
            seq: event.seq,
            roundId: event.roundId,
            graderId: event.actorId as string,
            graderKind: event.payload.graderKind,
            targetKind: target.kind,
            targetId:
              target.kind === "idea"
                ? target.ideaId
                : target.kind === "anchor"
                  ? target.anchorId
                  : target.canaryId,
            phrasing: event.payload.phrasing,
            originality: letterToPoints(g.originality.letter),
            usefulness: letterToPoints(g.usefulness.letter),
            doability: letterToPoints(g.doability.letter),
            wow: letterToPoints(g.wow.letter),
          })
          .run();
        break;
      }
      case "call.finished":
        db.insert(projCalls)
          .values({
            callId: event.payload.callId,
            ts: event.ts,
            roundId: event.roundId,
            towerId: event.towerId,
            agentId: event.actorId,
            providerId: event.payload.providerId,
            model: event.payload.model,
            purpose: event.payload.purpose,
            tokensIn:
              event.payload.usage.input + event.payload.usage.cacheRead + event.payload.usage.cacheWrite,
            tokensOut: event.payload.usage.output + event.payload.usage.reasoning,
            tokensTotal: totalTokens(event.payload.usage),
            costUsd: event.payload.costUsd,
            equivCostUsd: event.payload.equivCostUsd,
            durationMs: Math.round(event.payload.durationMs),
            cached: event.payload.cached ? 1 : 0,
            ok: 1,
          })
          .onConflictDoNothing()
          .run();
        break;
      case "call.failed":
        // A retry is recorded when it finishes; a refused call never reached the provider.
        if (event.payload.willRetry || !event.payload.started) break;
        db.insert(projCalls)
          .values({
            callId: event.payload.callId,
            ts: event.ts,
            roundId: event.roundId,
            towerId: event.towerId,
            agentId: event.actorId,
            providerId: event.payload.providerId,
            model: event.payload.model,
            purpose: event.payload.purpose,
            tokensIn: 0,
            tokensOut: 0,
            tokensTotal: 0,
            costUsd: null,
            equivCostUsd: null,
            durationMs: 0,
            cached: 0,
            ok: 0,
          })
          .onConflictDoNothing()
          .run();
        break;
      default:
        break;
    }
  }
}
