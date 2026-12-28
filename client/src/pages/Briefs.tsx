import {
  AUTOPLAY_DEFAULT_MAX,
  awakeChoice,
  BRIEFS_MOST,
  expectedSeconds,
  IDEA_FOCUS_KEY,
  practiceSeconds,
  type RoundSettings,
  roundPace,
  sleepsBefore,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { connectedAis, isStopped, keepsFailing, withoutPractice } from "../ais";
import { keepAnswer, lastAnswer } from "../answers";
import { api, type ConfigView, type EstimateView, failed, type UsageView } from "../api";
import { runBetween } from "../components/activity";
import { AiBuilding, City } from "../components/aibuilding";
import { aiState } from "../components/aistate";
import { usePower } from "../components/away";
import { confirmAction } from "../components/confirm";
import { privateSplit, skipsPrivate } from "../components/datause";
import { currentFocus, FocusPicker } from "../components/focus";
import { ActionError, onlyByButton, useAction } from "../components/game";
import { Fold, Ic, useHeadFocus, useStaysHere } from "../components/kit";
import { Pick, Switch } from "../components/popover";
import { navigate } from "../components/ui";
import { useForOneRound, useKeptBrief, useKeptText } from "../components/unsaved";
import { shortTower } from "../feedlines";
import { formatClock, shortened } from "../format";
import { questionGone, questionLost, withNote } from "../keptbrief";
import { useWriters } from "../pickedtowers";
import { figuresFor, keepFigures, keptFigures, roundRequest, stoppedOf } from "../roundfigures";
import { keepRuns, nextTimeOfDay, RUN_PICKS, type Runs, readRuns } from "../roundruns";
import { START_WAITS_MS, type StartPress, startPressNow } from "../startpress";
import { useConnection, world } from "../store";
import { listOf, S } from "../strings";
import { realTowerReady } from "../towerready";
import { fallsShort } from "../usagemeters";
import { quotes, shortName } from "../words";

type PhoneNote = NonNullable<WorldState["phoneNotes"]>[number];

/** Something said before a round starts, with what can be done about it at its end. */
function Told({ bad = false, children, does }: { bad?: boolean; children: ReactNode; does?: ReactNode }) {
  return (
    <div className="told1">
      <span className={bad ? "bad" : "ink"}>{children}</span>
      {does}
    </div>
  );
}
const does = (label: string, onPress: () => void): ReactNode => (
  <button key={label} type="button" className="link" onClick={onPress}>
    {label}
  </button>
);

/** How many kept questions stand under the box; the rest are a number. */
const QUEUED = 3;

/** The questions kept for later: the next round takes the first where nothing is typed. */
function Queue({ state }: { state: WorldState }) {
  const action = useAction();
  const all = state.briefQueue;
  if (all.length === 0) return null;
  const takeOut = (item: (typeof all)[number]): void =>
    void confirmAction({
      title: S.headings.removeBriefAsk,
      body: S.body.removeBriefAsk,
      confirm: S.buttons.takeQuestionOut,
      cancel: S.buttons.keepNote,
    }).then((sure) => (sure ? action.run(api.removeBrief(item.queueItemId)) : null));
  return (
    <>
      {all.slice(0, QUEUED).map((item, k) => (
        <Told key={item.queueItemId} does={does(S.buttons.takeQuestionOut, () => takeOut(item))}>
          {k === 0
            ? S.body.nextQuestion(quotes(shortened(item.brief, 90)))
            : S.body.thenQuestion(quotes(shortened(item.brief, 90)))}
          {item.private ? <span className="st"> {S.body.queuePrivate}</span> : null}
        </Told>
      ))}
      {all.length > QUEUED ? <p className="st">{S.body.andMore(all.length - QUEUED)}</p> : null}
      <ActionError error={action.error} />
    </>
  );
}

/**
 * What was written on the phone and waits here (research 101). A note is no question by itself: half a thought would be
 * run. Using one fills the box; it goes when the round it went with has started, so a changed mind loses nothing.
 */
function PhoneNotes({
  state,
  using,
  onUse,
}: {
  state: WorldState;
  using: readonly string[];
  onUse: (note: PhoneNote, as: "question" | "idea") => void;
}) {
  const action = useAction();
  const notes = (state.phoneNotes ?? []).filter((n) => !using.includes(n.noteId));
  const remove = (note: PhoneNote): void =>
    void confirmAction({
      title: S.headings.removeNoteAsk,
      body: S.body.removeNoteAsk(quotes(shortened(note.text, 90))),
      confirm: S.buttons.removeNote,
      cancel: S.buttons.keepNote,
    }).then((sure) => (sure ? action.run(api.removeNote(note.noteId)) : null));
  return (
    <>
      {notes.map((note) => (
        <Told
          key={note.noteId}
          does={
            <>
              {does(S.buttons.useNote, () => onUse(note, "question"))}
              {does(S.buttons.useNoteIdea, () => onUse(note, "idea"))}
              {does(S.buttons.removeNote, () => remove(note))}
            </>
          }
        >
          {S.body.fromPhone(quotes(note.text))}
        </Told>
      ))}
      <ActionError error={action.error} />
    </>
  );
}

const HOURS = ["05:00", "06:00", "07:00", "08:00", "09:00"] as const;
const hourWords = (hhmm: string): string => formatClock(nextTimeOfDay(hhmm, Date.now()) ?? 0);

/**
 * New round (decisions 509 and 580; the design of 2026-12-26): the question, what kind, which topics, who writes and three
 * lines at the left; at the right the owner's town with whoever writes lit, and over it what a press gets: how many people,
 * how many ideas, how long and what it costs. The estimate works itself out and Start waits for it. Before a town's first
 * round only the kinds and topics show, and "More choices" brings the rest.
 */
export function BriefsPage({ state, config }: { state: WorldState; config: ConfigView | null }) {
  const towers = connectedAis(state, config);
  const head = useHeadFocus();
  const stays = useStaysHere();
  // Kept when the owner goes to another page and back (unsaved.tsx): nothing here is saved.
  const [typed, changeTyped] = useKeptBrief();
  const { brief, ownIdea } = typed;
  const setBrief = (text: string): void => changeTyped({ brief: text });
  // Kept with the brief, so a private brief never comes back unticked (code review, decision 382).
  const isPrivate = typed.private;
  const setPrivate = (on: boolean): void => changeTyped({ private: on, byNote: false });
  // The owner's own idea for this round, written before its ideas show (decision 338).
  const setOwnIdea = (text: string): void => changeTyped({ ownIdea: text });
  // The phone's notes in the two boxes now; each leaves the list when what it became has been sent.
  const [noteInBrief, setNoteInBrief] = useKeptText("briefs.note");
  // The question of a round that was cut off stands in the box again, once: nobody types it twice.
  const [backFrom, setBackFrom] = useKeptText("briefs.back", true);
  const lost = questionLost(state, S.labels.briefPlaceholder);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another round's question is the trigger.
  useEffect(() => {
    if (!lost || backFrom === lost.roundId) return;
    setBackFrom(lost.roundId);
    if (brief.trim() === "") changeTyped(withNote(typed, lost));
  }, [lost?.roundId]);
  const [noteInIdea, setNoteInIdea] = useKeptText("briefs.ownNote");
  const takeNote = async (note: PhoneNote, as: "question" | "idea"): Promise<void> => {
    const idea = as === "idea";
    if (
      (idea ? ownIdea : brief).trim() !== "" &&
      !(await confirmAction({
        title: S.headings.replaceTypedAsk,
        body: S.body.replaceTypedAsk,
        confirm: S.buttons.replaceTyped,
        cancel: S.buttons.keepTyped,
        final: true,
      }))
    )
      return;
    if (idea) {
      setOwnIdea(note.text);
      setNoteInIdea(note.noteId);
      setMore(true);
    } else {
      changeTyped(withNote(typed, note));
      setNoteInBrief(note.noteId);
    }
    window.setTimeout(() => {
      const box = document.getElementById(idea ? "own-idea-text" : "brief-text");
      box?.scrollIntoView({ block: "center" });
      box?.focus();
    }, 0);
  };
  /** The notes that went with what was sent are done with. One already gone is no matter. */
  const notesSent = (ids: string[]): void => {
    for (const id of ids) if (id !== "") void api.removeNote(id);
  };
  const once = useForOneRound();
  const { runs: runsKept, setRuns: setRunsKept } = once;
  const [usage, setUsage] = useState<UsageView | null>(() => lastAnswer("usage"));
  const power = usePower();
  const [error, setError] = useState<string | null>(null);
  /** Why no round can start as things are set: said plainly, since nobody pressed Start. */
  const [cannot, setCannot] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const queueAction = useAction();
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  const busy = round?.status === "running" || state.autoplay.on;
  // Until a town has had a round, only what a first one needs; the rest is a press away.
  const first = state.roundOrder.length === 0;
  const [more, setMore] = useState(ownIdea.trim() !== "");
  const practiceOnly = towers.every((t) => t.policy === "mock");
  const short = (first || practiceOnly) && !more;
  const maxSet = state.settings["autoplay.maxRounds"];
  const most = typeof maxSet === "number" ? maxSet : AUTOPLAY_DEFAULT_MAX;
  const hasLocal = towers.some((t) => t.policy === "local");
  const kept = readRuns(runsKept, Math.max(most, 50), hasLocal);
  // A number typed on the page before this one, or a run "until something stops it": both have gone.
  const runs: Runs = kept.kind === "wrong" || kept.kind === "limit" ? { kind: "count", n: 1 } : kept;
  const setRuns = (next: Runs): void => setRunsKept(keepRuns(next));
  const count = runs.kind === "count" ? Math.min(runs.n, most) : 1;

  // Real towers by default; the practice tower sits out beside them. The choice is the town's: Usage changes the same
  // one (decision 579).
  const writers = useWriters(state, towers);
  const { on: selected } = writers;
  const listed = withoutPractice(towers, selected);
  // Leaving out the outside judges for this round alone: kept with what is typed until the round has started.
  const outsideOff = once.outside === "off";
  const plan = {
    brief,
    isPrivate,
    selected,
    outsideOff,
    connected: world.connection === "connected",
  };
  const request = roundRequest(plan);
  const stopped = stoppedOf(state, selected);

  // Worked out by itself, a moment after the last change of anything it depends on. The same round as the last time stands
  // there at once, and is asked for again behind it.
  const asked = useRef(0);
  const asksFor = figuresFor(state, plan);
  const [found, setEstimate] = useState<EstimateView | null>(null);
  const estimate = found ?? keptFigures(asksFor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the round is made of is the trigger.
  useEffect(() => {
    asked.current += 1;
    const mine = asked.current;
    setEstimate(null);
    setCannot(null);
    if (busy || selected.length === 0 || world.connection !== "connected") return;
    const timer = window.setTimeout(() => {
      void Promise.all([api.estimate(request), api.usage()]).then(([result, used]) => {
        // A newer change has asked again.
        if (asked.current !== mine) return;
        if (failed(result)) return setCannot(result.reason);
        setError(null);
        setEstimate(keepFigures(asksFor, result));
        if (!failed(used)) setUsage(keepAnswer("usage", used));
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [asksFor]);

  const until = runs.kind === "night" ? nextTimeOfDay(runs.at, Date.now()) : null;
  const startBlocked =
    working || busy || selected.length === 0 || (runs.kind === "night" ? until === null : cannot !== null);
  // The estimate is worked out in under a second: Start doesn't blink meanwhile, and a press then starts once it is there.
  const [pressed, setPressed] = useState<StartPress | null>(null);
  const waits = runs.kind !== "night" && estimate === null;
  const start = async (): Promise<void> => {
    setWorking(true);
    setError(null);
    // The first round goes by the kind that shows as picked, which nothing has saved yet.
    if (first && state.settings[IDEA_FOCUS_KEY] === undefined)
      await api.setSetting(IDEA_FOCUS_KEY, currentFocus(state));
    const what = { ...request, ownIdea: ownIdea.trim() || undefined };
    const result =
      runs.kind === "count" && count === 1
        ? await api.startRound(what)
        : await api.startAutoplay(
            runs.kind === "night"
              ? { ...what, rounds: runs.n, until: until ?? undefined }
              : { ...what, rounds: count },
          );
    setWorking(false);
    if (failed(result)) setError(S.body.didntStart(result.reason));
    else {
      notesSent([brief.trim() === "" ? "" : noteInBrief, ownIdea.trim() === "" ? "" : noteInIdea]);
      changeTyped({ ...questionGone(typed), ownIdea: "" });
      setNoteInBrief("");
      setNoteInIdea("");
      once.over();
      // To where it happens: the form emptied and stayed, and three of four thought nothing had started.
      navigate("round");
    }
  };

  // A press is for this moment and for the round as it stands (`startpress.ts`).
  const connected = useConnection() === "connected";
  const standsFor = JSON.stringify([brief, ownIdea, selected, outsideOff, isPrivate, runsKept]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what a press waits for, and what ends it, are the triggers.
  useEffect(() => {
    if (!pressed) return;
    const look = (): void => {
      const next = startPressNow(pressed, {
        standsFor,
        at: Date.now(),
        connected,
        ready: !waits,
        cannot: cannot !== null,
      });
      if (next === "wait") return;
      setPressed(null);
      if (next === "say") setError(S.body.didntStart(S.errors.offline));
      if (next === "start" && !startBlocked) void start();
    };
    look();
    const timer = window.setTimeout(look, START_WAITS_MS);
    return () => window.clearTimeout(timer);
  }, [pressed, waits, connected, standsFor, cannot]);
  // What was wrong with a press is about the round as it was then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the round is the trigger.
  useEffect(() => setError(null), [standsFor]);

  const later = async (): Promise<void> => {
    if (brief.trim().length === 0 || queueAction.busy) return;
    setError(null);
    if (await queueAction.run(api.queueBrief(brief.trim(), isPrivate), S.body.keptForLater)) {
      notesSent([noteInBrief]);
      setNoteInBrief("");
      changeTyped(questionGone(typed));
    }
  };
  const name = (id: string): string => shortTower(state.towers[id]?.name ?? id);
  const nextQueued = brief.trim() === "" ? state.briefQueue[0] : undefined;

  // What it takes: the time at this town's own pace, then what it costs.
  const seconds = estimate ? expectedSeconds(estimate.estimate, roundPace(state)) : 0;
  // Said only where the computer would go to sleep before the round is done (decision 556).
  const asleepAfter = sleepsBefore(power, awakeChoice(state.settings), seconds * count);
  // An AI that hasn't enough left for it would write part of a round and use up its day.
  const over = Object.entries(estimate?.estimate ?? {}).flatMap(([id, asks]) => {
    const view = usage?.towers.find((t) => t.towerId === id);
    const short = view ? fallsShort(view, asks, count) : null;
    return short ? [{ id, ...short }] : [];
  });
  /** How much of its week a round takes of an AI on the owner's plan. */
  const weekShare = (id: string): number | null => {
    const week = usage?.towers.find((t) => t.towerId === id)?.limits.callsPerWeek;
    const asks = estimate?.estimate[id]?.calls;
    return week && asks ? Math.round((asks / week) * 100) : null;
  };

  const everyRound = currentFocus(state).own;
  // Counted only if it can work: a closed AI stood in the list beside "20 of 23 people", and so did one that a private
  // brief passes by. With nothing typed the round takes the queue's first brief, private or not.
  const privateRound = isPrivate || nextQueued?.private === true;
  const shut = (id: string): boolean => privateRound && skipsPrivate(state, id);
  // Through the night only the AIs on this computer play: the picked ones, or where none is picked all there are.
  const local = towers.filter((t) => t.policy === "local").map((t) => t.id);
  const night = local.some((id) => selected.includes(id))
    ? local.filter((id) => selected.includes(id))
    : local;
  const plays = runs.kind === "night" ? night : selected;
  const able = plays.filter((id) => !stopped.includes(id) && !shut(id));
  const peopleOf = (ids: readonly string[]): number =>
    ids.reduce(
      (n, id) => n + (state.towers[id]?.agentIds ?? []).filter((a) => state.agents[a]?.active).length,
      0,
    );
  const atWork = peopleOf(able);
  const each =
    (
      {
        ...(config?.roundSettings ?? {}),
        ...((state.settings["round.settings"] ?? {}) as Partial<RoundSettings>),
      } as Partial<RoundSettings>
    ).ideasPerAgent ?? 1;
  const ideas = atWork * each * count;
  // Too few requests left today for its people to write, argue and improve one idea each.
  const mute = over.filter((o) => o.left !== null && o.left < peopleOf([o.id]) * each * 3).map((o) => o.id);
  // One that never has enough for a whole round writes its ideas all the same: said before every round, it says nothing.
  const few = over.filter((o) => o.left !== null && (!o.always || mute.includes(o.id)));
  // One that keeps failing may give nothing again: how many are sure to come is said too.
  const sure = peopleOf(able.filter((id) => !keepsFailing(state, id) && !mute.includes(id))) * each * count;
  // What a press gets, held while a change is worked out so that the lines never blink.
  const lastSeconds = useRef(0);
  if (seconds > 0) lastSeconds.current = seconds;
  const pretend = estimate?.league === "mock";
  const minutes = Math.round(
    ((seconds || lastSeconds.current) * count + (pretend ? practiceSeconds(state) : 0)) / 60,
  );
  // An AI that only grades: a round kept to one local AI still went out to three others (three testers, 2026-12-24). It
  // is said in sight, with the way to leave them out.
  const jury = estimate?.jury ?? [];
  const onlyGrade = [...new Set([...jury, ...(estimate?.outside ?? [])].map((j) => j.towerId))].filter(
    (id) => !selected.includes(id),
  );
  const outsideAlone = onlyGrade.length > 0 && onlyGrade.every((id) => !jury.some((j) => j.towerId === id));
  const now = Date.now();
  /** What an AI says under its name: what keeps it out, else how many write there. */
  const saysOf = (t: TowerState): { words: string; bad: boolean } => {
    if (shut(t.id)) return { words: S.body.mayLearn, bad: false };
    const is = aiState(state, t, config, false, now);
    if (is.until) return { words: S.body.untilTime(is.until), bad: false };
    if (isStopped(t)) return { words: is.word ?? "", bad: true };
    if (is.trouble) return { words: S.body.keepsFailing, bad: true };
    return t.policy === "mock"
      ? { words: S.body.pretend, bad: false }
      : { words: S.body.peopleCount(peopleOf([t.id])), bad: false };
  };
  const cost = Object.entries(estimate?.estimate ?? {}).flatMap(([id]) => {
    const policy = state.towers[id]?.policy;
    const share = policy === "subscription" ? weekShare(id) : null;
    if (share !== null) return [S.body.ofClaudeWeek(share * count)];
    return policy === "api" ? [S.body.costsMoney(name(id))] : [];
  })[0];
  const mine = towers.filter((t) => privateRound && !skipsPrivate(state, t.id) && t.policy !== "mock");
  const noPrivate = isPrivate && privateSplit(state).goes.length === 0;
  const warnings: ReactNode[] = busy
    ? []
    : [
        // Somebody typed a question of their own and got a price watcher for market researchers (2026-12-27).
        !realTowerReady(state) && config && !config.mockOnly ? (
          <Told
            key="practice"
            does={
              <a className="link" href="#/settings/ai">
                {S.buttons.connectAnAi}
              </a>
            }
          >
            {S.body.practiceOnly}
          </Told>
        ) : null,
        estimate?.ungraded ? (
          <Told
            key="ungraded"
            bad
            does={
              <a className="link" href="#/settings/judges">
                {S.buttons.turnJudgeOn}
              </a>
            }
          >
            {S.body.nobodyGrades}
          </Told>
        ) : null,
        ...over
          .filter((o) => o.left === null && !o.always)
          .map(({ id }) => (
            <Told
              key={`over-${id}`}
              bad
              does={selected.includes(id) ? does(S.buttons.leaveItOut, () => writers.toggle(id)) : null}
            >
              {S.body.wouldStop(name(id))}
            </Told>
          )),
        few[0] ? (
          <Told
            key="few"
            // With a free AI it is so before most rounds, and it still writes its ideas: no alarm. One that can't is.
            bad={few.some((o) => mute.includes(o.id))}
            does={
              few.every((o) => selected.includes(o.id))
                ? does(few.length === 1 ? S.buttons.leaveItOut : S.buttons.leaveOut, () => {
                    for (const o of few) writers.toggle(o.id);
                  })
                : null
            }
          >
            {few.length === 1
              ? S.body.tooFewLeft(name(few[0].id), few[0].left ?? 0, few[0].needs)
              : S.body.tooFewEach(listOf(few.map((o) => name(o.id))))}
          </Told>
        ) : null,
        onlyGrade.length > 0 && selected.length > 0 && !short ? (
          <Told
            key="grade"
            does={outsideAlone ? does(S.buttons.leaveOut, () => once.setOutside("off")) : null}
          >
            {S.body.gradesToo(listOf(onlyGrade.map(name)), onlyGrade.length)}
          </Told>
        ) : null,
        privateRound && atWork === 0 && mine.length > 0 ? (
          <Told
            key="private"
            does={
              mine[0] ? does(S.body.turnOn(name(mine[0].id)), () => writers.toggle(mine[0]?.id ?? "")) : null
            }
          >
            {S.body.turnOnPrivate(listOf(mine.map((t) => name(t.id))))}
          </Told>
        ) : noPrivate ? (
          <Told key="private">{S.body.privateGoesNowhere}</Told>
        ) : null,
        asleepAfter !== null ? (
          <Told
            key="sleep"
            does={
              <a className="link" href="#/settings/sleep">
                {S.buttons.changeSleep}
              </a>
            }
          >
            {S.body.sleepsFirst(Math.max(1, Math.round(asleepAfter / 60)))}
          </Told>
        ) : null,
        runs.kind === "night" ? (
          <Told key="lid">
            {S.body.nightOnly(listOf(night.map(name)), night.length)} {S.body.lidOpen}
          </Told>
        ) : null,
      ].filter((n) => n !== null);

  /** Why there is nothing to count: what goes on, or what is missing. */
  const instead: ReactNode =
    error !== null ? (
      <span className="bad" role="alert">
        {error}
      </span>
    ) : round?.status === "running" ? (
      <>
        {S.body.roundOnNow(round.number)}{" "}
        <a className="link" href="#/round">
          {S.buttons.goToIt}
        </a>
      </>
    ) : busy ? (
      runBetween(state.autoplay)
    ) : config === null ? null : privateRound && atWork === 0 ? (
      S.body.noPrivateAi
    ) : selected.length === 0 || (atWork === 0 && !cannot) ? (
      S.body.nobodyLeft
    ) : cannot ? (
      <>
        {cannot}{" "}
        <a className="link" href="#/settings/ai">
          {S.buttons.openSettings}
        </a>
      </>
    ) : null;
  const fact = (what: string, says: ReactNode): ReactNode => (
    <div>
      <dt>{what}</dt>
      <dd>{says}</dd>
    </div>
  );
  const setNight = (at: string): void => setRuns({ kind: "night", at, n: null });
  const runsValue = runs.kind === "night" ? "night" : String(count);
  return (
    <form
      className="make"
      onKeyDown={onlyByButton}
      onSubmit={(e) => {
        e.preventDefault();
        if (startBlocked) return;
        setError(null);
        setPressed({ standsFor, at: Date.now() });
      }}
    >
      <main id="main" className="form" tabIndex={-1}>
        <div>
          <h1 ref={head} tabIndex={-1} id="ask-title">
            {S.headings.askFor}
          </h1>
          <div className="askbox">
            {/* Up to 400 characters. Enter starts a new line and never submits (the audit of 2026-12-21). */}
            <textarea
              id="brief-text"
              className="area"
              rows={3}
              value={brief}
              aria-labelledby="ask-title"
              onChange={(e) => {
                setBrief(e.target.value);
                // Emptied: what is typed next is not the note.
                if (e.target.value === "") setNoteInBrief("");
              }}
              placeholder={nextQueued ? quotes(nextQueued.brief) : S.body.askHint}
              maxLength={400}
            />
            <div className="under">
              <span className="bad" role="status">
                {queueAction.error}
              </span>
              {brief.trim() !== "" && state.briefQueue.length < BRIEFS_MOST ? (
                <button type="button" className="link" onClick={() => void later()}>
                  {S.buttons.addToQueue}
                </button>
              ) : null}
            </div>
          </div>
          <div className="mine1">
            <Queue state={state} />
            <PhoneNotes
              state={state}
              using={[noteInBrief, noteInIdea]}
              onUse={(note, as) => void takeNote(note, as)}
            />
            {everyRound === "" ? null : (
              <Told
                does={
                  <a className="link" href="#/settings/note">
                    {S.buttons.changeIt}
                  </a>
                }
              >
                {S.body.everyWriterGets(quotes(shortened(everyRound, 90)))}
              </Told>
            )}
          </div>
          <FocusPicker state={state} first={first} asked={brief.trim() !== ""} />
          {short ? (
            <div className="part more2">
              <button type="button" className="btn bare" onClick={() => setMore(true)}>
                <Ic of={ChevronDown} />
                {S.labels.moreChoices}
              </button>
            </div>
          ) : config === null ? null : (
            <>
              <div className="part">
                <span className="sm" id="who-writes">
                  {S.headings.whoWrites}
                </span>
                {/* biome-ignore lint/a11y/useSemanticElements: switches in a grid, named by the words beside them. */}
                <div className="sws" role="group" aria-labelledby="who-writes">
                  {listed.map((t) => {
                    const on = selected.includes(t.id) && !shut(t.id);
                    const says = saysOf(t);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        disabled={shut(t.id)}
                        onClick={() => writers.toggle(t.id)}
                      >
                        <AiBuilding state={state} id={t.id} off={!on} />
                        <span>
                          <b>{name(t.id)}</b>
                          <span className={says.bad && on ? "sm bad" : "sm"}>{says.words}</span>
                        </span>
                        <span className="switch" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="topline">
                <div className="opt">
                  <span>{S.headings.autoplay}</span>
                  {runs.kind === "night" ? (
                    <>
                      <span className="sm">{S.labels.stopsAt}</span>
                      <Pick
                        label={S.labels.stopsAt}
                        width={112}
                        value={HOURS.find((h) => h === runs.at) ?? "07:00"}
                        options={HOURS.map((h) => ({ value: h, label: hourWords(h) }))}
                        onPick={setNight}
                      />
                    </>
                  ) : null}
                  <Pick
                    label={S.headings.autoplay}
                    width={172}
                    value={runsValue}
                    options={[
                      ...RUN_PICKS.filter((n) => n <= most).map((n) => ({
                        value: String(n),
                        label: n === 1 ? S.labels.justOne : S.body.roundsCount(n),
                      })),
                      ...(hasLocal ? [{ value: "night", label: S.labels.overnight }] : []),
                    ]}
                    onPick={(to) =>
                      to === "night" ? setNight("07:00") : setRuns({ kind: "count", n: Number(to) })
                    }
                  />
                </div>
                <div className="opt">
                  <span>{S.labels.privateLine}</span>
                  <Switch on={isPrivate} label={S.labels.privateLine} onFlip={setPrivate} />
                </div>
                {/* Open whenever it holds something: half a sentence left in it, folded away, went into the next
                    round (the playtest of 2026-12-22). */}
                <Fold
                  title={S.labels.addOwnIdea}
                  right={ownIdea.trim() === "" ? S.labels.none : shortName(shortened(ownIdea, 40))}
                  open={ownIdea.trim() !== ""}
                >
                  <textarea
                    id="own-idea-text"
                    className="area"
                    rows={3}
                    maxLength={600}
                    value={ownIdea}
                    aria-label={S.labels.addOwnIdea}
                    placeholder={S.body.ownIdeaIs}
                    onChange={(e) => {
                      setOwnIdea(e.target.value);
                      if (e.target.value === "") setNoteInIdea("");
                    }}
                  />
                  <p className="sm un2">
                    {estimate?.ownGraded === false ? S.body.ownIdeaNoGrade : S.body.ownIdeaHint}
                  </p>
                </Fold>
              </div>
            </>
          )}
        </div>
      </main>
      <aside className="stage" aria-label={S.labels.yourRound}>
        <City
          state={state}
          lit={able.filter((id) => state.towers[id]?.policy !== "mock" || able.length === 1)}
          big
        />
        <section className="box sumup">
          {warnings.length > 0 || stays ? (
            <div className="why">
              {stays ? <p>{stays}</p> : null}
              {warnings}
            </div>
          ) : null}
          <div role="status">
            <dl>
              {instead ? (
                <div>
                  <dd>{instead}</dd>
                </div>
              ) : (
                <>
                  {fact(S.headings.whoWrites, S.body.aiPeopleCount(atWork))}
                  {runs.kind === "night"
                    ? fact(S.headings.ideas, S.body.upToEach(atWork * each))
                    : ideas > 0
                      ? fact(
                          S.headings.ideas,
                          `${sure > 0 && sure < ideas ? S.body.fromTo(sure, ideas) : S.body.upTo(ideas)}${pretend ? S.body.pretendEnd : ""}`,
                        )
                      : null}
                  {runs.kind === "night" && until !== null
                    ? fact(S.labels.time, S.body.untilTime(formatClock(until)))
                    : // The two lines have their places from the first frame; what is in them comes in a moment.
                      fact(
                        S.labels.time,
                        estimate || lastSeconds.current > 0 ? S.body.aboutTime(minutes) : "\u00a0",
                      )}
                  {runs.kind === "night"
                    ? fact(S.labels.cost, S.body.freeWord)
                    : fact(S.labels.cost, estimate ? (cost ?? S.body.freeWord) : "\u00a0")}
                </>
              )}
            </dl>
          </div>
          {/* Not `disabled`: it stays in the Tab order while a round runs (the audit's P2-11). */}
          <button type="submit" className="btn gold" aria-disabled={startBlocked || undefined}>
            {runs.kind === "night"
              ? S.buttons.startRun
              : count === 1
                ? S.buttons.startRound
                : S.buttons.startRounds(count)}
          </button>
        </section>
      </aside>
    </form>
  );
}
