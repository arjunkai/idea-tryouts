import { isSite, type WorldState } from "@agent-city/shared";
import { readyFor, useTownPicture } from "../townpicture";
import { aimAt } from "../townstill";
import { useTheme } from "./ui";

/** The AIs whose buildings come drawn with the app; any other is cut from the town's own picture. */
const DRAWN: ReadonlySet<string> = new Set([
  "claude",
  "gemini",
  "groq",
  "mock",
  "nvidia",
  "ollama",
  "openrouter",
]);

/** An AI's building, lit, or dark while it gives nothing. Its name always stands beside it, so it says nothing by itself. */
export function AiBuilding({ state, id, off = false }: { state: WorldState; id: string; off?: boolean }) {
  const sky = useTheme().theme === "light" ? "day" : "night";
  const picture = useTownPicture(state);
  if (DRAWN.has(id))
    return (
      <img
        className={off ? "dark" : undefined}
        src={`/town/ai-${id}${off ? "-off" : ""}-${sky}.webp`}
        alt=""
        decoding="sync"
      />
    );
  const own = picture && id in picture.places.towers;
  return own ? (
    <img className={off ? "dark" : undefined} src={picture.url(`lit-${id}-${sky}`)} alt="" decoding="sync" />
  ) : (
    <span className="no-picture" />
  );
}

/** Where the town's picture stands in the place it is shown in. */
export interface CityAt {
  /** Its width in window pixels, and where its corner is. Left out, the stylesheet says it. */
  w: number;
  x: number;
  y: number;
}

/**
 * The person's own town as one picture, with a lit building over it for each AI at work (`townpicture.ts`): the whole of
 * it dark, and of it only the lights change. `lit` null lights every AI that is connected.
 */
export function City({
  state,
  lit,
  at,
  aim,
  big = false,
  card = false,
}: {
  state: WorldState;
  lit: readonly string[] | null;
  at?: CityAt;
  /** So wide, with the middle of the lit buildings at this point of its frame. */
  aim?: CityAt;
  /** The sharper of the two sizes that come with the app. */
  big?: boolean;
  /** In the menu's card: the small pictures made for it, where this town has them. */
  card?: boolean;
}) {
  const own = useTownPicture(state);
  const sky = useTheme().theme === "light" ? "day" : "night";
  if (!own) return <div className="city" />;
  // As large as at a prize-giving, a picture drawn for the menu is soft: the one that comes with the app is sharp, where
  // the AI in the light has its building in it.
  const ready = own.small && aim && aim.w > 1200 ? readyFor(state) : null;
  const picture = ready && (lit ?? []).every((id) => id in ready.places.towers) ? ready : own;
  const built = Object.keys(picture.places.towers).filter((id) => {
    const tower = state.towers[id];
    return tower !== undefined && !isSite(tower);
  });
  // The practice AI's building stands for nobody's work: lit only where it is the only one, or the page is about it.
  const real = built.filter((id) => state.towers[id]?.policy !== "mock");
  const on = lit ?? (real.length > 0 ? real : built);
  const src = (name: string): string => picture.url(card && picture.cards ? `card-${name}` : name);
  const stand = aim ? aimAt(picture.places, on, aim) : at;
  return (
    <div className="city" aria-hidden="true">
      <div className="ground" style={stand && { width: stand.w, left: stand.x, top: stand.y }}>
        <img
          className="base"
          src={src(`city-${sky}${picture.shipped && !big ? "-m" : ""}`)}
          alt=""
          decoding="sync"
        />
        {built.map((id) => {
          const [left, top, width, height] = picture.places.towers[id]?.lit ?? [0, 0, 0, 0];
          return (
            <img
              key={id}
              className={on.includes(id) ? "lit" : "lit off"}
              style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
              src={src(`lit-${id}-${sky}`)}
              alt=""
              decoding="sync"
            />
          );
        })}
      </div>
    </div>
  );
}
