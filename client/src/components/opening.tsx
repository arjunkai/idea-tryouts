import { useEffect, useRef, useState } from "react";
import { type Rung, ring, wake } from "../sound";
import { S } from "../strings";

/**
 * The app opening (the owner, 2026-12-22 and 23; decisions 510, 514): the logo comes up, makes room for its
 * name, which comes a letter at a time, and its two windows, which look like eyes, blink twice. One movement of three seconds
 * with no wait in it, while the town is built behind; then it lifts off the finished town. Once for each
 * window opened, not on a reload or on coming back from the dashboard, nor in a window that began on a page (660). Escape ends
 * it; a stray press does not.
 *
 * What keeps it smooth: the rest of the page is not painted until the last blink (`onSettled`), since
 * painting it held the graphics card for 0.4 s; and only transform and opacity move, the two things that do
 * not wait for the page's own work. Should the town need longer, the logo waits for it at the end, where
 * nothing is moving.
 */
const SEEN = "agentCity.opened";
/** From the start of an eye's movement to its first being shut: 12% of the blink's 960 ms (styles.css). */
const FIRST_SHUT_MS = 115;
/** When the logo sets off and when the eyes begin to blink (styles.css), should the browser not say. */
const LOGO_AT_MS = 150;
const BLINK_AT_MS = 2050;
/** The first letter comes when the logo has gone by its place, the rest close behind. */
const LETTERS_MS = 1190;
const LETTER_MS = 34;
/** A town that needs longer than this after the last blink is not waited for: the page says it is loading. */
const PATIENCE_MS = 3000;
/** An end that is never told (a browser that drops the event) comes by itself. */
const GIVE_UP_MS = 4500;
/** Under reduced motion there is only the logo, for long enough to be read. */
const STILL_MS = 900;

/** Moving; standing still for the town; lifting; over. */
type Phase = "playing" | "waiting" | "leaving" | "gone";

/** Whether this window has had its opening, or can't be asked: better none than one on every page. */
export function openingSeen(): boolean {
  try {
    return sessionStorage.getItem(SEEN) !== null;
  } catch {
    return true;
  }
}

/** This window is past its opening: it was shown, or the person is on a page already (`townahead.ts`). */
export function openingOver(): void {
  try {
    sessionStorage.setItem(SEEN, "1");
  } catch {
    // `openingSeen` says no opening then, so it can't come round again.
  }
}

/** One line in the server's log (`data/app.log`) for each opening: whether its notes were set, since only the owner can hear them. */
function noteRung(what: Rung): void {
  if (!import.meta.env.PROD) return;
  const text =
    "ahead" in what
      ? `the opening's notes were set ${what.ahead} ms ahead`
      : `the opening was silent: ${what.silent}`;
  void fetch("/api/page/note", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  }).catch(() => undefined);
}

export function Opening({
  still,
  ready,
  onStarted,
  onSettled,
  onDone,
}: {
  still: boolean;
  /** What is behind it is finished. */
  ready: boolean;
  /** It is on the screen and moving: the town may be built. */
  onStarted: () => void;
  /** The last blink is over: the page may be painted. */
  onSettled: () => void;
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>(() => (openingSeen() ? "gone" : "playing"));
  // A window opened behind others, or minimised, keeps its opening until it is looked at.
  const [held, setHeld] = useState(() => document.visibilityState !== "visible");
  const [late, setLate] = useState(false);
  const eye = useRef<HTMLDivElement | null>(null);
  const silence = useRef<() => void>(() => undefined);
  const told = useRef({ onStarted, onSettled, onDone });
  told.current = { onStarted, onSettled, onDone };
  useEffect(() => {
    if (!held) return;
    const look = (): void => setHeld(document.visibilityState !== "visible");
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [held]);
  useEffect(() => {
    if (phase !== "playing") return;
    if (held) {
      // Nothing to see yet, so nothing to keep smooth.
      told.current.onStarted();
      return;
    }
    let frame = requestAnimationFrame(() => {
      if (!still) void wake();
      frame = requestAnimationFrame(() => told.current.onStarted());
    });
    const timer = window.setTimeout(() => setPhase("waiting"), still ? STILL_MS : GIVE_UP_MS);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [phase, held, still]);
  useEffect(() => {
    if (phase !== "waiting") return;
    told.current.onSettled();
    const timer = window.setTimeout(() => setLate(true), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  useEffect(() => {
    if (phase === "waiting" && (ready || late)) setPhase(still ? "gone" : "leaving");
  }, [phase, ready, late, still]);
  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("gone"), GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  useEffect(() => {
    if (phase === "gone") {
      openingOver();
      told.current.onStarted();
      told.current.onSettled();
      told.current.onDone();
      return;
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      silence.current();
      setPhase("gone");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);
  /**
   * Each note belongs to a shut eye, so it is timed by the eye's own movement: its start and delay on the
   * page's clock, not the moment some code ran (the notes fell 0.1 to 0.5 s after the blinks).
   */
  const setNotes = (): void => {
    const blink = eye.current?.getAnimations()[0];
    const delay = blink?.effect?.getComputedTiming().delay;
    // Told as the logo sets off, 150 ms in; the blink is asked for its own time, and reckoned from here should it not say.
    const began = typeof blink?.startTime === "number" ? blink.startTime : performance.now() - LOGO_AT_MS;
    const shut = began + (delay ?? BLINK_AT_MS) + FIRST_SHUT_MS;
    silence.current = ring(shut, noteRung);
  };
  if (phase === "gone") return null;
  return (
    <div
      className={`opening${still ? " opening-still" : ""}${held ? " opening-held" : ""}${phase === "leaving" ? " opening-leaving" : ""}`}
      aria-hidden="true"
      onAnimationStart={(e) => {
        if (e.animationName === "opening-tile") setNotes();
      }}
      onAnimationEnd={(e) => {
        if (e.animationName === "opening-blink") setPhase((now) => (now === "playing" ? "waiting" : now));
        if (e.animationName === "opening-out") setPhase("gone");
      }}
    >
      <div className="opening-lockup">
        <div className="opening-tile">
          <div className="opening-wall" />
          <div className="opening-roof" />
          <div className="opening-eye" ref={eye} />
          <div className="opening-eye opening-eye-right" />
        </div>
        <div className="opening-name">
          {[...S.headings.app].map((letter, i) => (
            <span key={i} style={{ animationDelay: `${LETTERS_MS + i * LETTER_MS}ms` }}>
              {letter}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
