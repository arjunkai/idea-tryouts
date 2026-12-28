# Client: pages, words, look, forms and messages

A number in brackets is a decision in `docs/decisions.md`. Files are named from `client/src/`.
The look, the places and the words were set on 26 December 2026 (595). Ask in an issue before you change them.
Everything else may be mended freely.

## The world in the page

- **The world in the page is one object changed in place.** A `useMemo` keyed on `state` alone never runs
  again: key it on `state.seq` as well.
- **The page's version moves with its state** (`store.ts`, 512): never bump it in a timer. React keeps the
  first of two renders that read one version, and what waits for "connected" then never runs.
- **A part with its own state that follows the world calls `useWorldChanges()`** (526), or React can drop its
  effects.
- A page that should react to a season's end listens for `report.issued` (kind `season`), not `season.ended`:
  the reports arrive after it.

## The pages

- **Every page is made of the parts in `components/kit.tsx`**: `Page`, `Top` (the way back, the name, at most
  one sentence, its one next step), `Sec`, `Facts`, `Fold`, `Who`, `Find`, `Fit`. Look there before drawing a
  part of your own. The menu at the left is `components/menu.tsx`. An idea, a person and New round draw a frame
  of their own.
- The pages: Rounds `#/round`, Ideas `#/board`, Saved `#/myideas`, Agents `#/agents`, Usage `#/usage`, How it
  works `#/how`, Settings `#/settings/<part>`, New round `#/briefs`, What the grades mean `#/lab`. An older
  address leads to where its page went (`MOVED` in `routes.ts`, `gonepages.test.ts`). A new page or prop goes in
  the lists of `pages/render.test.ts`.
- **What no page shows any more is still recorded** (596): the evidence card and its words, the judge that
  compares saved ideas, the reports of single rounds. Don't bring one back onto a page unasked, and don't take
  its code on the server for dead. What the checks found is told as what they said (`found.ts`): made-up customers are
  called so before their words, and what an idea was changed for is under How it was made (622).
- **An idea is one page** (`OnePage` in `components/onepage.tsx`, 623): all there is about it at the left, one part under
  the other, its two grades and what the page has beside it. No button goes in that side.
- An idea has two grades, one under the other, and no letter for both; ranking is gone. The letters are called AI
  graders' opinions, never evidence, until `officeVoteStanding` says otherwise (516). No overall score, and no
  game numbers where ideas are compared. Nothing in the app is called "for fun".
- **What stays on a page stays in its place** (590). A running round is one list that never moves: a row for
  each idea somebody will write, from its first second to its last (`runrows.ts`). A list keeps the order it
  opened with (`heldorder.ts`). `npm run check:still` measures it. Only the grades arrive with a movement.
- **Nothing comes up late** (603): a page shows in its first frame what it was answered last, and asks again behind
  it (`lastAnswer`, `keepAnswer` in `answers.ts`). What a page asks as it opens is asked before anybody opens it
  (`warmanswers.ts`, and New round's figures in `roundfigures.ts`): a new question of a page joins there.
- **How far a round is** comes from `roundProgress`, in percent; the time left from `secondsLeft`. Once
  `stepIsLate`, no time is said but whom it waits for (600). An estimate goes through `roundPace` (512). All in
  `shared/src/game/pace.ts`.
- **How an AI is doing** is said by `components/aistate.tsx`, and why it stopped by `plainstop.ts`: one of
  nineteen short reasons, with what helps beside it, the same on Usage, in Settings, in the town and in the feed.
  Never a provider's own words. An AI is connected in Settings or in its panel in the town (`KeyForm`), nowhere
  else.
- **Nothing folds** (607, 617) but two rarely used forms, New round's own idea and another kind of test: show it, or let
  parts take turns in one place (`Tabs` in `components/turns.tsx`: a person, Rounds), each beginning at the same height. A list shows all it
  has up to fifty lines, then pages (`Pager`); no "Show more".
- The feed tells only what somebody would tell (`TOLD` in `feedlines.ts`); a kind it doesn't know isn't shown.
- **Yes and No is one pill** (`components/yesno.tsx`, `pill.ts`): it answers as the button goes down, is
  changed in place and never drawn again, and the second half of a double press never clears it.
- **Saving and rejecting** (`components/saving.tsx`, 575) is one press each way with Undo in the line that
  leaves. It asks only where the owner is counting people on the idea.
- **Trying an idea out** (`components/tryout.tsx`, `shared/src/evidence/tryout.ts`): the first yes or no starts
  the test, the last gives its result, Undo takes either back.
- **New round is `pages/Briefs.tsx`** (565, 580). The estimate works itself out; what it depends on is listed in
  `asksFor`: a thing that changes who sees the brief must be in it. It says when an AI has too few requests left
  for the round (`fallsShort` in `usagemeters.ts`).
- **Who writes is one setting** (`round.towers`, `useWriters`): Usage, Settings and New round switch the same
  thing, and an AI left out is asked nothing at all (`leftOut`, 591). An AI opens with four people
  (`peoplePerAi` in `config/towers.json`) and no page hires or lets go (590).
- **Grades of agents are read on Agents**, from `peoplegrades.ts` (the middle grade for each of two lines, never
  one) and `rosterRows` (`shared/src/game/roster.ts`, tested). No rank and no overall score; every figure says
  how many grades it rests on and is not given on too few (`ROSTER_MIN`, `ROSTER_GAP_MIN`); a grader is set
  beside the other graders of the same ideas, never given a raw mean, with Student's t for the interval;
  practice grades and real ones are never mixed (172, 175).
- **A person is asked for by `faces.ts`**, by id. What somebody wears in the town is their picture's coat and hat
  (`wears`, `SPARE_COATS`). `says.ts` is for show; the angle is what the AI is told.
- **The town in the menu and beside New round is a picture of the owner's own town** (`townpicture.ts`,
  `town3d/still*.ts`, drawn by `City` in `components/aibuilding.tsx`): made by a worker when a building comes,
  goes or grows, kept in the browser, a ready one shown until then. Only its lights change.
- **A setting is a row** (`SetRow` in `components/settingrow.tsx`, 518), in a soft box with what belongs to it
  (`SetGroup`, 640): it saves as it is changed, says so beside its control (Undo only on a typed field), and a
  switch, not a checkbox, for what acts at once. No Save button and no pop-up on Settings. Several rows kept as
  one setting go through `together`.

## Words

- **The style linter.** Every interface string goes in `strings.ts` and passes `lintUi`; a test checks all of
  them. Sentence case, buttons name the action, errors say what happened and what to do, empty states say what
  will fill them. A string no longer used fails nothing: take it out.
- **One set of words, on the phone too** (598): `phone.test.ts` holds the phone's to the dashboard's. Quotes and
  apostrophes are set as in a book, whoever wrote the words (`quotes`); `render.test.ts` refuses a straight one.
- The app is **Idea Tryouts**, its 23 characters **agents**; "people" are real ones. Inner names stay `agent-city` (628).
- An error is said beside its field in the question's words, with no number.
- Say what is known ("Not tried since"), not the state's name: "Open again" was read as "working again".
- A filter's empty answer is not the list's empty state. A page that is empty is one line and its button.
- No word is cut in the middle: `Fit` ends a line at a whole one.

## Messages and questions

- **A message that comes up by itself is one line and leaves** (554): `say` (`components/said.tsx`). What was
  done can be undone in it. What it says must also stand somewhere that stays. Only what goes on (no answer from
  the app, nothing can be saved) stays: the `Warning` at the foot of every page and of the town (615). It never takes the
  place of a running round, which says that it is not up to date.
- **What ended is a mark beside its page** (`news.ts`, 522), until the page is opened.
- A question is a small box at the button that asked (`AskUnder` in `components/popover.tsx`), or in the middle
  of the window for what can't be undone (`confirmAction` in `components/confirm.tsx`).

## Forms

- **A form never fills itself from a world that hasn't arrived**: wait for `state.world`, send only the fields
  that were typed in, and disable the button while `useAction` is `busy`. A form that locks something takes
  `onlyByButton`. A change out of sight is said with `say()` (497, 498).
- **The second half of a double press must do nothing**: `dropSecondPress` for a box that closes, `ownPress` for
  a mark. Two buttons that take turns in one place turn a double press into both: stand them side by side.
- Never `key` a form on its saved value: a save in another window remounts it and takes the typing away. Hold
  only what is typed (`typed ?? saved`).
- **Words somebody thought about outlive the window** (`useKeptText(key, true)`), a filter doesn't; other
  unsaved changes ask before they are left (`useUnsaved`). What decides who sees the words (a private tick) is
  kept in one record with them (`keptbrief.ts`), never beside them.
- A list that grows at its top moves under the pointer: hold it and offer "Show 2 new".
- What comes and goes beside a field ("Saved") stands in room that is there already: under the field it pushed the page
  down and up again (619).

## Styles

- **Every size, corner, colour and time is a token** at the head of `styles.css`; `styles.test.ts` refuses
  anything else, and gold on anything but the next step, how far something is, and what is new or going on.
  `theme.test.ts` holds the contrast of both looks. Nothing repeats for ever: to show work in flight, make a
  counted cue again for each try (a `key` on the try's number).
- Dark and light change in one instant: no colour fades with the look. After a new part look at it in both, and in a window
  560 wide: a box's ground is the page's own white in the light look, and no test sees what is white on white (619).
- What is hidden for a screen reader with `position: absolute` inside a scrolling list needs `position: relative`
  on the list: held by the page instead, it makes the page longer than its content.
- `overflow-wrap: anywhere` in a table breaks its headings: tables use `break-word`. `details summary` has a
  margin and an arrow of its own: a new kind of fold sets both.
- Fixes that touch `strings.ts` or `styles.css` go one agent at a time: two writers on one file lose edits.

## Over the town, the opening and the phone

- **Beside the town stands the menu of every page** (`Home.tsx`, 604), and over the town three things
  (`components/townover.tsx`): the round that runs or a line for whatever else goes on, one box of tools, one
  panel. A new thing joins one of these, it gets no corner of its own. They wear the look of the app; the
  town's light is the current time's, unless one is picked in View (613).
- **A panel over the town is built as a map shows a place** (`components/townpanel.tsx`, 606): name and one
  line, the ways on, one or two facts, then the rest. A press on a building flies to it; closing goes back.
- The line at the top is for what changes: `townStatus` leaves out an AI that was never connected
  (`neverConnected`, 170).
- The 3D scene is kept beside the app by `keeptown.tsx` (536): its rules are in `town3d/CLAUDE.md`. The flat
  map's view is `components/mapview.ts`, tested without a browser: keep new maths there.
- **The app has one sound**: the opening's two notes (`sound.ts`, 597), with no switch. Don't add another.
- **The opening moves boxes by transform and opacity only** (510): the page is building the town meanwhile. Its
  timing is the owner's, tuned by eye (514): nothing else may be painted or made to wait while it plays.
- **The phone's page** is `phone/`: no React, no dashboard code, its words in its own `strings.ts`. What a phone
  may see and send is in `server/CLAUDE.md`.
