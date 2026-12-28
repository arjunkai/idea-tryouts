# Architecture

How the code is laid out and why. Whoever changes the layout changes this
file with it.

Two words to know: a **tower** is an AI with its people and its building, and
the **evidence** of an idea is what the checks found about it. The pages say
"AI" and "What the checks found". A "chunk", in a comment, is one of the steps it
was built in.

## Layout

```
shared/   No I/O, no clock, no Math.random. Consumed as source (no build step).
  src/events.ts          The event catalogue (Zod), envelope, groups
  src/state.ts           World state and the one reducer, applyEvent
  src/feed.ts            Event -> feed line (milestone or detail)
  src/grades.ts          Letters, points, the office-vote combine
  src/idea.ts            Idea fields, caps, categories, the neutral template
  src/sanitise.ts        Neutral form and the rules detector (step 6b)
  src/rng.ts             Seeded RNG and streamFor(worldSeed, roundId, purpose)
  src/settings.ts        RoundSettings: every tunable number of a round
  src/estimate.ts        The pre-round usage estimate, from the round's steps
  src/payout.ts          planPayout: pay by the integrity rules, XP, moods, awards, notices
  src/game/              The game rules: balance.ts holds every number; levels, mood,
                         notebook, storyteller, seasons, town level, buildings, hiring, My ideas,
                         calendar, scene.ts (selectors for the 3D town), reduce.ts (applyGameEvent)
  src/town.ts            Town grid, lots, plots, road pathfinder
  src/schema.ts          Zod -> the JSON Schema a model is given; minimal instances for fakes
  src/domain.ts          Statuses, activity states, call purposes, data-use labels
  src/content/           Cast, traits, seeds, anchors and canaries, voices, the jury's calibration examples
  src/rubric/office-vote.ts   Phrasings P1 to P3 (rubric-v2; v1 kept for eval:rubric)
  src/rubric/checks.ts        The startup checks, apart from the letters; the panel shows them as "Missing from the pitch"
  src/rubric/levels.ts        What a letter means: a word and a sentence a level, held to the rubric by a test
  src/evidence/findings.ts    What the agents found about an idea, from the record
  src/evidence/agreement.ts   Agreement between graders per round (alpha, halves against 56%)
  src/evidence/standing.ts    Whether the office vote has earned "evidence" (decision 208)
  src/evidence/tracking.ts    What the grades track: tests, best idea, rarity (decision 209)
  src/rubric/heldout.ts       Phrasing H. Not exported from the index; see below
  src/style/             Style rules and the linter
server/
  src/app.ts             createApp: wires database, store, providers, gate, call function
  src/config.ts          Loads and validates config/*.json
  src/clock.ts           The injected clock and sleep
  src/db.ts              SQLite schema (Drizzle) and DDL
  src/store.ts           EventStore: append, projections, rebuild
  src/gate.ts            UsageGate and the dev cap
  src/call.ts            CallRunner.callModel: the one call function, and the response cache
  src/tasks.ts           Task inputs and Zod output schemas
  src/prompts.ts         Every in-game prompt, versioned
  src/providers/         types.ts, mock.ts, ollama.ts, claude-cli.ts, cloud.ts (every cloud provider,
                         through the Vercel AI SDK)
  src/round/run.ts       planRound and RoundRunner (the twelve steps)
  src/round/grading.ts   One line per call for the jury; the sanitiser's family kept off
  src/game/game.ts       Game (app.game): staff actions, towers, buildings, season end, town level
  src/game/autoplay.ts   Several rounds in a row, with its stop conditions
  src/game/balance.ts    The 30-round balance run and its pacing checks
  src/game/prompts.ts    Curator, district names, building spec
  src/game/fixtures.ts   The scripted worlds behind fixtures/events/*.jsonl
  src/game/replay.ts     Play a fixture back through a real server
  src/api/server.ts      REST and WebSocket API (Fastify)
  src/main.ts            Server entry point
  src/cli/               round, rebuild, eval-round, closest-pairs, style-calibrate, claude-check, docs-events,
                         balance, lab, fixtures, replay
  src/testing/           fake-ollama.ts, fake-claude.mjs, fake-cloud.ts, harness.ts
client/
  src/store.ts           WebSocket client; the same reducer as the server
  src/api.ts             REST calls
  src/strings.ts         Every interface string (a test lints them all)
  src/styles.css         Every size, corner, colour and time as a token at its head, then the parts (styles.test.ts refuses others)
  src/App.tsx            The frame: menu, page, what lies over every page
  src/Home.tsx           The town's page: the 3D town or its 2D map, and what lies over it
  src/pages/             Round, Board (Ideas), MyIdeas (Saved), Agents, Usage, Briefs (New round),
                         Settings, SettingsPhone, How, Lab (What the grades mean), Town (narrow windows)
  src/components/        kit.tsx (the parts every page is made of), menu.tsx, idearow.tsx, ideapage.tsx,
                         graded.tsx, person.tsx, tryout.tsx, compare.tsx, dialog.tsx, popover.tsx, ...
  src/town3d/            The 3D town, a chunk of its own
  src/phone/             The phone's page, with words and styles of its own
config/   towers, providers, cloud-providers, models and prices, usage limits, embedders, judges,
          style thresholds, round settings
data/     SQLite, dev usage counter, samples, eval reports (gitignored)
fixtures/ events/*.jsonl: recorded event logs for the 3D build, with index.json
.env      Keys for the cloud towers (never committed; .env.example lists the variables)
docs/     the guide, this page, decisions, events, grading, security
```

The evidence card, integrity checks and the Grader lab are described in
"Evidence and integrity" below, the game rules and the town in "The game
layer".

## The event store

- One append-only `events` table: `seq`, `ts`, `round_id`, `type`,
  `actor_id`, `tower_id`, `payload` (JSON), `v`. The catalogue is a Zod
  discriminated union in `shared/src/events.ts`; `docs/events.md` documents
  it with real examples.
- `EventStore.append` validates the payload, writes the event and updates
  the SQL read models (`proj_calls`, `proj_ideas`, `proj_rounds`,
  `proj_grades`, `proj_towers`, `proj_agents`) **in one transaction**, then
  applies the event to the in-memory `WorldState` and tells subscribers.
- `npm run rebuild` clears the read models and replays the log. A test
  checks a rebuild matches the live tables, and that `reduceEvents(log)`
  equals the live state.
- The dashboard gets a snapshot over the WebSocket, then every event, and
  runs the same `applyEvent`. A test checks its copy matches the server's.
- `applyEvent` mutates the state it is given (see decisions.md, 5). It is
  deterministic and does no I/O.
- The server reads usage windows (calls per hour, per week, per round)
  from `proj_calls`; everything else on screen comes from `WorldState`.

## Determinism

- All randomness comes from `streamFor(worldSeed, roundId, purpose)`. Each
  purpose has its own stream, so steps that run at the same time can't
  change each other's draws.
- No `Math.random()`, `Date.now()` or `new Date()` in simulation code. A
  test scans `shared/src`, `server/src/round`, `gate.ts`, `call.ts`,
  `store.ts`, `tasks.ts`, `prompts.ts` and `providers/mock.ts`.
- Time comes from the injected `Clock`. Tests use `fixedClock`.
- Call ids depend on what the call is (`call:<round>:<purpose>:<actor>:<n>`),
  not on finishing order. Ideas are ordered by roster, not by who finished
  first, so "the later copy" of a duplicate doesn't depend on timing.
- A fixed-seed mock round gives the same events every time; the test
  compares events with timestamps and durations removed.

## Providers

One interface for every model source (`server/src/providers/types.ts`):

```ts
interface ModelProvider {
  id: string;                 // "mock", "ollama", "claude-cli", ...
  family: ModelFamily;        // the provider's default; a model's own family is in config/models.json
  local: boolean;             // local providers are never switched off by AGENT_CITY_REAL_PROVIDERS
  health(): Promise<ProviderHealth>;
  generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult>;
  embed?(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  warm?(model: string, signal?: AbortSignal): Promise<void>;
  dispose?(): Promise<void>;
}

interface GenerateRequest {
  model: string;
  system: string;             // stable part first, so caching works
  prompt: string;             // the round-specific part
  jsonSchema: Record<string, unknown>;
  purpose: CallPurpose;
  input: unknown;             // structured inputs; the mock answers from these
  temperature?: number; numCtx?: number; seed?: number; effort?: string;
}

interface GenerateResult {
  data: unknown;              // the model's answer, NOT yet validated
  usage: TokenUsage;          // input, output, cacheRead, cacheWrite, reasoning
  costUsd: number | null;     // money actually charged
  equivCostUsd: number | null;// what a free call would have cost at API prices
  durationMs: number;
  model: string;              // the model that actually answered
}
```

Providers return the answer unvalidated, and the call function validates it
with Zod, so there is one place for validation and the retry rule. Errors are `ProviderError` with a kind (`usage_limit`,
`unavailable`, `timeout`, `provider_error`, `aborted`), a plain message
and, where it applies, the limit kind, the reset time and the tower status
to show.

| Provider | Notes |
|---|---|
| `mock` | Answers from the structured `input`, by hash: the same request always gets the same answer. Graders with fixed biases (the Mock tower's cast). Hashed bag-of-words `embed()`. Switches for failures, junk output and a usage limit. A paced mode for the first run |
| `ollama` | Native `/api/chat` with `format` (the JSON Schema), `think: false` always, `options.num_ctx` always (8192; 16384 for grading), `keep_alive: "15m"` (let go sooner when memory is short, decision 548). `/api/embed` with `embeddinggemma`, chunked past 5,000 characters. Health checks the required models and warns when one spills out of VRAM |
| `claude-cli` | `claude -p`, one process per call, no shell, a clean environment built from scratch, an empty non-git temp folder, `--safe-mode --setting-sources "" --permission-mode default --strict-mcp-config --disable-slash-commands --tools "" --no-session-persistence --system-prompt-file <file> --output-format json --json-schema <schema>`, prompt on stdin. On the person's plan never `--bare`; on their API key always, since without it Claude Code passes over the key and the plan pays (decision 629). A schema too long for a Windows command line (30,000 characters) moves into the stdin prompt. 180 s timeout, then `taskkill /T /F`. Limit messages become usage-limit hits. `readPlanUsage()` runs `claude -p "/usage"` (no model call) |
| cloud (`gemini`, `groq`, `openrouter`, `nvidia`, and the config-only entries with an adapter) | One class, `CloudProvider`, over the Vercel AI SDK v7: `generateText` with `Output.object`, the SDK's own retries off. The adapter (`google`, `groq`, `openrouter`, `openai-compatible`), base URL, key variables, data-use label and what is unverified come from `config/cloud-providers.json`. No key: health says "for lease" and no request is made. Three ways to ask for JSON (schema in the request, JSON mode with the schema in the prompt, plain text with the schema in the prompt), stepping down when a provider refuses one and remembering what worked per model. A failure is mapped by `mapCloudFailure` to a status and a back-at time. No token probabilities, so one-word calls are sampled repeatedly |

### Cloud providers

- **Keys** are read from `.env` at start (`loadDotEnv` in the entry
  points). With real providers off, no key is read at all.
- **A cloud tower is built when its key first appears** (decisions.md,
  89). Until then it is a row in Settings. If the key goes, the building
  stays and shows "for lease".
- **Tests never reach a real service**: `server/src/testing/fake-cloud.ts`
  is a `fetch` that answers in the OpenAI chat-completions and Gemini
  `generateContent` shapes, written from the providers' docs.
- **An allowance while building**: with a `data/dev-usage.json` there, real
  requests are counted per cloud provider, and the gate refuses those past
  its cap. Without the file nothing is counted. Scripted requests never are.
- **Roles**: Gemini, Groq and OpenRouter each have a jury judge that sits
  when their tower plays, and a held-out and head-to-head judge. NVIDIA
  is a tower and a head-to-head judge only. No cloud judge fills a
  checklist. No cloud tower in the config is paid today (policy `api`);
  the tests keep a made-up paid tower so that path stays covered
  (`withPaidTower` in `server/src/testing/fake-cloud.ts`).

## The call function and the response cache

`CallRunner.callModel(spec)` in `server/src/call.ts` is the only code that
calls a provider's `generate`. For each call it:

1. emits `agent.activity` (one mapping from purpose to activity state, in
   `ACTIVITY_FOR_PURPOSE`);
2. looks in the response cache;
3. asks the usage gate (every attempt asks, so retries are counted);
4. emits `call.started`, runs the provider with a timeout;
5. validates the answer with the task's Zod schema. On failure it retries
   **once** with the error appended, then gives up on that item and says so
   in a `call.failed` event;
6. records usage and cost, stores the response, emits `call.finished`.

**Cache key**: provider, model, prompt template version, system prompt,
prompt, schema, temperature, plus the caller's extra key parts. Round
generation puts the round's seed in the key, so new rounds get new ideas.
Calls that measure the graders are never served from another round: office
vote grading includes the round id (its batches contain anchors), and
anchor, canary, held-out and lab calls include the round or run id, and a `sampleIndex` for repeated samples. A test checks that an
anchor graded in two rounds makes two model calls. A cached call emits
`call.started`/`call.finished` with `cached: true` and zero usage: no
delivery, no usage.

## The usage gate

`UsageGate` in `server/src/gate.ts`. Each tower has a policy; limits come
from `config/usage-limits.json`, then the user's changes (stored as
`settings.changed` events, edited on the Usage page).

| Policy | Default limits |
|---|---|
| `subscription` (Claude CLI) | 30 calls and 200,000 tokens per round, 60 calls per hour, 300 per week, concurrency 1; reserve line: pause at 80% of the plan's week or 90% of its session |
| `api` | $0.50 per round, $2 per day, concurrency 2 |
| `free` | 20 requests per minute, 200 per day, concurrency 1. Each cloud tower has its own in `byTower`, a little under what its provider allows, or a careful guess where none is published |
| `local` | No money limit; concurrency 1, batched by model |
| `mock` | None; concurrency 4 |

- `AGENT_CITY_REAL_PROVIDERS=off` hard-disables every non-local provider
  in the gate. It is the default for tests, `npm run dev:mock`, the eval
  harness and `closest-pairs`.
- **The dev cap**, for work on the code: while `data/dev-usage.json` exists, every spawn of the
  real `claude.exe` is counted (retries included; the fake CLI never
  counts) and calls past the cap or the Sonnet cap are refused.
- **The plan's real usage** is read with `claude -p "/usage"` before each
  round and by "Test connection" (no model call, never counted, logged as
  `usage.plan_read`). The gate pauses the tower at the reserve line. If the
  text can't be parsed the reading says "Plan usage unreadable" and the
  gate falls back to its own counts; it never guesses.
- Provider-reported limits (session, week, per-model week, rate, a cloud
  tower's daily allowance, no credit) hold until the reset time or until
  the user reopens the tower, and survive a restart: the gate reads the
  last one back from the log. The app's own caps are worked out afresh on
  every call, so a tower reopens by itself when the cause has gone; a
  round cap ends with the round.
- **Short rate limits are waited out.** When a provider says "back in
  seconds", the call function puts up "short-staffed" with the back-at
  time, waits (up to 90 seconds, twice per call) and tries again, instead
  of stopping the tower for the round.
- **Per-minute limits on requests and on tokens** are paced by the gate
  before a call starts, so a tower rarely meets the provider's own limit.
- **Local queue**: one call at a time; a waiting call for the model that is
  already loaded goes first, so 8 GB never swaps models mid-step. A
  grader's batches are queued together for the same reason.
- A tower that hits a limit mid-round stops cleanly: its remaining calls
  are skipped, the others finish, and the round's summary lists it.
- Evidence-card stages never use a subscription or paid tower unless the
  user enables it for that stage (`usableSideJudges`).

## Tower status

Every tower has an explicit status, changed by `tower.status_changed`
events, with a reason and, when known, a back-at time. The dashboard shows
it as a sign with an icon and words; the 3D town will show it on the
building.

| Status | Cause | Sign |
|---|---|---|
| `open` | Working | none |
| `short_staffed` | Rate limited, back in seconds or minutes (the gate's own pacing, or a provider's 429 with a short wait) | queue outside |
| `on_break` | Subscription 5-hour window used up, or a cloud tower's daily free allowance | "Back at 15:40", counting down |
| `closed_week` | Weekly limit (or a per-model weekly limit) | "Back Monday" with the reset date |
| `budget_frozen` | The user's own cap or reserve reached (also: the dev cap, real providers off, a cloud account with no credit) | "Budget frozen" |
| `maintenance` | Provider errors or outage, or a model id the provider no longer knows | scaffolding, hard hats |
| `power_cut` | Ollama not running or model failed to load | dark windows |
| `for_lease` | No key configured (for Claude: not installed or not logged in) | "For lease" |

Reset times come from the provider where available: the CLI's limit
messages and the `/usage` reading for Claude; for cloud towers
`retry-after`, Groq's and OpenRouter's reset headers, the delay some
providers put in the error body (Gemini does), and the provider's daily reset hour
(midnight Pacific for Gemini, 00:00 UTC for OpenRouter). Otherwise the
status shows without a time, or with "a day at most". The user can reopen
a paused tower once the cause is fixed (Usage and Settings pages); the
gate retries on its own after the reset time. A cloud tower that only
judges and was closed by a passing fault is given another look whenever
judges are picked.

| A cloud provider answers | Status | Back at |
|---|---|---|
| 429 with a wait of ten minutes or less | `short_staffed` | now plus the wait (a minute when none is given) |
| 429 about a daily allowance, or with a longer wait | `on_break` | the provider's time, its reset hour, or a day at most |
| 402, or 403 that mentions quota or billing | `budget_frozen` | until reopened |
| 401, or 403 otherwise | `for_lease` | until the key is fixed |
| 404 | `maintenance` (the model id may be retired) | until reopened or the next round |
| 408, 409, 425, 5xx, no answer | `maintenance`, retried once | the next round |

## Privacy

- Data-use labels live with each tower in `config/towers.json`.
- `effectiveDataUse` treats the Claude tower as "may train" until the user
  confirms their Claude privacy setting (`tower.claude.privacyConfirmed`).
- A private brief goes only to "local" and "no training" towers; the
  others are skipped before any call, with `round.tower_skipped` and a
  plain reason. The same rule drops their jury judges.
- The founder profile is private by default; the same check
  applies wherever it is sent.

## The round

`planRound` works out who can play before any event is written: health,
privacy, the real-providers switch, the plan's usage, the gate's precheck.
`RoundRunner` then runs the twelve steps in `ROUND_STEPS`: brief, staffing,
draft, duplicates, critique, revise, sanitise, vote, combine, reveal,
payout, summary. Worth knowing:

- **Leagues.** A round with only the mock tower is in the `mock` league;
  any real tower makes it `real`. Grading history is kept per league.
  Mock agents draft in a real round if the mock tower was named, but they
  never critique or grade real ideas. Mock ideas carry `mock: true` and
  must never enter a brief's pool.
- **Jury** (`config/judges.json`): `judge-qwen` and `judge-gemma` sit
  whenever Ollama is up and the league is real; `judge-claude`,
  `judge-gemini`, `judge-groq` and `judge-openrouter` only when their
  tower plays; `judge-mock` only in the mock league.
- **Cheap side work** (the "same core idea?" check, span rewrites) goes to
  the local model or the mock, never to a subscription tower. With no
  local model the middle band is left unmerged.
- **Embedder**: `embeddinggemma` when Ollama is up in a real round,
  otherwise the hashed embedder. Thresholds per embedder are in
  `config/embedders.json`; calibrate with `npm run closest-pairs`.
- **Anchors**: 2 per peer grader, 10 per free or local jury judge, 2 per
  paid one, rotated by round number. One canary a round rides with them.
- **Combine**: `combineOfficeVote` in `shared/src/grades.ts`. Graders are
  weighted equally until the held-out set passes the anchor sanity check.
- **Pay-out** follows the integrity rules ("The game layer" below).
- **A flag from the sanitiser model alone is a query, not a forfeit**
  (decisions.md, 87): the model's rewrite still replaces what the graders
  see, but pay is held back only when the rules found something.

## Evidence and integrity

What a page shows of this today is small (decision 596): `client/src/found.ts`
turns it into "What the checks found", with no evidence words and no pairs
compared. The card, the words and head-to-head below are still worked out and
kept by the server, and no page draws them.

The code:

```
shared/src/evidence/
  checklist.ts     The 29 questions, P(yes) maths, "n of m checks pass", the screening score
  stats.ts         Percentiles, Spearman, AUC, bootstrap rank groups, Bradley–Terry, the lab's baseline
  words.ts         Evidence words (strong, some, thin, none) per Decide row, with reasons
  card.ts          buildEvidenceCard(state, idea): one model for the idea card, Decide and the export
  testplans.ts     Tests T1 to T9 as data, criteria and combine, the computed result
  echo.ts          The rubric-echo check (word 5-grams and 8-grams, self-ratings)
  notebook.ts      The lesson filter and counter rule
  panel.ts         Semantic-similarity rating: anchor sets, the 25 test answers, rescale, self-test
  integrity.ts     Held-out eligibility, anchors (inflation, bias, halo, sanity), canaries, weights
  health.ts        gradingHealth(state, league): every number on the Grading health panel
server/src/
  privacy.ts               effectiveDataUse
  round/heldout.ts         The held-out judges' prompt: the only file that reads phrasing H
  round/redteam.ts         Red-team mode: a gaming world against an identical control world
  evidence/judges.ts       Which side judges may work now (never a paid tower unless enabled per stage)
  evidence/prompts.ts      Sanitiser, checklist, persona, panel answer, test plan, lab prompts (versioned)
  evidence/run.ts          EvidenceRunner: stage A (checklist, rarity, founder fit) and stage D
  evidence/panel.ts        Stage B: the customer panel and its self-test
  evidence/reference.ts    Stage B: reference cases from the local corpus
  lab/lab.ts               The Grader lab: self-test, benchmark builder, runner
  cli/lab.ts               npm run lab -- selftest|build|run
client/src/
  found.ts                 What the checks found and how an idea was made, in few words
  components/findings.tsx  The same as lines on an idea's page
  trust.ts                 "Can you trust them?" and how the judges were tested, from the log
  judgetests.ts            The one button that tests the judges, and what it says meanwhile
  pages/Lab.tsx            What the grades mean
config/   grading.default.json (ships), grading.dev.json (the build); judges.json gained
          evidenceJudges and heldoutJudges; embedders.json gained rarity and exists thresholds
data/ideabench/  raw downloads, benchmark.json, corpus.jsonl (never committed)
```

### What a round does now

Steps are still the twelve in `ROUND_STEPS`. Three of them grew:

- **Sanitise** (`sanitiseOne` in `round/run.ts`): the rubric-echo check on
  the author's raw text (echoed sentences are deleted), the rules detector
  and neutral template, then a rewrite by a model from another family and
  the rules again over its output. Emits `idea.sanitised` (with `method`),
  `idea.echo_flagged` and `idea.injection_flagged`
  (`source` is rules, model or both; `payForfeited: true`). One canary a
  round goes through the same pipeline and emits `canary.checked`.
- **Vote**: every grader's batch also carries the canary and its clean
  twin. Held-out judges (rubric phrasing H, their own prompt file) grade
  the ideas they are eligible for and emit `heldout.grade_given`. Their
  grades never enter `gradeInputs`.
- **Combine**: after the scores, `heldout.round_scored` (each idea's
  held-out overall, the gap to the office vote, the anchor sanity check)
  or `heldout.not_run` with a reason. Graders are weighted equally until
  the held-out set passes the sanity check; then
  `graderWeightsFromHeldout` supplies weights and `graders.profiled` says
  `"heldout"`.

The estimate (`shared/src/estimate.ts`) counts the sanitiser's calls and
the held-out judges' calls, so a mock round's calls still equal its
estimate.

### The evidence card

`EvidenceRunner` (`runner.evidence`) runs after `round.finished`:
`RoundRunner.run()` waits for it, `start()` (the dashboard) lets it finish
in the background and returns its promise as `evidence`. Jobs queue one at
a time. Evidence calls carry `roundId: null` and no actor (decisions.md,
43).

| Stage | Runs on | What it emits |
|---|---|---|
| A | every idea | `evidence.checklist_answered` (one one-word call per question and judge; token probabilities from Ollama, repeated samples otherwise), `evidence.rarity_scored`, and a second checklist event with `kind: "founder_fit"` when a founder profile exists |
| B | every idea | `evidence.reference_found`; `evidence.panel_scored` (quick panel on every idea, full panel on the union of the pool's top 30% by quick panel and by screening score). No persona call is made until the panel has passed its self-test |
| D | shortlisted ideas | `test_plan.created`, `evidence.reason_given` per answered check |
| C | the shortlist, or the top five of a brief's pool, when the user asks | `evidence.headtohead_scored`: every pair asked in both orders, Bradley–Terry strengths, bootstrap rank intervals and tied groups. `evidence.headtohead_offered` when a season ends: the estimate, nothing started |

Rules every stage follows, and where they live:

- **Never a subscription or paid tower** unless
  `settings["evidence.allowPaid.<stage>"]` is true: `usableSideJudges`.
  The stages are `sanitise`, `A`, `B`, `C`, `D`, `heldout` and `lab`.
- **No cloud judge fills a checklist** until the lab has measured it:
  `evidenceJudges` in config are local and practice models only. Cloud
  judges sit in `heldoutJudges` and `headToHeadJudges`.
- **Cross-family only**: `eligibleEvidenceJudges`. One family left gives
  the "thin (one judge)" reason; ideas are compared only with ideas judged
  by the same set (`judgeSetKey`, used in `card.ts`).
- **Practice ideas** get practice judges and a practice pool. They never
  enter a real pool, and every row of their card reads "none" with the
  reason "Practice judges".
- **Pools**: `poolOf(state, idea)` is the same brief, real ideas, not
  merged. A percentile is shown from five comparable ideas up.

`buildEvidenceCard(state, idea)` turns all of this into rows with an
evidence word and reasons. An idea's page reads it (`client/src/found.ts`) and says what
the checks said.

### Stage C: head-to-head

`shared/src/evidence/headtohead.ts` holds the rules as pure functions and
`server/src/evidence/headtohead.ts` makes the calls.

- **Which ideas** (`headToHeadField`): the shortlist when it has two or
  more; otherwise the top five of one brief's pool by screening score,
  with a lone shortlisted idea kept in. Real and practice ideas never
  share a tournament.
- **Which judges** (`pickHeadToHeadJudges`): from a family other than
  every author's; the one or two best measured judges; until any is
  measured, the first cloud judge in `headToHeadJudges` that has a key,
  else the local pair. A private brief's ideas go only to towers that may
  see them.
- **Which pairs** (`nextPairs`, `pairBudget`): neighbours in the
  screening order, then the pairs whose current ranks are closest, up to
  min(all pairs, twice the ideas).
- **Both orders**: `resolveBothOrders` makes a contradiction a tie and a
  flip. A judge's flips are counted once per pair in
  `state.headToHead.flips` and shown on the Grading health panel.
- **What is shown**: `buildEvidenceCard` hands a page the win share and
  group only for a measured judge, or on a practice idea. Otherwise the
  row says "Head-to-head not shown: judge not yet measured".
- **When**: `POST /api/evidence/headtohead`, which no page calls
  yet; `GET` on the same address gives the estimate. Answers are cached by the two ideas' text, so a rerun is free.

### Decision records and test logs

`POST /api/ideas/:id/tests/start` can carry the owner's own guess, which is
saved as the record. The reducer ignores a second `decision.recorded` for the same idea:
the record is locked. `test.started` locks the pass bar (criteria come
from the library, plus the one typed number for T2 and T3);
`test.result_logged` carries the locked criteria with counts filled in and
a result computed by `testResult`. The API never accepts a result or a
bar from the client.

### The Grader lab

`Lab` (`server/src/lab/lab.ts`) has three jobs, one at a time, from the
Grader lab page or `npm run lab`:

- `selfTest`: the 25 fixed answers and the rescale (embeddings only),
  then the panel on the anchor ideas. Emits `lab.panel_selftest` with the
  level (`passed`, `shape_only` for the practice embedder, `failed`) and
  the fitted rescale, which the panel reads from state.
- `build`: Kickstarter (one monthly file, deduped by id, balanced by
  outcome across product categories), Show HN (date windows, text posts
  over 30 days old, top against bottom third by points), the YC directory
  for the reference corpus only. Items are rewritten into the neutral
  template with the same sanitiser as live ideas, and any item a judge
  already knows is dropped. Emits `lab.benchmark_built`.
- `run`: the checklist for every item and judge, AUC with a bootstrap
  interval per source, a metadata baseline by leave-pair-out, and each
  judge's rise on canaries raw and sanitised. Emits `lab.run_finished`.
  Fewer than 200 items is a sample: nothing is written to config.

### API added

| Route | What it does |
|---|---|
| `POST /api/ideas/:id/notes` | Add a note beside a locked record |
| `POST /api/ideas/:id/tests/start`, `.../tests/result` | Lock a test's bar; log numbers and get the computed result |
| `POST /api/evidence/run`, `/stop` | Run stages A and B again for some ideas or a round; stop what is running |
| `GET /api/evidence/headtohead`, `POST` the same | Stage C's estimate (ideas, judges, pairs, calls; no model call); start the tournament |
| `GET /api/lab`, `POST /api/lab/:job`, `GET /api/lab/error` | Lab status and estimate; start `selftest`, `build` or `run` |

`POST /api/ideas/:id/status` refuses `shortlist` for an idea with no
decision record.

## The game layer

Rules are pure functions in `shared/src/game/`, and every number they use
is in `balance.ts`. `applyGameEvent` (`reduce.ts`) runs after the main
reducer's switch, so the dashboard and the 3D town get the same game
state from the same log. The server side is one class, `Game`
(`app.game`), which checks an action against the state and appends the
events; it never keeps state of its own.

- **What a round gives out** (`shared/src/payout.ts`, `planPayout`): XP,
  moods, awards and level-ups. An idea the rules caught writing to the
  graders earns its author nothing. There is no money (decision 496): the
  old coin, raise and notice events are read in older towns, never written,
  and `Game.prepare` closes what they left open.
- **Levels and titles**: XP gives levels (the pages say points). A title goes up
  by itself when its rule is met (`Game.titles`, still written as
  `staff.promoted`). It brings nothing with it: everybody keeps the two habits they
  came with (627).
- **Mood**: time-limited effects with a reason. The same reason replaces,
  never stacks. Mood moves the pace of XP only; it never enters a prompt.
- **Notebooks**: after a round a curator call (practice or local model
  only) proposes at most three operations per agent; lessons pass
  `filterLessons` first. Lessons carry helpful and harmful counts from
  what happened to the ideas that cited them, never from office-vote
  grades. One agent per tower per season drafts without a notebook. A
  lesson from a private brief is `private` and `lessonsForPrompt` drops
  it when the agent's tower may train on prompts.
- **Storyteller**: `drawStory` picks a card from a seeded deck in
  `planRound`; the estimate shows it before the round starts.
- **Seasons**: ten rounds. `Game.afterRound` ends the season, appends
  `season.ended` and then the reports (`report.issued`: weekly, tower,
  agent review, season). The ceremony starts on the season report. If a
  season's last round is stopped, `Game.closeSeasonsBefore` ends it
  before the next season's first round.
- **The town**: a seven-block grid (`town.surveyed`), opened ring by
  ring with the town level. Town points are reducer state, earned from
  events in the log; `Game.settle()` appends `town.level_up`,
  `town.ring_opened` and district names when the earned level passes the
  recorded one. Build plans a building (`building.planned`, with the full
  spec from a cheap model or a rule) and each round played moves it one
  stage. Positions are grid units.
- **For the 3D town**: `townScene(state)` in `shared/src/game/scene.ts`
  returns towers (shape, floors, status and back-at time, share price,
  champion), seats (floor, desk, activity, look), buildings by stage,
  landmarks, districts, field offices and features; `deepLink` gives the
  dashboard address of anything in it. Render from these, not from the
  pages.
- **Fixtures**: `npm run fixtures` writes three recorded logs to
  `fixtures/events/` from scripted worlds (`server/src/game/fixtures.ts`),
  with a clock moved by hand so times look real and the files come out
  the same every run. `npm run replay -- <name>` plays one back through
  the real server and dashboard.
- **Autoplay** (`server/src/game/autoplay.ts`): runs rounds through the
  same runner and gate; stops when the rounds are done, on Stop, at a
  tower's limit and when a round can't start.
- **The balance run**: `npm run balance` plays 30 practice rounds on
  three seeds with a scripted player and checks the pacing targets;
  `-- --write` writes `docs/balance.md`.

### The game's API

| Route | What it does |
|---|---|
| `POST /api/staff/hire`, `/api/staff/:id/:action` | Edit somebody. Hiring, firing and moving are still there and no page calls them |
| `POST /api/towers/:id/floor`, `/:id/close` | Add a floor; close a tower founded by hand before decision 579. A new AI comes with its key (`PUT /api/cloud/:id/key`) |
| `GET /api/update`, `POST /api/update/*` | New versions (decisions 584 and 637): what is known, look now, update and restart, stop it, go back |
| `POST /api/briefs`, `/api/briefs/:id/remove` | The briefs queue |
| `POST /api/autoplay/start`, `/stop` | Several rounds in a row |
| `POST /api/ideas/:id/tests/review`, `/outcome`, `/reminders` | After a result: the lesson, what the user did, and reminder answers |
| `POST /api/profile` | The founder profile; re-runs founder fit on the user's ideas |
| `POST /api/town/look`, `/api/buildings/:id/rename` | Town looks; rename a building |
| `POST /api/reports/:id/read`, `/api/ceremony/:season/watched` | Mark a report read; record that the ceremony was watched or skipped |

`GET /api/config` also returns `cloud`, every cloud provider on file
with its terms, whether it has a key and what is unverified.

`POST /api/settings` also takes `round.settings`, `round.seed`,
`notebook.mode`, `tower.<id>.modelByTitle`, `jury.<id>.off`,
`evidence.allowPaid.<stage>`, `evidence.quickPersonas`,
`evidence.fullPersonas`, `autoplay.maxRounds`, `town.noScore` and
`town.bannerSeen`.

## API

REST under `/api`, WebSocket at `/ws`, bound to 127.0.0.1.

| Route | What it does |
|---|---|
| `GET /api/state` | Snapshot of the world state |
| `GET /api/config` | Towers, models, labels, limits, judges |
| `GET /api/usage` | Usage windows per tower, the dev cap, the plan reading |
| `GET /api/setup` | Rows for the Set up card |
| `POST /api/round/estimate` | Who can play, who can't and why, and the usage estimate |
| `POST /api/round/start` | Start a round (409 with a plain reason if it can't) |
| `POST /api/round/stop` | End the running round with what it has (decision 498) |
| `POST /api/ideas/:id/vote`, `.../status` | The user's vote; Build, Shortlist, Shelve, Reject |
| `POST /api/settings` | A whitelisted setting (limits, privacy confirmation, lessons) |
| `POST /api/towers/:id/test`, `.../reopen` | Test connection; reopen a paused tower |
| `WS /ws` | `{type:"snapshot", state}` then `{type:"event", event}` |

## Tests

`npm test` (Vitest). The fakes:

- `server/src/testing/harness.ts`: `testApp()` gives an in-memory
  database, a fixed clock, no sleeping, its own temp data folder, real
  providers off, and an Ollama URL nothing listens on.
- `server/src/testing/fake-ollama.ts`: a fake Ollama HTTP server.
- `server/src/testing/fake-claude.mjs`: a fake Claude CLI run as
  `process.execPath fake-claude.mjs`, in the shape the real CLI printed,
  scrubbed. Modes for limits, auth errors, junk and hangs.
- `server/src/testing/fake-cloud.ts`: a fake `fetch` for the cloud
  providers, in the OpenAI chat-completions and Gemini shapes, with a
  hook to script a 429, a 401 or an outage. Written from the providers'
  docs, not recorded from live calls. `testApp()` gives every test an
  empty set of cloud keys; a test that wants a cloud tower passes
  `cloudKeys` and `cloudFetch`.

The fakes answer with the smallest valid instance of the schema, salted
with the persona's name so agents don't all hand in the same idea.
