import {
  gradesHidden,
  type IdeaState,
  pickFor,
  testOpen,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { Columns3 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Compare } from "../components/compare";
import { Crew } from "../components/face";
import { IdeaCell, IdeaTr } from "../components/idearow";
import { Cols, Facts, Ic, Page, Top } from "../components/kit";
import { Grade } from "../components/letters";
import { isSaved, SaveMark } from "../components/saving";
import { Count, TryRows } from "../components/tryout";
import { replaceAddress } from "../routes";
import { S } from "../strings";
import { shortName } from "../words";

/** One saved idea: its line, and under it how it is tried out and what came of it. */
function Saved({ state, idea }: { state: WorldState; idea: IdeaState }) {
  return (
    <tbody>
      <IdeaTr state={state} idea={idea} opened>
        <td className="pad">
          <IdeaCell state={state} idea={idea} />
        </td>
        <td>
          <Grade line="originality" letter={idea.score?.dimLetters.originality ?? null} />
        </td>
        <td>
          <Grade line="usefulness" letter={idea.score?.dimLetters.usefulness ?? null} />
        </td>
        <td className="r">
          <SaveMark idea={idea} />
        </td>
      </IdeaTr>
      <tr className="trial">
        <td colSpan={4}>
          <div className="try">
            <Facts>
              <TryRows state={state} idea={idea} />
            </Facts>
            <div>
              <Count state={state} idea={idea} />
            </div>
          </div>
        </td>
      </tr>
    </tbody>
  );
}

/**
 * Saved (decisions 567 and 577): what the owner would really build, what is being tried out first and what is finished last, in
 * the order it had when the page was opened, so that nothing moves while they work. Comparing them is a page of its own.
 */
export function MyIdeasPage({ state, openId }: { state: WorldState; openId: string | null }) {
  const saved = state.ideaOrder
    .map((id) => state.ideas[id])
    .filter((i): i is IdeaState => i !== undefined && i.mergedInto === null && isSaved(i))
    .sort((a, b) => (b.statusAt ?? 0) - (a.statusAt ?? 0));
  // The one they would try first, said where the ideas stand side by side: it is the first here too, and named.
  const firstId =
    saved.length > 1
      ? pickFor(
          state,
          saved.map((i) => i.id),
        )?.pickedId
      : null;
  const first = firstId ? saved.find((i) => i.id === firstId) : undefined;
  const order = useRef<string[]>([]);
  if (order.current.length === 0) {
    const rank = (i: IdeaState): number => {
      const t = tryoutOf(state, i);
      return testOpen(t.log ?? undefined) ? 0 : t.ended ? 3 : i === first ? 1 : 2;
    };
    order.current = [...saved].sort((a, b) => rank(a) - rank(b)).map((i) => i.id);
  }
  for (const i of saved) if (!order.current.includes(i.id)) order.current.push(i.id);
  const list = [...saved].sort((a, b) => order.current.indexOf(a.id) - order.current.indexOf(b.id));

  // An idea has one page, with everything of it: an old address of a saved one leads there.
  const one = openId !== null && openId !== "compare" && !openId.startsWith("round:") ? openId : null;
  const there = one !== null && state.ideas[one] !== undefined;
  useEffect(() => {
    if (one !== null && there) replaceAddress(`#/board/${encodeURIComponent(one)}`);
  }, [one, there]);
  if (one !== null && there) return null;
  if (openId !== null && list.length > 1 && one === null) return <Compare state={state} ideas={list} />;

  // Only what is saved stands here: the five most useful ideas filled the empty page, and looked saved (the owner, 2026-12-27).
  if (list.length === 0) {
    const rated = Object.values(state.ideas).some((i) => i.score && !gradesHidden(state, i.roundId));
    return (
      <Page>
        <Top
          title={S.headings.saved}
          line={S.body.savedNone}
          next={
            <a
              className="btn gold"
              href={rated ? "#/board" : state.roundOrder.length > 0 ? "#/round" : "#/briefs"}
            >
              {rated
                ? S.buttons.seeIdeas
                : state.roundOrder.length > 0
                  ? S.buttons.rateIdeas
                  : S.buttons.startARound}
            </a>
          }
        />
        <Crew state={state} />
      </Page>
    );
  }
  return (
    <Page>
      <Top
        title={S.headings.saved}
        line={first ? S.body.wouldTry(shortName(first.current.title)) : null}
        right={
          list.length > 1 ? (
            <a className="btn beside1" href="#/myideas/compare">
              <Ic of={Columns3} />
              {S.buttons.compareThem}
            </a>
          ) : null
        }
      />
      <table>
        <Cols of={[null, 120, 120, 52]} />
        <thead>
          <tr>
            <th scope="col">
              <span className="sr">{S.labels.idea}</span>
            </th>
            <th scope="col">{S.labels.originality}</th>
            <th scope="col">{S.labels.usefulness}</th>
            <th scope="col" className="r">
              {S.headings.saved}
            </th>
          </tr>
        </thead>
        {list.map((idea) => (
          <Saved key={idea.id} state={state} idea={idea} />
        ))}
      </table>
    </Page>
  );
}
