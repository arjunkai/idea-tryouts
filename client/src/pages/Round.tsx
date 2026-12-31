import {
  type FeedItem,
  gradesHidden,
  ideasToMark,
  marksMade,
  nobodyGraded,
  ROUND_STEPS,
  type RoundState,
  type RoundStep,
  reportHeld,
  roundProgress,
  roundStatus,
  roundsToMark,
  roundWaitsOn,
  runAhead,
  secondsLeft,
  stepIsLate,
  stillAsked,
  type WorldState,
} from "@agent-city/shared";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, failed } from "../api";
import { runBetween } from "../components/activity";
import { FaceOf } from "../components/face";
import { ActionError, shortDate, useAction } from "../components/game";
import { GradeCells, IdeaCell, IdeaTr } from "../components/idearow";
import { Bar, Cols, Fit, focusNextHead, Page, Top, useOld, useStaysHere, vars, Who } from "../components/kit";
import { OwnRow } from "../components/ownidea";
import { AskUnder } from "../components/popover";
import { RoundList } from "../components/roundlist";
import { say } from "../components/said";
import { isSaved, SaveMark } from "../components/saving";
import { Steps } from "../components/steps";
import { nameOf, rowOpens, useJumpTo, useNow } from "../components/ui";
import { YesNo } from "../components/yesno";
import { shortTower } from "../feedlines";
import { holdLights } from "../lights";
import { ownIdeaOf } from "../ownidea";
import { PHASES, phaseAt, phaseShare, phasesDone } from "../phases";
import { plainRunEnd, plainStop } from "../plainstop";
import {
  byAge,
  endedLine,
  gradedGroups,
  gradedLine,
  ratesBeside,
  stillFinishing,
  stoppedNow,
  whatStopped,
} from "../roundwords";
import { RATE, replaceAddress } from "../routes";
import { runRows } from "../runrows";
import { listOf, S } from "../strings";
import { realTowerReady } from "../towerready";
import { shortName, wholeLine } from "../words";

const towerName = (state: WorldState, id: string): string => shortTower(state.towers[id]?.name ?? id);
const aiLink = (state: WorldState, id: string): ReactNode => (
  <a className="link" href={`#/usage/${encodeURIComponent(id)}`}>
    {towerName(state, id)}
  </a>
);

/** "Groq, Gemini and NVIDIA", each a link. */
const aiLinks = (state: WorldState, ids: readonly string[]): ReactNode =>
  ids.map((id, k) => (
    <span key={id}>
      {k === 0 ? null : k === ids.length - 1 ? ` ${S.body.andWord} ` : ", "}
      {aiLink(state, id)}
    </span>
  ));

const ASKED = 74;
/** What was typed for a round; null where nothing was. */
function askedFor(round: RoundState): string | null {
  if (round.brief === S.labels.briefPlaceholder || /^startup ideas$/i.test(round.brief)) return null;
  const short =
    round.brief.length > ASKED
      ? `${round.brief.slice(0, ASKED - 4).replace(/\s+\S*$/, "")}…`
      : round.brief.replace(/\.$/, "");
  return S.body.youAskedFor(short);
}

/** Stops the running round, after a small question at the button that says what is kept. */
function StopRound({
  round,
  inSo,
  rest,
  more,
}: {
  round: RoundState;
  inSo: number;
  rest: number;
  /** How many rounds would come after it. */
  more: number;
}) {
  const step = ROUND_STEPS.indexOf((round.step as RoundStep | null) ?? "brief");
  const stop = async (): Promise<void> => {
    // From then on the page itself says that it is stopping.
    const result = await api.stopRound();
    if (failed(result)) say(result.reason);
  };
  return (
    <AskUnder
      label={S.buttons.stopRound}
      title={S.headings.stopRoundAsk}
      keep={S.buttons.keepRunning}
      go={more > 0 ? S.buttons.stopNow : S.buttons.stopRound}
      also={more > 0 ? { label: S.buttons.stopAutoplay, onGo: () => void api.stopAutoplay() } : undefined}
      tip={S.body.asksFirst}
      lose
      onGo={() => void stop()}
    >
      {step > ROUND_STEPS.indexOf("vote")
        ? S.body.stopGraded
        : step >= ROUND_STEPS.indexOf("critique")
          ? S.body.stopGrading
          : S.body.stopWriting(inSo, rest)}
      {more > 0 ? ` ${S.body.stopRunToo(more)}` : null}
    </AskUnder>
  );
}

/** What happens to a running round, in its own box, where room is kept for it: nothing under it moves when it comes. */
function runSays(state: WorldState, round: RoundState, now: number): ReactNode {
  if (round.stopping) return stillFinishing(state, round);
  const out = stoppedNow(state, round);
  const [one, ...more] = out;
  if (one) {
    const why = plainStop(one.statusReason ?? "");
    return (
      <>
        {more.length === 0 ? (
          <>
            {aiLink(state, one.id)}: {why.charAt(0).toLowerCase() + why.slice(1)}.
          </>
        ) : (
          // Two or more: who, and why stands where each name leads.
          <>
            {aiLinks(
              state,
              out.map((t) => t.id),
            )}{" "}
            {S.body.haveStopped}
          </>
        )}
        {out.length < round.towers.length ? ` ${S.body.othersGoOn}` : null}
      </>
    );
  }
  const waits = roundWaitsOn(state);
  if (waits) return S.body.roundWaitsOn(listOf(waits.names.map(shortTower)), waits.computer);
  // The step takes far longer than it should, and one or two are still at it: that is what somebody who looks wants to know.
  const slow = stepIsLate(state, round, now) ? stillAsked(state).map(shortTower) : [];
  if (slow.length === 1 || slow.length === 2) return S.body.slowerThanUsual(listOf(slow), slow.length);
  if (round.skipped.length > 0)
    return (
      <>
        {round.skipped.map((s, k) => (
          <span key={s.towerId}>
            {k > 0 ? " " : null}
            {aiLink(state, s.towerId)} {S.body.sitsOut(plainStop(s.reason))}
          </span>
        ))}
      </>
    );
  return null;
}

/**
 * A running round (the owner, 2026-12-25: nothing moves while I look): how far it is, and a row for everybody who writes,
 * from the first second to the last. What comes in fills the cell that was kept for it. Once it is over the page stays as
 * it is, at 100%, until the owner presses on.
 */
function Running({
  state,
  round,
  onRate,
}: {
  state: WorldState;
  round: RoundState;
  /** The round has ended while it was looked at: the way on. */
  onRate: (() => void) | null;
}) {
  const now = useNow();
  const over = round.status !== "running";
  const rows = runRows(state, round);
  const inSo = rows.filter((r) => r.idea).length;
  const status = roundStatus(state);
  const left = status.kind === "round" ? status.roundsLeft : null;
  const stoppingRun = status.kind === "round" && status.stopping;
  const percent = over ? 100 : roundProgress(state, round, now).percent;
  const seconds = over ? null : secondsLeft(state, round, now);
  const at = over ? -1 : phaseAt(round.step as RoundStep | null);
  const grading = at === 2 || over;
  const ideas = ideasToMark(state, round).length;
  const run = left !== null && left > 0 ? S.body.roundsAfterThis(runAhead(state)?.rounds ?? left) : null;
  const townsFirst = state.roundOrder.length === 1;
  const old = useOld();
  // Out of those who can still write: the people of an AI that stopped are no longer waited for.
  const canCome = rows.filter((r) => r.idea || r.says !== S.body.runNoAnswer).length;
  const parts = phasesDone(percent);
  return (
    <>
      <section className="box prog" aria-label={S.body.howFar}>
        <div className="h">
          <span className="fig">{over ? S.body.doneWord : S.body.percentDone(percent)}</span>
          <span className="run" role="status">
            {over
              ? null
              : (runSays(state, round, now) ??
                (stoppingRun ? S.body.runStopping : (run ?? (townsFirst ? S.body.mayClose : null))))}
          </span>
          <span className="left num">
            {seconds === null || round.stopping
              ? null
              : old
                ? S.body.signOld
                : S.body.minLeft(Math.ceil(seconds / 60))}
          </span>
          {onRate ? (
            <button type="button" className="btn gold" onClick={onRate}>
              {S.body.rateThe(ideas)}
            </button>
          ) : over ? null : round.stopping ? (
            <button type="button" className="btn" disabled>
              {S.headings.stoppingRound}
            </button>
          ) : (
            <StopRound
              round={round}
              inSo={inSo}
              rest={rows.length - inSo}
              more={stoppingRun ? 0 : (left ?? 0)}
            />
          )}
        </div>
        <div
          className="phases"
          role="progressbar"
          aria-label={S.body.roundLabel(round.number)}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{ gridTemplateColumns: PHASES.map((_, k) => `${phaseShare(k)}fr`).join(" ") }}
        >
          {PHASES.map((p, k) => {
            return (
              <div key={p.name}>
                <Bar gold at={(parts[k] ?? 0) * 100} />
                <span className={k === at ? "sm on" : "sm"} aria-current={k === at ? "step" : undefined}>
                  {p.name}
                  {k === at && k === 0 ? (
                    <>
                      , <span className="num">{S.body.soManyOf(inSo, canCome)}</span>
                    </>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <table className="writers">
        <Cols of={[220, null, 124]} />
        <thead>
          <tr>
            <th scope="col">{S.labels.writer}</th>
            <th scope="col">{S.labels.idea}</th>
            <th scope="col" className="r">
              {grading ? S.labels.gradersDone : null}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { idea } = row;
            const open = idea ? `#/board/${encodeURIComponent(idea.id)}` : null;
            const says = grading && idea ? row.graders : null;
            return (
              <tr
                key={row.key}
                className={open ? "go" : undefined}
                data-tower={row.towerId}
                {...(open
                  ? rowOpens(() => {
                      location.hash = open;
                    })
                  : {})}
              >
                <td>
                  <Who
                    plain
                    face={<FaceOf state={state} id={row.agentId} />}
                    name={nameOf(state, row.agentId)}
                    line={towerName(state, row.towerId)}
                  />
                </td>
                <td>
                  {idea && open ? (
                    <div className="in-soft">
                      <a className="t" href={open}>
                        {shortName(idea.current.title)}
                      </a>
                      <Fit className="l">{wholeLine(idea.current.oneLiner)}</Fit>
                    </div>
                  ) : (
                    <div className="lone">
                      <span className={row.now ? "st now" : row.says === S.body.runNoAnswer ? "bad" : "st"}>
                        {row.says}
                      </span>
                    </div>
                  )}
                </td>
                <td className={row.now ? "r mid" : "r mid st"}>
                  {!idea ? null : grading ? (
                    says ? (
                      <span className="num">{S.body.soManyOf(says[0], says[1])}</span>
                    ) : idea.mergedInto !== null ? (
                      // Nobody grades it twice: the empty place beside the others' figures was asked about.
                      <span className="st">{row.says}</span>
                    ) : null
                  ) : row.says === S.body.runWritten ? null : (
                    row.says
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** Whether the last answer or a press a moment ago could still be on its way: a double press must not press the bar too. */
const SECOND_PRESS_MS = 450;

/** The ideas to say Yes or No to, and one bar at their foot that stays in sight. */
function Rate({
  state,
  round,
  onAsked,
  onRefused,
  lone,
}: {
  state: WorldState;
  round: RoundState;
  /** The grades are asked for, and this is where each row stands at that moment. */
  onAsked: (from: Places) => void;
  onRefused: () => void;
  /** Nobody could grade it: the answers count, and no grades are promised. */
  lone: boolean;
}) {
  const ideas = byAge(ideasToMark(state, round));
  const own = ownIdeaOf(state, round.id);
  const show = useAction();
  // Said in the bar, where the eye is: while nothing can be kept there is nothing to press either.
  const stays = useStaysHere();
  const { marked, of } = marksMade(state, round.id);
  const all = of > 0 && marked === of;
  const yes = ideas.filter((i) => i.vote === "up").length;
  const first = Object.values(state.rounds).filter((r) => !gradesHidden(state, r.id)).length === 0;
  const filled = useRef(0);
  useEffect(() => {
    if (all) filled.current = performance.now();
  }, [all]);
  const reveal = async (): Promise<void> => {
    // By the address of "the round to rate" the page would go on to the next one as soon as this one shows its grades.
    replaceAddress(`#/round/${encodeURIComponent(round.id)}`);
    await new Promise((go) => window.setTimeout(go, 0));
    onAsked(placesNow());
    if ((await show.run(api.showGrades(round.id))) === null) onRefused();
  };
  return (
    <section aria-label={S.headings.ideas}>
      <table>
        <Cols of={[null, 148]} />
        <thead>
          <tr>
            <th scope="col">{S.labels.idea}</th>
            <th scope="col" className="r ask">
              {S.labels.yourVote}
            </th>
          </tr>
        </thead>
        <tbody>
          {ideas.map((idea) => (
            <IdeaTr key={idea.id} state={state} idea={idea}>
              <td className="pad">
                <IdeaCell state={state} idea={idea} />
              </td>
              <td className="r">
                <YesNo idea={idea} off={stays !== null} />
              </td>
            </IdeaTr>
          ))}
          {own ? <OwnRow own={own} cells="rate" /> : null}
        </tbody>
      </table>
      <div className="tally">
        <i style={{ width: `${of > 0 ? (marked / of) * 100 : 0}%` }} />
        <span role="status">
          <b className="num">{S.body.ratedOf(marked, of)}</b>
          {stays ?? (all && !lone ? S.body.youSaidYesTo(yes, of) : lone || first ? null : S.body.gradesAfter)}
        </span>
        {lone || (stays !== null && !all) ? null : all ? (
          <button
            type="button"
            className="btn gold"
            disabled={show.busy || stays !== null}
            onClick={(e) => {
              if (e.detail > 0 && performance.now() - filled.current < SECOND_PRESS_MS) return;
              void reveal();
            }}
          >
            {S.buttons.seeGrades}
          </button>
        ) : (
          <AskUnder
            quiet
            label={S.buttons.skipToGrades}
            title={S.headings.seeGradesNow}
            keep={marked > 0 ? S.buttons.keepRating : S.buttons.rateFirst}
            go={S.buttons.seeGrades}
            onGo={() => void reveal()}
            busy={show.busy}
          >
            {marked > 0 ? S.body.skipSome(marked) : S.body.skipNone}
          </AskUnder>
        )}
      </div>
      <ActionError error={show.error} />
    </section>
  );
}

/** Where each idea's row stands in the window. */
type Places = ReadonlyMap<string, number>;
const placesNow = (): Places =>
  new Map(
    [...document.querySelectorAll<HTMLElement>("tr[data-idea]")].map((row) => [
      row.dataset.idea ?? "",
      row.getBoundingClientRect().top,
    ]),
  );

/**
 * The grades come in once, straight after "See the grades": the town beside the page goes dark, the rows find their places,
 * and then one row after the other gets its two letters while the building its idea came from lights up. Any key ends it.
 */
const COMING = { step: 190, most: 1600, first: 440, after: 700, move: 460 };
const stepOf = (rows: number): number => Math.min(COMING.step, COMING.most / Math.max(1, rows));

/** A round's graded ideas: under the owner's own Yes and No, each with its two letters and the mark that saves it. */
function Graded({
  state,
  round,
  from,
  onCame,
}: {
  state: WorldState;
  round: RoundState;
  /** Where the rows stood when the grades were asked for a moment ago; null for grades that are there already. */
  from: Places | null;
  onCame: () => void;
}) {
  const ideas = byAge(ideasToMark(state, round));
  const table = useRef<HTMLTableElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the grades are first drawn.
  useLayoutEffect(() => {
    if (!from || !table.current) return;
    window.scrollTo(0, Math.min(window.scrollY, 80));
    const rows = [...table.current.querySelectorAll<HTMLElement>("tr[data-idea]")];
    for (const row of rows) {
      const was = from.get(row.dataset.idea ?? "");
      const is = row.getBoundingClientRect().top;
      if (was === undefined || was === is) continue;
      row.animate([{ transform: `translateY(${was - is}px)` }, { transform: "none" }], {
        duration: COMING.move,
        easing: "cubic-bezier(0.3, 0.7, 0.3, 1)",
      });
    }
    const lit = new Set<string>();
    holdLights([]);
    const step = stepOf(rows.length);
    const timers = rows.map((row, k) =>
      window.setTimeout(
        () => {
          if (row.dataset.tower) lit.add(row.dataset.tower);
          holdLights([...lit]);
        },
        COMING.first + step * k,
      ),
    );
    const over = (): void => {
      for (const t of timers) window.clearTimeout(t);
      window.removeEventListener("keydown", over);
      holdLights(null);
      onCame();
    };
    timers.push(window.setTimeout(over, COMING.first + step * rows.length + COMING.after));
    window.addEventListener("keydown", over);
    return () => {
      for (const t of timers) window.clearTimeout(t);
      window.removeEventListener("keydown", over);
      holdLights(null);
    };
  }, []);
  const own = ownIdeaOf(state, round.id);
  const held = useRef(Object.fromEntries(ideas.map((i) => [i.id, i.vote])));
  if (ideas.length === 0) return null;
  if (!ideas.some((i) => i.score))
    return (
      <table>
        <Cols of={[null, 52]} />
        <thead>
          <tr>
            <th scope="col">{S.body.ideasNotGraded}</th>
            <th scope="col" className="r">
              {S.labels.saveHead}
            </th>
          </tr>
        </thead>
        <tbody>
          {ideas.map((idea) => (
            <IdeaTr key={idea.id} state={state} idea={idea}>
              <td className="pad">
                <IdeaCell state={state} idea={idea} />
              </td>
              <td className="r">
                <SaveMark idea={idea} />
              </td>
            </IdeaTr>
          ))}
          {own ? <OwnRow own={own} cells="none" /> : null}
        </tbody>
      </table>
    );
  const groups = gradedGroups(round, ideas, held.current);
  // Yes and No stand beside the grades only where some answer is still open.
  const rate = ratesBeside(state, round) && Object.values(held.current).includes("none");
  let n = 0;
  return (
    <table ref={table} className={rate ? "judge1" : undefined}>
      <Cols of={rate ? [null, 120, 120, 148, 52] : [null, 120, 120, 52]} />
      <thead>
        <tr>
          <th scope="col">
            <b className="g1">{groups[0]?.title}</b>
          </th>
          <th scope="col">{S.labels.originality}</th>
          <th scope="col">{S.labels.usefulness}</th>
          {rate ? (
            <th scope="col" className="r ask">
              {S.labels.yourVote}
            </th>
          ) : null}
          <th scope="col" className="r">
            {S.labels.saveHead}
          </th>
        </tr>
      </thead>
      {groups.map((g, k) => (
        <tbody key={g.title}>
          {k > 0 ? (
            <tr className="grp">
              <td colSpan={rate ? 5 : 4}>
                <b>{g.title}</b>
              </td>
            </tr>
          ) : null}
          {g.ideas.map((idea) => (
            <IdeaTr key={idea.id} state={state} idea={idea} order={n++}>
              <td className="pad">
                <IdeaCell state={state} idea={idea} />
              </td>
              <GradeCells idea={idea} rate={rate} />
            </IdeaTr>
          ))}
        </tbody>
      ))}
      {own ? (
        <tbody>
          <tr className="grp">
            <td colSpan={rate ? 5 : 4}>
              <b>{S.headings.yourOwn}</b>
            </td>
          </tr>
          <OwnRow own={own} cells="grades" rate={rate} order={n++} />
        </tbody>
      ) : null}
    </table>
  );
}

/** Which AIs gave nothing or stopped part-way, each leading to where it says why. */
function Stopped({ state, round }: { state: WorldState; round: RoundState }) {
  const stop = whatStopped(state, round);
  if (!stop) return null;
  return (
    <>
      {stop.none.length > 0 ? (
        <>
          {S.body.nothingFromLead} {aiLinks(state, stop.none)}.{" "}
        </>
      ) : null}
      {stop.part.length > 0 ? (
        <>
          {aiLinks(state, stop.part)} {S.body.stoppedPartLead}
        </>
      ) : null}
    </>
  );
}

/** Why each AI of a round gave nothing: "Groq: daily limit reached." */
function WhyNone({ state, round }: { state: WorldState; round: RoundState }) {
  const stop = whatStopped(state, round);
  return (
    <>
      {stop?.why.map((s) => (
        <span key={s.id}>
          {aiLink(state, s.id)}: {s.why.charAt(0).toLowerCase() + s.why.slice(1)}.{" "}
        </span>
      ))}
    </>
  );
}

/**
 * Rounds: the running round, the one to rate or the newest, whole; under it the rounds still to rate, the rated ones and
 * the seasons, with the feed at their side. An address may name another round, the round to rate, the seasons, or a
 * report of old.
 */
export function RoundPage({
  state,
  openId = null,
  onWatch = () => undefined,
  runEnded = null,
}: {
  state: WorldState;
  openId?: string | null;
  onWatch?: (season: number) => void;
  /** Why a run of rounds ended, during the first visit after it. */
  runEnded?: string | null;
}) {
  const newestId = state.roundOrder.at(-1) ?? "";
  const report = openId?.startsWith("report:")
    ? (state.reports.find((r) => r.reportId === openId.slice("report:".length)) ?? null)
    : null;
  const waiting = roundsToMark(state).filter((r) => r.status !== "running");
  const named =
    openId === RATE
      ? waiting[0]?.id
      : report?.kind === "weekly"
        ? Object.values(state.rounds).find((r) => r.number === report.round)?.id
        : (openId ?? undefined);
  const round = state.rounds[named ?? ""] ?? state.rounds[newestId];
  const lost = openId !== null && ![RATE, "seasons"].includes(openId) && !report && !state.rounds[openId];
  useEffect(() => {
    if (lost) say(S.body.roundNotHere);
  }, [lost]);
  // A season's report, and the address of the seasons: they are the headings of the rated rounds.
  const toSeasons =
    openId === "seasons" || (report !== null && (report.kind !== "weekly" || !reportHeld(state, report)));
  useJumpTo(toSeasons ? "rounds" : null);
  // Another round opened from the lists under this one starts at its top: the press seemed to do nothing.
  const drawn = useRef(round?.id);
  useLayoutEffect(() => {
    if (drawn.current !== round?.id) window.scrollTo(0, 0);
    drawn.current = round?.id;
  }, [round?.id]);
  // A review of one person is in that person's history.
  const about = report?.kind === "agent_review" ? report.agentId : null;
  useEffect(() => {
    if (about) replaceAddress(`#/agents/${about}`);
  }, [about]);
  // The round whose grades were just asked for: they come in one row at a time, once.
  const [reveal, setReveal] = useState<{ id: string; from: Places } | null>(null);
  // A round watched to its end stays on screen, done, until the owner presses on.
  const [watched, setWatched] = useState<string | null>(null);
  const running = round?.status === "running";
  useEffect(() => {
    if (running && round) setWatched(round.id);
  }, [running, round]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: state.seq is the trigger; the feed is changed in place.
  const feed = useMemo((): readonly FeedItem[] => {
    const its = round && round.id !== newestId ? state.feed.filter((f) => f.roundId === round.id) : [];
    // The town keeps its last lines, not every round's: an old round has none of its own.
    return its.length > 0 ? its : state.feed;
  }, [state.feed, state.seq, round, newestId]);
  if (!round)
    return (
      <Page>
        <Top title={S.headings.rounds} line={S.body.noRoundsLine} />
        <Steps state={state} />
        <div className="do gap">
          <a className="btn gold" href="#/briefs">
            {S.buttons.startARound}
          </a>
        </div>
      </Page>
    );
  const hidden = gradesHidden(state, round.id);
  const ideas = byAge(ideasToMark(state, round));
  // Twenty-three were written and seven are here to rate: where the rest went is said once, before the grades.
  const same = round.ideaIds.filter((id) => state.ideas[id]?.mergedInto).length;
  const others = state.roundOrder
    .map((id) => state.rounds[id])
    .filter((r): r is RoundState => r !== undefined && r.id !== round.id && r.status !== "running")
    .reverse();
  const nobody = !running && nobodyGraded(state, round);
  const graded = !running && !hidden && ideas.some((i) => i.score);
  const done = !running && round.status === "finished" && hidden && watched === round.id;
  const only = Object.keys(state.rounds).length === 1;
  // Yes to an idea doesn't keep it: said on the round that was rated last, until one of its ideas is saved (617).
  const lastRated = state.roundOrder.findLast((id) => {
    const r = state.rounds[id];
    return r?.status === "finished" && !gradesHidden(state, id) && ideasToMark(state, r).some((i) => i.score);
  });
  const practice = ideas.length > 0 ? ideas.every((i) => i.mock) : round.league === "mock";
  const noAi = !realTowerReady(state);
  const asked = askedFor(round);
  const between =
    !running && round.id === newestId && state.autoplay.on
      ? runBetween(state.autoplay)
      : runEnded
        ? plainRunEnd(runEnded)
        : null;
  const ended = !running && !graded && !nobody ? endedLine(state, round, ideas.length) : null;
  // It stays when the round is over and still looked at: without it everything under it moved up.
  const line: ReactNode =
    running || done ? (
      practice && noAi ? (
        S.body.practiceRound
      ) : (
        asked
      )
    ) : (
      <>
        {asked ? `${asked} ` : null}
        {between ? `${between} ` : null}
        {round.private
          ? `${S.body.privateRound(
              listOf([
                ...new Set((ideas.length > 0 ? ideas : round.roster).map((i) => towerName(state, i.towerId))),
              ]),
            )} `
          : null}
        {nobody ? (
          <>
            {S.body.nobodyCould} <WhyNone state={state} round={round} />
            {ideas.length > 0 ? S.body.yesCounts : null}
          </>
        ) : graded ? (
          practice && noAi ? (
            S.body.practiceGraded
          ) : (
            <>
              {gradedLine(round, ideas)}
              {only && !round.shownEarly ? ` ${S.body.pressToSee}` : null}
              {round.id === lastRated && !ideas.some(isSaved) ? ` ${S.body.saveHint}` : null}
            </>
          )
        ) : hidden && ideas.length > 0 ? (
          <>
            {practice && noAi ? (
              S.body.practiceRate
            ) : ideas.length === 1 ? (
              S.body.onlyOneIdea
            ) : only ? (
              S.body.firstRate
            ) : asked || between ? null : (
              <Stopped state={state} round={round} />
            )}
            {same > 0 ? ` ${S.body.moreWereSame(same)}` : null}
          </>
        ) : (
          <>
            {ended}
            {ideas.length === 0 && round.status === "finished" ? (
              <>
                {" "}
                <WhyNone state={state} round={round} />
              </>
            ) : null}
          </>
        )}
      </>
    );
  // With less motion asked for, the grades are simply there.
  const still =
    state.settings["town.stillView"] === true ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coming = reveal?.id === round.id && graded && !still ? reveal.from : null;
  const next = nobody ? (
    <GradeAgain round={round} />
  ) : graded && practice && noAi ? (
    <a className="btn gold" href="#/settings/ai">
      {S.buttons.connectAnAi}
    </a>
  ) : ideas.length === 0 && !running ? (
    <a className="btn" href="#/briefs">
      {S.buttons.startARound}
    </a>
  ) : null;
  const low = others.some((r) => ideasToMark(state, r).length > 0);
  return (
    <Page
      className={coming ? "coming" : ""}
      style={
        coming
          ? vars({
              "--step": `${stepOf(ideas.length)}ms`,
              "--last": `${COMING.first + stepOf(ideas.length) * ideas.length}ms`,
            })
          : undefined
      }
    >
      <Top
        key={`top-${round.id}`}
        title={S.body.roundLabel(round.number)}
        date={shortDate(round.startedAt)}
        line={line}
        next={next}
        hold={!running && !done && ideas.length > 0}
      />
      {running || done ? (
        <Running
          state={state}
          round={round}
          onRate={
            done
              ? () => {
                  setWatched(null);
                  focusNextHead();
                  window.scrollTo(0, 0);
                }
              : null
          }
        />
      ) : hidden || nobody ? (
        <Rate
          key={round.id}
          state={state}
          round={round}
          lone={nobody}
          onAsked={(from) => {
            focusNextHead();
            setReveal({ id: round.id, from });
          }}
          onRefused={() => setReveal(null)}
        />
      ) : (
        <Graded key={round.id} state={state} round={round} from={coming} onCame={() => setReveal(null)} />
      )}
      {low ? (
        <RoundList
          key={`${round.id}-${toSeasons}`}
          state={state}
          others={others}
          feed={feed}
          rated={toSeasons}
          onWatch={onWatch}
        />
      ) : null}
      {/* A town's first round has no earlier ones to show under it: what happens, instead of a bare page. */}
      {(running || done) && !low ? (
        <div className="gap">
          <Steps state={state} />
        </div>
      ) : null}
    </Page>
  );
}

/** Nobody could grade a round: another try, which can be stopped. */
function GradeAgain({ round }: { round: RoundState }) {
  const again = useAction();
  const going = round.gradingAgain === true;
  // It came back from the graders as it went to them: said, or the press seemed to do nothing.
  const went = useRef(false);
  useEffect(() => {
    if (went.current && !going) say(S.body.stillNobody(null));
    went.current = going;
  }, [going]);
  return (
    <>
      <button
        type="button"
        className="btn"
        disabled={again.busy}
        onClick={() => void again.run(going ? api.stopRound() : api.gradeAgain(round.id))}
      >
        {going ? S.buttons.stopIt : S.buttons.gradeAgain}
      </button>
      {going ? <span className="st">{S.body.gradingAgain}</span> : null}
      <ActionError error={again.error} />
    </>
  );
}
