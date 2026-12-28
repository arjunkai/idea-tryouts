import {
  type RoundState,
  type RoundStep,
  roundProgress,
  roundWaitsOn,
  secondsLeft,
  type WorldState,
} from "@agent-city/shared";
import { Building2, ChevronRight, Eye, type LucideIcon, Minus, Plus, Rotate3d } from "lucide-react";
import type { ReactNode } from "react";
import { api, failed } from "../api";
import { shortTower } from "../feedlines";
import { PHASES, phaseAt, phasesDone } from "../phases";
import { listOf, S } from "../strings";
import type { ZoomEnd } from "../town3d/rig";
import { townLine, townSize } from "../townwords";
import { Bar, Ic } from "./kit";
import { say } from "./said";
import { useNow } from "./ui";

/**
 * What stands over the town beside the menu (the owner's pick of 2026-12-27, one of three): at the top left the round that
 * runs, made as Rounds has it, or a line for whatever else goes on; at the bottom right one box with minus and plus, Turn
 * and View. Everything else is in the menu, the same as on every page.
 */

/** The round that runs, in its three parts; the whole box leads to it. While the app doesn't answer it says that it is old. */
function RoundSign({ state, round, old }: { state: WorldState; round: RoundState; old: boolean }) {
  const now = useNow();
  const at = phaseAt(round.step as RoundStep | null);
  const done = phasesDone(roundProgress(state, round, now).percent);
  const seconds = secondsLeft(state, round, now);
  const waits = roundWaitsOn(state);
  return (
    <a className="sign1" href="#/round" data-over-town>
      <span className="h">
        <b>{S.body.roundLabel(round.number)}</b>
        <span className="num">
          {old
            ? S.body.signOld
            : seconds !== null
              ? S.body.minLeft(Math.ceil(seconds / 60))
              : waits
                ? S.body.signWaits(listOf(waits.names.map(shortTower)))
                : null}
        </span>
      </span>
      <span className="phases">
        {PHASES.map((p, k) => (
          <span key={p.name}>
            <Bar gold={!old} at={(done[k] ?? 0) * 100} />
            <span className={k === at ? "sm on" : "sm"}>{p.name}</span>
          </span>
        ))}
      </span>
    </a>
  );
}

/** At the top left: a round, else a line while something goes on. What is wrong and goes on has its own place (`Warning`). */
export function TownSign({
  state,
  cutOff,
  slow,
}: {
  state: WorldState;
  /** The app has not answered for a while. */
  cutOff: boolean;
  /** The town takes long to open: what it is, and the way out of waiting. */
  slow: ReactNode;
}) {
  const now = useNow();
  const round = state.rounds[state.currentRoundId ?? ""];
  if (slow) return <div role="status">{slow}</div>;
  const opening =
    state.world === null ? (cutOff ? S.body.statusConnectingSlow : S.body.statusConnecting) : null;
  if (round?.status === "running") return <RoundSign state={state} round={round} old={cutOff} />;
  const line = opening ? null : townLine(state, now);
  const text = opening ?? line?.text ?? null;
  const stop = async (): Promise<void> => {
    const result = await api.stopEvidence();
    say(failed(result) ? result.reason : S.body.checksStopped);
  };
  return (
    <div role="status">
      {text ? (
        <div className="sign1 line1" data-over-town>
          <span>{text}</span>
          {line && "to" in line ? (
            <a className="link" href={line.to}>
              {S.buttons.openIt}
            </a>
          ) : line ? (
            <button type="button" className="link" onClick={() => void stop()}>
              {S.buttons.stopTest}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Tool({
  sign,
  name,
  bare = false,
  open,
  over = false,
  onPress,
}: {
  sign: LucideIcon;
  name: string;
  /** Its sign alone, which says it already: a minus, a plus. */
  bare?: boolean;
  /** Opens a panel: whether that is open. */
  open?: boolean;
  /** Nothing left for it to do. It keeps the keyboard's place, so it isn't switched off. */
  over?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className={bare ? "tool bare" : "tool"}
      aria-label={bare ? name : undefined}
      title={bare ? name : undefined}
      aria-expanded={open}
      aria-disabled={over || undefined}
      onClick={over ? undefined : onPress}
    >
      <Ic of={sign} />
      {bare ? null : <span>{name}</span>}
    </button>
  );
}

/** At the bottom right. The 2D map is moved by hand alone: it has View. */
export function TownTools({
  flat,
  view,
  end,
  onZoom,
  onTurn,
  onView,
}: {
  flat: boolean;
  /** View is open. */
  view: boolean;
  /** The camera is as far out or as close as it goes: the minus or the plus is quiet then. */
  end: ZoomEnd;
  onZoom: (by: 1 | -1) => void;
  onTurn: () => void;
  onView: () => void;
}) {
  return (
    <div className="tools1" data-over-town>
      {flat ? null : (
        <>
          <Tool sign={Minus} name={S.buttons.zoomOut} bare over={end === "far"} onPress={() => onZoom(-1)} />
          <Tool sign={Plus} name={S.buttons.zoomIn} bare over={end === "near"} onPress={() => onZoom(1)} />
          <Tool sign={Rotate3d} name={S.buttons.turnTown} onPress={onTurn} />
        </>
      )}
      <Tool sign={Eye} name={S.labels.view} open={view} onPress={onView} />
    </div>
  );
}

/** At the foot of the menu, where the other pages have the town's picture: how large the town is, which opens its card. */
export function TownSize({
  state,
  open,
  onPress,
}: {
  state: WorldState;
  open: boolean;
  onPress: () => void;
}) {
  if (state.world === null || state.settings["town.noScore"] === true) return null;
  const size = townSize(state);
  return (
    <button type="button" className="size1" title={size.name} aria-expanded={open} onClick={onPress}>
      <span className="h">
        <Ic of={Building2} />
        <b>{size.name}</b>
        <Ic of={ChevronRight} />
      </span>
      <Bar gold at={size.share * 100} />
      <span className="sm num">
        {size.of !== null && size.points < size.of
          ? S.body.pointsToward(size.points, size.of)
          : S.body.pointsOf(size.points)}
      </span>
    </button>
  );
}
