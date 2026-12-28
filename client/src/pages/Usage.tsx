import type { TowerState, WorldState } from "@agent-city/shared";
import { Plus } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { aisToAdd, connectedAis, lately, roundsBack, withoutPractice } from "../ais";
import { keepAnswer, lastAnswer } from "../answers";
import { api, type ConfigView, failed, type UsageView } from "../api";
import { AiBuilding } from "../components/aibuilding";
import { type AiState, aboutAi, aiState, settingsOf } from "../components/aistate";
import { Calls, type CallsOf } from "../components/calls";
import { shortDate } from "../components/game";
import { Bar, Cols, Ic, Input, Page, Top } from "../components/kit";
import { useCard } from "../components/machine";
import { Switch } from "../components/popover";
import { say } from "../components/said";
import { rowOpens, useNow } from "../components/ui";
import { shortTower } from "../feedlines";
import { formatCount, formatWhen, readableReset } from "../format";
import { useHeldOrder } from "../heldorder";
import { plainNumber, wholeNumber } from "../number";
import { useWriters } from "../pickedtowers";
import { planShown } from "../planread";
import { replaceAddress } from "../routes";
import { S } from "../strings";
import { LIMIT_WORDS, nearestLimit, type UsageMeter, usageMeters } from "../usagemeters";

/** From here on a limit is near: the bar says so in its colour. */
const NEAR = 0.85;
type TowerUse = UsageView["towers"][number];
/** The last reading: the page opens with it, and says nothing it doesn't know yet. */

/** One figure: what it is, the figure, and what it counts. */
function Figure({
  name,
  foot,
  link,
  bad = false,
  red = false,
  children,
}: {
  name: string;
  foot: ReactNode;
  link?: ReactNode;
  /** The line under it is a warning. */
  bad?: boolean;
  /** The figure is. */
  red?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="fg">
      <div className="hd">
        <span className="sm">{name}</span>
        {link}
      </div>
      {typeof children === "string" || typeof children === "number" ? (
        <span className={red ? "fig bad" : "fig"}>{children}</span>
      ) : (
        children
      )}
      <span className={bad ? "sm bad" : "sm"}>{foot}</span>
    </div>
  );
}

const amount = (m: Pick<UsageMeter, "unit">, n: number): string =>
  m.unit === "usd" ? `$${n.toFixed(2)}` : formatCount(n);

/** What an AI has used of the limit it stands closest to, and there the way to change that limit. */
function UsedOf({
  state,
  tower,
  meter,
  until,
  changing,
  onChanging,
  onSaved,
}: {
  state: WorldState;
  tower: TowerState;
  meter: UsageMeter & { limit: number };
  until: string | null;
  changing: boolean;
  onChanging: (on: boolean) => void;
  onSaved: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const words = LIMIT_WORDS[meter.key];
  const share = meter.used / meter.limit;
  const start = (): void => {
    setTyped(String(meter.limit));
    setBad(null);
    onChanging(true);
  };
  // An address that names a limit opens on its field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens.
  useEffect(() => {
    if (changing) setTyped(String(meter.limit));
  }, [changing]);
  const save = async (): Promise<void> => {
    const n = meter.unit === "usd" ? plainNumber(typed) : wholeNumber(typed);
    if (!n || n < (meter.unit === "usd" ? 0.01 : 1)) return setBad(S.body.wholeFrom1);
    if (n !== meter.limit) {
      const saved = (state.settings[`tower.${tower.id}.limits`] ?? {}) as Record<string, number>;
      const result = await api.setSetting(`tower.${tower.id}.limits`, { ...saved, [meter.key]: n });
      if (failed(result)) return setBad(S.errors.settingNotSaved(result.reason));
      say(S.body.saved);
      onSaved();
    }
    onChanging(false);
  };
  if (changing)
    return (
      <Figure name={S.body.wasLimit(words?.name ?? meter.label, amount(meter, meter.limit))} foot={bad} bad>
        <form
          className="chg"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            autoFocus
            inputMode="numeric"
            aria-label={words?.name ?? meter.label}
            value={typed}
            wrong={bad !== null}
            onChange={(e) => {
              setTyped(e.target.value);
              setBad(null);
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              onChanging(false);
            }}
          />
        </form>
      </Figure>
    );
  return (
    <Figure
      name={words?.head ?? meter.label}
      link={
        <button type="button" className="link sm" onClick={start}>
          {S.buttons.changeLimit}
        </button>
      }
      foot={`${S.body.ofItsLimit(amount(meter, meter.limit), meter.key.startsWith("tokens"))}${until ? `, ${S.body.untilLow(until)}` : ""}`}
      bad={share >= NEAR}
    >
      {`${Math.min(100, Math.round(share * 100))}%`}
    </Figure>
  );
}

/** How many of its requests it answered in the last rounds. */
function Lately({ state, tower }: { state: WorldState; tower: TowerState }) {
  const { ok, asked } = lately(state, tower.id);
  return (
    <Figure
      name={state.roundOrder.length === 1 ? S.labels.itsRound : S.body.itsLast(roundsBack(state))}
      foot={asked > 0 ? S.body.ofItsRequests : S.body.requestsWord}
      red={asked > 0 && ok < asked / 2}
      link={
        <a className="link sm" href={`#/usage/${encodeURIComponent(`calls:${tower.id}`)}`}>
          {S.buttons.seeRequests}
        </a>
      }
    >
      {asked > 0 ? `${Math.floor((ok / asked) * 100)}%` : "0"}
    </Figure>
  );
}

/** Everything it did since the town was founded: what it wrote, or for one that costs money what it cost. */
function Whole({ tower }: { tower: TowerState }) {
  const t = tower.totals;
  const answers = formatCount(t.calls);
  if (tower.policy === "api")
    return (
      <Figure name={S.labels.inAllRounds} foot={S.body.spentIn(answers, t.calls)}>
        {`$${t.costUsd.toFixed(2)}`}
      </Figure>
    );
  return t.tokens > 0 ? (
    <Figure name={S.labels.inAllRounds} foot={S.body.tokensIn(answers, t.calls)}>
      {formatCount(t.tokens)}
    </Figure>
  ) : (
    <Figure name={S.labels.inAllRounds} foot={S.body.answersWord}>
      {answers}
    </Figure>
  );
}

/**
 * The AI that is picked, at the top: what it is or what is wrong with it, the way to its settings, whether it takes part, and
 * always the same three figures, so that picking another changes what is in them and nothing else.
 */
function Picked({
  state,
  tower,
  config,
  now,
  use,
  is,
  out,
  alone,
  onPart,
  onSaved,
  limitOpen,
}: {
  state: WorldState;
  tower: TowerState;
  config: ConfigView | null;
  now: number;
  use: TowerUse | undefined;
  is: AiState;
  out: boolean;
  /** The only AI there is: there is nothing to leave out. */
  alone: boolean;
  onPart: () => void;
  onSaved: () => void;
  limitOpen: boolean;
}) {
  const card = useCard();
  const [changing, setChanging] = useState(limitOpen);
  const name = shortTower(tower.name);
  const meters = use ? usageMeters(use) : [];
  const near = nearestLimit(meters);
  const plan = tower.policy === "subscription" ? planShown(state.planUsage, state.planLast, now) : null;
  const read = plan?.old ? S.body.planAsRead(formatWhen(plan.readAt, now)) : null;
  const planBox = (what: string, w: { usedPct: number; resets: string | null } | null): ReactNode =>
    w === null ? null : (
      <Figure
        name={what}
        foot={read ?? (w.resets ? S.body.resetsAt(readableReset(w.resets)) : "")}
        bad={w.usedPct >= NEAR * 100}
      >
        {`${w.usedPct}%`}
      </Figure>
    );
  const asked = lately(state, tower.id).asked > 0 || tower.totals.calls + tower.totals.failedCalls > 0;
  const usedBox =
    near && near.limit !== undefined ? (
      <UsedOf
        key={near.key}
        state={state}
        tower={tower}
        meter={{ ...near, limit: near.limit }}
        until={is.until}
        changing={changing}
        onChanging={setChanging}
        onSaved={onSaved}
      />
    ) : (
      <Figure name={S.labels.usedToday} foot={use ? S.body.requestsNoLimit : "\u00a0"}>
        {use ? formatCount(use.day.calls) : "\u00a0"}
      </Figure>
    );
  return (
    <section className="box picked" aria-live="polite" aria-label={name}>
      <header>
        <AiBuilding state={state} id={tower.id} off={is.trouble || out} />
        <div>
          <h2>{name}</h2>
          <p>
            {is.word ? (
              <>
                <span className={is.trouble ? "bad" : "ink"}>{is.word}.</span>{" "}
              </>
            ) : asked ? null : (
              <>
                <span className="ink">{S.body.notAskedYetAi}.</span>{" "}
              </>
            )}
            {is.help ?? aboutAi(tower, card)}
          </p>
        </div>
        {tower.policy === "mock" ? null : (
          <div className="do fixed2">
            <a className="btn" href={settingsOf(tower, config)}>
              {S.labels.aiSettings}
            </a>
            {alone ? null : (
              <span className="takes">
                <span>{S.labels.takesPart}</span>
                <Switch on={!out} label={S.body.takesPartNamed(name)} onFlip={onPart} />
              </span>
            )}
          </div>
        )}
      </header>
      {asked || plan ? (
        <div className="three1">
          {plan ? (
            <>
              {planBox(S.labels.planWeek, plan.week) ?? usedBox}
              <Lately state={state} tower={tower} />
              {planBox(S.labels.planSession, plan.session) ?? <Whole tower={tower} />}
            </>
          ) : (
            <>
              {usedBox}
              <Lately state={state} tower={tower} />
              <Whole tower={tower} />
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** An AI on a line: how much it answered lately, what it used of its limit, and why it last stopped. */
function AiRow({
  state,
  tower,
  use,
  is,
  out,
  on,
  onPick,
}: {
  state: WorldState;
  tower: TowerState;
  use: TowerUse | undefined;
  is: AiState;
  out: boolean;
  on: boolean;
  onPick: () => void;
}) {
  const { ok, asked } = lately(state, tower.id);
  const near = use ? nearestLimit(usageMeters(use)) : null;
  const { stop } = is;
  const day = Object.values(state.rounds).find((r) => r.number === stop?.round)?.startedAt;
  const share = near?.limit ? near.used / near.limit : 0;
  return (
    <tr className={on ? "go on" : "go"} {...rowOpens(onPick)}>
      <td>
        <button type="button" className="ai1" aria-pressed={on} onClick={onPick}>
          <AiBuilding state={state} id={tower.id} off={is.trouble || out} />
          <span>{shortTower(tower.name)}</span>
        </button>
      </td>
      <td className="num">
        {asked === 0 ? (
          <span className="st">{S.labels.notAsked}</span>
        ) : (
          <>
            <span className={is.trouble && ok < asked / 2 ? "bad" : "ink"}>{formatCount(ok)}</span>{" "}
            {S.body.answeredOf(formatCount(asked))}
          </>
        )}
      </td>
      <td>
        <div className="lim">
          {use === undefined ? null : near?.limit ? (
            <>
              <span className="num">
                <span className="ink">{amount(near, near.used)}</span> {S.body.ofWord}{" "}
                {amount(near, near.limit)} {LIMIT_WORDS[near.key]?.per}
              </span>
              <Bar at={share * 100} near={share >= NEAR} />
            </>
          ) : (
            <>
              <span className="num">
                <span className="ink">{formatCount(use.day.calls)}</span> {S.body.todayWord}
              </span>
              <span className="sm">{S.body.noLimitWord}</span>
            </>
          )}
        </div>
      </td>
      <td>
        {out || (is.word && !stop) ? (
          <span className={is.trouble ? "bad" : undefined}>{is.word}</span>
        ) : stop ? (
          <>
            <span className={stop.now && is.trouble ? "bad" : undefined}>
              {is.until ? is.word : stop.why}
            </span>
            <span className="also">
              {is.until
                ? S.body.untilTime(is.until)
                : stop.now
                  ? null
                  : `${day ? shortDate(day) : S.body.roundLabel(stop.round ?? 0)}${!is.trouble && !stop.workedSince ? `, ${S.body.notTriedSince}` : ""}`}
            </span>
          </>
        ) : null}
      </td>
    </tr>
  );
}

/** The calls an address asks for: a person's or a judge's, a round's or an AI's, told apart by what the id names. */
function callsOf(state: WorldState, id: string): CallsOf {
  if (id === "") return {};
  if (state.rounds[id]) return { round: id };
  return state.towers[id] ? { tower: id } : { agent: id };
}

/**
 * Usage (decisions 569 and 579; the design of 2026-12-26): one AI is picked and stands at the top with what it used, answered
 * and did in all; under it all of them, a line each, whoever is in trouble first. Its requests are a page of their own.
 */
export function UsagePage({
  state,
  config,
  openId = null,
}: {
  state: WorldState;
  config: ConfigView | null;
  /** An AI to pick, "limit:" and one whose limit to change, "calls", or "calls:" and whose. */
  openId?: string | null;
}) {
  const [view, setView] = useState<UsageView | null>(() => lastAnswer("usage"));
  const now = useNow();
  const load = useCallback((): void => {
    void api.usage().then((result) => {
      if (failed(result)) return;
      setView(keepAnswer("usage", result));
    });
  }, []);
  // Re-read the windows whenever a call finishes or a limit changes, here or in another window.
  const calls = Object.values(state.towers).reduce((s, t) => s + t.totals.calls + t.totals.failedCalls, 0);
  const limitsKey = JSON.stringify(
    Object.entries(state.settings).filter(([key]) => /^tower\..+\.limits$/.test(key)),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `calls` and the limits are the triggers.
  useEffect(() => {
    load();
  }, [load, calls, limitsKey]);
  // AIs are connected in one place: an address of the page that did it here leads there.
  const adds = openId?.startsWith("add") === true;
  useEffect(() => {
    if (adds) replaceAddress("#/settings/ai");
  }, [adds]);
  const asked = openId?.startsWith("calls:") ? openId.slice("calls:".length) : null;
  const of = useMemo(() => callsOf(state, asked ?? ""), [state, asked]);
  const all = connectedAis(state, config);
  const writers = useWriters(state, all);
  // The practice AI is off until it is picked: that is no news.
  const outOf = (t: TowerState): boolean => t.policy !== "mock" && !writers.on.includes(t.id);
  const states = new Map(all.map((t) => [t.id, aiState(state, t, config, outOf(t), now)]));
  const is = (t: TowerState): AiState => states.get(t.id) as AiState;
  // Whoever has trouble first: that is why somebody comes.
  const towers = useHeldOrder(
    withoutPractice(all, writers.on).sort((a, b) => Number(is(b).trouble) - Number(is(a).trouble)),
    (t) => t.id,
  );
  if (asked !== null || openId === "calls") return <Calls state={state} of={of} />;
  if (adds) return null;
  const limitOf = openId?.startsWith("limit:") ? openId.slice("limit:".length) : null;
  const on = towers.find((t) => t.id === (limitOf ?? openId)) ?? towers[0];
  const practiceOnly = towers.every((t) => t.policy === "mock");
  const usedBy = (t: TowerState): TowerUse | undefined => view?.towers.find((u) => u.towerId === t.id);
  return (
    <Page>
      <Top
        title={S.headings.usage}
        next={
          practiceOnly ? (
            <a className="btn gold" href="#/settings/ai">
              {S.buttons.connectAnAi}
            </a>
          ) : null
        }
      />
      {on ? (
        <Picked
          key={`${on.id}${limitOf ?? ""}`}
          state={state}
          tower={on}
          config={config}
          now={now}
          use={usedBy(on)}
          is={is(on)}
          out={outOf(on)}
          alone={towers.length === 1}
          onPart={() => writers.toggle(on.id)}
          onSaved={load}
          limitOpen={limitOf === on.id}
        />
      ) : null}
      {towers.length > 1 ? (
        <table className="usage">
          <Cols of={[null, 176, 320, 290]} />
          <thead>
            <tr>
              <th scope="col">{S.labels.filterTower}</th>
              <th scope="col">
                {state.roundOrder.length === 1 ? S.labels.itsRound : S.body.lastRounds(roundsBack(state))}
              </th>
              <th scope="col">{S.labels.usedOfLimit}</th>
              <th scope="col">{S.labels.lastProblem}</th>
            </tr>
          </thead>
          <tbody>
            {towers.map((t) => (
              <AiRow
                key={t.id}
                state={state}
                tower={t}
                use={usedBy(t)}
                is={is(t)}
                out={outOf(t)}
                on={t.id === on?.id}
                onPick={() => replaceAddress(`#/usage/${encodeURIComponent(t.id)}`)}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      {!practiceOnly && aisToAdd(state, config).length > 0 ? (
        <div className="do addai">
          <a className="btn" href="#/settings/ai">
            <Ic of={Plus} />
            {S.buttons.connectAnother}
          </a>
        </div>
      ) : null}
    </Page>
  );
}
