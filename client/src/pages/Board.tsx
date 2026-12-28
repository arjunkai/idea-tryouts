import { gradesHidden, type IdeaState, ideasToMark, type WorldState } from "@agent-city/shared";
import { ArrowDown } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Crew, FaceOf } from "../components/face";
import { shortDate } from "../components/game";
import { IdeaPage } from "../components/ideapage";
import { GradeCells, IdeaCell, IdeaTr, tagOf } from "../components/idearow";
import { Cols, Find, Page, Top, Who } from "../components/kit";
import type { Near } from "../components/onepage";
import { OwnIdeaPage } from "../components/ownidea";
import { isSaved } from "../components/saving";
import { ON_A_PAGE, Pager } from "../components/turns";
import { nameOf, navigate } from "../components/ui";
import { useKeptText } from "../components/unsaved";
import { shortTower } from "../feedlines";
import { byGrade, byRound, type Order, type Stretch } from "../ideaorder";
import { placeOfIdea } from "../ideaplace";
import { findIdeas, foundWords } from "../ideasearch";
import { ownIdeaAt, ownIdeaOf } from "../ownidea";
import { byAge } from "../roundwords";
import { RATE } from "../routes";
import { landOnIdea } from "../scrollplace";
import { S } from "../strings";
import { shortName, wholeLine } from "../words";

/** Whether the window has room for the round and the writer in columns of their own. */
const ROOMY = "(min-width: 1260px)";
const subscribe = (tell: () => void): (() => void) => {
  const query = window.matchMedia(ROOMY);
  query.addEventListener("change", tell);
  return () => query.removeEventListener("change", tell);
};
const useRoomy = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(ROOMY).matches,
    () => true,
  );

const ORDERS: ReadonlyArray<{ order: Order; name: string; tip?: string }> = [
  { order: "new", name: S.labels.newest },
  { order: "originality", name: S.labels.originality },
  { order: "usefulness", name: S.labels.usefulness },
];

/** The head of a column the list can go by: the one that is on has full ink and its arrow. */
function SortHead({ by, order, onOrder }: { by: Order; order: Order; onOrder: (to: Order) => void }) {
  const it = ORDERS.find((o) => o.order === by);
  return (
    <th scope="col" aria-sort={order === by ? "descending" : undefined}>
      <button type="button" aria-pressed={order === by} onClick={() => onOrder(by)}>
        {it?.name}
        {order === by ? <ArrowDown className="ic" aria-hidden="true" /> : null}
      </button>
    </th>
  );
}

/** What stands under a round's name in the list: that its ideas have no grades, and why. */
function noteOf(state: WorldState, roundId: string): string | null {
  const round = state.rounds[roundId];
  if (!round || gradesHidden(state, roundId)) return null;
  if (round.status === "aborted") return S.labels.stoppedShort;
  return round.ideaIds.some((i) => state.ideas[i]?.score) ? null : S.labels.notGraded;
}

/** The round of an idea, in the list's first column. */
function RoundMark({ state, id, plain = false }: { state: WorldState; id: string; plain?: boolean }) {
  const round = state.rounds[id];
  if (!round) return null;
  const note = plain ? null : noteOf(state, id);
  return (
    <div className="rnd">
      <b>{S.body.roundLabel(round.number)}</b>
      <span className="sm">{shortDate(round.startedAt)}</span>
      {note ? <span className="sm">{note}</span> : null}
    </div>
  );
}

/** Who wrote it, in a column of their own. */
function WriterCell({ state, idea }: { state: WorldState; idea: IdeaState }) {
  return (
    <Who
      plain
      face={<FaceOf state={state} id={idea.agentId} />}
      name={nameOf(state, idea.agentId)}
      line={shortTower(state.towers[idea.towerId]?.name ?? "")}
    />
  );
}

/** The idea in a list that has its writer in a column of their own. */
function NameCell({ state, idea, mixed }: { state: WorldState; idea: IdeaState; mixed: boolean }) {
  const tag = tagOf(state, idea, mixed);
  return (
    <>
      <a className="t" href={`#/board/${encodeURIComponent(idea.id)}`}>
        {shortName(idea.current.title)}
        {tag ? <i>{tag}</i> : null}
      </a>
      <span className="l">{wholeLine(idea.current.oneLiner)}</span>
    </>
  );
}

/**
 * Ideas (decisions 561 and 576; the list as the owner picked it, 2026-12-26): every rated idea with its round once at the
 * left, its writer and its two grades, by round or by one of the grades, and one search that finds an idea, a person, an AI
 * or a round. Ideas not rated yet are a number in the page's line; they come up only when they are searched for, and never
 * with a grade.
 */
export function BoardPage({ state, openId }: { state: WorldState; openId: string | null }) {
  const [text, setText] = useKeptText("board.text");
  const [kept, setOrder] = useKeptText("board.order");
  const order: Order = kept === "originality" || kept === "usefulness" ? kept : "new";
  // Another order begins at its top: pressed part-way down, it left the reader in the middle of a list they hadn't seen.
  const sortBy = (to: Order): void => {
    setOrder(to === "new" ? "" : to);
    window.scrollTo(0, 0);
  };
  const [page, setPage] = useState(1);
  const roomy = useRoomy();
  const open = openId ? state.ideas[openId] : undefined;
  const mine = ownIdeaAt(state, openId);
  const searching = text.trim() !== "";
  // Found and sorted once per event or change, not on every render (the audit's P2-8). The world is one object changed
  // in place, so the key carries its sequence.
  const view = useMemo(() => {
    const all = state.ideaOrder
      .map((id) => state.ideas[id])
      .filter((i): i is IdeaState => i !== undefined && i.mergedInto === null);
    const shows = (i: IdeaState): boolean =>
      !gradesHidden(state, i.roundId) && state.rounds[i.roundId]?.status !== "running";
    const found = findIdeas(state, all, text);
    const shown = found.filter(shows);
    // A round the owner ranked keeps the order they gave it.
    const stretches = byRound(state, shown).map((s): Stretch => {
      const ranking = s.rounds[0]?.ranking;
      if (!ranking || ranking.skipped) return s;
      const at = (i: IdeaState): number =>
        ranking.order.indexOf(i.id) + (ranking.order.includes(i.id) ? 0 : 99);
      return { ...s, ideas: [...s.ideas].sort((a, b) => at(a) - at(b)) };
    });
    return {
      many: all.length,
      rated: all.filter(shows).length,
      toRate: all.filter((i) => gradesHidden(state, i.roundId)).length,
      waiting: found.filter((i) => !shows(i)),
      stretches,
      // In the order the page has them: what Up and Down go through.
      listed: order === "new" ? stretches.flatMap((s) => s.ideas) : byGrade(shown, order),
      mixed: all.some((i) => i.mock) && all.some((i) => !i.mock),
    };
  }, [state, state.seq, text, order]);
  // What was typed or picked starts the list at its top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of what is asked for is the trigger.
  useEffect(() => setPage(1), [text, order]);
  const near = (i: IdeaState | undefined): Near | null =>
    i ? { id: i.id, name: shortName(i.current.title) } : null;
  const go = (id: string): void => navigate("board", encodeURIComponent(id));
  // The owner's own idea stands with its round's, whichever page led here.
  const itsRound = mine ? state.rounds[mine.roundId] : undefined;
  if (mine && itsRound) {
    const its = byAge(ideasToMark(state, itsRound));
    const last = its.at(-1);
    const back = {
      text: S.body.roundLabel(itsRound.number),
      href: `#/round/${encodeURIComponent(itsRound.id)}`,
    };
    return (
      <OwnIdeaPage
        own={mine}
        state={state}
        back={back}
        before={near(last)}
        onOpen={go}
        onClose={() => {
          window.location.hash = back.href;
        }}
      />
    );
  }
  if (open) {
    const place = placeOfIdea(state, open);
    const round = state.rounds[open.roundId];
    const waits = gradesHidden(state, open.roundId) || round?.status === "running";
    const its = round ? byAge(ideasToMark(state, round)) : [open];
    const saved =
      place.page === "myideas" && !waits ? view.listed.filter((i) => isSaved(i) || i.id === open.id) : null;
    const theirs =
      place.page === "agents" && !waits ? view.listed.filter((i) => i.agentId === open.agentId) : null;
    // From a round: its ideas. An idea the search or the list doesn't hold is its first line.
    const all = waits || place.page === "round" ? its : (saved ?? theirs ?? view.listed);
    const list = all.includes(open) ? all : [open, ...all];
    const at = list.indexOf(open);
    // Closed, an idea leaves its list where its row stands.
    const back = { text: place.label, href: place.href, row: open.id };
    const own = all === its && round ? ownIdeaOf(state, round.id) : null;
    return (
      <IdeaPage
        key={open.id}
        idea={open}
        state={state}
        before={near(list[at - 1])}
        after={near(list[at + 1]) ?? own}
        back={back}
        onOpen={go}
        onClose={() => {
          landOnIdea(open.id);
          window.location.hash = back.href;
        }}
      />
    );
  }

  const lost = openId !== null && !mine;
  const running = state.rounds[state.currentRoundId ?? ""];
  if (view.rated === 0) {
    const waits = state.roundOrder
      .map((id) => state.rounds[id])
      .find((r) => r && r.status !== "running" && gradesHidden(state, r.id) && r.ideaIds.length > 0);
    return (
      <Page>
        <Top
          title={S.headings.ideas}
          line={
            waits ? (
              S.body.ideasWait(view.toRate)
            ) : running?.status === "running" ? (
              <>
                <a className="link" href="#/round">
                  {S.body.roundLabel(running.number)}
                </a>{" "}
                {S.body.runsFirst}
              </>
            ) : (
              S.body.noIdeasLine
            )
          }
          next={
            waits ? (
              <a className="btn gold" href={`#/round/${RATE}`}>
                {S.body.rateRound(waits.number)}
              </a>
            ) : running?.status === "running" ? null : (
              <a className="btn gold" href="#/briefs">
                {S.buttons.startARound}
              </a>
            )
          }
        />
        <Crew state={state} />
      </Page>
    );
  }

  const found = view.listed.length + view.waiting.length;
  const line: ReactNode = lost ? (
    S.body.ideaNotHere
  ) : searching ? (
    <span role="status">
      {found === 0
        ? S.body.noIdeaHas(text.trim())
        : [
            view.listed.length > 0 ? foundWords(state, view.listed, text) : "",
            view.waiting.length > 0 ? S.body.foundWaiting(view.waiting.length, view.listed.length === 0) : "",
          ]
            .filter((w) => w !== "")
            .join(`, ${S.body.andWord} `)}
    </span>
  ) : view.toRate > 0 ? (
    <>
      {S.body.moreOnceRated(view.toRate)}{" "}
      <a className="link" href={`#/round/${RATE}`}>
        {S.labels.rateThem}
      </a>
    </>
  ) : null;
  const pages = Math.max(1, Math.ceil(view.listed.length / ON_A_PAGE));
  const at = Math.min(page, pages);
  const shown = view.listed.slice((at - 1) * ON_A_PAGE, at * ON_A_PAGE);
  const stretches =
    order === "new"
      ? view.stretches
          .map((s) => ({ id: s.rounds[0]?.id ?? "", ideas: s.ideas.filter((i) => shown.includes(i)) }))
          .filter((s) => s.ideas.length > 0)
      : [{ id: "", ideas: shown }];
  const waiting = searching ? view.waiting.slice(0, ON_A_PAGE) : [];
  const heads = (
    <thead className="stay">
      <tr>
        <SortHead by="new" order={order} onOrder={sortBy} />
        {roomy ? (
          <>
            <th scope="col">{S.labels.idea}</th>
            <th scope="col">{S.labels.writer}</th>
          </>
        ) : null}
        <SortHead by="originality" order={order} onOrder={sortBy} />
        <SortHead by="usefulness" order={order} onOrder={sortBy} />
        <th scope="col" className="r">
          {S.labels.saveHead}
        </th>
      </tr>
    </thead>
  );
  const roundOf = (i: IdeaState): string => S.body.roundLabel(state.rounds[i.roundId]?.number ?? 0);
  const table = roomy ? (
    <table className={order === "new" ? "roll" : "roll one1"}>
      <Cols of={[96, null, 220, 116, 108, 44]} />
      {heads}
      {stretches.map((s) => (
        <tbody key={s.id}>
          {s.ideas.map((i, k) => (
            <IdeaTr key={i.id} state={state} idea={i}>
              {order !== "new" ? (
                <td>
                  <RoundMark state={state} id={i.roundId} plain />
                </td>
              ) : k === 0 ? (
                <td rowSpan={s.ideas.length}>
                  <RoundMark state={state} id={s.id} />
                </td>
              ) : null}
              <td className="pad">
                <NameCell state={state} idea={i} mixed={view.mixed} />
              </td>
              <td>
                <WriterCell state={state} idea={i} />
              </td>
              <GradeCells idea={i} />
            </IdeaTr>
          ))}
        </tbody>
      ))}
      {waiting.length > 0 ? (
        <tbody>
          {waiting.map((i, k) => (
            <IdeaTr key={i.id} state={state} idea={i}>
              {k === 0 ? (
                <td rowSpan={waiting.length}>
                  <div className="rnd">
                    <b>{S.labels.notRated}</b>
                    <span className="sm">{S.body.rateToSee}</span>
                  </div>
                </td>
              ) : null}
              <td className="pad">
                <NameCell state={state} idea={i} mixed={view.mixed} />
              </td>
              <td>
                <WriterCell state={state} idea={i} />
              </td>
              <td colSpan={3} className="r sm mid">
                {roundOf(i)}
              </td>
            </IdeaTr>
          ))}
        </tbody>
      ) : null}
    </table>
  ) : (
    <table>
      <Cols of={[null, 120, 120, 52]} />
      {heads}
      {stretches.map((s) => {
        const round = state.rounds[s.id];
        return (
          <tbody key={s.id}>
            {round ? (
              <tr className="grp">
                <td colSpan={4}>
                  <b>{S.body.roundLabel(round.number)}</b>
                  {[shortDate(round.startedAt), noteOf(state, round.id)].filter(Boolean).join(". ")}
                </td>
              </tr>
            ) : null}
            {s.ideas.map((i) => (
              <IdeaTr key={i.id} state={state} idea={i}>
                <td className="pad">
                  <IdeaCell state={state} idea={i} mixed={view.mixed} />
                </td>
                <GradeCells idea={i} />
              </IdeaTr>
            ))}
          </tbody>
        );
      })}
      {waiting.length > 0 ? (
        <tbody>
          <tr className="grp">
            <td colSpan={4}>
              <b>{S.headings.notRatedYet}</b>
              {S.body.gradesShowThen}
            </td>
          </tr>
          {waiting.map((i) => (
            <IdeaTr key={i.id} state={state} idea={i}>
              <td className="pad">
                <IdeaCell state={state} idea={i} mixed={view.mixed} />
              </td>
              <td colSpan={3} className="r sm mid">
                {roundOf(i)}
              </td>
            </IdeaTr>
          ))}
        </tbody>
      ) : null}
    </table>
  );
  return (
    <Page>
      <Top
        title={S.headings.ideas}
        hold
        line={line}
        right={
          <Find value={text} hint={S.labels.findIdea} onChange={setText} clear={S.buttons.clearSearch} />
        }
      />
      {table}
      <Pager
        at={at}
        of={pages}
        label={S.labels.pagesOfIdeas}
        onTurn={(to) => {
          setPage(to);
          window.scrollTo(0, 0);
        }}
      />
    </Page>
  );
}
