import {
  BALANCE,
  DAY_MS,
  type IdeaState,
  OWN_TEST,
  type Reminder,
  remindersFor,
  TEST_LIBRARY,
  type Tryout,
  testById,
  testOpen,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, failed } from "../api";
import { formatDay, formatIsoDay } from "../format";
import { sentence } from "../found";
import { ideaBrief } from "../ideabrief";
import { plainNumber, wholeNumber } from "../number";
import { S } from "../strings";
import { cleanEnd, quotes, ruleWords, shortName } from "../words";
import { usePressBeside } from "./backdrop";
import { ActionError, isoToday, useAction } from "./game";
import { Fact, Fold, Ic, Input, Named } from "./kit";
import { Pick } from "./popover";
import { say } from "./said";
import { isRejected, rejectIdea } from "./saving";
import { fillFor, isToCome, KIND, RESULT_WORD, ResultFields } from "./tests";
import { useNow } from "./ui";
import { useUnsaved } from "./unsaved";

/**
 * Trying an idea out (decision 577): what to do first, when to build it, when to drop it, and one box with a dot for each
 * person asked. The first press starts it; there is no button for that. What a count means is `tryoutOf`.
 */

/** Past this many people the dots would be a wall: words then. */
const DOTS = 12;

/** One press at a time: a second one waits for the first, so two quick answers are two people. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => Promise<unknown>): void => {
  queue = queue.then(work, work);
};
const answer = (idea: IdeaState, what: "yes" | "no" | "undo"): void =>
  inTurn(async () => {
    const result = what === "undo" ? await api.tryUndo(idea.id) : await api.tryCount(idea.id, what);
    if (failed(result)) say(S.errors.actionFailed(result.reason));
  });

export const endWords = (t: Tryout): string | null =>
  t.end === "build"
    ? S.body.tryBuild
    : t.end === "drop"
      ? S.body.tryDrop
      : t.end === "between"
        ? S.body.tryBetween
        : null;

/** Undo stays for the day of the result. */
const undoStands = (t: Tryout): boolean =>
  !t.typed &&
  (t.log?.tally ?? []).some((c) => c.answer !== "undone") &&
  (!t.log?.resultAt || new Date(t.log.resultAt).toDateString() === new Date().toDateString());

/** What a count says in one line, side by side with another idea's; of a test with numbers of its own, how it ended. */
export const countWords = (t: Tryout): string => {
  if (!t.byHand && t.log)
    return t.log.result === null ? S.body.nobodyAsked : S.body.resultIs(RESULT_WORD[t.log.result]);
  if (t.yes + t.no === 0 || t.of === null) return endWords(t) ?? S.body.nobodyAsked;
  const count = S.body.tryTally(t.yes, t.no, t.of);
  const end = endWords(t);
  return end ? `${end} ${count}` : count;
};

/** The whole idea as text for a coding AI, on the clipboard. */
export const copyIdea = (state: WorldState, idea: IdeaState): void =>
  void navigator.clipboard.writeText(ideaBrief(state, idea)).then(
    () => say(S.body.buildCopied),
    () => say(S.errors.copyBriefFailed),
  );

/** The rules of trying it out, as facts. */
export function TryRows({ state, idea }: { state: WorldState; idea: IdeaState }) {
  const t = tryoutOf(state, idea);
  const { plan } = t;
  return (
    <>
      {plan?.what ? <Fact name={S.labels.doFirst}>{cleanEnd(plan.what)}</Fact> : null}
      {plan?.buildIf ? <Fact name={S.labels.buildIf}>{ruleWords(plan.buildIf)}</Fact> : null}
      {plan?.dropIf ? (
        <Fact name={S.labels.dropIf}>
          {ruleWords(plan.dropIf)}
          {t.need !== null && plan.below !== null && t.need > plan.below ? ` ${S.body.betweenYours}` : null}
        </Fact>
      ) : null}
    </>
  );
}

/** Under the count: a day that has come and what the owner says to it. */
function Due({ idea, reminder }: { idea: IdeaState; reminder: Reminder }) {
  const action = useAction();
  const [why, setWhy] = useState("");
  const after = reminder.kind === "outcome_due";
  const words =
    reminder.kind === "test_overdue"
      ? S.body.testDue(formatDay(reminder.dueAt))
      : reminder.kind === "kill_by"
        ? S.body.quitDue(formatIsoDay(idea.decision?.killBy ?? ""))
        : S.body.outcomeDue(formatDay(reminder.dueAt - BALANCE.town.outcomeAfterDays * DAY_MS));
  const left = (what: "not_now" | "stop"): void =>
    void action.run(api.answerReminder(idea.id, reminder.kind, what));
  const came = (what: "kept" | "dropped"): void => void action.run(api.logOutcome(idea.id, what, why.trim()));
  return (
    <div className="due">
      <p>{words}</p>
      {after ? (
        <div className="fields">
          <Named name={S.labels.whyOptional}>
            <Input value={why} maxLength={600} onChange={(e) => setWhy(e.target.value)} />
          </Named>
        </div>
      ) : null}
      <div className="do">
        <button
          type="button"
          className="btn"
          disabled={action.busy}
          onClick={() => (after ? came("kept") : left("not_now"))}
        >
          {after ? S.labels.keptGoing : S.buttons.notNow}
        </button>
        <button
          type="button"
          className="btn bare"
          disabled={action.busy}
          onClick={() => (after ? came("dropped") : left("stop"))}
        >
          {after ? S.labels.droppedIt : S.buttons.stopAsking}
        </button>
      </div>
      <ActionError error={action.error} />
    </div>
  );
}

/** What came of trying it out: a dot for each person asked, and the two buttons that count one more. */
export function Count({ state, idea }: { state: WorldState; idea: IdeaState }) {
  const [changing, setChanging] = useState(false);
  const early = useAction();
  const now = useNow(60_000);
  const t = tryoutOf(state, idea);
  const of = t.of ?? 0;
  const asked = t.yes + t.no;
  const { log } = t;
  const open = log === null || testOpen(log);
  const later = isToCome(log);
  const numbers = !t.byHand && log !== null;
  const counts = !numbers && t.need !== null && t.of !== null;
  // Its writer gave no number: there is nothing to count towards yet, so the box asks for one (647).
  const unset = !counts && !numbers;
  const end = endWords(t);
  const undo = asked > 0 && undoStands(t);
  const due = remindersFor(state, now).find((r) => r.ideaId === idea.id && r.show !== "waiting");
  // Changed freely before anybody is asked, and again once it has its result.
  const free = log === null || t.ended;
  const box = useRef<HTMLElement | null>(null);
  // The button that was pressed goes with the last answer: the box keeps the focus.
  useEffect(() => {
    if (t.full && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, [t.full]);
  return (
    <section className="box count" aria-label={S.labels.whatCameOfIt} ref={box} tabIndex={-1}>
      <div className="q">
        {end ? (
          <h2>{end}</h2>
        ) : (
          <span>
            {later
              ? S.body.fromDay(formatIsoDay(log?.startDate ?? ""))
              : numbers
                ? S.labels.whatCameOfIt
                : unset
                  ? S.body.howManyYes
                  : asked === 0 && log?.startDate === isoToday()
                    ? S.body.todayIsTheDay
                    : S.labels.answersSoFar}
          </span>
        )}
        {(counts || numbers) && free ? (
          <button type="button" className="link" onClick={() => setChanging(true)}>
            {t.ended ? S.buttons.anotherTest : S.buttons.changeTest}
          </button>
        ) : null}
      </div>
      {counts && of <= DOTS ? (
        <div className="pips" role="img" aria-label={S.body.tryTally(t.yes, t.no, of)}>
          {Array.from({ length: of }, (_, k) => (
            <i key={k} className={k < t.yes ? "pip yes" : k < asked ? "pip no" : "pip"} />
          ))}
        </div>
      ) : null}
      {counts ? (
        <div className="sm num words2">
          <span role="status">{asked > 0 ? S.body.tryTally(t.yes, t.no, of) : S.body.nobodyAsked}</span>
          {undo ? (
            <button type="button" className="link" onClick={() => answer(idea, "undo")}>
              {S.buttons.undo}
            </button>
          ) : null}
        </div>
      ) : null}
      {counts && open && !t.full && !later && t.plan?.countsAs && t.plan.countsAs !== S.body.hopedFor ? (
        <p className="sm yes2">
          <span>{S.labels.whatCounts}</span>
          {sentence(quotes(t.plan.countsAs))}
        </p>
      ) : null}
      {numbers && log && !later ? <ResultFields idea={idea} log={log} /> : null}
      <div className="do">
        {later && log ? (
          <button
            type="button"
            className="btn"
            disabled={early.busy}
            onClick={() => void early.run(api.startTestToday(idea.id, log.testLogId))}
          >
            {S.buttons.startTestToday}
          </button>
        ) : counts && open && !t.full ? (
          <>
            <button type="button" className="btn" title={S.body.yesMeans} onClick={() => answer(idea, "yes")}>
              <Ic of={Plus} />
              {S.labels.saidYes}
            </button>
            <button type="button" className="btn" title={S.body.noMeans} onClick={() => answer(idea, "no")}>
              <Ic of={Plus} />
              {S.labels.saidNo}
            </button>
          </>
        ) : unset ? (
          <button type="button" className="btn" onClick={() => setChanging(true)}>
            {S.buttons.setNumber}
          </button>
        ) : null}
        {t.full && t.end === "build" ? (
          <button type="button" className="btn gold" onClick={() => copyIdea(state, idea)}>
            {S.buttons.copyBrief}
          </button>
        ) : t.full && t.end === "drop" && !isRejected(idea) ? (
          <button type="button" className="btn" onClick={() => void rejectIdea(idea)}>
            {S.buttons.reject}
          </button>
        ) : null}
      </div>
      <ActionError error={early.error} />
      {due ? <Due key={due.kind} idea={idea} reminder={due} /> : null}
      {changing ? <ChangePlan state={state} idea={idea} onClose={() => setChanging(false)} /> : null}
    </section>
  );
}

const DAYS = [0, 1, 7, 14, 30] as const;
const CHANCES = [10, 30, 50, 70, 90] as const;
const dayAfter = (n: number): string => {
  const [y = 0, m = 1, d = 1] = isoToday().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** What the owner will do and the numbers it has to reach, over the page, before anybody is asked. */
export function ChangePlan({
  state,
  idea,
  onClose,
}: {
  state: WorldState;
  idea: IdeaState;
  onClose: () => void;
}) {
  const { saved: plan, ended: another } = tryoutOf(state, idea);
  const text = (n: number | null | undefined): string => (n ? String(n) : "");
  const [what, setWhat] = useState(plan?.what ?? "");
  const [counts, setCounts] = useState(plan?.countsAs ?? "");
  const [yes, setYes] = useState(text(plan?.yes));
  const [of, setOf] = useState(text(plan?.of));
  const [below, setBelow] = useState(text(plan?.below));
  const [kind, setKind] = useState<string>(OWN_TEST);
  const [bar, setBar] = useState("");
  const [days, setDays] = useState("0");
  const [chance, setChance] = useState("");
  const [wrong, setWrong] = useState<{ field: string; words: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDialogElement | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  const own = kind === OWN_TEST;
  const test = own ? undefined : testById(kind);
  // A guess is made once, with the first test, while nothing is known.
  const mayGuess = idea.decision === null && idea.testLogIds.length === 0;
  useEffect(() => {
    box.current?.showModal();
    // What is still missing: the number, where what to do is written already.
    const what = form.current?.querySelector("textarea");
    const yes = form.current?.querySelector<HTMLInputElement>("[name=yes]");
    (what?.value && yes?.value === "" ? yes : what)?.focus();
  }, []);
  useEffect(() => {
    if (wrong) form.current?.querySelector<HTMLElement>(`[name="${wrong.field}"]`)?.focus();
  }, [wrong]);
  const check = (): { field: string; words: string } | null => {
    const [y, o] = [wholeNumber(yes), wholeNumber(of)];
    const b = below.trim() === "" ? null : wholeNumber(below);
    if (!own) {
      const n = bar.trim() === "" ? null : plainNumber(bar);
      if (test?.typedBar?.required && bar.trim() === "")
        return { field: "bar", words: S.errors.testNeedsBar };
      if (bar.trim() !== "" && n === null) return { field: "bar", words: S.errors.barNotNumber };
      return n !== null && (n <= 0 || n > 100) ? { field: "bar", words: S.errors.barRange } : null;
    }
    if (what.trim() === "") return { field: "what", words: S.errors.tryWhat };
    if (!y || y < 1) return { field: "yes", words: S.errors.tryYes };
    if (!o || o < y) return { field: "of", words: S.errors.tryOf(y) };
    if (below.trim() !== "" && (!b || b < 1 || b > y)) return { field: "below", words: S.errors.tryBelow(y) };
    return counts.trim() === "" ? { field: "counts", words: S.errors.ownNeedsYes } : null;
  };
  const save = async (): Promise<boolean> => {
    const problem = check();
    setWrong(problem);
    if (problem) return false;
    const numbers = {
      yes: wholeNumber(yes) ?? 1,
      of: wholeNumber(of) ?? 1,
      below: below.trim() === "" ? null : wholeNumber(below),
      countsAs: counts.trim(),
    };
    // Its own test on no set day is only written down, and begins with the first answer. A later day, another kind of
    // test or a guess is a test that is set up now.
    const setUp = !own || days !== "0" || chance !== "";
    setBusy(true);
    const result = setUp
      ? await api.startTest(idea.id, {
          testId: kind,
          startDate: dayAfter(Number(days)),
          ...(own ? { own: numbers, whatWillBeDone: what.trim() } : {}),
          ...(bar.trim() === "" ? {} : { typedBar: plainNumber(bar) ?? undefined }),
          ...(chance === ""
            ? {}
            : {
                record: {
                  why: "",
                  chanceToPass: Number(chance),
                  riskiestAssumption: null,
                  killBy: null,
                  preMortem: null,
                },
              }),
        })
      : await api.tryPlan(idea.id, { what: what.trim(), ...numbers });
    setBusy(false);
    if (failed(result)) {
      setWrong({ field: "", words: result.reason });
      return false;
    }
    done.current = true;
    return true;
  };
  // Every way out keeps what was typed or asks: Escape, a press beside it, Cancel and Back.
  const done = useRef(false);
  const now = [what, counts, yes, of, below, kind, bar, days, chance].join("\n");
  const opened = useRef(now);
  const changed = !done.current && now !== opened.current;
  const title = shortName(idea.current.title);
  const mayLeave = useUnsaved(changed, save, S.body.unsavedTry(title), {
    discard: () => {
      done.current = true;
    },
  });
  const close = (): void =>
    void mayLeave().then((go) => {
      if (go) onClose();
    });
  const beside = usePressBeside(close);
  const bad = (field: string): string | null => (wrong?.field === field ? wrong.words : null);
  const number = (name: string, value: string, set: (v: string) => void, label: string): ReactNode => (
    <Input
      name={name}
      inputMode="numeric"
      maxLength={4}
      value={value}
      aria-label={label}
      wrong={wrong?.field === name}
      onChange={(e) => set(e.target.value)}
    />
  );
  return (
    <dialog
      ref={box}
      className="dlg form1"
      aria-labelledby="try-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      // A second Escape closes a dialog whatever the page says: it stands again while it holds words.
      onClose={() => {
        if (changed) box.current?.showModal();
        else onClose();
      }}
      {...beside}
    >
      <form
        ref={form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void save().then((ok) => (ok ? onClose() : undefined));
        }}
      >
        <h2 id="try-title">{another ? S.body.anotherTry(title) : S.body.howYouTry(title)}</h2>
        <p>{S.body.setBefore}</p>
        <div className="fields">
          {test ? (
            <>
              <Named name={S.labels.howToDoIt} group>
                <ol className="todo">
                  {test.script.map((step) => (
                    <li key={step}>{fillFor(idea, test.id, step)}</li>
                  ))}
                </ol>
              </Named>
              <Named name={S.labels.passBar} group>
                <p>{fillFor(idea, test.id, test.passBar)}</p>
              </Named>
              {test.typedBar ? (
                <Named name={quotes(test.typedBar.label)} bad={bad("bar")}>
                  <Input
                    name="bar"
                    inputMode="decimal"
                    value={bar}
                    placeholder={test.typedBar.required ? "" : String(test.typedBar.default)}
                    wrong={wrong?.field === "bar"}
                    onChange={(e) => setBar(e.target.value)}
                  />
                </Named>
              ) : null}
            </>
          ) : (
            <>
              <Named name={S.labels.whatYoullDo} bad={bad("what")}>
                <textarea
                  name="what"
                  className="area"
                  rows={3}
                  maxLength={600}
                  value={what}
                  aria-invalid={wrong?.field === "what" || undefined}
                  onChange={(e) => setWhat(e.target.value)}
                />
              </Named>
              <Named name={S.body.buildItIf} bad={bad("yes") ?? bad("of")} group>
                <div className="nums">
                  {number("yes", yes, setYes, S.labels.howManySay)}
                  <span>{S.body.ofWord}</span>
                  {number("of", of, setOf, S.labels.howManyAsk)}
                  <span>{S.body.sayYes}</span>
                </div>
              </Named>
              <Named name={S.body.dropFewer} bad={bad("below")} group>
                <div className="nums">
                  {number("below", below, setBelow, S.labels.dropUnder)}
                  <span>{S.body.doIt}</span>
                </div>
              </Named>
              <Named name={S.labels.whatCounts} bad={bad("counts")}>
                {/* One line that grows: a field cut the writer's words in the middle of one. */}
                <textarea
                  name="counts"
                  className="area line1"
                  rows={1}
                  maxLength={200}
                  value={counts}
                  aria-invalid={wrong?.field === "counts" || undefined}
                  onChange={(e) => setCounts(e.target.value.replace(/\n+/g, " "))}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    form.current?.requestSubmit();
                  }}
                />
              </Named>
            </>
          )}
        </div>
        {/* The other kinds of test, a later day and the owner's guess: rarely wanted, and never in the way. */}
        <Fold title={S.headings.otherWays}>
          <div className="fields ways">
            <Named name={S.labels.kindOfTest} group>
              <Pick
                label={S.labels.kindOfTest}
                value={kind}
                options={[
                  { value: OWN_TEST, label: S.labels.ownKind },
                  ...TEST_LIBRARY.map((t) => ({ value: t.id, label: KIND[t.id] ?? t.name })),
                ]}
                onPick={(to) => {
                  setKind(to);
                  setWrong(null);
                }}
              />
            </Named>
            <Named name={S.labels.startsWhen} group>
              <Pick
                label={S.labels.startsWhen}
                value={days}
                options={DAYS.map((n) => ({ value: String(n), label: S.body.daysAway(n) }))}
                onPick={setDays}
              />
            </Named>
            {mayGuess ? (
              <Named name={S.labels.chance} note={S.body.guessFirst} group>
                <Pick
                  label={S.labels.chance}
                  value={chance}
                  options={[
                    { value: "", label: S.labels.chancePick },
                    ...CHANCES.map((n) => ({ value: String(n), label: S.body.chanceValue(n) })),
                  ]}
                  onPick={setChance}
                />
              </Named>
            ) : null}
          </div>
        </Fold>
        {wrong?.field === "" ? (
          <p className="bad" role="alert">
            {wrong.words}
          </p>
        ) : null}
        <div className="acts1">
          <button type="button" className="btn" onClick={close}>
            {S.buttons.cancel}
          </button>
          <button type="submit" className="btn gold" disabled={busy}>
            {S.buttons.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}
