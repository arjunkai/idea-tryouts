import type { WorldState } from "@agent-city/shared";
import { ImageDown, type LucideIcon, Play, Undo2 } from "lucide-react";
import { api } from "../api";
import { SEASON_SETTINGS, type SeasonSetting } from "../season";
import { S } from "../strings";
import { Ic } from "./kit";
import { Pick } from "./popover";

/** Why the 2D map shows in place of the 3D town, when nobody chose it. */
export type NoScene = "unsupported" | "stopped" | "slow" | "software" | null;
const WHY: Record<NonNullable<NoScene>, string> = {
  unsupported: S.body.no3dHere,
  stopped: S.body.stopped3d,
  slow: S.body.slow3dHere,
  software: S.body.software3d,
};

const SEASON_LABEL: Record<SeasonSetting, string> = {
  date: S.labels.seasonDate,
  spring: S.labels.seasonSpring,
  summer: S.labels.seasonSummer,
  autumn: S.labels.seasonAutumn,
  winter: S.labels.seasonWinter,
};
const LIGHT_LABEL = {
  clock: S.labels.lightNow,
  day: S.labels.lightDay,
  dusk: S.labels.lightDusk,
  night: S.labels.lightNight,
} as const;
type Light = keyof typeof LIGHT_LABEL;
const LIGHTS = Object.keys(LIGHT_LABEL) as Light[];

/** View (decision 171, and the design of 2026-12-26): 3D or 2D, the light and the season, and three things to do. What the 2D map can't do is grey. */
export function TownView({
  state,
  flat,
  why,
  away,
  onDraw,
  onReset,
  onPicture,
  onWatch,
}: {
  state: WorldState;
  /** The 2D map is chosen, or is all there is. */
  flat: boolean;
  why: NoScene;
  /** The camera isn't where it opens. */
  away: boolean;
  onDraw: (flat: boolean) => void;
  onReset: () => void;
  onPicture: () => void;
  onWatch: () => void;
}) {
  const light = LIGHTS.find((l) => l === state.settings["town.dayNight"]) ?? "clock";
  const season = SEASON_SETTINGS.find((s) => s === state.settings["town.season"]) ?? "date";
  const does: ReadonlyArray<readonly [LucideIcon, string, boolean, () => void]> = [
    [Undo2, S.buttons.resetView, flat || !away, onReset],
    [ImageDown, S.buttons.savePicture, flat, onPicture],
    [Play, S.buttons.watchMode, flat, onWatch],
  ];
  return (
    <>
      <fieldset className="seg" aria-label={S.labels.townDrawn}>
        <button
          type="button"
          aria-pressed={!flat}
          disabled={why === "unsupported"}
          onClick={() => {
            if (flat) onDraw(false);
          }}
        >
          {S.labels.town3d}
        </button>
        <button
          type="button"
          aria-pressed={flat}
          onClick={() => {
            if (!flat) onDraw(true);
          }}
        >
          {S.labels.flatMap}
        </button>
      </fieldset>
      {why && flat ? <p className="sm why3d">{WHY[why]}</p> : null}
      <div className="opt">
        <span>{S.labels.light}</span>
        <Pick
          value={light}
          options={LIGHTS.map((value) => ({ value, label: LIGHT_LABEL[value] }))}
          onPick={(to) => void api.setSetting("town.dayNight", to)}
          label={S.labels.light}
          width={150}
        />
      </div>
      <div className={flat ? "opt dim" : "opt"}>
        <span>{S.labels.season}</span>
        <Pick
          value={season}
          options={SEASON_SETTINGS.map((value) => ({ value, label: SEASON_LABEL[value] }))}
          onPick={(to) => void api.setSetting("town.season", to)}
          label={S.labels.season}
          width={150}
          disabled={flat}
        />
      </div>
      {does.map(([sign, words, off, run]) => (
        <button key={words} type="button" className="vb" disabled={off} onClick={run}>
          <Ic of={sign} />
          <span>{words}</span>
        </button>
      ))}
    </>
  );
}
