import {
  AWAKE_KEY,
  awakeChoice,
  BALANCE,
  type ClaudePaysBy,
  claudePaysBy,
  leftOut,
  listedState,
  MARKS_FIRST_KEY,
  type RoundSettings,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { aisToAdd, connectedAis, type ToAdd } from "../ais";
import { api, type ConfigView, failed } from "../api";
import { AiBuilding } from "../components/aibuilding";
import { aiState, costsOf } from "../components/aistate";
import { powerFacts, usePower } from "../components/away";
import { confirmAction } from "../components/confirm";
import { dataUseOf } from "../components/datause";
import { AboutYouRows, EveryRoundNote } from "../components/focus";
import { FounderFold } from "../components/founder";
import { KeyForm, learnsOf, useKey } from "../components/keyfield";
import { Ic, Page, Top } from "../components/kit";
import { BackMenu } from "../components/menu";
import { leftFromHere } from "../components/person";
import { Pick, Switch } from "../components/popover";
import { say } from "../components/said";
import {
  ChoiceSetting,
  SetGroup,
  SetRow,
  SwitchSetting,
  together,
  useRowSave,
} from "../components/settingrow";
import { useTheme } from "../components/ui";
import { UpdateRows, useOffered } from "../components/update";
import { shortTower } from "../feedlines";
import { useWriters } from "../pickedtowers";
import { PICTURE_LABEL, PICTURE_LEVELS } from "../picture";
import { refreshConfig } from "../refresh";
import { webglWorks } from "../routes";
import { S } from "../strings";
import { THEME_CHOICES, themeStore } from "../theme";
import { PhoneSettings } from "./SettingsPhone";

/** An AI's name with its building, dark while it isn't connected or gives nothing. */
function AiName({ state, id, name, off }: { state: WorldState; id: string; name: string; off: boolean }) {
  return (
    <span className="ai1">
      <AiBuilding state={state} id={id} off={off} />
      <span>{name}</span>
    </span>
  );
}

const TITLES: readonly string[] = BALANCE.titles.map((t) => t.title);
type TowerView = ConfigView["towers"][number];
/** The models an AI's people run on: one, unless somebody gave each rank its own. */
const modelsIn = (view: TowerView): string[] => [
  ...new Set(TITLES.map((t) => view.modelByTitle[t] || view.model)),
];

/** One line inside an AI's settings. */
function Sub({
  name,
  mark,
  bad,
  children,
}: {
  name: string;
  mark?: ReactNode;
  bad?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="sub1">
      <span className="n1">{name}</span>
      <span className="end">
        {mark ? (
          <span className="mark" role="status">
            {mark}
          </span>
        ) : null}
        {children}
      </span>
      {bad ? (
        <p className="bad" role="alert">
          {bad}
        </p>
      ) : null}
    </div>
  );
}

/** Which model an AI answers with. One its provider no longer has isn't taken: the one before stays in use. */
function ModelLine({ view, name }: { view: TowerView; name: string }) {
  const { mark, run } = useRowSave();
  const [bad, setBad] = useState<string | null>(null);
  const now = modelsIn(view);
  const pick = async (model: string): Promise<void> => {
    setBad(null);
    const list = await api.listedModels(view.id);
    if (!failed(list) && listedState(model, list.listed) === "gone")
      return setBad(S.body.modelGone(name, model));
    const each = Object.fromEntries(TITLES.map((t) => [t, model === view.model ? "" : model]));
    const ok = await run(async () => {
      const result = await api.setSetting(`tower.${view.id}.modelByTitle`, each);
      return failed(result) ? { ok: false, why: result.reason } : { ok: true };
    });
    if (ok) refreshConfig();
  };
  return (
    <Sub
      name={S.labels.model}
      bad={bad ?? (mark.is === "failed" ? S.body.notSaved(mark.why) : null)}
      mark={mark.is === "saved" ? S.labels.savedMark : mark.is === "saving" ? S.labels.saving : null}
    >
      <Pick
        label={S.labels.model}
        width={320}
        value={now.length === 1 ? (now[0] ?? null) : null}
        hint={now.join(", ")}
        options={view.models.map((m) => ({ value: m, label: m }))}
        onPick={(m) => void pick(m)}
      />
    </Sub>
  );
}

/**
 * Who pays for Claude (629): the plan Claude Code is signed in with, or a key of the owner's own. Picking the key only shows
 * what it costs and asks for it; requests cost money from the press on "Use this key" on, never before.
 */
function ClaudePays({ state, config, tower }: { state: WorldState; config: ConfigView; tower: TowerState }) {
  const by = claudePaysBy(state.settings);
  const [wants, setWants] = useState<ClaudePaysBy>(by);
  useEffect(() => setWants(by), [by]);
  const { mark, run } = useRowSave();
  const entry = config.cloud.find((c) => c.id === "anthropic-api");
  if (!entry) return null;
  const own = { ...entry, name: "Anthropic" };
  const limits = config.towers.find((v) => v.id === tower.id)?.limits;
  const usd = (n: number | undefined, else1: number): string =>
    `$${(n ?? else1).toFixed(Number.isInteger(n ?? else1) ? 0 : 2)}`;
  const pay = async (next: ClaudePaysBy): Promise<void> => {
    const ok = await run(async () => {
      const result = await api.setClaudePays(next);
      return failed(result) ? { ok: false, why: result.reason } : { ok: true };
    });
    if (!ok) return;
    // Whether it answers this way is found out now, not in the middle of a round.
    await api.testTower(tower.id);
    refreshConfig();
  };
  const ready = entry.configured || config.claudeSignInPays;
  return (
    <>
      <Sub
        name={S.labels.paysWith}
        mark={mark.is === "saved" ? S.labels.savedMark : mark.is === "saving" ? S.labels.saving : null}
        bad={mark.is === "failed" ? S.body.notSaved(mark.why) : null}
      >
        <Pick<ClaudePaysBy>
          label={S.labels.paysWith}
          value={wants}
          options={[
            { value: "plan", label: S.body.payPlan },
            { value: "key", label: S.body.payKey },
          ]}
          onPick={(next) => {
            setWants(next);
            if (next === "plan" && by !== "plan") void pay("plan");
          }}
        />
      </Sub>
      {wants === "key" ? (
        <p className="st">{S.body.payKeyCosts(usd(limits?.usdPerRound, 0.5), usd(limits?.usdPerDay, 2))}</p>
      ) : null}
      {wants === "key" && by === "key" && entry.configured ? <KeyLine provider={own} claude /> : null}
      {wants === "key" && !ready ? (
        <KeyForm provider={own} connect={S.buttons.useThisKey} onSaved={() => void pay("key")} />
      ) : null}
      {wants === "key" && by !== "key" && ready ? (
        <Sub name={S.labels.key} mark={entry.keyEnds ? S.body.keyEnds(entry.keyEnds) : S.body.payBySignIn}>
          <button type="button" className="btn" onClick={() => void pay("key")}>
            {S.buttons.useThisKey}
          </button>
        </Sub>
      ) : null}
    </>
  );
}

/** The key of an AI that is connected: its end, and the ways to another or to none. */
function KeyLine({ provider, claude }: { provider: ConfigView["cloud"][number]; claude?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; words: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useKey(provider, (checked) => {
    setEditing(false);
    setSaid(
      checked
        ? { bad: false, words: S.labels.savedMark }
        : { bad: true, words: S.body.keyNotChecked(provider.name) },
    );
  });
  const remove = async (): Promise<void> => {
    const sure = await confirmAction({
      title: S.headings.removeKeyAsk(provider.name),
      body: claude ? S.body.removeClaudeKeyAsk : S.body.removeKeyAsk(provider.name),
      confirm: S.buttons.removeIt,
      cancel: S.buttons.keepNote,
    });
    if (!sure) return;
    setBusy(true);
    const result = await api.removeCloudKey(provider.id);
    setBusy(false);
    if (failed(result)) return setSaid({ bad: true, words: result.reason });
    say(S.body.keyRemoved(provider.name));
    refreshConfig();
  };
  if (editing)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void key.save();
        }}
      >
        <Sub name={S.labels.key} bad={key.bad}>
          <span className="wide1">{key.field(S.body.keyOf(provider.name), `key-${provider.id}`)}</span>
          <button
            type="button"
            className="btn bare"
            onClick={() => {
              key.clear();
              setEditing(false);
            }}
          >
            {S.buttons.cancel}
          </button>
          <button type="submit" className="btn" disabled={key.busy || key.value.trim() === ""}>
            {key.busy ? S.labels.checking : S.buttons.saveKey}
          </button>
        </Sub>
      </form>
    );
  // Taken out, the row said that there was one.
  const none = !provider.configured;
  const ends = none ? S.body.whyNoKey : provider.keyEnds ? S.body.keyEnds(provider.keyEnds) : S.body.keyThere;
  return (
    <Sub
      name={S.labels.key}
      mark={said && !said.bad && !none ? `${said.words}. ${ends}` : ends}
      bad={said?.bad ? said.words : null}
    >
      {none ? null : (
        <button type="button" className="btn bare" disabled={busy} onClick={() => void remove()}>
          {S.buttons.removeIt}
        </button>
      )}
      <button
        type="button"
        className="btn"
        onClick={() => {
          setSaid(null);
          setEditing(true);
        }}
      >
        {none ? S.buttons.addIt : S.buttons.replaceIt}
      </button>
    </Sub>
  );
}

/** Whether an AI answers at this moment: a press asks it. */
function TestLine({ tower }: { tower: TowerState }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; words: string } | null>(null);
  const test = async (): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const from = performance.now();
    const result = await api.testTower(tower.id);
    setBusy(false);
    setSaid(
      failed(result)
        ? { bad: true, words: result.reason }
        : result.ok
          ? { bad: false, words: S.body.answeredIn(((performance.now() - from) / 1000).toFixed(1)) }
          : { bad: true, words: result.message },
    );
  };
  return (
    <Sub
      name={S.labels.connection}
      mark={busy ? S.labels.checking : said && !said.bad ? said.words : null}
      bad={said?.bad ? said.words : null}
    >
      <button type="button" className="btn" disabled={busy} onClick={() => void test()}>
        {S.buttons.testIt}
      </button>
    </Sub>
  );
}

/** An AI that is connected: its model, what it does with the owner's words, and whether it takes part; the rest opens under it. */
function ConnectedAi({
  state,
  config,
  tower,
  on,
  onSwitch,
  named,
}: {
  state: WorldState;
  config: ConfigView;
  tower: TowerState;
  on: boolean;
  onSwitch: () => void;
  /** The address names this AI, or something in it. */
  named: boolean;
}) {
  const [open, setOpen] = useState(named);
  useEffect(() => {
    if (named) setOpen(true);
  }, [named]);
  // Once opened it is only put out of sight: closing it threw away a key that was half typed.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  const view = config.towers.find((v) => v.id === tower.id);
  const cloud = config.cloud.find((c) => c.id === tower.providerId) ?? null;
  const name = shortTower(tower.name);
  const is = aiState(state, tower, config, false, Date.now());
  const claude = tower.providerId === "claude-cli";
  const close = async (): Promise<void> => {
    const sure = await confirmAction({
      title: S.headings.closeAiAsk(name),
      body: S.body.closeTowerAsk(tower.agentIds.length),
      confirm: S.buttons.closeAi,
      cancel: S.buttons.keepAi,
    });
    if (!sure) return;
    for (const id of tower.agentIds) leftFromHere.add(id);
    const result = await api.closeTower(tower.id);
    say(failed(result) ? result.reason : S.body.closedLine(name));
    if (failed(result)) for (const id of tower.agentIds) leftFromHere.delete(id);
  };
  return (
    <SetRow
      id={cloud ? `cloud-${cloud.id}` : `tower-${tower.id}`}
      name={<AiName state={state} id={tower.id} name={name} off={is.trouble} />}
      note={
        <>
          {view ? modelsIn(view).join(", ") : ""}
          <span className={is.trouble ? "sm bad" : "sm"}>
            {is.trouble ? is.word : learnsOf(dataUseOf(tower, state))}
          </span>
        </>
      }
      below={
        opened && view ? (
          <div className="mid2" id={`models-${tower.id}`} hidden={!open}>
            <div className="in-soft subs">
              <ModelLine view={view} name={name} />
              {claude ? <ClaudePays state={state} config={config} tower={tower} /> : null}
              {cloud?.role === "tower" ? <KeyLine provider={cloud} /> : null}
              <TestLine tower={tower} />
              {tower.custom ? (
                <Sub name={S.labels.thisAi}>
                  <button type="button" className="btn" onClick={() => void close()}>
                    {S.buttons.closeAi}
                  </button>
                </Sub>
              ) : null}
            </div>
          </div>
        ) : null
      }
    >
      <button type="button" className="btn opens" aria-expanded={open} onClick={() => setOpen(!open)}>
        {S.labels.aiOptions}
        <Ic of={ChevronDown} />
      </button>
      <Switch on={on} label={S.body.takesPartNamed(name)} onFlip={onSwitch} />
    </SetRow>
  );
}

/** An AI the app knows and the owner hasn't connected: what it costs, and Connect, which asks for its key or looks for it here. */
function OneToConnect({
  state,
  config,
  ai,
  named,
}: {
  state: WorldState;
  config: ConfigView;
  ai: ToAdd;
  named: boolean;
}) {
  const [open, setOpen] = useState(named);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const look = async (): Promise<void> => {
    if (busy || !ai.tower) return;
    setBusy(true);
    setBad(null);
    const health = await api.testTower(ai.tower.id);
    setBusy(false);
    setBad(failed(health) ? health.reason : health.ok ? null : health.message);
    refreshConfig();
  };
  const name = shortTower(ai.name);
  const costs =
    ai.tower && ["local", "subscription", "api"].includes(ai.tower.policy)
      ? costsOf(ai.tower.policy)
      : ai.cloud?.access === "paid"
        ? S.body.costsPaid
        : S.body.costsFree;
  return (
    <SetRow
      id={ai.cloud ? `cloud-${ai.cloud.id}` : `tower-${ai.id}`}
      name={<AiName state={state} id={ai.id} name={name} off />}
      note={bad ? <span className="bad">{bad}</span> : costs}
      below={
        open && ai.cloud ? (
          <div className="mid2">
            <KeyForm provider={ai.cloud} />
          </div>
        ) : bad && ai.tower?.providerId === "claude-cli" ? (
          // Claude Code is there and signed in with no plan: a key of their own is the other way in.
          <div className="mid2">
            <div className="in-soft subs">
              <ClaudePays state={state} config={config} tower={ai.tower} />
            </div>
          </div>
        ) : null
      }
    >
      {open && ai.cloud ? null : (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => (ai.cloud === null ? void look() : setOpen(true))}
        >
          {busy ? S.labels.checking : bad ? S.buttons.tryAgain : S.buttons.connect}
        </button>
      )}
    </SetRow>
  );
}

function Ais({ state, config, section }: { state: WorldState; config: ConfigView; section: string | null }) {
  const ais = connectedAis(state, config);
  const writers = useWriters(state, ais);
  const real = ais.filter((t) => t.policy !== "mock");
  const names = (id: string, providerId: string | undefined): boolean =>
    section !== null && [`tower-${id}`, `models-${id}`, `cloud-${providerId}`, `ai-${id}`].includes(section);
  return (
    <>
      <SetGroup>
        {real.map((t) => (
          <ConnectedAi
            key={t.id}
            state={state}
            config={config}
            tower={t}
            on={writers.on.includes(t.id)}
            onSwitch={() => writers.toggle(t.id)}
            named={names(t.id, t.providerId)}
          />
        ))}
        {aisToAdd(state, config).map((ai) => (
          <OneToConnect
            key={ai.id}
            state={state}
            config={config}
            ai={ai}
            named={names(ai.id, ai.cloud?.id)}
          />
        ))}
      </SetGroup>
      {config.mockOnly ? <p className="after">{S.body.addInPractice}</p> : null}
    </>
  );
}

/** The whole screen for the app, as F11 does. Not there where the browser can't, as in the Mac's window, which has its own button. */
function FullScreenRow() {
  const can = globalThis.document?.fullscreenEnabled === true;
  const now = (): boolean =>
    document.fullscreenElement !== null || window.matchMedia("(display-mode: fullscreen)").matches;
  const [on, setOn] = useState(false);
  useEffect(() => {
    const look = (): void => setOn(now());
    look();
    document.addEventListener("fullscreenchange", look);
    window.addEventListener("resize", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
      window.removeEventListener("resize", look);
    };
  });
  if (!can) return null;
  const flip = (): void => {
    const done = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    // One that F11 began ends with F11 alone.
    void done.catch(() => undefined);
  };
  return (
    <SetRow
      name={S.labels.fullScreen}
      // A Mac's browsers have another key for it.
      note={/Mac OS/.test(navigator.userAgent) ? undefined : S.body.fullScreenIs}
    >
      <Switch on={on} label={S.labels.fullScreen} onFlip={flip} />
    </SetRow>
  );
}

/** The app among the other programs, for whoever would have to find its folder again (630). Not there without a Start menu. */
function StartMenuRow() {
  const [there, setThere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api.startMenu().then((result) => {
      if (live && !failed(result)) setThere(result.there);
    });
    return () => {
      live = false;
    };
  }, []);
  if (there === null) return null;
  const put = async (): Promise<void> => {
    setBusy(true);
    const result = await api.setStartMenu(!there);
    setBusy(false);
    if (failed(result)) return say(result.reason);
    setThere(result.there);
  };
  return (
    <SetRow name={S.labels.startMenu} note={there ? S.body.inStartMenu : S.body.startMenuIs}>
      <button type="button" className="btn" disabled={busy} onClick={() => void put()}>
        {there ? S.buttons.removeIt : S.buttons.addIt}
      </button>
    </SetRow>
  );
}

function General({ state }: { state: WorldState }) {
  const power = usePower();
  const { choice } = useTheme();
  const words = { system: S.labels.themeSystem, dark: S.labels.themeDark, light: S.labels.themeLight };
  // The 3D town is what is shown: how finely it is drawn, and watching it, are its own.
  const threeD = webglWorks() && state.settings["town.flatMap"] !== true;
  const open = async (): Promise<void> => {
    const result = await api.openPower();
    if (failed(result)) say(result.reason);
  };
  return (
    <>
      <SetGroup title={S.headings.howItLooks}>
        <SetRow name={S.labels.theme}>
          <Pick
            label={S.labels.theme}
            value={choice}
            options={[...THEME_CHOICES]
              .sort((a, b) => Number(a === "light") - Number(b === "light"))
              .map((c) => ({ value: c, label: words[c] }))}
            onPick={(to) => themeStore.set(to)}
          />
        </SetRow>
        {threeD ? (
          <ChoiceSetting
            settingKey="town.picture"
            name={S.labels.picture}
            note={S.body.pictureHint}
            value={PICTURE_LEVELS.find((p) => p === state.settings["town.picture"]) ?? "auto"}
            options={PICTURE_LEVELS.map((p) => ({ value: p, label: PICTURE_LABEL[p] }))}
          />
        ) : null}
        <FullScreenRow />
        <SwitchSetting
          settingKey="town.stillView"
          name={S.labels.stillView}
          on={state.settings["town.stillView"] === true}
        />
        {threeD ? (
          <SwitchSetting
            settingKey="town.idleWatch"
            name={S.labels.watchWhenIdle}
            note={S.body.idleWatchHint}
            on={state.settings["town.idleWatch"] !== false}
          />
        ) : null}
      </SetGroup>
      <SetGroup title={S.headings.thisComputer}>
        {power === null ? null : power.battery ? (
          <ChoiceSetting
            settingKey={AWAKE_KEY}
            name={S.labels.keepAwake}
            note={S.body.keepAwakeHint}
            value={awakeChoice(state.settings)}
            options={[
              { value: "mains", label: S.labels.awakeMains },
              { value: "always", label: S.labels.awakeAlways },
              { value: "off", label: S.labels.awakeOff },
            ]}
          />
        ) : (
          <SwitchSetting
            settingKey={AWAKE_KEY}
            name={S.labels.keepAwake}
            note={S.body.keepAwakeHint}
            on={awakeChoice(state.settings) !== "off"}
            toValue={(on) => (on ? "mains" : "off")}
          />
        )}
        {power === null ? null : (
          <SetRow id="sleep" name={S.labels.howWindowsIsSet} note={powerFacts(power)}>
            <button type="button" className="btn" onClick={() => void open()}>
              {S.buttons.openPower}
            </button>
          </SetRow>
        )}
        <StartMenuRow />
      </SetGroup>
    </>
  );
}

const roundSettings = (state: WorldState, config: ConfigView | null): RoundSettings =>
  ({
    ...(config?.roundSettings ?? {}),
    ...((state.settings["round.settings"] ?? {}) as Partial<RoundSettings>),
  }) as RoundSettings;

function Rounds({ state, config }: { state: WorldState; config: ConfigView | null }) {
  const round = roundSettings(state, config);
  const inRound = (patch: Partial<RoundSettings>): Partial<RoundSettings> =>
    together("round.settings", patch);
  const upTo = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({
      value: from + i,
      label: from + i === 0 ? S.labels.none : String(from + i),
    }));
  const each = round.ideasPerAgent ?? 1;
  const critics = round.critics ?? 1;
  const cycles = round.critiqueCycles ?? 1;
  return (
    <>
      <SetGroup title={S.headings.inEveryRound}>
        <SwitchSetting
          settingKey={MARKS_FIRST_KEY}
          name={S.labels.marksFirst}
          note={S.body.marksFirstNote}
          on={state.settings[MARKS_FIRST_KEY] === true}
        />
        <div id="note">
          <EveryRoundNote state={state} />
        </div>
      </SetGroup>
      <SetGroup title={S.headings.ideaWork}>
        <ChoiceSetting
          settingKey="round.settings"
          name={S.labels.ideasPerAgent}
          value={each}
          options={upTo(1, 2)}
          toValue={(n) => inRound({ ideasPerAgent: n })}
        />
        <ChoiceSetting
          settingKey="round.settings"
          name={S.labels.critics}
          note={S.body.criticsAre}
          value={critics}
          options={upTo(0, 3)}
          toValue={(n) => inRound({ critics: n })}
        />
        <ChoiceSetting
          settingKey="round.settings"
          name={S.labels.critiqueCycles}
          note={S.body.revisionsAre}
          value={cycles}
          options={upTo(1, 2)}
          toValue={(n) => inRound({ critiqueCycles: n })}
        />
      </SetGroup>
    </>
  );
}

/** Where a judge's AI is: "Runs on Ollama, on this computer", "Free, with a limit each day". */
function judgeIs(state: WorldState, towerId: string): string {
  const tower = state.towers[towerId];
  if (!tower) return "";
  if (leftOut(state).has(towerId)) return S.body.judgeLeftOut(shortTower(tower.name));
  return tower.policy === "local" ? S.body.judgeLocal(shortTower(tower.name)) : costsOf(tower.policy);
}

/** The judges that can sit in a real round: those whose AI is connected. */
const judgesOf = (state: WorldState, config: ConfigView | null) => {
  const here = new Set(connectedAis(state, config).map((t) => t.id));
  return (config?.judges ?? []).filter(
    (j) => here.has(j.towerId) && (config?.mockOnly || j.towerId !== "mock"),
  );
};

/**
 * What the owner set at Claude itself, which nothing here can see: from then on a question kept from AIs that learn goes to
 * Claude too (629). It stood beside Change as "I turned it off", and nobody could tell what (the owner, 2026-12-27; 639).
 */
function ClaudeLearns({ state, tower, name }: { state: WorldState; tower: TowerState; name: string }) {
  const off = state.settings[`tower.${tower.id}.privacyConfirmed`] === true;
  return (
    <ChoiceSetting
      id="claude-privacy"
      settingKey={`tower.${tower.id}.privacyConfirmed`}
      name={name}
      note={S.body.claudeWhere}
      value={off ? "off" : "may"}
      options={[
        { value: "may", label: S.labels.claudeMay },
        { value: "off", label: S.labels.claudeOff },
      ]}
      toValue={(to) => to === "off"}
    />
  );
}

/** Who may learn from the owner's words, an AI to a line, and what is kept of what the AIs were asked. */
function Privacy({ state, config }: { state: WorldState; config: ConfigView | null }) {
  const ais = connectedAis(state, config).filter((t) => t.policy !== "mock");
  return (
    <>
      {ais.length > 0 ? (
        <SetGroup title={S.headings.whoLearns}>
          {ais.map((t) =>
            // On their own key nothing is learned from their words, so there is nothing to say.
            t.providerId === "claude-cli" && claudePaysBy(state.settings) === "plan" ? (
              <ClaudeLearns key={t.id} state={state} tower={t} name={shortTower(t.name)} />
            ) : (
              <SetRow key={t.id} name={shortTower(t.name)} note={learnsOf(dataUseOf(t, state))} />
            ),
          )}
        </SetGroup>
      ) : null}
      <SetGroup title={S.headings.whatIsKept}>
        <KeptRequests />
      </SetGroup>
    </>
  );
}

/** Forget the text of every stored request (decision 280). The world and its events stay. */
function KeptRequests() {
  const [done, setDone] = useState<{ bad: boolean; words: string } | null>(null);
  const clear = async (): Promise<void> => {
    const sure = await confirmAction({
      title: S.headings.clearCallsAsk,
      body: S.body.clearCallsAsk,
      confirm: S.buttons.clearIt,
      cancel: S.buttons.keepCalls,
    });
    if (!sure) return;
    const result = await api.clearCalls();
    setDone(
      failed(result) ? { bad: true, words: S.errors.clearCalls } : { bad: false, words: S.body.cleared },
    );
  };
  return (
    <SetRow
      name={S.headings.callHistory}
      note={done && !done.bad ? <span role="status">{done.words}</span> : S.body.callsKept}
      bad={done?.bad ? done.words : null}
    >
      <button type="button" className="btn" onClick={() => void clear()}>
        {S.buttons.clearIt}
      </button>
    </SetRow>
  );
}

/** The parts, as the menu lists them. */
const GROUPS = [
  [
    ["general", S.headings.general],
    ["about", S.headings.personal],
    ["ai", S.headings.yourAis],
    ["rounds", S.headings.roundSettings],
    ["judges", S.headings.judges],
  ],
  [
    ["phone", S.headings.phone],
    ["privacy", S.headings.privacy],
    ["updates", S.headings.updates],
  ],
] as const;
type Part = (typeof GROUPS)[number][number][0];
const PARTS: ReadonlyArray<readonly [Part, string]> = GROUPS.flat();

/** Every address a part of Settings has had, and the part it is in now. */
export function partOf(section: string | null): Part {
  if (section === null) return "general";
  if (section === "claude-privacy") return "privacy";
  if (/^(setup|towers|cloud|models|tower-|ai-|claude-)/.test(section)) return "ai";
  const at: Record<string, Part> = {
    profile: "about",
    "round-settings": "rounds",
    "evidence-display": "rounds",
    note: "rounds",
    "jury-settings": "judges",
    "evidence-settings": "judges",
    look: "general",
    appearance: "general",
    sound: "general",
    sleep: "general",
  };
  return at[section] ?? PARTS.find(([id]) => id === section)?.[0] ?? "general";
}

/**
 * Settings (decisions 570 and 581; the design of 2026-12-26): a menu of its own in the menu's place, with the way back, and in
 * each part a setting to a line: its name, what it does, its one control, kept as it is changed.
 */
export function SettingsPage({
  state,
  config,
  section = null,
  ready = true,
}: {
  state: WorldState;
  config: ConfigView | null;
  /** A part to open, or something in it, from the address (`#/settings/models-ollama`, decision 356). */
  section?: string | null;
  /** The town and its AIs are here. Before that no row is drawn: they came a moment later and pushed the rest down. */
  ready?: boolean;
}) {
  const part = partOf(section);
  const offered = useOffered(state);
  // An address that names something in a part leads to it.
  useEffect(() => {
    if (section === null || section === part) return;
    const timer = window.setTimeout(
      () => document.getElementById(section)?.scrollIntoView({ block: "center" }),
      60,
    );
    return () => window.clearTimeout(timer);
  }, [section, part]);
  const judges = judgesOf(state, config);
  // Said without a press: a round nobody would grade is found out too late (decision 539).
  const noJudge = judges.length > 0 && !judges.some((j) => state.settings[`jury.${j.id}.off`] !== true);
  const body: Record<Part, () => ReactNode> = {
    general: () => <General state={state} />,
    about: () => (
      <>
        <SetGroup title={S.headings.aboutYou} note={S.body.everyRoundStarts}>
          <AboutYouRows state={state} />
        </SetGroup>
        <FounderFold state={state} />
      </>
    ),
    ai: () => (config ? <Ais state={state} config={config} section={section} /> : null),
    rounds: () => <Rounds state={state} config={config} />,
    judges: () =>
      judges.length === 0 ? (
        <p className="after">
          {S.body.noJudgesYet}{" "}
          <a className="link" href="#/settings/ai">
            {S.buttons.connectAnAi}
          </a>
        </p>
      ) : (
        <SetGroup>
          {judges.map((j) => (
            <SwitchSetting
              key={j.id}
              settingKey={`jury.${j.id}.off`}
              name={j.name.replace(/ judge$/, "")}
              note={judgeIs(state, j.towerId)}
              on={state.settings[`jury.${j.id}.off`] !== true}
              toValue={(on) => !on}
            />
          ))}
        </SetGroup>
      ),
    phone: () => (
      <SetGroup>
        <PhoneSettings />
      </SetGroup>
    ),
    privacy: () => <Privacy state={state} config={config} />,
    updates: () => <UpdateRows state={state} />,
  };
  const line: Partial<Record<Part, string>> = {
    judges: S.body.judgesOnlyGrade(Math.round((roundSettings(state, config).juryShare ?? 0.5) * 100)),
  };
  return (
    <>
      <BackMenu state={state}>
        {GROUPS.map((group) => (
          <ul key={group[0][0]}>
            {group.map(([id, title]) => (
              <li key={id}>
                <a className="deep" href={`#/settings/${id}`} aria-current={id === part ? "page" : undefined}>
                  <span>{title}</span>
                  {id === "judges" && noJudge ? (
                    <>
                      <span className="sr">{S.labels.noJudgeLeft}</span>
                      <span className="dot" aria-hidden="true" />
                    </>
                  ) : null}
                  {id === "updates" && offered ? (
                    <>
                      <span className="sr">{S.labels.newVersion}</span>
                      <span className="dot" aria-hidden="true" />
                    </>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        ))}
      </BackMenu>
      <Page className="sets">
        <Top
          key={part}
          title={PARTS.find(([id]) => id === part)?.[1]}
          line={
            !ready ? null : part === "judges" && noJudge ? (
              <span className="bad">{S.body.nobodyWould}</span>
            ) : (
              line[part]
            )
          }
        />
        {config?.mockOnly || !config?.realProvidersOff ? null : (
          <p className="after off1">{S.body.realOff}</p>
        )}
        {ready ? (
          <Fragment key={`rows-${part}`}>{body[part]()}</Fragment>
        ) : (
          <p className="st" role="status">
            {S.body.pageOpening}
          </p>
        )}
      </Page>
    </>
  );
}
