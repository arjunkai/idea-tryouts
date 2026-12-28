# Shared: events, state, game rules, and what both sides read

A number in brackets is a decision in `docs/decisions.md`. Files are named from `shared/src/`. How to add an
event is in the root's notes.

- **Game numbers live in `game/balance.ts`**, rules beside it as pure functions, and game state comes from
  `applyGameEvent`. After changing a number, run `npm run balance`.
- A game reward the user can trigger again (XP for a pick, town points for a shortlist) needs a once-per-idea
  mark in state; a status can be set and cleared any number of times.
- **Town positions are grid units**, never screen or 3D coordinates. The 3D town reads `townScene(state)`, not
  the pages.
- **A tower still to come is not in the world** (450). A cloud tower with no key has no event:
  `towerSites(state, config.sites)` (`game/sites.ts`) gives each its plot, the 3D town draws it as a building
  site under the address `site:<towerId>`, and its panel holds `KeyForm`
  (`client/src/components/keyfield.tsx`). The server puts a founded tower on the site drawn for it
  (`siteForNewTower`, `server/src/game/sites.ts`): keep the two in step. Never on the 2D map. A tower that is in
  the world and never answered is drawn as a site too (`isSite` in `game/hud.ts`, 590).
- Towers founded by hand before decision 579 stay and keep working; no new ones.
- **A round's time is `roundWorkedMs`**, never `finishedAt - startedAt`: the hours the computer slept are left out
  (`round.slept`).
- "Shortlisted" is `shortlistedIdeas` everywhere (500).
- **Tests are run and logged, never typed.** A test's result comes from `testResult`; its pass bar locks at the
  start date, and a "3 of 5" bar is a share (485). A decision record locks when saved.
- **A test of an idea is one from the library or the idea's own** (`OWN`, `evidence/owntest.ts`, 535). A model
  picks from the library only. The owner's guess goes with the first test. A check is shown as what the judges
  hold (`CheckItem.said`), never as a question with a yes or no.
- **What a letter means is `LEVELS`** (`rubric/levels.ts`), held to the rubric by a test. An idea never gets an
  effort level, a size or a time: `whatItTakes` gives facts (516).
- **An exemption in the grading filter lists what is harmless**, never what isn't, and comes with sentences on
  both sides in `shared.test.ts` (501).
- `phone.ts` is the only thing that says what a phone sees: a new field joins the lists in
  `server/src/phone/phone.test.ts` on purpose (520).
- `z.toJSONSchema` needs `io: "input"` for schemas with transforms, as `toModelJsonSchema` gives it.
