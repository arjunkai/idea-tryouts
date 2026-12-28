import { findTownThing, levelInfo, towerSites, townThings, type WorldState } from "@agent-city/shared";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type ConfigView } from "./api";
import { sayRoundOver } from "./components/activity";
import { aiState } from "./components/aistate";
import { GhostTown } from "./components/ghost-town";
import { Opening, openingSeen } from "./components/opening";
import { say } from "./components/said";
import { Slow3dDialog } from "./components/slow3d";
import { TownCard } from "./components/towncard";
import { TownMap, usePrefersReducedMotion } from "./components/townmap";
import { TownSign, TownSize, TownTools } from "./components/townover";
import { TownPanel } from "./components/townpanel";
import { type NoScene, TownView } from "./components/townview";
import { UpdateHost } from "./components/update";
import { WelcomeHost } from "./components/welcome";
import { shortTower } from "./feedlines";
import {
  askBefore3d,
  drawsInSoftware,
  keep3dAnyway,
  readSlow,
  stopAskingBefore3d,
  wants3dAnyway,
  writeSlow,
} from "./gpu";
import { giveUpTown, KeptTown, prefetchTown, townIsKept } from "./keeptown";
import { hasStill, LastStill } from "./laststill";
import { replaceAddress, webglWorks } from "./routes";
import { useWorldChanges } from "./store";
import { S } from "./strings";
// The sky's hours and nothing else: that file has no three.js in it, so it can be read here.
import { hourFor, lampsLit } from "./town3d/look";
import { chosenQuality } from "./town3d/quality";
import type { ZoomEnd } from "./town3d/rig";
import type { Town3DControls } from "./town3d/Town3D";
import { townNews } from "./townwords";
import { useWatchMode } from "./watchmode";

/**
 * The town as the home screen (research 31; the owner's pick of 2026-12-27, decision 604). It fills the window, and the menu
 * of every page stands at its left, with the town's size at its foot. Over the town there are three things: the round that
 * runs or whatever else goes on, at the top left; minus, plus, Turn and View in one box at the bottom right; and at the
 * right one panel, for what was pressed. They look as the pages do, and what has happened is one line at the foot that
 * leaves. No grade shows here (decision 169).
 */

const LIGHT_KEPT = "agentCity.light";
function keptLight(): unknown {
  try {
    return localStorage.getItem(LIGHT_KEPT) ?? undefined;
  } catch {
    return undefined;
  }
}
function keepLight(value: unknown): void {
  try {
    if (typeof value === "string") localStorage.setItem(LIGHT_KEPT, value);
    else localStorage.removeItem(LIGHT_KEPT);
  } catch {
    // Storage refused: the clock's light until the settings arrive.
  }
}

/** How long one picture takes to give way to the other, 2D and 3D (`--give` in styles.css), and a little more. */
const GIVE_MS = 460;
/** How long a wait for the town is before the 2D map is offered in its place. */
const LONG_OPEN_MS = 10_000;
/** The 3D town left for the 2D map is kept this long, for whoever goes straight back. */
const KEEP_3D_MS = 5 * 60_000;

/** True while `on`, and for a moment after: what fades out must still be there. */
function useLinger(on: boolean, ms: number): boolean {
  const [there, setThere] = useState(on);
  useEffect(() => {
    if (on) return setThere(true);
    const timer = window.setTimeout(() => setThere(false), ms);
    return () => window.clearTimeout(timer);
  }, [on, ms]);
  return on || there;
}

/** The town is drawn, and then moves smoothly: its first pictures wait for the graphics card, and a fade begun among them jumped. */
function whenSteady(then: () => void): () => void {
  let good = 0;
  let last = performance.now();
  const from = last;
  let frame = 0;
  const look = (): void => {
    const now = performance.now();
    good = now - last < 40 ? good + 1 : 0;
    last = now;
    if (good >= 5 || now - from > 2500) then();
    else frame = requestAnimationFrame(look);
  };
  frame = requestAnimationFrame(look);
  return () => cancelAnimationFrame(frame);
}

/** What has happened in the town, said once in a line at the foot that leaves; its building, a page or the town's card goes on saying it. */
function useTownNews(state: WorldState, config: ConfigView | null, quiet: boolean): void {
  const said = useRef<string | null>(null);
  const here = state.world !== null && !quiet;
  const news = here
    ? townNews(state, (tower) => {
        const is = aiState(state, tower, config, false, Date.now());
        return is.word;
      })
    : null;
  const closed = state.settings["town.noticeClosed"];
  const key = news?.key ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the news; its words are read as it comes.
  useEffect(() => {
    if (!news || key === null || key === closed || key === said.current) return;
    said.current = key;
    void api.setSetting("town.noticeClosed", key);
    const { to } = news;
    say(
      news.text,
      to === null
        ? undefined
        : {
            label: S.buttons.seeWhy,
            to,
            run: () => {
              location.hash = to;
            },
          },
    );
  }, [key, closed]);

  // A round that ended while the town was looked at.
  const watched = useRef<string | null>(null);
  const running =
    state.rounds[state.currentRoundId ?? ""]?.status === "running" ? state.currentRoundId : null;
  useEffect(() => {
    if (!here) return;
    const was = watched.current;
    watched.current = running;
    const round = was && was !== running ? state.rounds[was] : undefined;
    if (round?.status === "finished") sayRoundOver(state, round);
  }, [here, running, state]);

  // A size the town has grown to since it was last said.
  const seen = typeof state.settings["town.bannerSeen"] === "number" ? state.settings["town.bannerSeen"] : 1;
  const level = state.town.level;
  const grew = here && state.settings["town.noScore"] !== true && level > seen ? level : null;
  useEffect(() => {
    if (grew === null) return;
    say(S.body.townNow(levelInfo(grew).name));
    void api.setSetting("town.bannerSeen", grew);
  }, [grew]);
}

/** How wide the menu beside the town is now: folded to its signs in a narrow window. The town's middle is the middle of the rest. */
function useMenuWidth(): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const menu = document.querySelector<HTMLElement>(".over > .menu");
    if (!menu) return;
    const measure = (): void => setWidth(menu.offsetWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(menu);
    return () => watch.disconnect();
  }, []);
  return width;
}

export function Home({
  state,
  cutOff,
  config,
  select,
  covered,
  menu,
}: {
  state: WorldState;
  /** The app has not answered for a while: said once, in the line at the top. */
  cutOff: boolean;
  config: ConfigView | null;
  /** The thing the address names (`#/town/<id>`): its panel is open. */
  select: string | null;
  /** The prize-giving is up over the town. */
  covered: boolean;
  /** The menu of every page, with what stands at its foot here. */
  menu: (foot: ReactNode) => ReactNode;
}) {
  useWorldChanges();
  const menuWidth = useMenuWidth();
  const [opened, setOpened] = useState(false);
  // The town is built once the opening is on the screen; the page over it is painted after the last blink.
  const [mayBuild, setMayBuild] = useState(openingSeen);
  const [mayPaint, setMayPaint] = useState(openingSeen);
  const reduced = usePrefersReducedMotion();
  const still = reduced || state.settings["town.stillView"] === true;
  const scene3d = useRef<Town3DControls | null>(null);
  const [end, setEnd] = useState<ZoomEnd>(null);

  // ── 3D or 2D ──
  // Three nets all end at the 2D map in this same page: no WebGL, a crash, a lost graphics context. A computer that can't
  // draw 3D, or drew it too slowly before, opens on the 2D map; a Graphics level the owner picked means they chose 3D.
  const [noScene, setNoScene] = useState<NoScene>(() =>
    !webglWorks()
      ? "unsupported"
      : readSlow() && chosenQuality(state.settings["town.picture"]) === null
        ? "slow"
        : drawsInSoftware() && !wants3dAnyway()
          ? "software"
          : null,
  );
  const known = state.world !== null;
  const wantScene = noScene === null && state.settings["town.flatMap"] !== true && known;
  // Drawn, and moving smoothly. One that was kept (keeptown.tsx) is there at once.
  const [drawn, setDrawn] = useState(townIsKept);
  const [up, setUp] = useState(townIsKept);
  // The 2D map stands there until the 3D town is up, where it stood there before; one fades into the other.
  const [map, setMap] = useState(false);
  useEffect(() => {
    if (!known) return;
    if (!wantScene) return setMap(true);
    // One that was parked is there at once, and its first pictures still wait for the card: the map stands until they came.
    return up ? whenSteady(() => setMap(false)) : undefined;
  }, [known, wantScene, up]);
  const flat = known && (map || !wantScene);
  const sceneOn = useLinger(wantScene, GIVE_MS);
  useEffect(() => {
    if (!drawn) return setUp(false);
    return whenSteady(() => setUp(true));
  }, [drawn]);
  useEffect(() => {
    if (wantScene) prefetchTown();
  }, [wantScene]);
  // Left for the 2D map, the 3D town is parked for whoever goes straight back; where 3D isn't possible nothing is kept.
  useEffect(() => {
    if (wantScene || !known) return;
    const timer = window.setTimeout(
      () => {
        giveUpTown();
        setDrawn(false);
      },
      noScene === null ? KEEP_3D_MS : GIVE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [wantScene, known, noScene]);
  const onReady = useCallback(() => setDrawn(true), []);
  const onStopped = useCallback(() => {
    setNoScene("stopped");
    setDrawn(false);
    say(S.body.flatBecauseStopped);
  }, []);
  const onSlow = useCallback((ms: number) => {
    writeSlow({ ms });
    setNoScene("slow");
    say(S.body.flatBecauseSlow);
  }, []);
  // Back to the 3D town from a computer it was slow on: asked first, once (decision 425); then at its lowest level, picked,
  // so that it isn't measured and sent back.
  const [asking3d, setAsking3d] = useState(false);
  const use3d = (): void => {
    writeSlow(null);
    if (drawsInSoftware()) keep3dAnyway();
    setAsking3d(false);
    void api.setSetting("town.picture", "low");
    if (state.settings["town.flatMap"] === true) void api.setSetting("town.flatMap", false);
    setNoScene(null);
  };
  const draw = (to2d: boolean): void => {
    if (to2d) return void api.setSetting("town.flatMap", true);
    if (noScene === "stopped") location.reload();
    else if (noScene === null) void api.setSetting("town.flatMap", false);
    else if (askBefore3d()) setAsking3d(true);
    else use3d();
  };
  const ghost = useLinger(!up && !flat, GIVE_MS);
  // Past ten seconds a wait needs more than a picture (NN/g, response time limits): what it is, and the 2D map instead.
  const [long, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    if (!wantScene || drawn || map) return;
    const timer = window.setTimeout(() => setLong(true), LONG_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [wantScene, drawn, map]);

  // ── What is open over it: the town's own card, View, or the thing the address names. One at a time ──
  const [mine, setMine] = useState<"card" | "view" | null>(null);
  const panel = select ?? mine;
  const back = useRef<HTMLElement | null>(null);
  const choose = (id: string): void => {
    if (!panel) back.current = document.activeElement as HTMLElement | null;
    setMine(null);
    // A selection takes the address's place, so that Back leaves the town and doesn't go through every glance.
    replaceAddress(`#/town/${encodeURIComponent(id)}`);
  };
  const close = useCallback((): void => {
    setMine(null);
    if (select) replaceAddress("#/");
    const to = back.current;
    back.current = null;
    if (to?.isConnected) window.setTimeout(() => to.focus({ preventScroll: true }), 0);
  }, [select]);
  const toggle = (which: "card" | "view"): void => {
    if (mine === which) {
      close();
      return;
    }
    back.current = document.activeElement as HTMLElement | null;
    if (select) replaceAddress("#/");
    setMine(which);
  };
  const { watching, watch } = useWatchMode({
    state,
    controls: scene3d,
    still,
    covered: panel !== null || covered || flat || asking3d,
    ready: up,
  });
  useEffect(() => {
    if (!panel || watching || covered) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, watching, covered, close]);
  useTownNews(state, config, !opened || covered || watching);

  // The AIs still to come, each on the plot kept for it. Laying the town out is not a thing to do on every event.
  const pending = config?.sites;
  const sitesKey = JSON.stringify([pending, state.world?.seed, state.towerOrder, state.town.blocks]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what the sites are worked out from.
  const sites = useMemo(() => towerSites(state, pending ?? []), [sitesKey]);

  const selected = select ? findTownThing(state, select, sites) : null;

  // ── The camera ──
  // Whether View has something to put back: looked at as it opens, and after each hold on the camera.
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (mine !== "view") return;
    const look = (): void => setAway(scene3d.current ? !scene3d.current.home() : false);
    look();
    const after = (): void => void window.setTimeout(look, 60);
    window.addEventListener("pointerup", after);
    window.addEventListener("wheel", after, { passive: true });
    window.addEventListener("keyup", after);
    return () => {
      window.removeEventListener("pointerup", after);
      window.removeEventListener("wheel", after);
      window.removeEventListener("keyup", after);
    };
  }, [mine]);
  const savePicture = async (): Promise<void> => {
    const file = await scene3d.current?.snapshot();
    if (!file) return say(S.body.pictureFailed);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "idea-tryouts-town.png";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    say(S.body.pictureSaved);
  };

  // ── Its light ──
  // The current time's, unless one is picked in View (decision 613), looked at again every minute as the town's own is. The 2D map
  // keeps the same light (decision 181).
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // Before the town's settings arrive, what this browser saw last: a town held at night opened with its buttons white.
  const held = known ? state.settings["town.dayNight"] : keptLight();
  useEffect(() => {
    if (known) keepLight(state.settings["town.dayNight"]);
  }, [known, state.settings["town.dayNight"]]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the minute counter is the trigger.
  const night = useMemo(() => lampsLit(hourFor(held, new Date())), [held, minute]);

  // The app's name, not the world's: a town begun before 2026-12-27 keeps the old name in its first event.
  const name = S.headings.app;
  const running = state.rounds[state.currentRoundId ?? ""]?.status === "running";
  const label = `${S.body.townMapLabel(name, state.towerOrder.length, state.buildingOrder.length, running)} ${flat ? S.body.mapMoves : S.body.townKeys}`;
  const mapOn = useLinger(flat || (mine === "view" && wantScene), GIVE_MS);
  // Each AI's building by name, for whoever has no pointer: they come up one after the other with Tab.
  const byName = known ? townThings(state, sites).filter((t) => t.kind === "tower" || t.kind === "site") : [];

  return (
    <>
      {/* A box is the dashboard's, wherever it opens: it doesn't take the town's light. */}
      <WelcomeHost state={state} auto={opened} />
      <UpdateHost state={state} opened={opened} />
      <Slow3dDialog
        open={asking3d && !watching}
        ms={noScene === "software" ? null : (readSlow()?.ms ?? 0)}
        onCancel={() => setAsking3d(false)}
        onUse3d={() => {
          stopAskingBefore3d();
          use3d();
        }}
      />
      {menu(<TownSize state={state} open={mine === "card"} onPress={() => toggle("card")} />)}
      <main
        id="town-map"
        className={`whole${mayPaint ? "" : " unpainted"}${up ? " up" : ""}${flat ? " flat" : ""}${watching ? " watch" : ""}`}
        data-light={night ? "night" : "day"}
      >
        <h1 className="sr">{name}</h1>
        <Opening
          still={reduced}
          ready={known && (up || !wantScene)}
          onStarted={() => setMayBuild(true)}
          onSettled={() => setMayPaint(true)}
          onDone={() => setOpened(true)}
        />
        <button
          type="button"
          className="btn skip"
          onClick={() =>
            document.querySelector<HTMLElement>("#town-map .town3d, #town-map svg g[tabindex]")?.focus()
          }
        >
          {S.labels.skipToContent}
        </button>
        {watching
          ? null
          : byName.map((t) => (
              <button key={t.id} type="button" className="btn skip" onClick={() => choose(t.id)}>
                {shortTower(t.name)}
              </button>
            ))}
        {ghost && known ? (
          <div className="ghost1" aria-hidden="true">
            {hasStill() ? <LastStill /> : <GhostTown state={state} />}
          </div>
        ) : null}
        <div className="live3d">
          {sceneOn && mayBuild ? (
            <KeptTown
              state={state}
              sites={sites}
              selectedId={selected?.id ?? null}
              onSelect={choose}
              onMiss={() => (panel ? close() : undefined)}
              still={still}
              sheetOpen={select !== null}
              menuWidth={watching ? 0 : menuWidth}
              watching={watching}
              holding={drawn && !opened}
              covered={covered || panel !== null || flat}
              label={label}
              onReady={onReady}
              onLost={onStopped}
              onCrash={onStopped}
              onTooSlow={onSlow}
              onEnd={setEnd}
              controls={scene3d}
            />
          ) : null}
        </div>
        {mapOn && known ? (
          // biome-ignore lint/a11y/useKeyWithClickEvents: a click on empty ground closes the panel; Escape does the same from the keyboard
          // biome-ignore lint/a11y/noStaticElementInteractions: every thing on the map is its own button; this only closes the panel
          <div
            className="map2"
            data-theme={night ? "dark" : "light"}
            inert={!flat}
            onClick={() => (panel && flat ? close() : undefined)}
          >
            <TownMap
              state={state}
              marked={selected?.markId ?? null}
              onSelect={choose}
              fill
              still={still}
              label={label}
            />
          </div>
        ) : null}
        <TownSign
          state={state}
          cutOff={cutOff}
          slow={
            long ? (
              <div className="sign1 line1" data-over-town>
                <span>{S.body.townOpeningLong}</span>
                <button type="button" className="link" onClick={() => draw(true)}>
                  {S.buttons.showFlatMap}
                </button>
              </div>
            ) : null
          }
        />
        <TownTools
          flat={flat}
          view={mine === "view"}
          end={end}
          onZoom={(by) => scene3d.current?.zoom(by)}
          onTurn={() => scene3d.current?.turn()}
          onView={() => toggle("view")}
        />
        {select ? (
          <TownPanel state={state} config={config} sites={sites} id={select} onClose={close} />
        ) : mine === "card" ? (
          <section className="panel grown in-soft" data-over-town aria-label={S.headings.town}>
            <TownCard state={state} night={night} onClose={close} />
          </section>
        ) : mine === "view" ? (
          <section className="panel view1 in-soft" data-over-town aria-label={S.labels.view}>
            <TownView
              state={state}
              flat={flat && !(wantScene && map)}
              why={noScene}
              away={away}
              onDraw={draw}
              onReset={() => {
                scene3d.current?.reset();
                setAway(false);
              }}
              onPicture={() => void savePicture()}
              onWatch={() => {
                setMine(null);
                watch();
                say(S.body.watchStops);
              }}
            />
          </section>
        ) : null}
      </main>
    </>
  );
}
