import { LINE_NAMES, levelOf, runningRound, type WorldState } from "@agent-city/shared";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, failed } from "../api";
import type { Side } from "../pill";
import { S } from "../strings";
import { askForAi } from "../towerready";
import { WELCOME_KEY } from "../welcomekey";
import { City } from "./aibuilding";
import { dropSecondPress } from "./confirm";
import { Dialog } from "./dialog";
import { Face } from "./face";
import { Who } from "./kit";
import { say } from "./said";
import { navigate } from "./ui";
import { useKeptBrief } from "./unsaved";
import { Pill } from "./yesno";

/**
 * The welcome (the owner, 2026-12-23; decision 510): what this is, how it goes, and then the real first
 * step, the box on New round. Three steps, since a study of 70 people found that reading about an app
 * first did not make them any better at it (NN/g), and all four new people took the town for a game and
 * looked for a box to type in. Shown by itself once, to a town that has never run a round; from then on
 * on How it works, which the menu and the town's card lead to. Skip and Escape leave at any step.
 */
export const GUIDE_URL = "https://github.com/arjunkai/idea-tryouts/blob/main/docs/GUIDE.md";
export { WELCOME_KEY };

/** Whether a town should be shown it without asking. */
export function wantsWelcome(state: Pick<WorldState, "world" | "roundOrder" | "settings">): boolean {
  return (
    state.world !== null &&
    state.roundOrder.length === 0 &&
    state.settings[WELCOME_KEY] !== true &&
    // A town from before there was a welcome, whose owner has already watched its first round start.
    state.settings["firstRun.done"] !== true
  );
}

/** Asked for from View or Settings: a small store, since the town and the dashboard each show it. */
let asked = false;
const listeners = new Set<() => void>();
const setAsked = (next: boolean): void => {
  asked = next;
  for (const l of listeners) l();
};
export const showWelcome = (): void => setAsked(true);

/** The welcome where it belongs: when asked for, or by itself over a new town once the opening is over. */
export function WelcomeHost({ state, auto = false }: { state: WorldState; auto?: boolean }) {
  const wanted = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => asked,
  );
  // Closed here at once: the setting that says so is still on its way to the server and back.
  const [closed, setClosed] = useState(false);
  if (!wanted && !(auto && !closed && wantsWelcome(state))) return null;
  return (
    <Welcome
      state={state}
      onClose={() => {
        setClosed(true);
        setAsked(false);
      }}
    />
  );
}

/** An idea made up for this, so that answering first is tried and not read about: its grades come only after an answer. */
function TryOne() {
  const [said, setSaid] = useState<Side>("");
  return (
    <div className="try1">
      <Who face={<Face id="bea-okonkwo" coat="#c05a2b" />} name={S.body.tryName} line={S.body.tryLine} />
      <div className="ask1">
        <span aria-hidden="true">{S.labels.yourVote}</span>
        <Pill value={said} label={S.labels.yourVote} onAnswer={setSaid} />
      </div>
      <div className={said === "" ? "got wait" : "got in-soft"} role="status">
        {said === "" ? (
          S.body.tryThen
        ) : (
          <>
            {(
              [
                ["originality", "C"],
                ["usefulness", "B"],
              ] as const
            ).map(([line, letter]) => (
              <div key={line}>
                <span className={`gr g${letter}`} aria-hidden="true">
                  {letter}
                </span>
                <span className="ink">
                  <span className="sr">{letter}, </span>
                  {levelOf(line, letter).word}
                </span>
                <span className="sm">{LINE_NAMES[line]}</span>
              </div>
            ))}
            <p>{S.body.tryAfter}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** How wide the town stands behind the first step's words, and where its lit buildings are in that picture. */
const AIM = { one: { w: 1000, x: 272, y: 120 }, more: { w: 800, x: 280, y: 84 } } as const;

function Welcome({ state, onClose }: { state: WorldState; onClose: () => void }) {
  const main = useRef<HTMLButtonElement | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const [step, setStep] = useState(0);
  const [{ brief }, changeTyped] = useKeptBrief();
  const setBrief = (text: string): void => changeTyped({ brief: text });
  // Whether a real AI is there, asked as the welcome opens; null until it has answered.
  const [real, setReal] = useState<boolean | null>(null);
  useEffect(() => {
    let here = true;
    void askForAi(true).then((ready) => here && setReal(ready));
    return () => {
      here = false;
    };
  }, []);
  const last = step === 2;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of step is the trigger.
  useEffect(() => {
    if (last) box.current?.focus();
    else main.current?.focus();
  }, [step]);
  const close = (): void => {
    if (state.settings[WELCOME_KEY] !== true) void api.setSetting(WELCOME_KEY, true);
    onClose();
  };
  const go = async (): Promise<void> => {
    // With none, the practice round starts by itself once this is closed (App.tsx), and what was typed
    // waits on New round. Only a town's first does: later the button closed the box and nothing came.
    if ((real ?? (await askForAi())) === false) {
      const startsItself = state.roundOrder.length === 0 && state.settings["firstRun.done"] !== true;
      close();
      if (startsItself) return;
      if (!runningRound(state)) {
        const started = await api.startRound({ towers: ["mock"] });
        if (failed(started)) return say(S.errors.actionFailed(started.reason));
      }
      location.hash = "#/";
      return;
    }
    // With a real AI ready, to the same box with its time and cost beside Start; and no practice round,
    // which would hold Start up.
    if (state.settings["firstRun.done"] !== true) await api.setSetting("firstRun.done", true);
    close();
    navigate("briefs");
  };
  const text = [
    { title: S.headings.welcome, body: S.body.welcomeWhat },
    { title: S.headings.welcomeFirst, body: S.body.welcomeFirst },
    { title: S.headings.askFor, body: S.body.welcomeAsk },
  ][step] as { title: string; body: string };
  const here = Object.values(state.towers).filter((t) => t.opened && t.policy !== "mock").length;
  return (
    <Dialog className="wel" labelledBy="welcome-title" first={main} onCancel={close}>
      {step === 0 ? <City state={state} lit={null} aim={here > 1 ? AIM.more : AIM.one} big /> : null}
      <div className={step === 0 ? "words1" : "words1 tall"}>
        <h1 id="welcome-title">{text.title}</h1>
        <p>{text.body}</p>
        {step === 1 ? <TryOne /> : null}
        {last ? (
          <>
            <textarea
              ref={box}
              className="area"
              rows={4}
              maxLength={400}
              value={brief}
              aria-labelledby="welcome-title"
              placeholder={S.labels.askExample}
              onChange={(e) => setBrief(e.target.value)}
            />
            <p className="note1" role="status">
              {real === null ? S.body.welcomeLooking : real ? S.body.welcomeReal : S.body.welcomePractice}
            </p>
          </>
        ) : null}
        <div className="acts1">
          <span className="sm first num">{S.body.stepOf(step + 1, 3)}</span>
          {step > 0 ? (
            <button type="button" className="btn" onClick={() => setStep(step - 1)}>
              {S.buttons.back}
            </button>
          ) : null}
          <button type="button" className="btn bare" onClick={close}>
            {S.buttons.skipWelcome}
          </button>
          <button
            type="button"
            ref={main}
            className="btn gold"
            onClick={(e) => {
              if (!last) return setStep(step + 1);
              dropSecondPress(e);
              void go();
            }}
          >
            {!last || real === null ? S.buttons.next : real ? S.buttons.goAsk : S.buttons.watchPractice}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
