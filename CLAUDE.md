# Idea Tryouts: notes for whoever works on this code

AI agents think up ideas and grade each other's blind, shown as a growing town. It helps one person, "the owner" of a
town in these notes, find an idea to try in real life. Inside the code the app has its first name, `agent-city`.

`docs/architecture.md` and `docs/decisions.md` are for looking things up. A number in brackets in these notes is a
decision: `grep -n "^551\." docs/decisions.md` finds decision 551.

## Before you change something

These load by themselves when Claude opens a file in their folder. When a script makes the change, read them by hand.

- Before you change a page, its words, its look, a form or a message, read `client/CLAUDE.md`.
- Before you change the 3D town, read `client/src/town3d/CLAUDE.md`.
- Before you change the server, a round, grading, a prompt, a model or a provider, read `server/CLAUDE.md`.
- Before you change an event, the state, a game rule or anything both sides read, read `shared/CLAUDE.md`.

Work on a town made for it, with the practice AI: `npm run dev:mock`. It takes port 8787 too, so set `AGENT_CITY_PORT` to another
number if your own app is open.

## Stack

npm workspaces (`shared/`, `server/`, `client/`). TypeScript 7 strict, ESM. Server: Node 24, Fastify 5 with
`@fastify/websocket`, SQLite through `better-sqlite3` with Drizzle, Zod 4, run with `tsx`. Client: Vite 8 and
React `~19.3` (React Three Fiber needs `<19.4`), plain CSS, Lucide icons. Cloud providers: Vercel AI SDK 7. Tests:
Vitest 5. Lint and format: Biome. `shared/` is consumed as source; there is no build step between workspaces.

The commands are in `docs/GUIDE.md`, at its end. To add a package, put it in that workspace's `package.json` and run `npm install` at the
root. `.npmrc` turns install scripts off (the SQLite module ships prebuilt binaries); keep it.

## Rules that hold everywhere

- **Event-sourced.** Every change to the world is an appended event (`shared/src/events.ts`); all other state
  comes from `applyEvent` (`shared/src/state.ts`). Add an event type there, handle it in the reducer, project
  it in `server/src/store.ts` if SQL needs it, give it a feed line in `shared/src/feed.ts` if users should see
  it, add it to `EVENT_GROUPS`, and run `npm run docs:events`.
- **Seeded randomness.** `streamFor(worldSeed, roundId, purpose)`, one stream per purpose. No `Math.random()`,
  `Date.now()` or `new Date()` in simulation code (a test scans for them). Time comes from the injected `Clock`.
- **No direct provider calls.** Every model call goes through `app.calls.callModel` (`server/src/call.ts`),
  which asks the usage gate, validates with Zod, retries once with the error appended, caches and emits the
  call events. Calls that measure graders must put the round or run id (and a `sampleIndex` for repeats) in
  `cacheKey`.
- **Zod everywhere.** Model outputs, event payloads, config files, API bodies. Give models their schema with
  `toModelJsonSchema`. String fields use `capped(n)`: a small overshoot is clipped, a large one is invalid.
- **Real providers are off unless asked for.** Tests use `testApp()` from `server/src/testing/harness.ts`, the
  fake Ollama server, the fake Claude CLI and the fake cloud `fetch` (`testing/fake-cloud.ts`). Never let a
  test reach a real Ollama, a real Claude Code or a cloud provider.
- **Fixtures are generated**, never edited: `npm run fixtures`, and the replay test must pass. It writes
  `cloud-towers.jsonl` anew as well, which is older than a fix on purpose: put it and its line in `index.json` back.

## Tests

- On Windows run them from PowerShell or cmd, not Git Bash (`/c/` breaks Vitest).
- In three parts at once they take about a minute: `npx vitest run client/src shared/src`, and
  `npx vitest run server --shard=1/2` with its other half.
- Check the exit code of `npm run lint`: Biome's output ends in blank lines.
- Stop a running server before you run `npm run rebuild`: it holds the SQLite file on Windows.
- A config change is not picked up by a running `tsx watch` server: restart it after changing `config/*.json`.
