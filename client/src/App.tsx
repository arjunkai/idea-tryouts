import { seasonHeld } from "@agent-city/shared";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type ConfigView, failed } from "./api";
import { useNews } from "./components/activity";
import { Ceremony } from "./components/ceremony";
import { ConfirmDialog } from "./components/confirm";
import { focusNextHead, Page, Stays, Top } from "./components/kit";
import { BackMenu, Menu } from "./components/menu";
import { Said, Warning } from "./components/said";
import { LeaveDialog } from "./components/unsaved";
import { UpdateHost } from "./components/update";
import { WELCOME_KEY, WelcomeHost, wantsWelcome } from "./components/welcome";
import { Home } from "./Home";
import { placeOfIdea } from "./ideaplace";
import { ownIdeaAt } from "./ownidea";
import {
  AgentsPage,
  BoardPage,
  BriefsPage,
  HowPage,
  LabPage,
  MyIdeasPage,
  PageSlot,
  SettingsPage,
  TownPage,
  UsagePage,
  warmPage,
  warmPages,
} from "./pages/lazy";
import { RoundPage } from "./pages/Round";
import { onRefreshConfig } from "./refresh";
import {
  type PageId,
  pageWithin,
  parseRoute,
  type Route,
  readLastPage,
  rememberPage,
  replaceAddress,
  sawAddress,
  TOWN_HOME_QUERY,
} from "./routes";
import { arriveAt, leftAt, takeArrival, takeLanding } from "./scrollplace";
import { useConnection, useTrouble, useWorld, world } from "./store";
import { S } from "./strings";
import { askForAi } from "./towerready";
import { useTownAhead } from "./townahead";
import { useFreshPicture } from "./townpicture";
import { askToLeave, blockingRoute } from "./unsaved";
import { useWarmAnswers } from "./warmanswers";

/** How long the app may be out of reach before a page says so in its own line. */
const CUT_OFF_MS = 5000;

/** What each page is called: in the window's title, and for a page that has no name of its own to say. */
const PAGE_NAMES: Record<PageId, string> = {
  round: S.headings.rounds,
  briefs: S.headings.briefs,
  board: S.headings.ideas,
  myideas: S.headings.saved,
  agents: S.headings.people,
  usage: S.headings.usage,
  settings: S.headings.settings,
  town: S.headings.town,
  lab: S.headings.lettersMean,
  how: S.labels.howItWorks,
};
/** Whether the town is home: a window at least 900 px wide with a mouse. Debounced, and checked as it changes. */
function useTownHome(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(TOWN_HOME_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(TOWN_HOME_QUERY);
    let timer = 0;
    const onChange = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWide(query.matches), 150);
    };
    query.addEventListener("change", onChange);
    return () => {
      window.clearTimeout(timer);
      query.removeEventListener("change", onChange);
    };
  }, []);
  return wide;
}

/**
 * The route, read on entering an address. A town that is open when the window narrows becomes
 * the dashboard's Town page with the same thing selected; widening does not jump back by itself.
 */
function useRoute(townHome: boolean): Route {
  const [hash, setHash] = useState(() => {
    sawAddress(location.hash);
    return location.hash;
  });
  const [entryWide, setEntryWide] = useState(townHome);
  useEffect(() => {
    // The address on screen, and one the owner chose to go to after the unsaved-changes question.
    let shown = location.hash;
    let passing: string | null = null;
    // Each history entry the app has shown is stamped with its place, so a change of address can be
    // undone by stepping back the way it came (Back or Forward), not by overwriting an entry.
    const placeOf = (): number | null => {
      const at = (history.state as { at?: unknown } | null)?.at;
      return typeof at === "number" ? at : null;
    };
    let place = placeOf() ?? 0;
    // How far down the page on screen is. Read as it scrolls: by the time the address has changed the
    // browser may have moved it.
    let scrolled = window.scrollY;
    let moved = 0;
    const onScroll = (): void => {
      const y = window.scrollY;
      window.clearTimeout(moved);
      moved = window.setTimeout(() => {
        scrolled = y;
      }, 60);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    if (placeOf() === null) history.replaceState({ ...(history.state ?? {}), at: place }, "");
    const onChange = (): void => {
      const next = location.hash;
      if (next === shown) return;
      const wide = window.matchMedia(TOWN_HOME_QUERY).matches;
      if (passing === next) passing = null;
      else {
        // Every way of leaving a page changes the address (links, the sidebar, Back), so a form
        // with unsaved changes asks here, once. The address goes back while it asks.
        const blocking = blockingRoute(parseRoute(next, wide, readLastPage()));
        if (blocking.length > 0) {
          // A new entry (a link) is stepped back from; Back or Forward is stepped the other way.
          const there = placeOf();
          // The same entry with another address (`replaceAddress`): put back, there is nothing to step over.
          if (there === place) {
            history.replaceState(history.state, "", shown);
            void askToLeave(blocking).then((go) => {
              if (!go) return;
              passing = next;
              history.replaceState(history.state, "", next);
              onChange();
            });
            return;
          }
          const step = there === null ? -1 : place - there;
          history.go(step);
          void askToLeave(blocking).then((go) => {
            if (!go) return;
            passing = next;
            if (there === null) location.hash = next;
            else history.go(-step);
          });
          return;
        }
      }
      const there = placeOf();
      const pageAt = (hash: string): string => {
        const r = parseRoute(hash, wide, readLastPage());
        return r.view === "page" ? pageWithin(r.page, r.param) : "home";
      };
      if (pageAt(next) !== pageAt(shown)) {
        leftAt(place, scrolled);
        arriveAt(there ?? place + 1, there === null);
      }
      if (there === null) {
        place += 1;
        history.replaceState({ ...(history.state ?? {}), at: place }, "");
      } else place = there;
      shown = next;
      sawAddress(next);
      setHash(next);
      setEntryWide(wide);
    };
    window.addEventListener("hashchange", onChange);
    return () => {
      window.removeEventListener("hashchange", onChange);
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(moved);
    };
  }, []);
  useEffect(() => {
    if (townHome || !entryWide) return;
    setEntryWide(false);
    if (parseRoute(location.hash, true, null).view === "home" && !location.hash.startsWith("#/town"))
      replaceAddress("#/town");
  }, [townHome, entryWide]);
  const route = parseRoute(hash, entryWide, readLastPage());
  const routeKey = JSON.stringify(route);
  // biome-ignore lint/correctness/useExhaustiveDependencies: remember the page when the address changes, not on every render.
  useEffect(() => rememberPage(route), [routeKey]);
  return route;
}

export function App() {
  const state = useWorld();
  const connection = useConnection();
  const trouble = useTrouble();
  const townHome = useTownHome();
  const route = useRoute(townHome);
  const page = route.view === "page" ? route.page : null;
  const param = route.view === "page" ? route.param : null;
  // The title says which page this is: in the tab, in the taskbar's list of windows, in the
  // browser's history, and as the first thing a screen reader says after a change of page.
  const pageLabel = page ? PAGE_NAMES[page] : null;
  useEffect(() => {
    document.title = pageLabel ? S.body.pageTitle(pageLabel) : S.body.pageTitle(S.headings.townPanel);
  }, [pageLabel]);
  // A screen reader says nothing when a hash route changes the title, so a change of page moves focus to the page's
  // name (WCAG 2.4.3; `PageHead`), as a panel does with its own. Not on the first load.
  const within = pageWithin(page, param);
  const lastPage = useRef(within);
  if (lastPage.current !== within) {
    lastPage.current = within;
    if (page) focusNextHead();
  }
  // A page opens at its top, or by Back where it was left (scrollplace.ts). Its lists may arrive after
  // it: the place is tried again for a second, until the page is long enough or the reader moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of page is the trigger.
  useLayoutEffect(() => {
    const y = takeArrival();
    if (takeLanding() || y === null) return;
    // An address that names a part of Settings opens there (`useJumpTo`): held at the top for a moment, the
    // page undid it, and "Choose another model" landed four thousand pixels above the models.
    if (y === 0 && page === "settings" && param) return;
    let frame = 0;
    const until = performance.now() + (y === 0 ? 120 : 1000);
    const go = (): void => {
      // A file opened with the page took focus: in one column it stands under the list, and holding the
      // top left it four thousand pixels below ("Open staff file", 2026-12-23).
      if (y === 0 && document.activeElement?.closest("aside.drawer")) return;
      if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
      if (performance.now() < until) frame = requestAnimationFrame(go);
    };
    const stop = (): void => cancelAnimationFrame(frame);
    const moves = ["wheel", "keydown", "pointerdown", "touchstart"] as const;
    go();
    for (const m of moves) window.addEventListener(m, stop, { once: true, passive: true });
    return () => {
      stop();
      for (const m of moves) window.removeEventListener(m, stop);
    };
  }, [within]);
  // The page the app opens on: its code comes while the town's data does, not after it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the first page only; the rest follow below.
  useEffect(() => {
    if (page) warmPage(page);
  }, []);
  // The pages' chunks, once the first screen has had its turn.
  useEffect(() => {
    const timer = window.setTimeout(warmPages, 1500);
    return () => window.clearTimeout(timer);
  }, []);
  const [config, setConfig] = useState<ConfigView | null>(null);
  // Then what they ask for as they open, and the small pictures: by the time a page is opened they are here.
  useWarmAnswers(state, config);
  const [configAsked, setConfigAsked] = useState(0);
  useEffect(() => onRefreshConfig(() => setConfigAsked((n) => n + 1)), []);
  useFreshPicture(state, config ? (config.sites ?? []) : null, route.view === "home");
  useTownAhead(state, config, route.view !== "home");
  const [ceremony, setCeremony] = useState<number | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const news = useNews(state, page);
  const firstRun = useRef(false);
  useEffect(() => {
    world.connect();
  }, []);

  // "Reduce motion" in Settings stands for the whole app: the stylesheet reads it from the page itself.
  const still = state.settings["town.stillView"] === true;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-still", still);
  }, [still]);
  // The ring round the whole town is for whoever goes by the keyboard: a press on the town gave it one too.
  useEffect(() => {
    const byKey = (e: KeyboardEvent): void => {
      if (e.key === "Tab") document.documentElement.toggleAttribute("data-tab", true);
    };
    const byHand = (): void => void document.documentElement.toggleAttribute("data-tab", false);
    window.addEventListener("keydown", byKey, true);
    window.addEventListener("pointerdown", byHand, true);
    return () => {
      window.removeEventListener("keydown", byKey, true);
      window.removeEventListener("pointerdown", byHand, true);
    };
  }, []);

  // Config changes when a setting does (limits, the privacy confirmation), and when a tower is founded.
  const settingsKey = JSON.stringify(state.settings);
  const towerCount = state.towerOrder.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload on connect and whenever a setting or the tower list changes.
  useEffect(() => {
    if (connection !== "connected") return;
    void api.config().then((result) => {
      if (!failed(result)) setConfig(result);
    });
  }, [connection, settingsKey, towerCount, configAsked]);

  // First run: with no AI set up, the practice tower plays one round, slowly, so there is something to watch. With one
  // ready nothing starts by itself, whichever way the welcome was left and whichever page came first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the world is changed in place, so the two settings are named.
  useEffect(() => {
    if (connection !== "connected" || firstRun.current) return;
    if (state.world === null) return;
    // The welcome comes first, over the town; the practice round starts when it is closed (decision 510).
    if (route.view === "home" && wantsWelcome(state)) return;
    firstRun.current = true;
    if (state.roundOrder.length === 0 && state.settings["firstRun.done"] !== true) {
      void askForAi().then((ready) => {
        if (ready !== false) return;
        void api.setSetting("firstRun.done", true).then(() => api.startRound({ towers: ["mock"] }));
      });
    }
  }, [
    connection,
    state.world,
    state.roundOrder.length,
    state.settings,
    state.settings[WELCOME_KEY],
    state.settings["firstRun.done"],
    route.view,
  ]);

  // A season that ends while the dashboard is open starts its ceremony once. Left unwatched,
  // it waits in the inbox and never replays by itself.
  useEffect(
    () =>
      world.onEvent((event) => {
        // The season review is the last report issued, so by then every card has its numbers.
        // A season whose last round waits for the owner's marks waits in the inbox instead (decision 221).
        if (
          event.type === "report.issued" &&
          event.payload.kind === "season" &&
          !seasonHeld(world.state, event.payload.season)
        ) {
          // In the town it plays; while a page is open it waits on Rounds, with a mark beside it (decision 522).
          if (pageRef.current === null) setCeremony(event.payload.season);
        }
      }),
    [],
  );
  // Leaving the page (or the town) mid-ceremony closes it without marking it watched.
  const where = page ?? "home";
  const ceremonyPage = useRef<string | null>(null);
  useEffect(() => {
    if (ceremony === null) {
      ceremonyPage.current = null;
      return;
    }
    if (ceremonyPage.current === null) ceremonyPage.current = where;
    else if (ceremonyPage.current !== where) setCeremony(null);
  }, [ceremony, where]);
  // A season whose last round waited for the owner's answers gives its prizes once they are in: in the town, the next
  // time it is there, unless they were watched from the season's line meanwhile.
  const lastSeason = state.game.seasons.at(-1)?.season ?? null;
  const held = lastSeason !== null && seasonHeld(state, lastSeason);
  const waited = useRef<number | null>(null);
  const watchedIt = lastSeason !== null && state.ceremonies[lastSeason] !== undefined;
  useEffect(() => {
    if (held) waited.current = lastSeason;
    else if (waited.current !== null && where === "home") {
      if (waited.current === lastSeason && !watchedIt) setCeremony(lastSeason);
      waited.current = null;
    }
  }, [held, lastSeason, watchedIt, where]);

  // A restart is over in two seconds: until then the corner's word is enough. It was a red box at once,
  // on every page, that came and went with each try (the owner, 2026-12-23).
  const connected = connection === "connected";
  const [cutOff, setCutOff] = useState(false);
  useEffect(() => {
    if (connected) return setCutOff(false);
    const timer = window.setTimeout(() => setCutOff(true), CUT_OFF_MS);
    return () => window.clearTimeout(timer);
  }, [connected]);

  // A word at the top of the menu, for as long as the warning at the foot isn't there yet.
  const word =
    connected || cutOff ? null : connection === "connecting" ? S.labels.connecting : S.labels.offline;
  // What goes on and matters on every page stays at its foot, over the town as well: the app can't be reached, or nothing
  // can be saved. A part of a page that says it in a place of its own (the bar under the ideas to rate, New round's Start)
  // takes it over.
  const stays = cutOff ? S.errors.offline : trouble;
  const [saidThere, setSaidThere] = useState(0);
  const own = useCallback((on: boolean): void => setSaidThere((n) => n + (on ? 1 : -1)), []);
  const over = useMemo(() => ({ text: stays, own }), [stays, own]);

  // Asked and said over every page and over the town: a question asked in the town had nowhere to show and
  // opened on the next page (the pass of 2026-12-23).
  const overAll = (
    <>
      <Said />
      <LeaveDialog />
      <ConfirmDialog />
      {ceremony !== null ? (
        <Ceremony key={ceremony} state={state} season={ceremony} onClose={() => setCeremony(null)} />
      ) : null}
    </>
  );

  if (route.view === "home") {
    return (
      <>
        <div className="app over">
          <PageSlot page="home" way={<a href="#/round">{S.headings.rounds}</a>}>
            <Home
              state={state}
              cutOff={cutOff}
              config={config}
              select={route.select}
              covered={ceremony !== null}
              menu={(foot) => (
                <Menu
                  state={state}
                  config={config}
                  page="town"
                  marked={null}
                  news={news}
                  word={word}
                  foot={foot}
                />
              )}
            />
          </PageSlot>
        </div>
        <div>{stays && state.world !== null ? <Warning says={stays} /> : null}</div>
        {overAll}
      </>
    );
  }

  // An open idea belongs to the page it was opened from, and the letters' page to Ideas.
  const shown = page === "board" && param ? state.ideas[param] : undefined;
  const marked = shown
    ? placeOfIdea(state, shown).page
    : ownIdeaAt(state, page === "board" ? param : null)
      ? "round"
      : page === "lab"
        ? "board"
        : page;
  const here = state.world !== null;

  return (
    <Stays value={over}>
      {/* A button, not a link: the address is the route, and following "#main" would leave the page. */}
      <button type="button" className="btn skip" onClick={() => document.getElementById("main")?.focus()}>
        {S.labels.skipToContent}
      </button>
      <div className="app">
        {/* Settings has a menu of its own, with the way back: from the first frame, so that no menu changes into another. */}
        {page === "settings" ? null : (
          <Menu state={state} config={config} page={page} marked={marked} news={news} word={word} />
        )}
        {/* A form reads its saved values once, when it is first drawn. Drawn before the town arrived, it read an empty
            one, asked to save "changes" nobody made, and Save wiped the saved value (the playtest of 2026-12-22): so no
            page is drawn until the town is here. */}
        {!here && page !== "settings" ? (
          <Page>
            <Top title={pageLabel ?? ""} />
            <p className="st" role="status">
              {S.body.pageOpening}
            </p>
          </Page>
        ) : page === "round" ? (
          <RoundPage state={state} openId={param} onWatch={setCeremony} runEnded={news.runEnded} />
        ) : (
          <PageSlot page={page ?? ""} side={page === "settings" ? <BackMenu state={state} /> : null}>
            {page === "briefs" ? <BriefsPage state={state} config={config} /> : null}
            {page === "agents" ? <AgentsPage state={state} openId={param} config={config} /> : null}
            {page === "board" ? <BoardPage state={state} openId={param} /> : null}
            {page === "myideas" ? <MyIdeasPage state={state} openId={param} /> : null}
            {page === "lab" ? <LabPage state={state} config={config} section={param} /> : null}
            {page === "how" ? <HowPage state={state} /> : null}
            {page === "town" ? <TownPage state={state} focusId={param} config={config} /> : null}
            {page === "usage" ? <UsagePage state={state} config={config} openId={param} /> : null}
            {page === "settings" ? (
              <SettingsPage state={state} config={config} section={param} ready={here && config !== null} />
            ) : null}
          </PageSlot>
        )}
      </div>
      {stays && saidThere === 0 ? <Warning says={stays} /> : null}
      <WelcomeHost state={state} />
      <UpdateHost state={state} opened />
      {overAll}
    </Stays>
  );
}
