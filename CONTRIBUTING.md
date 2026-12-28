# Contributing to Idea Tryouts

Thank you for helping. Idea Tryouts is maintained by one person, so issues
and pull requests are answered as time allows.

## Reporting a problem

[Open an issue](https://github.com/arjunkai/idea-tryouts/issues/new/choose); the form asks what is needed. Something about
security goes [here](SECURITY.md) instead.

The feed on Rounds and the server's terminal output usually show where
things went wrong; when you run it as an app, `data/app.log` does. Don't attach your `.env`, your `data/` folder or
a private brief: they can hold keys and your own ideas.

## Suggesting a change

Open an issue first for anything bigger than a small fix, so we can agree
on the approach. The [roadmap](ROADMAP.md) lists what is planned, and
[docs/decisions.md](docs/decisions.md) says why things are the way they
are. Some choices are deliberate and stay: there is no overall score for
an idea, the AIs' grades are never called evidence, and nothing on screen
nags (no count badges, no streaks).

## Working on the code

Needs Node 24.

```
git clone https://github.com/arjunkai/idea-tryouts.git
cd idea-tryouts
npm install
npm run dev:mock
npm test
npm run typecheck
npm run lint
```

`npm run dev:mock` plays with the practice AI only, with every real one
off, in its own world under `data/mock/`. On Windows run
`npm test` from PowerShell, cmd or VS Code's terminal, not Git Bash.

To add a package, put it in that workspace's `package.json` and run
`npm install` at the root.

Tests never reach a real model: they use a fake Ollama server, a fake
Claude CLI and a scripted `fetch` for the cloud providers
(`server/src/testing/`). Keep it that way.

## The rules a change has to keep

[CLAUDE.md](CLAUDE.md) and the `CLAUDE.md` files beside the code have the
full list. In short:

- **Every change to the world is an event** (`shared/src/events.ts`), and
  all state comes from the reducer (`shared/src/state.ts`). A new event
  type gets a reducer case, a feed line if people should see it, and
  `npm run docs:events`.
- **Seeded randomness only.** `streamFor(seed, round, purpose)`; no
  `Math.random()`, `Date.now()` or `new Date()` in simulation code (a test
  scans for them).
- **Every model call goes through `callModel`** (`server/src/call.ts`),
  which asks the usage gate, validates the answer and caches it.
- **Zod for everything that crosses a boundary**: model outputs, event
  payloads, config files, API bodies.
- **Every interface string lives in `client/src/strings.ts`** and passes
  the style linter (a test checks): sentence case, buttons that name the
  action, errors that say what happened and what to do.
- **Game numbers live in `shared/src/game/balance.ts`.** After changing
  one, run `npm run balance`.
- **Fixtures are generated, never edited**: `npm run fixtures`, then
  commit the diff.

When you change something:

- add a test that fails without the change;
- add a line to [CHANGELOG.md](CHANGELOG.md) under "Unreleased";
- if a choice rests on a source or a measurement, record it in
  `docs/decisions.md` and link the source.

A number in brackets in a comment, or "decision 551", is a line in [docs/decisions.md](docs/decisions.md). "Research 72" means
notes made while building it that aren't in this repository; what came of them is in the decision or the comment
itself. Inside the code the app still has its first name, `agent-city`: files, settings and saved towns hang on it.

By contributing you agree that your contribution is released under the
project's [MIT licence](LICENSE).
