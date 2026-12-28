import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * SQLite through better-sqlite3 and Drizzle. One append-only `events` table
 * is the source of truth; the `proj_*` tables are read models rebuilt from
 * it; `response_cache` is the call function's cache (not derived from
 * events, never rebuilt).
 */

export const events = sqliteTable(
  "events",
  {
    seq: integer("seq").primaryKey(),
    ts: integer("ts").notNull(),
    roundId: text("round_id"),
    type: text("type").notNull(),
    actorId: text("actor_id"),
    towerId: text("tower_id"),
    payload: text("payload").notNull(),
    v: integer("v").notNull(),
  },
  (t) => [index("events_round").on(t.roundId), index("events_type").on(t.type)],
);

export const projCalls = sqliteTable(
  "proj_calls",
  {
    callId: text("call_id").primaryKey(),
    ts: integer("ts").notNull(),
    roundId: text("round_id"),
    towerId: text("tower_id"),
    agentId: text("agent_id"),
    providerId: text("provider_id").notNull(),
    model: text("model").notNull(),
    purpose: text("purpose").notNull(),
    tokensIn: integer("tokens_in").notNull(),
    tokensOut: integer("tokens_out").notNull(),
    tokensTotal: integer("tokens_total").notNull(),
    costUsd: real("cost_usd"),
    equivCostUsd: real("equiv_cost_usd"),
    durationMs: integer("duration_ms").notNull(),
    cached: integer("cached").notNull(),
    ok: integer("ok").notNull(),
  },
  (t) => [index("calls_tower_ts").on(t.towerId, t.ts), index("calls_round").on(t.roundId)],
);

export const projIdeas = sqliteTable(
  "proj_ideas",
  {
    ideaId: text("idea_id").primaryKey(),
    roundId: text("round_id").notNull(),
    briefId: text("brief_id").notNull(),
    towerId: text("tower_id").notNull(),
    agentId: text("agent_id").notNull(),
    title: text("title").notNull(),
    category: text("category").notNull(),
    mock: integer("mock").notNull(),
    mergedInto: text("merged_into"),
    flagged: integer("flagged").notNull(),
    overall: real("overall"),
    letter: text("letter"),
    band: text("band"),
    inTopGroup: integer("in_top_group").notNull(),
    status: text("status").notNull(),
    vote: text("vote").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("ideas_round").on(t.roundId), index("ideas_brief").on(t.briefId)],
);

export const projRounds = sqliteTable("proj_rounds", {
  roundId: text("round_id").primaryKey(),
  number: integer("number").notNull(),
  briefId: text("brief_id").notNull(),
  brief: text("brief").notNull(),
  status: text("status").notNull(),
  league: text("league").notNull(),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
  winnerIdeaId: text("winner_idea_id"),
  ideas: integer("ideas").notNull(),
});

export const projGrades = sqliteTable(
  "proj_grades",
  {
    seq: integer("seq").primaryKey(),
    roundId: text("round_id"),
    graderId: text("grader_id").notNull(),
    graderKind: text("grader_kind").notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    phrasing: text("phrasing").notNull(),
    originality: real("originality").notNull(),
    usefulness: real("usefulness").notNull(),
    doability: real("doability").notNull(),
    wow: real("wow").notNull(),
  },
  (t) => [index("grades_grader").on(t.graderId), index("grades_target").on(t.targetId)],
);

export const projTowers = sqliteTable("proj_towers", {
  towerId: text("tower_id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  reason: text("reason").notNull(),
  backAt: integer("back_at"),
});

export const projAgents = sqliteTable("proj_agents", {
  agentId: text("agent_id").primaryKey(),
  towerId: text("tower_id").notNull(),
  name: text("name").notNull(),
  level: integer("level").notNull(),
  xp: integer("xp").notNull(),
  money: integer("money").notNull(),
});

export const responseCache = sqliteTable("response_cache", {
  key: text("key").primaryKey(),
  providerId: text("provider_id").notNull(),
  model: text("model").notNull(),
  purpose: text("purpose").notNull(),
  template: text("template").notNull(),
  response: text("response").notNull(),
  usage: text("usage").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const PROJECTION_TABLES = [
  "proj_calls",
  "proj_ideas",
  "proj_rounds",
  "proj_grades",
  "proj_towers",
  "proj_agents",
] as const;

const DDL = `
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, round_id TEXT, type TEXT NOT NULL,
  actor_id TEXT, tower_id TEXT, payload TEXT NOT NULL, v INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_round ON events (round_id);
CREATE INDEX IF NOT EXISTS events_type ON events (type);
CREATE TABLE IF NOT EXISTS proj_calls (
  call_id TEXT PRIMARY KEY, ts INTEGER NOT NULL, round_id TEXT, tower_id TEXT, agent_id TEXT,
  provider_id TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, tokens_total INTEGER NOT NULL,
  cost_usd REAL, equiv_cost_usd REAL, duration_ms INTEGER NOT NULL, cached INTEGER NOT NULL, ok INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calls_tower_ts ON proj_calls (tower_id, ts);
CREATE INDEX IF NOT EXISTS calls_round ON proj_calls (round_id);
-- The Calls page lists the newest calls first; without this it sorted the whole table (the audit of 2026-12-20).
CREATE INDEX IF NOT EXISTS calls_ts ON proj_calls (ts);
CREATE TABLE IF NOT EXISTS proj_ideas (
  idea_id TEXT PRIMARY KEY, round_id TEXT NOT NULL, brief_id TEXT NOT NULL, tower_id TEXT NOT NULL,
  agent_id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, mock INTEGER NOT NULL,
  merged_into TEXT, flagged INTEGER NOT NULL, overall REAL, letter TEXT, band TEXT,
  in_top_group INTEGER NOT NULL, status TEXT NOT NULL, vote TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ideas_round ON proj_ideas (round_id);
CREATE INDEX IF NOT EXISTS ideas_brief ON proj_ideas (brief_id);
CREATE TABLE IF NOT EXISTS proj_rounds (
  round_id TEXT PRIMARY KEY, number INTEGER NOT NULL, brief_id TEXT NOT NULL, brief TEXT NOT NULL,
  status TEXT NOT NULL, league TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
  winner_idea_id TEXT, ideas INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS proj_grades (
  seq INTEGER PRIMARY KEY, round_id TEXT, grader_id TEXT NOT NULL, grader_kind TEXT NOT NULL,
  target_kind TEXT NOT NULL, target_id TEXT NOT NULL, phrasing TEXT NOT NULL,
  originality REAL NOT NULL, usefulness REAL NOT NULL, doability REAL NOT NULL, wow REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS grades_grader ON proj_grades (grader_id);
CREATE INDEX IF NOT EXISTS grades_target ON proj_grades (target_id);
CREATE TABLE IF NOT EXISTS proj_towers (
  tower_id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL, back_at INTEGER
);
CREATE TABLE IF NOT EXISTS proj_agents (
  agent_id TEXT PRIMARY KEY, tower_id TEXT NOT NULL, name TEXT NOT NULL, level INTEGER NOT NULL,
  xp INTEGER NOT NULL, money INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS call_transcripts (
  call_id TEXT NOT NULL, attempt INTEGER NOT NULL, purpose TEXT NOT NULL, template TEXT NOT NULL,
  round_id TEXT, system TEXT, prompt TEXT, answer TEXT, error TEXT, cached INTEGER NOT NULL,
  heldout INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (call_id, attempt)
);
CREATE INDEX IF NOT EXISTS transcripts_time ON call_transcripts (created_at);
CREATE TABLE IF NOT EXISTS response_cache (
  key TEXT PRIMARY KEY, provider_id TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  template TEXT NOT NULL, response TEXT NOT NULL, usage TEXT NOT NULL, created_at INTEGER NOT NULL
);
`;

export type Sqlite = Database.Database;
export type Db = ReturnType<typeof drizzle>;

export interface OpenDb {
  sqlite: Sqlite;
  db: Db;
  close(): void;
}

/** More texts than the app has; the few that list a varying number of ids push the oldest out. */
const STATEMENTS_KEPT = 300;

/**
 * One prepared statement for each text of SQL, used again. Every write made its own, some 1,400 a round, and what SQLite
 * took for them never went back to the computer: 7 MB a round, for as long as the server ran (decision 586). None is read
 * half-way (`iterate`), so no two uses meet.
 */
function keepStatements(sqlite: Sqlite): void {
  const prepare = sqlite.prepare.bind(sqlite) as (sql: string) => Database.Statement;
  const kept = new Map<string, Database.Statement>();
  sqlite.prepare = ((sql: string) => {
    let statement = kept.get(sql);
    if (statement) {
      kept.delete(sql);
      // Drizzle reads its rows as lists, and says so on the statement itself.
      if (statement.reader) statement.raw(false);
    } else {
      statement = prepare(sql);
      const oldest = kept.size >= STATEMENTS_KEPT ? kept.keys().next().value : undefined;
      if (oldest !== undefined) kept.delete(oldest);
    }
    kept.set(sql, statement);
    return statement;
  }) as Sqlite["prepare"];
}

/** Open (and create if needed) the database. Pass ":memory:" for tests. */
export function openDb(file: string): OpenDb {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(DDL);
  keepStatements(sqlite);
  const db = drizzle(sqlite);
  return { sqlite, db, close: () => sqlite.close() };
}

export function dbFileIn(dataDir: string): string {
  return path.join(dataDir, "agent-city.sqlite");
}
