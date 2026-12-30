import {
  buildingStays,
  evidenceMissing,
  gradesHidden,
  type IdeaState,
  ideaFindings,
  ideaGroup,
  LINE_NAMES,
  marksMade,
  nobodyGraded,
  type RoundState,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, failed } from "../api";
import { shortTower } from "../feedlines";
import { foundOf, sentence, settledBy } from "../found";
import { ratesBeside } from "../roundwords";
import { world } from "../store";
import { S } from "../strings";
import { strongestWords, type Word, whyLower } from "../weigh";
import { calledBy, searchAddress, shortName, wholeLine } from "../words";
import { FaceOf } from "./face";
import { CheckRows } from "./findings";
import { ActionError, shortDate, useAction } from "./game";
import { AllSaid, graderOf, Marks } from "./graded";
import { Bar, Fact, Facts, focusNextHead, Input, useHeadFocus, type Way } from "./kit";
import { signed } from "./letters";
import { MadeRows, PitchRows } from "./making";
import { type Near, OnePage, type PagePart } from "./onepage";
import { say } from "./said";
import { isRejected, isSaved, ownPress, rejectIdea, saveIdea, unsaveIdea } from "./saving";
import { Count, copyIdea, TryRows } from "./tryout";
import { nameOf } from "./ui";
import { YesNo } from "./yesno";

/** Why it was rejected, for the day it is looked at again: a line that may stay empty, kept as it is left. */
function WhyRejected({ idea }: { idea: IdeaState }) {
  const [text, setText] = useState(idea.statusReason ?? "");
  const kept = useRef(idea.statusReason ?? "");
  const now = useRef(text);
  now.current = text;
  const keep = useCallback((): void => {
    const words = now.current.trim();
    if (words === kept.current) return;
    kept.current = words;
    void api.setStatus(idea.id, "reject", words || null).then((r) => {
      if (failed(r)) say(S.errors.actionFailed(r.reason));
    });
  }, [idea.id]);
  // Gone back or closed with the keyboard still in the field: it never "left" it, and the words went without a sound.
  useEffect(() => {
    window.addEventListener("pagehide", keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      // The idea put back in its place takes its reason along; only words for one that is still rejected are kept.
      if (world.state.ideas[idea.id]?.status === "reject") keep();
    };
  }, [keep, idea.id]);
  return (
    <Input
      aria-label={S.labels.whyOptional}
      placeholder={S.labels.whyOptional}
      value={text}
      maxLength={300}
      onChange={(e) => setText(e.target.value)}
      onBlur={keep}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** What was said against it and still stands, with what its writer answered. What it was changed for is under How it was made. */
function ArguedRows({ idea, state }: { idea: IdeaState; state: WorldState }) {
  const f = ideaFindings(idea);
  const against = f.objections[0];
  if (!against || settledBy(idea)) return null;
  const critic = calledBy(nameOf(state, against.criticId));
  const writer = calledBy(nameOf(state, idea.agentId));
  const kept = f.reverted
    ? S.body.revertedNote
    : f.refused.map((r) => `${sentence(r.point)} ${sentence(r.why)}`).join(" ");
  return (
    <>
      <Fact name={S.body.arguedIdea(critic)}>{sentence(against.objection)}</Fact>
      {kept ? <Fact name={f.reverted ? S.body.firstStands : S.body.keptAsWas(writer)}>{kept}</Fact> : null}
    </>
  );
}

/** The strongest words of its graders for it and against it; where somebody argued against it and it stands, those say more. */
function Weighed({ idea, state }: { idea: IdeaState; state: WorldState }) {
  const { good, bad } = strongestWords(idea.grades);
  const stands = ideaFindings(idea).objections[0] !== undefined && !settledBy(idea);
  const row = (name: string, word: Word | null): ReactNode => {
    if (!word) return null;
    const { letter, reason } = word.grade.grades[word.line];
    return (
      <Fact
        name={name}
        small={S.body.gradeFor(
          graderOf(state, word.grade),
          signed(letter),
          LINE_NAMES[word.line].toLowerCase(),
        )}
      >
        {sentence(reason)}
      </Fact>
    );
  };
  return (
    <>
      {row(S.labels.forIt, good)}
      {stands ? null : row(S.labels.againstIt, bad)}
    </>
  );
}

/** What the checks found, or the way to run them. */
function Checks({ idea, state }: { idea: IdeaState; state: WorldState }) {
  const run = useAction();
  const running = state.evidenceRun?.ideaIds.includes(idea.id) === true;
  const found = foundOf(state, idea);
  const missing = evidenceMissing(state, idea) && !running;
  return (
    <div className="checks2">
      {found ? <CheckRows found={found} /> : null}
      <div className="words" role="status">
        {running ? <p>{S.body.checkingNow}</p> : found ? null : <p>{S.body.notAskedYet}</p>}
        {missing ? (
          <div className="do beside1">
            <button
              type="button"
              className="btn"
              disabled={run.busy}
              onClick={() =>
                void run.run(
                  api.runEvidence({ ideaIds: [idea.id] }),
                  state.evidenceRun ? S.body.checksQueued : undefined,
                )
              }
            >
              {S.buttons.runChecks}
            </button>
            <span className="st">{S.body.checksTake}</span>
          </div>
        ) : null}
        <ActionError error={run.error} />
      </div>
    </div>
  );
}

/** At the end of a saved idea, one quiet line: a building for it in the town, and out again with the same press. */
function TownLine({ state, idea }: { state: WorldState; idea: IdeaState }) {
  const action = useAction();
  const there = idea.status === "build" || idea.buildingId !== null;
  if (ideaGroup(idea) === "dropped" && !there) return null;
  const set = (status: "build" | "shortlist"): void => void action.run(api.setStatus(idea.id, status));
  return (
    <p className="after">
      {there ? (
        <>
          {S.body.inTown} {/* Finished or tested, it stays where it stands. */}
          {buildingStays(state, idea) ? null : (
            <button type="button" className="link" onClick={() => set("shortlist")}>
              {S.buttons.takeItOut}
            </button>
          )}
        </>
      ) : (
        <button type="button" className="link" onClick={() => set("build")}>
          {S.buttons.addToTown}
        </button>
      )}
      <ActionError error={action.error} />
    </p>
  );
}

/** Why an idea has no grade, under its buttons. */
const noGrade = (state: WorldState, round: RoundState | undefined): string =>
  round && nobodyGraded(state, round) ? S.body.notGradedNobody : S.body.notGradedStop;

/** Where the grades will stand, while the round waits for the owner's answers: when they come, and how far that is. */
function GradesLater({ marked, of }: { marked: number; of: number }) {
  return (
    <div className="box marks1">
      <span className="sm">{S.labels.gradesWord}</span>
      <p>{marked < of ? S.body.gradesLater : S.body.gradesReady}</p>
      <Bar at={(100 * marked) / of} />
      <span className="sm num">{S.body.answeredSoFar(marked, of)}</span>
    </div>
  );
}

/**
 * An idea, open (decisions 561, 576 and 623): what it is, who wrote it and what to do with it; under that, all on one page,
 * the idea with its riskiest guess and what still speaks against it, how to try it out, what every grader said, what the checks
 * found and how it was made; beside it the two grades with who gave which letter. While its round waits for the owner's
 * answers neither a letter nor what was said against it shows (decision 221).
 */
export function IdeaPage({
  idea,
  state,
  before,
  after,
  back,
  onOpen,
  onClose,
}: {
  idea: IdeaState;
  state: WorldState;
  before: Near | null;
  after: Near | null;
  /** The page it was opened from. */
  back: Way;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const round = state.rounds[idea.roundId];
  const running = round?.status === "running";
  const hidden = gradesHidden(state, idea.roundId) || running;
  const title = useHeadFocus();
  const show = useAction();
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (at?.closest("input, textarea, select, dialog, [role='dialog'], [aria-expanded='true']")) return;
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Another idea begins at its top, also beside a list that is scrolled.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another idea is the trigger.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [idea.id]);
  const saved = isSaved(idea);
  const rejected = isRejected(idea);
  // Saved, it is tried out here as well (decision 577). One saved a moment ago isn't yet: nothing under the hand moves.
  const [trying] = useState(saved && !hidden);
  // What came of it stays there whatever is done with the idea: rejected, its test and its result were gone.
  const tries = !hidden && (tryoutOf(state, idea).ended || (trying && saved));
  const name = shortName(idea.current.title);
  const merged = idea.mergedInto ? state.ideas[idea.mergedInto] : undefined;
  const { marked, of } = marksMade(state, idea.roundId);
  const full = hidden && !running && of > 0 && marked === of;
  const graded = !hidden && idea.score !== null && idea.score !== undefined;
  const reveal = async (): Promise<void> => {
    if ((await show.run(api.showGrades(idea.roundId))) === null) return;
    focusNextHead();
    window.location.hash = `#/round/${encodeURIComponent(idea.roundId)}`;
  };
  const who = state.agents[idea.agentId];
  // Before the owner's answer nothing that speaks against it shows.
  const risk = hidden ? null : ideaFindings(idea).riskiest;
  const vote = idea.vote === "up" ? S.labels.yes : idea.vote === "down" ? S.labels.no : null;
  const ask: ReactNode = (
    <>
      <span className="ink">{S.labels.yourVote}</span>
      <YesNo idea={idea} alone />
    </>
  );
  const head = (
    <>
      <header>
        <h1 ref={title} tabIndex={-1} title={idea.current.title}>
          {name}
        </h1>
        <p className="lead">{wholeLine(idea.current.oneLiner)}</p>
        <div className="by">
          <FaceOf state={state} id={idea.agentId} />
          <span>
            {who?.active ? (
              <a className="link" href={`#/agents/${encodeURIComponent(idea.agentId)}`}>
                {nameOf(state, idea.agentId)}
              </a>
            ) : (
              nameOf(state, idea.agentId)
            )}
            , {shortTower(state.towers[idea.towerId]?.name ?? "")}.{" "}
            {running
              ? S.body.onNow(round.number)
              : S.body.roundOn(round?.number ?? 0, shortDate(round?.startedAt ?? idea.createdAt))}
            {hidden || vote === null ? null : `. ${S.body.youSaid(vote.toLowerCase())}`}
            {idea.mock ? `. ${S.body.mockIdea}` : null}
          </span>
        </div>
      </header>
      {merged ? (
        <p className="after">
          {S.body.sameAsLead}{" "}
          <a className="link" href={`#/board/${encodeURIComponent(merged.id)}`}>
            {shortName(merged.current.title)}
          </a>
          {S.body.sameAsEnd}
        </p>
      ) : idea.flagged && !hidden ? (
        <p className="after">{S.body.flaggedNote}</p>
      ) : null}
      {/* The same as another: there is nothing to say to this one. Saved, it was on no list. */}
      {merged ? null : (
        <div className="do acts">
          {running ? (
            <span className="st">{S.body.yesNoLater}</span>
          ) : hidden ? (
            <>
              {ask}
              {full ? (
                <button type="button" className="btn gold" disabled={show.busy} onClick={() => void reveal()}>
                  {S.buttons.seeGrades}
                </button>
              ) : null}
            </>
          ) : (
            <>
              {/* Nobody could grade the round, or its grades weren't kept back: the answer can still be given here. */}
              {round && (nobodyGraded(state, round) || (graded && ratesBeside(state, round))) ? ask : null}
              <button
                type="button"
                className={saved || rejected ? "btn save1" : "btn gold save1"}
                aria-pressed={saved}
                onClick={() => {
                  if (ownPress(idea.id, performance.now())) void (saved ? unsaveIdea(idea) : saveIdea(idea));
                }}
              >
                {saved ? S.labels.statusShortlist : S.labels.saveHead}
              </button>
              <button
                type="button"
                className="btn reject1"
                aria-pressed={rejected}
                onClick={() => void rejectIdea(idea)}
              >
                {rejected ? S.labels.rejected : S.buttons.reject}
              </button>
              <button
                type="button"
                className="btn"
                title={S.body.copyBriefHint}
                onClick={() => copyIdea(state, idea)}
              >
                {S.buttons.copyBrief}
              </button>
              {rejected ? <WhyRejected key={idea.id} idea={idea} /> : null}
            </>
          )}
        </div>
      )}
      <ActionError error={show.error} />
      {!hidden && !graded && !merged ? <p className="said">{noGrade(state, round)}</p> : null}
      {tries ? (
        <div className="gap1">
          <Count state={state} idea={idea} />
        </div>
      ) : null}
    </>
  );
  const parts: PagePart[] = [
    {
      id: "idea",
      name: S.headings.theIdea,
      body: (
        <Facts>
          <PitchRows idea={idea} state={state} />
          {/* The answer is left to whoever looks: AIs that looked it up were right four times in five (645, 646). */}
          {round?.private ? null : (
            <Fact name={S.labels.existsAlready}>
              <a
                className="link"
                href={searchAddress(idea.current.oneLiner)}
                target="_blank"
                rel="noreferrer"
              >
                {S.labels.searchWeb}
              </a>
            </Fact>
          )}
          {graded ? <Weighed idea={idea} state={state} /> : null}
          {hidden ? null : <ArguedRows idea={idea} state={state} />}
          {risk ? <Fact name={S.labels.riskiestGuess}>{sentence(risk)}</Fact> : null}
          {idea.current.title.includes(": ") ? (
            <Fact name={S.labels.fullName}>{idea.current.title}</Fact>
          ) : null}
        </Facts>
      ),
    },
    ...(tryoutOf(state, idea).plan?.what
      ? [
          {
            id: "try",
            name: S.headings.tryingOut,
            body: (
              <Facts>
                <TryRows state={state} idea={idea} />
              </Facts>
            ),
          },
        ]
      : []),
    ...(graded && idea.grades.length > 1
      ? [
          {
            id: "said",
            name: S.headings.gradersSaid,
            n: idea.grades.length,
            body: <AllSaid state={state} grades={idea.grades} />,
          },
        ]
      : []),
    ...(hidden
      ? []
      : [{ id: "checks", name: S.headings.checksFound, body: <Checks idea={idea} state={state} /> }]),
    {
      id: "made",
      name: S.headings.ideaMaking,
      body: <MadeRows idea={idea} state={state} hidden={hidden} />,
    },
  ];
  return (
    <OnePage
      back={back}
      before={before}
      after={after}
      onOpen={onOpen}
      head={head}
      side={
        graded ? (
          <Marks
            state={state}
            grades={idea.grades}
            letterOf={(line) => idea.score?.dimLetters[line]}
            why={(line, letter) => {
              const lower = whyLower(state, idea.grades, line, letter);
              return lower?.why === "usual"
                ? S.body.lowerUsual(lower.gave)
                : lower
                  ? S.body.lowerJudges
                  : null;
            }}
          />
        ) : hidden && !running && of > 0 ? (
          <GradesLater marked={marked} of={of} />
        ) : null
      }
      parts={parts}
    >
      {tries ? <TownLine state={state} idea={idea} /> : null}
    </OnePage>
  );
}
