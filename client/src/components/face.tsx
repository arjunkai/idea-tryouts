import type { WorldState } from "@agent-city/shared";
import { Scale, UserRound } from "lucide-react";
import { faceName } from "../faces";
import { Ic, vars } from "./kit";
import { useTheme } from "./ui";

/** Somebody's face in a ring of their coat's colour. A judge has a pair of scales, the owner a plain figure. */
export function Face({
  id,
  coat,
  size,
  title,
}: {
  id: string | null | "judge" | "me";
  coat?: string | undefined;
  /** Another size than the list's own, in pixels. */
  size?: number | undefined;
  title?: string | undefined;
}) {
  const { theme } = useTheme();
  if (id === null || id === "judge" || id === "me")
    return (
      <span className="face icon1" style={size ? vars({ "--z": `${size}px` }) : undefined} title={title}>
        <Ic of={id === "me" ? UserRound : Scale} />
      </span>
    );
  return (
    <span
      className="face"
      style={vars({ "--coat": coat ?? "#888888", ...(size ? { "--z": `${size}px` } : {}) })}
      title={title}
    >
      <img src={`/people/${faceName(id, coat)}-${theme}-s.webp`} alt="" decoding="sync" />
    </span>
  );
}

/** The face of somebody in the town, by their id; whoever isn't one of its people is a judge. */
export function FaceOf({
  state,
  id,
  size,
  title,
}: {
  state: WorldState;
  id: string;
  size?: number | undefined;
  title?: string | undefined;
}) {
  const agent = state.agents[id];
  return <Face id={agent ? id : "judge"} coat={agent?.profile.look.palette[0]} size={size} title={title} />;
}

/** The people who will write for a page that has nothing on it yet. */
export function Crew({ state }: { state: WorldState }) {
  const real = Object.values(state.agents).filter(
    (a) => a.active && state.towers[a.towerId]?.opened && state.towers[a.towerId]?.policy !== "mock",
  );
  const who = real.length > 0 ? real : Object.values(state.agents).filter((a) => a.active);
  return (
    <div className="box crew" aria-hidden="true">
      {who.slice(0, 4).map((a) => (
        <Bust key={a.id} id={a.id} coat={a.profile.look.palette[0]} />
      ))}
    </div>
  );
}

/** Somebody from the waist up, as large as the place it stands in: a card, a prize, a page with nothing on it yet. */
export function Bust({ id, coat }: { id: string | null; coat?: string | undefined }) {
  const { theme } = useTheme();
  return <img className="bust" src={`/people/${faceName(id, coat)}-${theme}.webp`} alt="" decoding="sync" />;
}
