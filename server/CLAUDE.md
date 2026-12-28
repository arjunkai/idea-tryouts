# Server: rounds, grading, models and providers

A number in brackets is a decision in `docs/decisions.md`. `docs/architecture.md` has the layout and the
provider, gate and status details. A file with no folder before it is in `server/src/`.

## Rounds and prompts

- **Prompts** live in `server/src/prompts.ts`, versioned. Stable part (persona, traits) first, round-specific
  part last. Grading prompts get no notebook and never say who graded what.
- **Held-out wording stays in `server/src/round/heldout.ts`.** Nothing an agent sees, and no notebook, may
  carry held-out grades or phrasing H.
- **The idea focus is a standing brief, told to the writer only.** It lives in `shared/src/content/focus.ts`,
  is saved under the setting `idea.focus`, goes in the round-specific part of the drafting prompt and is
  recorded on `round.started`. No grading, critique or revising prompt carries it. Seeds follow it by taking
  lines away, never by replacing a list. A new choice needs a set of practice ideas in `providers/mock.ts`.
- **Outside text reaches a prompt only through `screenHeadlines`** (`shared/src/content/headlines.ts`):
  cleaned, capped, dropped on any rule's hit and never rewritten by a model, then one JSON list in the
  drafting prompt. Only the six-cell check (`server/src/check/`) passes any yet. No grading prompt may carry it.
- **Private lessons stay private**: read notebooks for a prompt through
  `lessonsForPrompt(notebook, privateAllowed)`.
- **Cheap side work** (notebook curator, district names, building specs) runs on the practice or local model
  only, never a subscription tower.
- Generated text goes through `lintGenerated` at runtime.
- **A flag costs pay only when the rules found something.** The sanitiser model's rewrite always replaces what
  the graders see; its flag alone is a query (87). The local sanitiser model flags ordinary ideas: treat
  anything a 2B model "detects" as a hint.
- A round's promise must never reject, and nothing after `round.finished` may fail the round.
- Practice rounds never wait, so a loop of them starves the event loop: `Autoplay` yields with `setImmediate`
  between rounds.
- **A page's figures wait for nothing slow** (601): Claude's own program takes about twelve seconds to say how much
  of the plan is used. `planRound` with `look` set takes the last reading; only a round that starts waits for one
  that is due.
- **A call the app itself let go of failed nobody** (`letGo` in `shared/src/feed.ts`, 599): a stopped round's, or one
  that made way for another. It never counts against an AI.
- **A round keeps the computer awake** (556): `server/src/power.ts` reads Windows' settings by their figures,
  never their words; `KeepAwake` holds while there is work. Only `main.ts` touches the real machine; a test
  hands in its own `run`.

## Grading and evidence

- **The office vote's rubric is rubric-v2** (206): Dean et al.'s dimensions, wow against the batch, startup
  checks counted apart (`ideaChecks`), originality and usefulness never averaged on a page. A jury judge on a
  real model grades one line per call with the calibration examples (207). A change to how ideas are graded is
  measured with `eval:rubric`, not `eval:ideas`.
- **Evidence is not the office vote.** Evidence-card stages go through `EvidenceRunner` and
  `usableSideJudges`: never a subscription or paid tower unless enabled per stage, never a judge from the
  author's family, never a practice judge on a real idea, never a private brief's idea on a tower that may
  train. Their calls carry no round id. An unmeasured judge's head-to-head is recorded and never handed to a
  page as a rank. A re-run that finds no judge leaves the last result that ran.
- A back-room judge's tower is in config but never built (`enabled: false`); anything that reads only the
  world's towers misses it.

## Models and providers

- **Cloud providers are config.** One class (`providers/cloud.ts`); the adapter, terms and what is unverified
  live in `config/cloud-providers.json`, model ids and prices in `config/models.json`. Only official
  providers, each with its operator and docs. Keys come from `.env`; a cloud tower is built when its key first
  appears. No cloud judge fills a checklist until the lab has measured it.
- **A local model holds every prompt it answered in main memory, up to 8 GB** (548): `makeRoom` in
  `providers/ollama.ts` lets it go when the computer is short. A script of your own that asks a local model
  many different things must unload it every few calls, and look at free memory first.
- Ollama returns token probabilities only without `format`: a one-word call sets
  `logprobs: true, top_logprobs: 10` and reads `logprobs[0]`.

## Long runs with real models

- One GPU job at a time: on an 8 GB laptop card two models writing at once each get about half of it, and
  `ollama ps` says 100% on the card while Windows has moved part of it to system RAM (317, 318).
- Keep the display awake for long GPU work: on a laptop the screen's idle timeout starts Modern Standby
  even with "system required" set, and in standby the graphics card is held to 24 W (342).
- Don't change config while a long `eval:*` run goes on, or rerun the judging (the rounds are kept): it reads
  `config/` again when it opens its second app (the judging after the rounds), but keeps the code it started
  with.
- Each `eval:*` run has its own database and so its own count of a tower's caps, but a provider's real day is
  shared across runs.

## Saving, the API and the game's actions

- **What can't be saved hasn't happened** (549): `store.append` throws `CannotSave` and the state stays. A
  catch that blames a tower or a model asks `troubleKind(err)` first; a last word that may fail on a full disk
  goes in `unlessTrouble`, and `closeLeftOpen` says it later. A small file is written with `writeWhole`. An
  event type taken out of `events.ts` locks its towns out (`checkTown`): keep it under `OLDER_TOWNS`.
  `fixtures/old/` is the oldest recorded town, never made again.
- Windows renames no file that is still open: wait for the end of the thread that read it, not for its answer
  (`eventsApart` in `backup.ts`, 601).
- **What the server keeps**: a listener on a signal is taken off again, and SQL goes through `sqlite.prepare`
  as it is, which keeps one statement for each text (`db.ts`, 586). Never read one with `iterate`.
- `schema.partial()` in Zod 4 still fills in every `.default()`. Keep only the keys that were sent (`onlySent`
  in `server/src/api/server.ts`).
- Server actions go through `app.game`, which only checks and appends events. One that awaits a model call
  must re-check or queue: two requests can pass the same check (`planBuilding` queues).
- **The app is started with no console** (515): spawn Node itself with `windowsHide`, never tsx's command. One
  server for each town (`server/src/running.ts`).
- **New versions** (`server/src/update.ts`, `scripts/swap.mjs`, 584, 637): every step can be put back, and a test
  hands in its own GitHub. `npm run release -- 1.1.0` makes a release and publishes nothing.
- **The phone is its own small app** (520): `server/src/phone/` (a second listener, off until switched on),
  `client/src/phone/`, and `shared/src/phone.ts`, the only thing that says what a phone sees. A new field or
  route joins the lists in `phone.test.ts` on purpose. Coming from 127.0.0.1 is never permission. Nothing a
  phone sends calls a model, starts a round or joins the brief queue.

## Tests of the server

- A test must not read the machine (free memory, load, the clock): pass it in through `AppOptions`, and let
  `testApp()` say it.
- Anything that records a duration must use the injected clock, or the same script writes a different fixture
  each run.
- `buildServer` closes off rounds, evidence runs and calls a stopped process left marked as running. A test
  that builds a server while one of its own rounds is in flight would have that round aborted.
