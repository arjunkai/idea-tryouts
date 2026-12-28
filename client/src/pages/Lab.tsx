import { BAND_ORDER, LAB_STOPPED_REASON, LEVELS, LINE_NAMES, type WorldState } from "@agent-city/shared";
import { useCallback, useEffect, useState } from "react";
import { keepAnswer, lastAnswer } from "../answers";
import { api, type ConfigView, failed, type LabView } from "../api";
import { Bar, Cols, Page, Top, type Way } from "../components/kit";
import { say } from "../components/said";
import { judgeTest, LAUNCHES_ENOUGH, minutesToGo } from "../judgetests";
import { gradesOpenedFrom } from "../routes";
import { S } from "../strings";
import { trustAnswer } from "../trust";
import { shortName } from "../words";

/** The way back from what the grades mean: to the page whose link led here, by its name. */
export function gradesWay(state: WorldState, from = gradesOpenedFrom()): Way {
  const [, page, raw] = from.split("/");
  const id = decodeURIComponent(raw ?? "");
  const idea = page === "board" ? state.ideas[id] : undefined;
  if (idea) return { text: shortName(idea.current.title), href: from };
  if (page === "round")
    return {
      text: state.rounds[id] ? S.body.roundLabel(state.rounds[id].number) : S.headings.rounds,
      href: from,
    };
  if (page === "myideas") return { text: S.headings.saved, href: "#/myideas" };
  if (page === "agents") return { text: state.agents[id]?.profile.name ?? S.headings.people, href: from };
  if (page === "how") return { text: S.labels.howItWorks, href: "#/how" };
  return { text: S.headings.ideas, href: "#/board" };
}

/** The two lines an idea is graded on, and what each letter says of it. */
const LINES = ["originality", "usefulness"] as const;

/** What the letters mean (decision 571), and whether they can be trusted. How the judges were tested opens under it. */
export function LabPage({
  state,
  section = null,
}: {
  state: WorldState;
  config: ConfigView | null;
  /** `#/lab/tests` opens how the judges were tested. */
  section?: string | null;
}) {
  return (
    <Page>
      <Top title={S.headings.lettersMean} line={S.body.gradesAre} back={gradesWay(state)} />
      <table className="lines">
        <Cols of={[72, null, null]} />
        <thead>
          <tr>
            <th>
              <span className="sr">{S.labels.grade}</span>
            </th>
            {LINES.map((line) => (
              <th key={line} scope="col">
                {LINE_NAMES[line]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {BAND_ORDER.map((band) => (
            <tr key={band}>
              <td>
                <span className={`gr g${band}`}>{band}</span>
              </td>
              {LINES.map((line) => (
                <td key={line} className="ink">
                  {LEVELS[line][band].word}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="after">{S.body.lettersFrom}</p>
      <section className="gap trust">
        <h2>{S.headings.trust}</h2>
        <p>{trustAnswer(state)}</p>
      </section>
      <JudgesTested state={state} open={section !== null} />
    </Page>
  );
}

/** How the judges did on real launches whose outcome is known, and the button that tests them again. */
function JudgesTested({ state, open }: { state: WorldState; open: boolean }) {
  const [view, setView] = useState<LabView | null>(() => lastAnswer("lab"));
  const [bad, setBad] = useState<string | null>(null);
  const refresh = useCallback(async (): Promise<void> => {
    const [result, failure] = await Promise.all([api.lab(), api.labError()]);
    if (!failed(result)) setView(keepAnswer("lab", result));
    if (!failed(failure)) setBad(failure.error);
  }, []);
  // What it found arrives as events; whether it is going, and how far, is asked for.
  const { runs, stopped, benchmark } = state.lab;
  const moved = `${runs.length}|${stopped?.at ?? 0}|${benchmark?.at ?? 0}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when one of its events lands.
  useEffect(() => {
    void refresh();
  }, [refresh, moved]);
  const busy = view?.busy ?? null;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  // An address that names it leads to it.
  useEffect(() => {
    if (open) document.getElementById("tests")?.scrollIntoView({ block: "start" });
  }, [open]);
  const [asked, setAsked] = useState(false);
  const start = async (): Promise<void> => {
    if (asked) return;
    setAsked(true);
    setBad(null);
    const result = await api.testJudges();
    await refresh();
    setAsked(false);
    if (failed(result)) setBad(result.reason);
  };
  const stop = async (): Promise<void> => {
    const result = await api.stopLab();
    await refresh();
    if (failed(result)) say(result.reason);
    else say(S.body.testStopped);
  };

  const test = judgeTest(state);
  const share =
    view?.progress && view.progress.of > 0 ? Math.min(1, view.progress.done / view.progress.of) : 0;
  // Never 100 while it goes, as a round's bar.
  const percent = Math.min(99, Math.floor(share * 100));
  // The launches are fetched and told in one form before the judges read them; each part has a bar of its own.
  const ready = busy === "building the benchmark";
  const since = (ready ? state.lab.job?.at : state.lab.running?.at) ?? null;
  const left = minutesToGo(share, since, Date.now(), ready ? null : (view?.estimate.minutes ?? null));
  const going = ready ? S.body.testReady(percent) : S.body.testGoing(percent);
  // Its own last word, where no newer test has begun: the server's, or from before the app was started again.
  const ended = bad ?? (stopped && stopped.reason !== LAB_STOPPED_REASON ? stopped.reason : null);
  return (
    <section className="gap" id="tests">
      <h2>{S.headings.judgesTested}</h2>
      <div className="tested">
        <p>{test ? S.body.testRead(test.items) : S.body.testReads}</p>
        {test ? (
          <>
            <table className="lines">
              <Cols of={[null, ...test.places.map(() => 120)]} />
              <thead>
                <tr>
                  <th>
                    <span className="sr">{S.labels.judge}</span>
                  </th>
                  {test.places.map((place) => (
                    <th key={place} scope="col" className="r">
                      {place}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {test.rows.map((row) => (
                  <tr key={row.name} className="ink">
                    <td>{row.name}</td>
                    {row.shares.map((at, k) => (
                      <td key={test.places[k]} className="r num">
                        {at === "unfinished"
                          ? S.labels.notFinished
                          : at === null
                            ? S.labels.emptyCell
                            : S.body.percentDone(at)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="st">
                  <td>{S.headings.simpleGuess}</td>
                  {test.guess.map((at, k) => (
                    <td key={test.places[k]} className="r num">
                      {at === null ? S.labels.emptyCell : S.body.percentDone(at)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
            <p className="after">
              {S.body.guessSees}
              {test.items < LAUNCHES_ENOUGH ? ` ${S.body.launchesFew(test.items, LAUNCHES_ENOUGH)}` : ""}
            </p>
          </>
        ) : null}
        {busy === "running the lab" || ready ? (
          <div className="going" role="status">
            <Bar at={percent} gold />
            <div className="do beside1">
              <span className="ink num">{going}</span>
              {left === null ? null : <span className="st num">{S.body.timeLeft(Math.ceil(left))}</span>}
              {ready ? null : (
                <span className="end">
                  <button type="button" className="btn" onClick={() => void stop()}>
                    {S.buttons.stopTest}
                  </button>
                </span>
              )}
            </div>
          </div>
        ) : view === null ? null : view.estimate.practice ? (
          <p className="after">{S.body.testNeedsOllama}</p>
        ) : (
          <div className="do beside1">
            <button
              type="button"
              className="btn"
              disabled={asked || busy !== null}
              onClick={() => void start()}
            >
              {test ? S.buttons.testJudgesAgain : S.buttons.testJudges}
            </button>
            <span className="st">
              {test?.took ? S.body.lastTook(test.took) : S.body.testTakes(view.estimate.minutes)}
            </span>
          </div>
        )}
        {ended && !busy ? (
          <p className="bad" role="alert">
            {ended}
          </p>
        ) : null}
      </div>
    </section>
  );
}
