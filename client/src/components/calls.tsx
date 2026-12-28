import { ACTIVITY_FOR_PURPOSE, type CallPurpose, type WorldState } from "@agent-city/shared";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { keepAnswer, lastAnswer } from "../answers";
import { api, type CallListItem, type CallListView, type CallTranscriptView, failed } from "../api";
import { shortTower } from "../feedlines";
import { formatCount, formatWhen } from "../format";
import { plainStop } from "../plainstop";
import { S } from "../strings";
import { Cols, Ic, Page, Top } from "./kit";
import { Pick } from "./popover";
import { ON_A_PAGE, Pager } from "./turns";
import { nameOf, rowOpens } from "./ui";

/**
 * Requests, from Usage (decision 569): every recent one, newest first, and what one was asked and answered when it is opened
 * (decision 280). Rows come from the world's own call
 * events over the socket; the text is fetched only when a row opens. What must stay hidden is held back by the server.
 */

/** A validation retry's finished event carries `<callId>#<attempt>`; its transcript is under the call id. */
const baseId = (callId: string): string => callId.split("#")[0] as string;

/** What a request was for, as somebody would say it. */
const DID: Partial<Record<CallPurpose, string>> = {
  draft: S.labels.didDraft,
  critique: S.labels.didCritique,
  revise: S.labels.didRevise,
  grade: S.labels.didGrade,
};
const didWhat = (purpose: string): string =>
  DID[purpose as CallPurpose] ?? ACTIVITY_FOR_PURPOSE[purpose as CallPurpose]?.label ?? purpose;

/** How much of a long text shows at first. */
const LINES_SHOWN = 14;

/** What was asked or answered, under its name; a long one ends on a whole line with the way to the rest under it. */
function Text({ name, text }: { name: string; text: string }) {
  const [all, setAll] = useState(false);
  const long = text.split("\n").length > LINES_SHOWN || text.length > LINES_SHOWN * 95;
  return (
    <div className="told">
      <span className="sm">{name}</span>
      <p className={long && !all ? "cut" : undefined}>{text}</p>
      {long ? (
        <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? S.buttons.showLess : S.buttons.showAllText}
        </button>
      ) : null}
    </div>
  );
}

function Transcript({ callId }: { callId: string }) {
  const [view, setView] = useState<CallTranscriptView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api.callTranscript(baseId(callId)).then((result) => {
      if (!live) return;
      if (failed(result)) setError(S.errors.callTranscript);
      else setView(result);
    });
    return () => {
      live = false;
    };
  }, [callId]);
  if (error)
    return (
      <p className="bad" role="alert">
        {error}
      </p>
    );
  if (!view) return <p>{S.body.callLoading}</p>;
  if (!view.kept) return <p>{S.body.callNotKept}</p>;
  return view.attempts.map((a) => (
    <Fragment key={a.attempt}>
      {view.attempts.length > 1 ? <h2>{S.body.callTry(a.attempt)}</h2> : null}
      {a.withheld === "heldout" ? (
        <p>{S.body.callHeldout}</p>
      ) : (
        <>
          <Text
            name={S.headings.callAsked}
            text={[a.system, a.prompt].filter((t): t is string => Boolean(t)).join("\n\n")}
          />
          <Text
            name={S.headings.callAnswer}
            text={a.withheld === "grades_hidden" ? S.body.gradesKept : (a.answer ?? S.body.callNoAnswer)}
          />
        </>
      )}
      {a.error ? <p className="bad">{plainStop(a.error)}.</p> : null}
    </Fragment>
  ));
}

/** Somebody by name, a judge as one; a back-room judge, which has no name in the world, by the AI it is from. */
function callerName(state: WorldState, id: string): string {
  if (state.agents[id]) return nameOf(state, id);
  if (state.judges[id]) return S.body.aJudge(nameOf(state, id).replace(/ judge$/, ""));
  if (!id.startsWith("held-")) return id;
  const tower = id.slice("held-".length);
  return S.labels.callBackRoom(
    shortTower(state.towers[tower]?.name ?? tower.replace(/^mock-(.)$/, (_, l: string) => l.toUpperCase())),
  );
}

/** Who made a request: somebody, else their AI, else the town. An outside judge's AI stands in the column beside it. */
const whoOf = (call: CallListItem, state: WorldState): string =>
  call.agentId
    ? call.agentId.startsWith("held-")
      ? S.labels.callOutside
      : callerName(state, call.agentId)
    : shortTower(state.towers[call.towerId ?? ""]?.name ?? S.labels.callTown);

/** How many the list reads (the server's own limit); a page shows fifty of them. */
const MOST = 500;

/** Whose requests to begin with: a person's or a judge's, a round's, an AI's. */
export interface CallsOf {
  agent?: string;
  round?: string;
  tower?: string;
}

export function Calls({ state, of }: { state: WorldState; of: CallsOf }) {
  const [open, setOpen] = useState<string | null>(null);
  const [who, setWho] = useState(of.agent ?? "");
  const [doing, setDoing] = useState("");
  const [tower, setTower] = useState(of.tower ?? "");
  const [round, setRound] = useState(of.round ?? "");
  const [failedOnly, setFailedOnly] = useState(false);
  // Everybody's newest requests are kept for the next visit; a list of somebody's is asked for.
  const [list, setList] = useState<CallListView | null>(() =>
    of.agent || of.round || of.tower ? null : lastAnswer("calls"),
  );
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other requests begin at their first page.
  useEffect(() => setPage(1), [who, doing, tower, round, failedOnly]);
  useEffect(() => {
    setWho(of.agent ?? "");
    setTower(of.tower ?? "");
    setRound(of.round ?? "");
  }, [of.agent, of.tower, of.round]);
  // New requests arrive as events; the list is read again when the newest one changes, at most every two seconds.
  const newest = state.recentCalls.at(-1)?.callId ?? "";
  const [tick, setTick] = useState(newest);
  useEffect(() => {
    const timer = setTimeout(() => setTick(newest), 2000);
    return () => clearTimeout(timer);
  }, [newest]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when a new call has landed (tick)
  useEffect(() => {
    let live = true;
    void api
      .calls({
        purpose: doing || undefined,
        agent: who || undefined,
        round: round || undefined,
        tower: tower || undefined,
        failed: failedOnly,
        limit: MOST,
      })
      .then((result) => {
        if (!live) return;
        if (failed(result)) setError(S.errors.callList);
        else {
          setList(result);
          if (!doing && !who && !round && !tower && !failedOnly) keepAnswer("calls", result);
          setError(null);
        }
      });
    return () => {
      live = false;
    };
  }, [who, doing, tower, round, failedOnly, tick]);
  const read = list?.calls ?? [];
  const pages = Math.max(1, Math.ceil(read.length / ON_A_PAGE));
  const at = Math.min(page, pages);
  const calls = read.slice((at - 1) * ON_A_PAGE, at * ON_A_PAGE);
  const now = Date.now();
  const filtered = doing !== "" || who !== "" || tower !== "" || round !== "" || failedOnly;
  const none = list !== null && calls.length === 0;
  const clear = (): void => {
    setDoing("");
    setWho("");
    setTower("");
    setRound("");
    setFailedOnly(false);
  };
  // People first, then judges, each by name, so a name is found where it is expected.
  const byName = [...(list?.agents ?? [])].sort(
    (a, b) =>
      Number(!state.agents[a]) - Number(!state.agents[b]) ||
      callerName(state, a).localeCompare(callerName(state, b)),
  );
  const pick = (
    label: string,
    value: string,
    all: string,
    options: Array<{ value: string; label: string }>,
    set: (to: string) => void,
  ): ReactNode => (
    <Pick
      label={label}
      value={value}
      options={[{ value: "", label: all }, ...options]}
      onPick={(to) => {
        setOpen(null);
        set(to);
      }}
      slim
    />
  );
  return (
    <Page>
      <Top title={S.headings.calls} back={{ text: S.headings.usage, href: "#/usage" }} />
      {error ? (
        <p className="bad" role="alert">
          {error}
        </p>
      ) : null}
      {none && !filtered ? (
        <p className="st">{S.body.noCallsYet}</p>
      ) : list === null ? null : (
        <div className="do filters">
          {pick(
            S.labels.callDoing,
            doing,
            S.labels.callAnything,
            list.purposes.map((p) => ({ value: p, label: didWhat(p) })),
            setDoing,
          )}
          {pick(
            S.labels.callWho,
            who,
            S.labels.callEveryone,
            byName.map((id) => ({ value: id, label: callerName(state, id) })),
            setWho,
          )}
          {pick(
            S.labels.filterTower,
            tower,
            S.labels.allAis,
            state.towerOrder.map((id) => ({ value: id, label: shortTower(state.towers[id]?.name ?? id) })),
            setTower,
          )}
          {pick(
            S.labels.filterRound,
            round,
            S.labels.anyRound,
            [...state.roundOrder]
              .reverse()
              .map((id) => ({ value: id, label: S.body.roundLabel(state.rounds[id]?.number ?? 0) })),
            setRound,
          )}
          <button
            type="button"
            className="tok"
            aria-pressed={failedOnly}
            onClick={() => setFailedOnly(!failedOnly)}
          >
            {S.labels.failedOnly}
          </button>
        </div>
      )}
      {none && filtered ? (
        <>
          <p className="st" role="status">
            {S.body.callsFiltered}
          </p>
          <div className="do un1">
            <button type="button" className="btn" onClick={clear}>
              {S.buttons.showAllCalls}
            </button>
          </div>
        </>
      ) : calls.length > 0 ? (
        <table className="lines req">
          <Cols of={[122, 190, null, 180, 84, 84, 84, 28]} />
          <thead>
            <tr>
              <th scope="col">{S.labels.callWhen}</th>
              <th scope="col">{S.labels.callWho}</th>
              <th scope="col">{S.labels.callDoing}</th>
              <th scope="col">{S.labels.filterTower}</th>
              <th scope="col" className="r">
                {S.labels.callIn}
              </th>
              <th scope="col" className="r">
                {S.labels.callOut}
              </th>
              <th scope="col" className="r">
                {S.labels.callTime}
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => {
              const on = open === c.callId;
              const flip = (): void => setOpen(on ? null : c.callId);
              const fresh = c.ok && !c.cached;
              return (
                <Fragment key={c.callId}>
                  <tr className={on ? "go opened" : "go"} {...rowOpens(flip)}>
                    <td className="num sm">{formatWhen(c.at, now)}</td>
                    <td className="one ink">{whoOf(c, state)}</td>
                    <td className={c.ok ? "pad" : "pad bad"}>
                      {didWhat(c.purpose)}
                      {c.ok ? null : `, ${S.body.noAnswerLow}`}
                    </td>
                    <td className="one pad" title={c.model}>
                      {shortTower(state.towers[c.towerId ?? ""]?.name ?? "") || c.model}
                    </td>
                    <td className="r num">{fresh ? formatCount(c.tokensIn) : null}</td>
                    <td className="r num">{fresh ? formatCount(c.tokensOut) : null}</td>
                    <td className="r num">
                      {fresh ? S.body.seconds((c.durationMs / 1000).toFixed(1)) : null}
                    </td>
                    <td className="go1">
                      <button
                        type="button"
                        className="bare1"
                        aria-expanded={on}
                        aria-label={on ? S.body.closeRequest : S.body.openRequest}
                        onClick={flip}
                      >
                        <Ic of={on ? ChevronUp : ChevronDown} />
                      </button>
                    </td>
                  </tr>
                  {on ? (
                    <tr className="inside">
                      <td colSpan={8}>
                        <Transcript callId={c.callId} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      ) : null}
      <Pager
        at={at}
        of={pages}
        label={S.labels.pagesOfRequests}
        onTurn={(to) => {
          setPage(to);
          window.scrollTo(0, 0);
        }}
      />
    </Page>
  );
}
