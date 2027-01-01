import {
  Component,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { roomNow, tightTwice } from "./memory";
import type { Town3DProps } from "./town3d/Town3D";

/**
 * The 3D town outlives its page (decision 536). Going to the dashboard threw the whole of it away, and coming back made it
 * again: 0.6 s behind a loading picture, every time. Now it is parked instead: the scene stays as it is, out of the
 * page and drawing nothing, and the town page takes it back at once. It is one more tenant of the computer's
 * memory (about 0.75 GB on a dense screen), so once a minute the memory is looked at: where it is short the picture's
 * buffers go (`rest.ts`), some 0.5 GB of it, and where it is all but gone the whole town does, as it always did.
 *
 * It lives beside the app, not in a page, since React ends whatever it finds in another place. The town page says
 * what it wants drawn (`KeptTown`); this draws it (`TownKeeper`) into an element that is moved between the two.
 *
 * The 3D scene is its own chunk: three.js is never in the main bundle, and it is asked for only when the town home shows on
 * a machine that can draw it.
 */
const fetchTown = () => import("./town3d/Town3D");
const Town3D = lazy(fetchTown);
/** Has the scene's code on the page before the scene is wanted: the town waits for the opening's notes, its code need not. */
export const prefetchTown = (): void => void fetchTown().catch(() => undefined);

/** How often a parked town asks whether there is room for it. */
const ROOM_EVERY_MS = 60_000;

type Wanted = Omit<Town3DProps, "parked"> & { onCrash: () => void };

interface Kept {
  /** What the town page last asked for; null when there is no town. */
  wanted: Wanted | null;
  parked: boolean;
  /** Its first frames have been drawn: it can be shown at once. */
  ready: boolean;
  /** Being made before anybody asked for it, out of sight and as large as the window; parked once it stands. */
  ahead: boolean;
  /** One number for each town made, so that one given up is never mistaken for the next. */
  making: number;
}
let kept: Kept = { wanted: null, parked: true, ready: false, ahead: false, making: 0 };
const listeners = new Set<() => void>();
const change = (to: Partial<Kept>): void => {
  kept = { ...kept, ...to };
  for (const tell of listeners) tell();
};
const subscribe = (tell: () => void): (() => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};
const now = (): Kept => kept;

/** Whether a town stands ready to be shown at once. */
export const townIsKept = (): boolean => kept.wanted !== null && kept.ready;

/** Gives the town up: its picture, its shapes and its hold on the graphics card. */
export function giveUpTown(): void {
  if (kept.wanted) change({ wanted: null, ready: false, parked: true, ahead: false });
}

const nothing = (): void => undefined;
/** Makes the town while a page is up, for whoever opens it next (`townahead.ts`). Opened meanwhile, the town page takes it as it is. */
export function makeTownAhead(town: Pick<Wanted, "state" | "sites" | "still" | "menuWidth">): void {
  if (kept.wanted) return;
  change({
    wanted: {
      ...town,
      selectedId: null,
      onSelect: nothing,
      onMiss: nothing,
      sheetOpen: false,
      watching: false,
      holding: false,
      // Nobody sees it: its camera goes nowhere by itself.
      covered: true,
      label: "",
      onReady: nothing,
      onLost: nothing,
      onCrash: nothing,
      onEnd: nothing,
      controls: { current: null },
    },
    parked: false,
    ahead: true,
  });
}

/** The element the scene is drawn in, moved between the town page and its parking place. */
let element: HTMLDivElement | null = null;
const home = (): HTMLDivElement => {
  if (!element) {
    element = document.createElement("div");
    element.className = "town-kept";
  }
  return element;
};

/** The town, where the town page wants it. */
export function KeptTown(wanted: Wanted) {
  const spot = useRef<HTMLDivElement | null>(null);
  const made = useRef(false);
  useLayoutEffect(() => {
    // Every draw of the page: the scene is handed what the page was.
    change(made.current ? { wanted } : { wanted, parked: false, ahead: false });
    made.current = true;
  });
  useLayoutEffect(() => {
    spot.current?.appendChild(home());
    // One that was kept is there already: the page is told as it is by a town that has just been made.
    let frame = 0;
    if (kept.ready) frame = requestAnimationFrame(() => kept.wanted?.onReady());
    return () => {
      cancelAnimationFrame(frame);
      made.current = false;
      // Left while it was still being made: there is nothing to keep yet.
      if (!kept.ready) giveUpTown();
      else change({ parked: true });
    };
  }, []);
  return <div className="town-spot" ref={spot} />;
}

/** The second net: if the scene throws, the flat map takes over on the town page. */
class SceneBoundary extends Component<{ onCrash: () => void; children: ReactNode }, { crashed: boolean }> {
  override state = { crashed: false };
  static getDerivedStateFromError(): { crashed: boolean } {
    return { crashed: true };
  }
  override componentDidCatch(): void {
    this.props.onCrash();
  }
  override render(): ReactNode {
    return this.state.crashed ? null : this.props.children;
  }
}

/** Puts the scene's own drawing into the element that travels. */
function Into({
  host,
  ahead = false,
  children,
}: {
  host: RefObject<HTMLDivElement | null>;
  ahead?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={ahead ? "town-parking making" : "town-parking"} ref={host} aria-hidden="true">
      {children}
    </div>
  );
}

/** Draws the town for as long as one is kept. Stands once, beside the app. */
export function TownKeeper({ portal }: { portal: (what: ReactNode, into: Element) => ReactNode }) {
  const { wanted, parked, ahead, making } = useSyncExternalStore(subscribe, now);
  const parking = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (parked || ahead) parking.current?.appendChild(home());
  }, [parked, ahead]);
  const there = wanted !== null;
  useEffect(() => {
    if (!there || !parked) return;
    const tight = tightTwice();
    const timer = window.setInterval(() => {
      void roomNow().then((room) => {
        if (tight(room) && kept.parked) giveUpTown();
      });
    }, ROOM_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [there, parked]);
  if (!wanted) return <Into host={parking}>{null}</Into>;
  const { onCrash, onReady, onLost, ...scene } = wanted;
  return (
    <Into host={parking} ahead={ahead}>
      {portal(
        <SceneBoundary
          key={making}
          onCrash={() => {
            change({ wanted: null, ready: false, parked: true, ahead: false, making: making + 1 });
            onCrash();
          }}
        >
          <Suspense fallback={null}>
            <Town3D
              {...scene}
              parked={parked}
              onReady={() => {
                change(kept.ahead ? { ready: true, parked: true, ahead: false } : { ready: true });
                kept.wanted?.onReady();
              }}
              onLost={() => {
                // The graphics card took its context back: a parked town is only gone, one on show says so.
                if (kept.parked || kept.ahead) giveUpTown();
                else onLost();
              }}
            />
          </Suspense>
        </SceneBoundary>,
        home(),
      )}
    </Into>
  );
}
