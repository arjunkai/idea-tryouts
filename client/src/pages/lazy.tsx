import { Component, type ComponentType, lazy, type ReactNode, Suspense, useState } from "react";
import { Page } from "../components/kit";
import { S } from "../strings";

/**
 * Every dashboard page but Round is a chunk of its own (audit P1, decision 166). On a wide window
 * the first screen is the town, which needs none of them; on a narrow one it is Round, which
 * stays in the first chunk (the town's setup card comes from it too). The chunks are fetched once
 * the first screen is up (`warmPages`), so opening a page does not wait on one.
 */
const loaders = {
  agents: () => import("./Agents"),
  board: () => import("./Board"),
  briefs: () => import("./Briefs"),
  how: () => import("./How"),
  lab: () => import("./Lab"),
  myideas: () => import("./MyIdeas"),
  settings: () => import("./Settings"),
  town: () => import("./Town"),
  usage: () => import("./Usage"),
};

/** What fetches and keeps each page, by its address. */
const fetching = new Map<string, () => Promise<unknown>>();

/**
 * A page drawn at once when its chunk is here, and waited for only when it isn't. `lazy` alone shows its
 * "Loading" line first even for a chunk that has arrived, and React then holds the page back 0.3 s so that
 * line does not blink: every first visit to a page took 0.32 s where 0.04 is enough (2026-12-23).
 */
export function pageOf<P extends object>(
  id: string,
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  let here: ComponentType<P> | null = null;
  const fetch = (): Promise<ComponentType<P>> =>
    load().then((page) => {
      here = page;
      return page;
    });
  fetching.set(id, fetch);
  const Waited = lazy(() => fetch().then((page) => ({ default: page }))) as unknown as ComponentType<P>;
  // biome-ignore lint/correctness/noComponentHookFactories: made once for each page, when this file loads.
  return function Page(props: P) {
    // Chosen once: a chunk that arrives while the page is up must not draw it again from nothing.
    const [Shown] = useState<ComponentType<P>>(() => here ?? Waited);
    return <Shown {...props} />;
  };
}

export const AgentsPage = pageOf("agents", () => loaders.agents().then((m) => m.AgentsPage));
export const BoardPage = pageOf("board", () => loaders.board().then((m) => m.BoardPage));
export const BriefsPage = pageOf("briefs", () => loaders.briefs().then((m) => m.BriefsPage));
export const HowPage = pageOf("how", () => loaders.how().then((m) => m.HowPage));
export const LabPage = pageOf("lab", () => loaders.lab().then((m) => m.LabPage));
export const MyIdeasPage = pageOf("myideas", () => loaders.myideas().then((m) => m.MyIdeasPage));
export const SettingsPage = pageOf("settings", () => loaders.settings().then((m) => m.SettingsPage));
export const TownPage = pageOf("town", () => loaders.town().then((m) => m.TownPage));
export const UsagePage = pageOf("usage", () => loaders.usage().then((m) => m.UsagePage));

/** Fetch every page's chunk. A failure here is not an error: the page asks again when it is opened. */
export function warmPages(): void {
  for (const load of fetching.values()) void load().catch(() => undefined);
}

/** Fetch one page's chunk now: the one the app is opening on, while the town's own data is on its way. */
export function warmPage(id: string): void {
  void fetching
    .get(id)?.()
    .catch(() => undefined);
}

/** What a browser says when a page's own file could not be fetched: Chromium, Firefox, Safari. */
const CHUNK_GONE = /dynamically imported module|importing a module script failed|failed to fetch/i;

/** Whether an error is a page's chunk that did not arrive, and not a fault in drawing the page. */
export function isChunkGone(error: unknown): boolean {
  return CHUNK_GONE.test(error instanceof Error ? error.message : String(error));
}

/**
 * A page whose chunk did not arrive (the app was rebuilt under an open tab) says so, and the rest
 * of the app stays. A page that throws while it is drawn is a different fault and gets different
 * words: told to reload for a stale tab, the user would reload for ever.
 */
class PageBoundary extends Component<
  { children: ReactNode; way?: ReactNode; side?: ReactNode },
  { failed: "chunk" | "page" | null }
> {
  override state: { failed: "chunk" | "page" | null } = { failed: null };
  static getDerivedStateFromError(error: unknown): { failed: "chunk" | "page" } {
    return { failed: isChunkGone(error) ? "chunk" : "page" };
  }
  override render(): ReactNode {
    return this.state.failed ? (
      <>
        {this.props.side}
        <Page>
          <p className="bad" role="alert">
            {this.state.failed === "chunk" ? S.errors.pageNotLoaded : S.errors.pageBroke}
            {this.props.way ? <> {this.props.way}</> : null}
          </p>
        </Page>
      </>
    ) : (
      this.props.children
    );
  }
}

/**
 * Where a page goes: a line while its chunk is on the way, and a line if it never comes. `page` resets a
 * failure when the user moves on. `way` is a link on from a failure, where nothing round it has one, and `side` the menu
 * of a page that brings its own.
 */
export function PageSlot({
  page,
  way,
  side,
  children,
}: {
  page: string;
  way?: ReactNode;
  side?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageBoundary key={page} way={way} side={side}>
      <Suspense
        fallback={
          <>
            {side}
            <Page>
              <p className="st" role="status">
                {S.body.pageOpening}
              </p>
            </Page>
          </>
        }
      >
        {children}
      </Suspense>
    </PageBoundary>
  );
}
