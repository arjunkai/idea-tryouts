/**
 * The app's one sound (decision 597), with no switch for it: two
 * notes as the app opens, one for each blink, made here from plain waves (decision 511). Quiet, since loudness is what makes
 * a sound annoying (the Glasgow earcon guidelines), and with no sharp start.
 */
export interface Note {
  /** Hertz. */
  pitch: number;
  /** Seconds after the first. */
  at: number;
  /** Seconds until it has died away. */
  lasts: number;
  /** 0 to 1; nothing here goes over `LOUDEST`. */
  level: number;
}

export const LOUDEST = 0.12;
/** The gap between the opening's blinks, which its two notes fall on. */
export const BLINK_GAP = 0.48;

/** C, then the G above it: one for each blink. */
export const OPENING = [
  { pitch: 523.25, at: 0, lasts: 0.5, level: 0.1 },
  { pitch: 783.99, at: BLINK_GAP, lasts: 0.72, level: 0.1 },
] as const satisfies readonly Note[];

/** One wooden note. `level` is its loudness here, for the music, whose own fader holds the volume. */
export function strike(ctx: AudioContext, note: Note, start: number, to: AudioNode, level: number): void {
  if (level <= 0) return;
  const at = start + note.at;
  const body = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  body.frequency.value = note.pitch;
  bodyGain.gain.setValueAtTime(0.0001, at);
  bodyGain.gain.exponentialRampToValueAtTime(level, at + 0.012);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, at + note.lasts);
  // A wooden bar's overtone, two octaves up and gone at once: without it the note is a telephone's.
  const bar = ctx.createOscillator();
  const barGain = ctx.createGain();
  bar.frequency.value = note.pitch * 3.98;
  barGain.gain.setValueAtTime(level * 0.12, at);
  barGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
  body.connect(bodyGain).connect(to);
  bar.connect(barGain).connect(to);
  body.start(at);
  bar.start(at);
  body.stop(at + note.lasts + 0.05);
  bar.stop(at + 0.12);
}

/**
 * The opening's own sound card (`ring`). The browser's sound service is started first, by asking which devices there are: that
 * is waited for in the background. A card opened cold holds the page still while the service starts, 440 to 480 ms at the
 * head of the opening (a trace of 2026-12-23); opened after it, 47.
 */
let woken: Promise<AudioContext | null> | null = null;
/** Kept while the opening's notes are still to be set; nothing is waited for without an opening. */
let settling: Promise<void> = Promise.resolve();
let settled: () => void = () => undefined;
/** Nothing waits longer than this, should an opening never come to ask for its notes. */
const SETTLED_BY_MS = 2_500;
/** When the opening's notes are set, or it is known that they won't be: the town's first picture waits for it. */
export const notesSettled = (): Promise<void> => settling;

export function wake(): Promise<AudioContext | null> {
  if (woken) return woken;
  settling = new Promise((then) => {
    settled = then;
    setTimeout(then, SETTLED_BY_MS);
  });
  const open = (): AudioContext | null => {
    try {
      const ctx = new AudioContext();
      void ctx.resume().catch(() => undefined);
      return ctx;
    } catch {
      // No audio device: silence.
      return null;
    }
  };
  if (typeof AudioContext === "undefined") woken = Promise.resolve(null);
  else {
    const asked = (globalThis.navigator as Navigator | undefined)?.mediaDevices?.enumerateDevices?.();
    woken = asked ? asked.then(open, open) : Promise.resolve().then(open);
  }
  return woken;
}

/** A note later than this after what it belongs to is heard as a mistake (ITU-R BT.1359: noticed from 125 ms). */
const TOO_LATE_S = 0.1;
/**
 * The sound card's time for a moment on the page's clock, so that the note is *heard* then. The card says
 * which of its samples is leaving the speaker and when (`getOutputTimestamp`); where it can't, its stated
 * delay is taken off.
 */
export function cardTime(
  ctx: Pick<AudioContext, "currentTime" | "outputLatency" | "baseLatency"> & {
    getOutputTimestamp?: AudioContext["getOutputTimestamp"];
  },
  due: number,
  now: number,
): number {
  const out = ctx.getOutputTimestamp?.();
  if (out?.contextTime && out.performanceTime) return out.contextTime + (due - out.performanceTime) / 1000;
  return ctx.currentTime + (due - now) / 1000 - (ctx.outputLatency || ctx.baseLatency || 0);
}

/** Whether the card can say which of its samples is leaving the speaker. */
export function clockRuns(ctx: { getOutputTimestamp?: AudioContext["getOutputTimestamp"] }): boolean {
  // A browser that never says has nothing to be waited for.
  if (!ctx.getOutputTimestamp) return true;
  return (ctx.getOutputTimestamp().contextTime ?? 0) > RUN_IN_S;
}
/** What it says in its first moments is off by up to 25 ms, and before them by 95 to 310. */
const RUN_IN_S = 0.15;
const ASK_AGAIN_MS = 20;
/** This long before the moment the town need wait no longer. */
const LAST_CALL_MS = 60;

/** Only one window plays a sound; the others are told so. */
function alone(name: string, sound: () => void, taken: () => void): void {
  if (!navigator.locks) {
    sound();
    return;
  }
  void navigator.locks
    .request(`agent-city.sound.${name}`, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        taken();
        return;
      }
      sound();
      await new Promise((done) => setTimeout(done, 1500));
    })
    .catch(taken);
}

/** What became of the opening's notes, for the page's own log: set so many ms ahead, or why not. */
export type Rung =
  | { ahead: number }
  | { silent: "no sound card" | "held back" | "too late" | "another window" };

/**
 * Sets the opening's two notes to be heard with its two blinks, the first at `due` on the page's clock, and says when that is
 * done. The town's first picture waits for it (`notesSettled`): once set, the sound card plays them however busy the page is.
 *
 * The first start after a while is the slow one: with nothing played for 45 s the card's clock began 1.6 s into the page, where
 * it takes 1.1 s in a run of starts, which is why every test heard what the owner did not. So the wait has no time of its own: it
 * lasts until the notes are set, or until it is too late for them. Returns what takes them back.
 */
export function ring(due: number, told: (what: Rung) => void): () => void {
  const patience = Math.max(0, due - performance.now() - LAST_CALL_MS);
  let over = false;
  let stopped = false;
  let card: AudioContext | null = null;
  const say = (what: Rung): void => {
    if (over) return;
    over = true;
    settled();
    told(what);
  };
  const began = performance.now();
  const set = (ctx: AudioContext): void => {
    if (stopped) return;
    card = ctx;
    const close = (after: number): void =>
      void setTimeout(() => void ctx.close().catch(() => undefined), Math.max(0, after));
    const now = performance.now();
    if (now - due > TOO_LATE_S * 1000) {
      say({ silent: "too late" });
      close(0);
      return;
    }
    if (ctx.state !== "running" || !clockRuns(ctx)) {
      if (now - began > patience) say({ silent: ctx.state === "running" ? "too late" : "held back" });
      // Nothing waits any more, and the notes may still come in time.
      setTimeout(() => set(ctx), ASK_AGAIN_MS);
      return;
    }
    const at = cardTime(ctx, due, now);
    const notes = OPENING;
    for (const n of notes) strike(ctx, n, Math.max(ctx.currentTime + 0.005, at), ctx.destination, n.level);
    say({ ahead: Math.round(due - now) });
    close(due - now + Math.max(...notes.map((n) => n.at + n.lasts)) * 1000 + 700);
  };
  const late = setTimeout(() => say({ silent: "no sound card" }), patience);
  alone(
    "opening",
    () =>
      void wake().then((ctx) => {
        woken = null;
        if (ctx) set(ctx);
        else say({ silent: "no sound card" });
        clearTimeout(late);
      }),
    () => say({ silent: "another window" }),
  );
  return () => {
    stopped = true;
    void card?.close().catch(() => undefined);
  };
}
