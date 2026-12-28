import { TriangleAlert } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { overLimit } from "../fieldlimit";
import { plainReason, S } from "../strings";
import { Ic } from "./kit";
import { NOTICE_MS } from "./leaves";

/**
 * A short line that something was done: "Saved.", "Leon Fischer now works at Claude Tower." (the
 * playtest of 2026-12-22: hiring, moving, saving a setting and founding a tower changed something out
 * of view and said nothing, and two testers pressed again). One at a time, at the foot of the window,
 * for six seconds; what it says is on the page as well, so missing it loses nothing.
 */
/** What the line can lead to or take back: one press, then the line goes. */
export interface SaidDo {
  label: string;
  run: () => void;
  /** Where it leads: once there, the line has nothing left to offer. */
  to?: string;
}
let line: { text: string; n: number; at: number; act?: SaidDo | undefined } | null = null;
let count = 0;
const listeners = new Set<() => void>();
const changed = (): void => {
  for (const l of listeners) l();
};
const SAID_MS = 6000;
/** A line longer than this has two or more things in it, and takes longer to read. */
const LONG = 70;
const MOST = 120;
/** What is said together with a step to another page is said there. */
const WITH_THE_STEP = 400;

/** What a line has room for: whole sentences, as many as fit, and never what a provider sent back in brackets. */
export function shortSaid(text: string): string {
  const plain = plainReason(text);
  if (plain.length <= MOST) return plain;
  // A dot inside a word is no end: "Idea Tryouts.cmd" was cut there, and the line began at "cmd" (22).
  const sentences = plain.match(/.+?[.!?]+(?=\s|$)/gs) ?? [plain];
  let out = "";
  for (const s of sentences) {
    if (out !== "" && out.length + s.length > MOST) break;
    out += s;
  }
  return out.trim();
}

export function say(text: string, act?: SaidDo): void {
  count += 1;
  line = { text: shortSaid(text), n: count, at: performance.now(), act };
  changed();
}

/** Takes a line away that isn't true any more: "Shed-Watch rejected" stood there after the idea had been taken back. */
export function unsay(text: string): void {
  if (line?.text !== shortSaid(text)) return;
  line = null;
  changed();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * What is wrong and goes on being wrong, at the foot of every page and of the town, for as long as it is true. The first
 * sentence says what it is, the rest what that means. It looked like any other line, and stood where the running round does
 * (the owner, 2026-12-27).
 */
export function Warning({ says }: { says: string }) {
  const at = says.search(/[.!?] /);
  const what = at < 0 ? says : says.slice(0, at + 1);
  return (
    <div className="toast stays" role="alert">
      <Ic of={TriangleAlert} />
      <span>
        <b>{what.replace(/\.$/, "")}</b>
        {at < 0 ? null : <span>{says.slice(at + 2)}</span>}
      </span>
    </div>
  );
}

/** Where it shows, once for the page. Always there, so a screen reader hears what is put in it. */
export function Said() {
  const now = useSyncExternalStore(subscribe, () => line);
  useEffect(() => {
    if (!now) return;
    const timer = window.setTimeout(
      () => {
        if (line?.n !== now.n) return;
        line = null;
        changed();
      },
      now.text.length > LONG || now.act ? NOTICE_MS : SAID_MS,
    );
    return () => window.clearTimeout(timer);
  }, [now]);
  useEffect(() => {
    // On another page the line has nothing left to say, and lay over a name there (three testers, 2026-12-27). One that can be
    // taken back stays its time: Undo is wanted after the next idea is open as well.
    const there = (): void => {
      if (!line || (line.act && !line.act.to)) return;
      if (location.hash !== line.act?.to && performance.now() - line.at < WITH_THE_STEP) return;
      line = null;
      changed();
    };
    window.addEventListener("hashchange", there);
    return () => window.removeEventListener("hashchange", there);
  }, []);
  // A field takes no more than its limit: said here, for every field at once, as letters are lost. Before the
  // field changes: afterwards a full field says nothing, and what a paste lost can't be counted.
  useEffect(() => {
    const full = (e: InputEvent): void => {
      const at = e.target;
      if (!(at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement)) return;
      const incoming = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
      const lost = overLimit({
        length: at.value.length,
        selected: Math.abs((at.selectionEnd ?? 0) - (at.selectionStart ?? 0)),
        incoming: incoming.length,
        max: at.maxLength,
      });
      if (lost === 0) return;
      const text = lost > 1 ? S.body.fieldCut(at.maxLength, lost) : S.body.fieldFull(at.maxLength);
      if (line?.text !== text) say(text);
    };
    document.addEventListener("beforeinput", full);
    return () => document.removeEventListener("beforeinput", full);
  }, []);
  return (
    <div role="status">
      {now ? (
        <div key={now.n} className="toast" data-over-town="">
          <span>{now.text}</span>
          {now.act ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                const act = now.act;
                line = null;
                changed();
                act?.run();
              }}
            >
              {now.act.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
