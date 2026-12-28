/**
 * What a frame costs the graphics card, from the card's own timer
 * (`EXT_disjoint_timer_query_webgl2`). No three.js here: it takes the bare context.
 *
 * The town used to find a frame's cost by drawing frames back to back and reading one pixel after
 * each, which makes the page wait for the card. Measured on 2026-12-20 that reads wrong in two
 * ways. While anything on the page animates (the loading line's spinner did), every wait ends on
 * the screen's refresh, so a frame "cost" 16.6 ms on a 120 Hz screen whatever was drawn, and
 * Automatic stepped down to the lowest level on a machine that draws the middle one in 8. And the
 * read itself costs about 3 ms. The card's timer says how long the frame's own commands took, is
 * not held to the refresh, and does not make the page wait: the answer comes a few frames later.
 */

/** The parts of a WebGL 2 context this needs, so a test can stand in for one. */
export interface TimerContext {
  getExtension(name: string): unknown;
  createQuery(): unknown;
  deleteQuery(query: unknown): void;
  beginQuery(target: number, query: unknown): void;
  endQuery(target: number): void;
  getQueryParameter(query: unknown, name: number): unknown;
  getParameter(name: number): unknown;
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
}

interface TimerExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/** Frames still waiting for their answer before the oldest is given up: a card that never answers must not fill memory. */
const MOST_WAITING = 96;

export class FrameTimer {
  private readonly waiting: unknown[] = [];
  private open: unknown | null = null;

  private constructor(
    private readonly gl: TimerContext,
    private readonly ext: TimerExtension,
  ) {}

  /** A timer for this context, or null where the browser has none (Safari; Firefox by default). */
  static for(gl: TimerContext): FrameTimer | null {
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExtension | null;
    return ext ? new FrameTimer(gl, ext) : null;
  }

  /** Before a frame's first command. One frame at a time: a second begin before the end is ignored. */
  begin(): void {
    if (this.open !== null) return;
    const query = this.gl.createQuery();
    if (query === null) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.open = query;
  }

  /** After a frame's last command. */
  end(): void {
    if (this.open === null) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.waiting.push(this.open);
    this.open = null;
    while (this.waiting.length > MOST_WAITING) this.gl.deleteQuery(this.waiting.shift());
  }

  /** Frames timed and not yet answered. */
  get pending(): number {
    return this.waiting.length;
  }

  /**
   * The cost in milliseconds of each frame the card has answered for since the last call, oldest
   * first. Call it from a later task than the frames: answers never arrive in the task that asked.
   * A frame timed across a break in the card's clock (it says so: "disjoint") is dropped.
   */
  read(): number[] {
    const out: number[] = [];
    const broken = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) === true;
    while (this.waiting.length > 0) {
      const query = this.waiting[0];
      if (this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE) !== true) break;
      const ns = Number(this.gl.getQueryParameter(query, this.gl.QUERY_RESULT));
      this.gl.deleteQuery(query);
      this.waiting.shift();
      if (!broken && Number.isFinite(ns)) out.push(ns / 1e6);
    }
    return out;
  }

  /** Give up on every frame still waiting. */
  clear(): void {
    if (this.open !== null) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.gl.deleteQuery(this.open);
      this.open = null;
    }
    for (const query of this.waiting.splice(0)) this.gl.deleteQuery(query);
  }
}
