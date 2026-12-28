import {
  FOCUS_OWN_MAX,
  focusFromSetting,
  IDEA_FOCUS_KEY,
  type IdeaFocus,
  type IdeaFocusId,
  MADE_MAX,
  TOPICS_MAX,
  WORLD_MAX,
  WORLDS_MAX,
  type WorldState,
} from "@agent-city/shared";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { api, failed } from "../api";
import { S } from "../strings";
import { hasTopic, toggleTopic, topicLabel } from "../topics";
import { ActionError, useAction } from "./game";
import { say } from "./said";
import { WordsSetting } from "./settingrow";

/**
 * Idea focus: the standing choice of what kind of ideas the town works on,
 * with a box for the user's own words (research 38, section 5). It is set
 * on the Briefs page only; Settings shows one line (decision 236). A choice saves when it is
 * made; the words when their box is left.
 */

const CHOICES: Record<IdeaFocusId, { label: string; note: string }> = {
  ai_build: { label: S.labels.focusAiBuild, note: S.body.focusAiBuildNote },
  software: { label: S.labels.focusSoftware, note: S.body.focusSoftwareNote },
  local: { label: S.labels.focusLocal, note: S.body.focusLocalNote },
  anything: { label: S.labels.focusAnything, note: S.body.focusAnythingNote },
  worlds: { label: S.labels.focusWorlds, note: S.body.focusWorldsNote },
};

/** One-click topics for the own words, as shown; they go into the words in lower case. */
const TOPICS: readonly string[] = [
  S.labels.topicHealth,
  S.labels.topicMoney,
  S.labels.topicLearning,
  S.labels.topicClimate,
  S.labels.topicSmallBusiness,
  S.labels.topicDevTools,
  S.labels.topicAccess,
  S.labels.topicScience,
  S.labels.topicHousing,
  S.labels.topicFamilies,
];

/** The focus now in force: the saved one, or the default. */
export function currentFocus(state: WorldState): IdeaFocus {
  const saved = state.settings[IDEA_FOCUS_KEY];
  // Nothing is asked of somebody who has just come: their first round is about anything at all (decision 580).
  if (saved === undefined && state.roundOrder.length === 0) return { id: "anything", own: "" };
  return focusFromSetting(saved);
}

/** The order the kinds are read in: one's own first, and on the first day the widest first and one's own only once there is one. */
const KINDS: readonly IdeaFocusId[] = ["worlds", "ai_build", "software", "local", "anything"];
const kindsFor = (first: boolean, focus: IdeaFocus): readonly IdeaFocusId[] => {
  if (!first) return KINDS;
  const own = (focus.worlds ?? []).length + (focus.aims ?? []).length > 0 || focus.id === "worlds";
  return ["anything", ...(own ? (["worlds"] as const) : []), "ai_build", "software", "local"];
};

/** Topics to steer toward, saved when pressed, as the kind is; a press takes a picked one off. */
function TopicPicker({
  picked,
  busy,
  onChange,
}: {
  picked: readonly string[];
  busy: boolean;
  onChange: (topics: string[]) => void;
}) {
  const press = (label: string): void => {
    const next = toggleTopic(picked, label, TOPICS_MAX);
    if (next === null) say(S.body.focusTopicFull(TOPICS_MAX));
    else onChange(next);
  };
  // One kept from before that isn't among the ten stands with them, or it could not be taken off.
  const others = picked.filter((t) => !TOPICS.some((known) => hasTopic([t], known))).map(topicLabel);
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons in a row, named by the words beside them.
    <div className="toks" role="group" aria-labelledby="topics-title">
      {[...TOPICS, ...others].map((t) => (
        <button
          key={t}
          type="button"
          className="tok"
          aria-pressed={hasTopic(picked, t)}
          disabled={busy}
          onClick={() => press(t)}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

// What was last sent, shown until the town's state says the same. A second change made before then builds on
// it, so a kind and the words saved close together can't undo each other. One for the page: the picker and the
// words are two parts of one setting, and each with its own put the other's change back (2026-12-23).
let sent: IdeaFocus | null = null;
const sentListeners = new Set<() => void>();
const setSent = (next: IdeaFocus | null): void => {
  sent = next;
  for (const l of sentListeners) l();
};
const readSent = (): IdeaFocus | null => sent;
const onSent = (l: () => void): (() => void) => {
  sentListeners.add(l);
  return () => sentListeners.delete(l);
};
/** How long the town may take to say what it has taken; after that its own word stands. */
const SENT_MS = 2000;

/** The focus in force and how to change it: the picker on New round and the words sent every round share it. */
function useFocus(state: WorldState) {
  const saved = currentFocus(state);
  const action = useAction();
  const waiting = useSyncExternalStore(onSent, readSent, readSent);
  const same = (a: IdeaFocus, b: IdeaFocus) =>
    a.id === b.id &&
    a.own === b.own &&
    (a.worlds ?? []).join("\n") === (b.worlds ?? []).join("\n") &&
    (a.aims ?? []).join("\n") === (b.aims ?? []).join("\n") &&
    (a.made ?? "") === (b.made ?? "") &&
    (a.topics ?? []).join("\n") === (b.topics ?? []).join("\n");
  const arrived = waiting !== null && same(waiting, saved);
  useEffect(() => {
    if (arrived) setSent(null);
  }, [arrived]);
  const focus = waiting ?? saved;
  const latest = useRef(saved);
  latest.current = saved;
  /** One part changed, on what is in force at that moment. */
  const send = async (part: Partial<IdeaFocus>) => {
    const next = { ...(sent ?? latest.current), ...part };
    setSent(next);
    const result = await api.setSetting(IDEA_FOCUS_KEY, next);
    // Refused: show what the town still has.
    if (failed(result) && sent === next) setSent(null);
    else window.setTimeout(() => sent === next && setSent(null), SENT_MS);
    return result;
  };
  const save = (part: Partial<IdeaFocus>): Promise<unknown> => action.run(send(part));
  return { focus, send, save, action };
}

/** What the agents know about the owner, kept as each field is left: their background, who they want to build for, what they built. */
export function AboutYouRows({ state }: { state: WorldState }) {
  const { focus, send } = useFocus(state);
  const keep = async (part: Partial<IdeaFocus>): Promise<{ ok: boolean; why?: string }> => {
    const result = await send(part);
    return failed(result) ? { ok: false, why: result.reason } : { ok: true };
  };
  const lines = (text: string): string[] =>
    text
      .split("\n")
      .map((w) => w.trim())
      .filter((w) => w.length > 0);
  // Said, never cut: a line of 300 letters was saved as 80 without a word (the recheck of 2026-12-23).
  const wrong = (text: string): string | null => {
    const all = lines(text);
    if (all.length > WORLDS_MAX) return S.errors.tooManyLines(all.length - WORLDS_MAX, WORLDS_MAX);
    const long = all.find((w) => w.length > WORLD_MAX);
    return long ? S.errors.lineTooLong(long.slice(0, 40), long.length, WORLD_MAX) : null;
  };
  const most = WORLDS_MAX * (WORLD_MAX + 1);
  const aims = (focus.aims ?? []).join("\n");
  return (
    <>
      <WordsSetting
        name={S.labels.focusWorldsList}
        saved={(focus.worlds ?? []).join("\n")}
        rows={3}
        max={most}
        unsaved={S.body.unsavedFocusLists}
        wrong={wrong}
        onSave={(text) => keep({ worlds: lines(text) })}
      />
      <WordsSetting
        name={S.labels.focusAimsList}
        saved={aims}
        rows={Math.max(3, Math.min(8, lines(aims).length))}
        max={most}
        unsaved={S.body.unsavedFocusLists}
        wrong={wrong}
        onSave={(text) => keep({ aims: lines(text) })}
      />
      <WordsSetting
        name={S.labels.focusMade}
        saved={focus.made ?? ""}
        rows={4}
        max={MADE_MAX}
        unsaved={S.body.unsavedFocusLists}
        onSave={(made) => keep({ made })}
      />
    </>
  );
}

/**
 * The kind of ideas and the topics, in sight under New round's question. Each is a button, and a press is kept for the rounds after.
 */
export function FocusPicker({
  state,
  first = false,
  asked = false,
}: {
  state: WorldState;
  /** Before a town's first round. */
  first?: boolean;
  /** A question is typed over it: it wins over the kind. */
  asked?: boolean;
}) {
  const { focus, save, action } = useFocus(state);
  const [you, build] = [focus.worlds ?? [], focus.aims ?? []];
  return (
    <>
      <div className="part">
        <span className="sm" id="kind-title">
          {S.labels.kindOfIdea}
        </span>
        <div>
          {/* biome-ignore lint/a11y/useSemanticElements: buttons in a row, named by the words beside them. */}
          <div className="toks" role="group" aria-labelledby="kind-title">
            {kindsFor(first, focus).map((choice) => (
              <button
                key={choice}
                type="button"
                className="tok"
                aria-pressed={focus.id === choice}
                disabled={action.busy}
                title={CHOICES[choice].note || undefined}
                onClick={() => void save({ id: choice })}
              >
                {CHOICES[choice].label}
              </button>
            ))}
          </div>
          {focus.id === "worlds" ? (
            <p className="st kind1">
              {asked ? `${S.body.questionFirst} ` : null}
              {you.length + build.length > 0
                ? S.body.usesYou(you.length, build.length)
                : S.body.focusWorldsEmpty}{" "}
              <a className="link" href="#/settings/about">
                {S.buttons.changeYou}
              </a>
            </p>
          ) : null}
        </div>
      </div>
      <div className="part">
        <span className="sm" id="topics-title">
          {S.labels.topicsOptional}
        </span>
        <TopicPicker
          picked={focus.topics ?? []}
          busy={action.busy}
          onChange={(topics) => void save({ topics })}
        />
      </div>
      <ActionError error={action.error} />
    </>
  );
}

/** Words sent with every round, whatever is asked for: kept apart from the question they were mistaken for. */
export function EveryRoundNote({ state }: { state: WorldState }) {
  const { focus, send } = useFocus(state);
  return (
    <WordsSetting
      name={S.labels.focusOwn}
      saved={focus.own}
      rows={2}
      max={FOCUS_OWN_MAX}
      unsaved={S.body.unsavedFocusWords}
      onSave={async (own) => {
        const result = await send({ own });
        return failed(result) ? { ok: false, why: result.reason } : { ok: true };
      }}
    />
  );
}
