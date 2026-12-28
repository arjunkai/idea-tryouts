import type { WorldState } from "@agent-city/shared";
import { Fact, Facts, Page, Sec, Top } from "../components/kit";
import { Steps } from "../components/steps";
import { GUIDE_URL, showWelcome } from "../components/welcome";
import { S } from "../strings";

/** The words the app uses that somebody new has to be told, each in a line or two. */
const WORDS = [
  [S.labels.wordRound, S.body.wordRound],
  [S.labels.wordAis, S.body.wordAis],
  [S.labels.level, S.body.wordLevel],
  [S.labels.wordHabit, S.body.wordHabit],
  [S.labels.wordSave, S.body.wordSave],
  [S.labels.doFirst, S.body.wordTry],
  [S.labels.wordSeason, S.body.wordSeason],
  [S.labels.wordAway, S.body.wordAway],
] as const;

/** How it works (decision 582): the three things that happen, and what the words mean. The welcome and the guide are at its end. */
export function HowPage({ state }: { state: WorldState }) {
  return (
    <Page>
      <Top title={S.labels.howItWorks} />
      <Steps state={state} />
      <div className="gap bare">
        <Sec head={S.headings.wordsMean}>
          <Facts>
            {WORDS.map(([word, means]) => (
              <Fact key={word} name={word}>
                {means}
              </Fact>
            ))}
          </Facts>
        </Sec>
      </div>
      <div className="do ends">
        <button type="button" className="btn" onClick={showWelcome}>
          {S.buttons.seeWelcome}
        </button>
        <a className="btn" href={GUIDE_URL} target="_blank" rel="noreferrer">
          {S.buttons.openGuide}
        </a>
      </div>
    </Page>
  );
}
