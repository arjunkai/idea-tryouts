import type { WorldState } from "@agent-city/shared";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, failed, type UpdateView } from "../api";
import { formatClock, formatDay } from "../format";
import { S } from "../strings";
import { anyDirty } from "../unsaved";
import { mayOpen, OPEN_BOX, wasWelcomed } from "../updatebox";
import { confirmAction } from "./confirm";
import { Dialog } from "./dialog";
import { Bar, Ic } from "./kit";
import { say } from "./said";
import { SetRow, SwitchSetting } from "./settingrow";

/**
 * A new version (decision 584): one box for each, at a quiet moment, then only the words in the menu; Settings, Updates; and a
 * line once it is there. What the server knows is read here for every part of the page at once.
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

const roundOn = (state: WorldState): boolean =>
  state.autoplay.on || state.rounds[state.currentRoundId ?? ""]?.status === "running";

/** Reads what is new, opens the box when it may, and holds it. One for the town, one for the pages; never both at once. */
export function UpdateHost({ state, opened }: { state: WorldState; opened: boolean }) {
  const now = useUpdate();
  const shown = useOpen();
  const keyAt = useRef(performance.now());
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    void read();
    // The server asks GitHub a moment after it starts, then once a day; what it is doing changes by the second.
    const slow = window.setInterval(() => void read(), 60_000);
    const soon = window.setTimeout(() => void read(), 10_000);
    const onKey = (): void => {
      keyAt.current = performance.now();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearInterval(slow);
      window.clearTimeout(soon);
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
      if (open || view === null || view.doing) return;
      const may = mayOpen({
        newest: view.latest?.version ?? null,
        notNow: s.settings["update.notNow"],
        opened,
        welcomed: wasWelcomed(s.settings),
        playedOne: Object.values(s.rounds).some((r) => r.status === "finished"),
        playing: roundOn(s),
        typing: anyDirty() || typedSomewhere(),
        boxOpen: document.querySelector(OPEN_BOX) !== null,
        sinceKey: performance.now() - keyAt.current,
        inFront: document.visibilityState === "visible" && document.hasFocus(),
      });
      if (may) showUpdate();
    };
    const timer = window.setInterval(look, 3_000);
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
  const [error, setError] = useState<string | null>(null);
  /** Not now, Escape and a press beside it: it never opens by itself again for this version. */
  const close = (): void => {
    open = false;
    changed();
    if (state.settings["update.notNow"] !== latest.version)
      void api.setSetting("update.notNow", latest.version);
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
  const bad = now.doing ? null : (error ?? now.problem);
  return (
    <Dialog labelledBy="update-title" first={main} onCancel={close}>
      <h2 id="update-title">{S.headings.updateReady(latest.version)}</h2>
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
          {now.doing
            ? doingWords(now.doing)
            : !now.packed
              ? S.body.updateByPage
              : playing
                ? S.body.updateRoundFirst
                : S.body.updateKeeps}
        </p>
      )}
      {now.doing ? (
        <div className="note1">
          <Bar gold at={now.doing.what === "downloads" ? (now.doing.share ?? 0) * 100 : 100} />
        </div>
      ) : null}
      <div className="acts1">
        <button type="button" className="btn" onClick={close}>
          {S.buttons.updateNotNow}
        </button>
        {!now.packed ? (
          <a className="btn gold" ref={main} href={now.page} target="_blank" rel="noreferrer" onClick={close}>
            {S.buttons.openDownloads}
          </a>
        ) : now.doing ? null : (
          <button type="button" className="btn gold" ref={main} onClick={() => void start()}>
            {bad ? S.buttons.tryAgain : playing ? S.buttons.updateAfter : S.buttons.updateNow}
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** "New version" in the menu, from Not now until it is there. */
export function UpdateWords() {
  const now = useUpdate();
  if (!now?.latest) return null;
  return (
    <button type="button" className="word link" onClick={showUpdate}>
      {S.labels.newVersion}
    </button>
  );
}

/** Settings, Updates: the version, looking now, being told, and the way back to the version before. */
export function UpdateRows({ state }: { state: WorldState }) {
  const now = useUpdate();
  const [looking, setLooking] = useState(false);
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (now === null) void read();
  }, [now]);
  if (now === null) return <SetRow name={S.headings.updates} note={S.body.noUpdatesHere} />;
  const look = async (): Promise<void> => {
    if (looking) return;
    setLooking(true);
    const result = await api.updateLook();
    setLooking(false);
    setLooked(true);
    if (!failed(result)) take(result.update);
  };
  const back = async (): Promise<void> => {
    if (!now.back) return;
    const { version, copyAt } = now.back;
    const sure = await confirmAction({
      title: S.headings.goBackAsk(version),
      body: S.body.goBackIs,
      confirm: S.buttons.goBackIt,
      cancel: S.buttons.keepVersion,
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
      cancel: S.buttons.keepVersion,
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
  return (
    <>
      <SetRow
        name={S.body.versionIs(now.version)}
        note={cannot ? null : <span role="status">{note}</span>}
        bad={cannot ? S.body.updateNotAsked : now.problem && !now.doing ? now.problem : null}
      >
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
      <p className="st own1">{S.body.ownApp}</p>
    </>
  );
}
