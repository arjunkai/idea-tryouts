import type { WorldState } from "@agent-city/shared";
import { Check, CircleArrowUp } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, failed, type UpdateView } from "../api";
import { formatClock, formatDay } from "../format";
import { S } from "../strings";
import { anyDirty } from "../unsaved";
import { mayOpen, OPEN_BOX, wasWelcomed } from "../updatebox";
import { quotes } from "../words";
import { confirmAction } from "./confirm";
import { Dialog } from "./dialog";
import { Bar, Ic } from "./kit";
import { say } from "./said";
import { SetGroup, SetRow, SwitchSetting } from "./settingrow";

/**
 * A new version (decisions 584 and 637): a box as the app opens, a line in the menu until it is there; Settings, Updates; and a
 * word once it is. What the server knows is read here for every part of the page at once.
 */
let view: UpdateView | null = null;
let open = false;
const listeners = new Set<() => void>();
const changed = (): void => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const take = (next: UpdateView | null): void => {
  view = next;
  changed();
};
async function read(): Promise<void> {
  const result = await api.update();
  if (failed(result)) return;
  take(result.update);
  // Also in a window that stayed open while the new version took the old one's place.
  if (result.update) sayIfNew(result.update.version);
}
export const useUpdate = (): UpdateView | null =>
  useSyncExternalStore(
    subscribe,
    () => view,
    () => null,
  );
const useOpen = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
export const showUpdate = (): void => {
  open = true;
  changed();
};

/** Kept in this browser: which version was here last, so that the first look at a new one says so. */
const VERSION_KEY = "agentCity.version";
function sayIfNew(version: string): void {
  const last = globalThis.localStorage?.getItem(VERSION_KEY) ?? null;
  if (last === version) return;
  globalThis.localStorage?.setItem(VERSION_KEY, version);
  if (last !== null) say(S.body.nowHave(version));
}

/** Kept in this window: the version whose box was closed with Not now. The next window asks again. */
const LATER_KEY = "agentCity.updateLater";
const laterFor = (): string | null => globalThis.sessionStorage?.getItem(LATER_KEY) ?? null;
/** Whether the welcome was over when this window opened; null until somebody has looked. */
let welcomedBefore: boolean | null = null;

const roundOn = (state: WorldState): boolean =>
  state.autoplay.on || state.rounds[state.currentRoundId ?? ""]?.status === "running";

/** Reads what is new, opens the box when it may, and holds it. One for the town, one for the pages; never both at once. */
export function UpdateHost({ state, opened }: { state: WorldState; opened: boolean }) {
  const now = useUpdate();
  const shown = useOpen();
  const keyAt = useRef(Number.NEGATIVE_INFINITY);
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    void read();
    // The server asks GitHub a moment after it starts, then once a day; what it is doing changes by the second.
    const slow = window.setInterval(() => void read(), 60_000);
    // As the app opens, what GitHub says is looked for until it is here: the box comes then or not in the middle of something.
    const until = performance.now() + 15_000;
    const soon = window.setInterval(() => {
      if (view?.askedAt || performance.now() > until) return window.clearInterval(soon);
      void read();
    }, 1_000);
    const onKey = (): void => {
      keyAt.current = performance.now();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearInterval(slow);
      window.clearInterval(soon);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  const doing = now?.doing !== null && now?.doing !== undefined;
  useEffect(() => {
    if (!doing) return;
    const timer = window.setInterval(() => void read(), 700);
    return () => window.clearInterval(timer);
  }, [doing]);
  useEffect(() => {
    const look = (): void => {
      const s = latest.current;
      // Before the town has arrived every setting reads as not set, and the welcome as never closed.
      if (s.world === null) return;
      welcomedBefore ??= wasWelcomed(s.settings);
      if (open || view === null || view.doing) return;
      const may = mayOpen({
        newest: view.latest?.version ?? null,
        skipped: s.settings["update.notNow"],
        later: laterFor(),
        told: s.settings["update.tell"] !== false,
        opened,
        welcomed: wasWelcomed(s.settings),
        settledIn: welcomedBefore === true || Object.values(s.rounds).some((r) => r.status === "finished"),
        playing: roundOn(s),
        typing: anyDirty() || typedSomewhere(),
        boxOpen: document.querySelector(OPEN_BOX) !== null,
        sinceKey: performance.now() - keyAt.current,
        inFront: document.visibilityState === "visible" && document.hasFocus(),
      });
      if (may) showUpdate();
    };
    const timer = window.setInterval(look, 1_000);
    return () => window.clearInterval(timer);
  }, [opened]);
  if (!shown || !now?.latest) return null;
  return <UpdateBox state={state} view={now} latest={now.latest} />;
}

/** Words in a field that nothing has sent yet, whichever field it is. */
const typedSomewhere = (): boolean => {
  const at = document.activeElement;
  return (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.value !== "";
};

/** What it is doing now, in a few words. */
function doingWords(doing: NonNullable<UpdateView["doing"]>): string {
  if (doing.what === "downloads") return S.body.updateDownloads(Math.round((doing.share ?? 0) * 100));
  return {
    waits: S.body.updateWaits,
    copies: S.body.updateCopies,
    checks: S.body.updateChecks,
    restarts: S.body.updateRestarts,
  }[doing.what];
}

/** Until the town is copied nothing of this version was touched. */
const canStop = (doing: NonNullable<UpdateView["doing"]>): boolean =>
  doing.what === "waits" || doing.what === "downloads" || doing.what === "checks";

function UpdateBox({
  state,
  view: now,
  latest,
}: {
  state: WorldState;
  view: UpdateView;
  latest: NonNullable<UpdateView["latest"]>;
}) {
  const main = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  const hide = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  /** Not now, Hide, Escape and a press beside it: it opens by itself again when the app does. What it was doing goes on. */
  const close = (): void => {
    open = false;
    globalThis.sessionStorage?.setItem(LATER_KEY, latest.version);
    changed();
  };
  /** Never again for this version, nor the line in the menu. Settings, Updates still has it. */
  const skip = (): void => {
    close();
    void api.setSetting("update.notNow", latest.version);
  };
  /** Stops it: nothing of this version was touched yet. */
  const cancel = async (): Promise<void> => {
    const result = await api.updateStop();
    if (failed(result)) return void read();
    take(result.update);
    close();
    say(S.body.updateStopped);
  };
  const playing = roundOn(state);
  const start = async (): Promise<void> => {
    setError(null);
    const result = await api.updateStart();
    if (failed(result)) return setError(result.reason);
    take(result.update);
    if (playing) {
      close();
      say(S.body.updateAfterSaid);
    }
  };
  const doing = now.doing;
  const busy = doing !== null;
  // The button that was pressed goes as it begins.
  useEffect(() => {
    if (busy) hide.current?.focus();
  }, [busy]);
  const bad = doing ? null : quotes(error ?? now.problem ?? "") || null;
  return (
    <Dialog className="upd" labelledBy="update-title" first={main} onCancel={close}>
      <h2 id="update-title">
        {doing ? S.headings.updatingTo(latest.version) : S.headings.updateReady(latest.version)}
      </h2>
      {latest.notes.length > 0 ? (
        <ul className="what">
          {latest.notes.map((n) => (
            <li key={n}>
              <Ic of={Check} />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {bad ? (
        <p className="bad" role="alert">
          {bad}
        </p>
      ) : (
        <p role="status">
          {doing
            ? doingWords(doing)
            : !now.packed
              ? S.body.updateByPage
              : playing
                ? S.body.updateRoundFirst
                : S.body.updateKeeps}
        </p>
      )}
      {doing ? (
        <div className="note1">
          <Bar gold at={doing.what === "downloads" ? (doing.share ?? 0) * 100 : 100} />
        </div>
      ) : null}
      <div className="acts1">
        {doing ? (
          canStop(doing) ? (
            <button type="button" className="btn bare first" onClick={() => void cancel()}>
              {S.buttons.cancel}
            </button>
          ) : null
        ) : (
          <button type="button" className="btn bare first" onClick={skip}>
            {S.buttons.updateSkip}
          </button>
        )}
        <button type="button" className="btn" ref={hide} onClick={close}>
          {doing ? S.buttons.updateHide : S.buttons.updateNotNow}
        </button>
        {!now.packed ? (
          <a className="btn gold" ref={main} href={now.page} target="_blank" rel="noreferrer" onClick={close}>
            {S.buttons.openDownloads}
          </a>
        ) : doing ? null : (
          <button type="button" className="btn gold" ref={main} onClick={() => void start()}>
            {bad ? S.buttons.tryAgain : playing ? S.buttons.updateAfter : S.buttons.updateNow}
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** The version the menu speaks of: a newer one that wasn't skipped, or any that is on its way. */
export function useOffered(state: WorldState | undefined): UpdateView | null {
  const now = useUpdate();
  if (!now?.latest) return null;
  return now.doing || state?.settings["update.notNow"] !== now.latest.version ? now : null;
}

/** "New version" as the last line of the menu, under Settings, so that nothing moves as it comes. It opens the box. */
export function UpdateLine({ state }: { state: WorldState }) {
  const now = useOffered(state);
  if (!now?.latest) return null;
  return (
    <li>
      <button type="button" title={S.labels.newVersion} onClick={showUpdate}>
        <Ic of={CircleArrowUp} />
        <span>{S.labels.newVersion}</span>
        <span className="end num">
          {now.doing?.what === "downloads"
            ? S.body.updateShare(Math.round((now.doing.share ?? 0) * 100))
            : now.latest.version}
        </span>
      </button>
    </li>
  );
}

/** Settings, Updates: the version, looking now, being told, and the way back to the version before. */
export function UpdateRows({ state }: { state: WorldState }) {
  const now = useUpdate();
  const [looking, setLooking] = useState(false);
  const [looked, setLooked] = useState(false);
  /** Still on the page: an answer that comes after the person left opens nothing in the middle of something else. */
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => {
    if (now === null) void read();
  }, [now]);
  if (now === null)
    return (
      <SetGroup>
        <SetRow name={S.headings.updates} note={S.body.noUpdatesHere} />
      </SetGroup>
    );
  const look = async (): Promise<void> => {
    if (looking) return;
    setLooking(true);
    const result = await api.updateLook();
    setLooking(false);
    setLooked(true);
    if (failed(result)) return;
    take(result.update);
    // Whoever pressed asked for it: a new version opens its box, "1.0.5 is out" beside the button was overlooked (decision 659).
    if (result.update?.latest && here.current && document.querySelector(OPEN_BOX) === null) showUpdate();
  };
  const back = async (): Promise<void> => {
    if (!now.back) return;
    const { version, copyAt } = now.back;
    const sure = await confirmAction({
      title: S.headings.goBackAsk(version),
      body: S.body.goBackIs,
      confirm: S.buttons.goBackIt,
      cancel: S.buttons.cancel,
      final: true,
    });
    if (!sure) return;
    const result = await api.updateBack(false);
    if (!failed(result)) return say(S.body.updateRestarts);
    if (!("copyAt" in result) || copyAt === null) return say(result.reason);
    // The old version can't read what the newer one wrote.
    const withCopy = await confirmAction({
      title: S.headings.goBackCopyAsk,
      body: S.body.goBackCopy(version, `${formatDay(copyAt)}, ${formatClock(copyAt)}`),
      confirm: S.buttons.useCopy,
      cancel: S.buttons.cancel,
    });
    if (!withCopy) return;
    const again = await api.updateBack(true);
    say(failed(again) ? again.reason : S.body.updateRestarts);
  };
  const cannot = !looking && !now.doing && looked && now.failed;
  const note = now.doing
    ? doingWords(now.doing)
    : looking
      ? S.labels.checking
      : now.latest
        ? S.body.updateOut(now.latest.version)
        : now.askedAt !== null && !now.failed
          ? S.body.newestHere
          : null;
  // Said alone: beside "1.0.4 is out" the two stood in each other's way.
  const failedLast = now.problem && !now.doing ? quotes(now.problem) : null;
  return (
    <>
      <SetGroup>
        <SetRow
          name={S.body.versionIs(now.version)}
          // An app that can't update can't get its own repair either: there is a way on by hand (decision 658).
          note={
            cannot || failedLast ? (
              <a className="link" href={now.page} target="_blank" rel="noreferrer">
                {S.buttons.openDownloads}
              </a>
            ) : null
          }
          bad={cannot ? S.body.updateNotAsked : failedLast}
        >
          {/* Beside the button whose answer it is: in the middle of the line nobody took it for that (the owner, 2026-12-27). */}
          {cannot || failedLast ? null : (
            <span className="mark" role="status">
              {note}
            </span>
          )}
          <button type="button" className="btn" onClick={() => (now.latest ? showUpdate() : void look())}>
            {now.latest ? S.buttons.seeNew : S.buttons.checkNow}
          </button>
        </SetRow>
        <SwitchSetting
          settingKey="update.tell"
          name={S.labels.tellNew}
          note={S.body.tellNewIs}
          on={state.settings["update.tell"] !== false}
        />
        {now.back ? (
          <SetRow name={S.body.versionBefore(now.back.version)} note={S.body.versionBeforeIs}>
            <button type="button" className="btn" onClick={() => void back()}>
              {S.buttons.goBackTo(now.back.version)}
            </button>
          </SetRow>
        ) : null}
      </SetGroup>
      <p className="st own1">{S.body.ownApp}</p>
    </>
  );
}
