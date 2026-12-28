/**
 * A probe of what moves in the town, frame by frame, and the checks read from it (research 60).
 * No three.js: the scooter component records each frame's scooters while a probe runs (in a
 * development build, `town3dProbe(seconds)` in the page), and these pure functions say whether
 * anything popped, blinked, overlapped or passed another in its lane. Screenshots miss faults that
 * last one frame; numbers do not.
 */

/** One scooter as drawn in one frame, in grid cells. */
export interface ProbeRide {
  id: string;
  x: number;
  y: number;
  /** Which way it faces. */
  dx: number;
  dy: number;
  /** How solid it is drawn, 0 to 1. */
  alpha: number;
  /** Where it is in its delivery: on the drive, riding, parked in its stall, handing over, going. */
  phase: "line" | "riding" | "parked" | "handing" | "going";
  /** Out in its lane on the road (not turning in to its stall, not off the road). */
  lane: boolean;
  /** How far up the kerb it stands, 0 on the road to 1 on a forecourt; absent in older recordings. */
  up?: number;
}

export interface ProbeFrame {
  /** Milliseconds, by the page's clock. */
  t: number;
  rides: ProbeRide[];
}

/** A scooter's footprint, in cells: 0.30 long and 0.14 wide. */
export const SCOOTER_HALF_LONG = 0.15;
export const SCOOTER_HALF_WIDE = 0.07;
/** The least air between two scooters, in cells: each box is grown by half of it all round. */
export const CLEARANCE = 0.03;
/** A step longer than this many times a scooter's usual speed allows, and longer than `POP_CELLS`, is a pop. */
export const POP_FACTOR = 4;
export const POP_CELLS = 0.35;
/**
 * The fastest anything rides, in cells a millisecond (a scooter's top speed, 5 cells a second, and
 * a tenth over): a step no longer than this covers in the frame's own time is never a pop, however
 * still the scooter stood before (a long frame carries it further).
 */
export const TOP_SPEED = 0.0055;
/** A scooter that goes and comes back within this long has blinked, in milliseconds. */
export const BLINK_MS = 300;
/** Two scooters are in one lane when they face within this of the same way and are this near its line. */
const SAME_WAY = 0.7;
const LANE_WIDE = 0.2;

export interface Placed {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/** The four corners of a scooter's box, grown by `grow` all round, in cells. */
export function boxCorners(p: Placed, grow = 0): Array<{ x: number; y: number }> {
  const l = SCOOTER_HALF_LONG + grow;
  const w = SCOOTER_HALF_WIDE + grow;
  // Its side: the right of the way it faces.
  const sx = -p.dy;
  const sy = p.dx;
  return [
    { x: p.x + p.dx * l + sx * w, y: p.y + p.dy * l + sy * w },
    { x: p.x + p.dx * l - sx * w, y: p.y + p.dy * l - sy * w },
    { x: p.x - p.dx * l - sx * w, y: p.y - p.dy * l - sy * w },
    { x: p.x - p.dx * l + sx * w, y: p.y - p.dy * l + sy * w },
  ];
}

/**
 * Whether two scooters' boxes, each grown by half of `CLEARANCE` all round, meet: the separating
 * axis test on two rectangles (each one's two edge directions).
 */
export function boxesMeet(a: Placed, b: Placed, clearance = CLEARANCE): boolean {
  const ca = boxCorners(a, clearance / 2);
  const cb = boxCorners(b, clearance / 2);
  for (const axis of [
    { x: a.dx, y: a.dy },
    { x: -a.dy, y: a.dx },
    { x: b.dx, y: b.dy },
    { x: -b.dy, y: b.dx },
  ]) {
    let aMin = Number.POSITIVE_INFINITY;
    let aMax = Number.NEGATIVE_INFINITY;
    let bMin = Number.POSITIVE_INFINITY;
    let bMax = Number.NEGATIVE_INFINITY;
    for (const c of ca) {
      const d = c.x * axis.x + c.y * axis.y;
      aMin = Math.min(aMin, d);
      aMax = Math.max(aMax, d);
    }
    for (const c of cb) {
      const d = c.x * axis.x + c.y * axis.y;
      bMin = Math.min(bMin, d);
      bMax = Math.max(bMax, d);
    }
    if (aMax <= bMin || bMax <= aMin) return false;
  }
  return true;
}

/**
 * Which of two scooters in one lane is in front: 1 when `b` is ahead of `a`, -1 when behind, null
 * when they are not in one lane (facing other ways, or side by side across it).
 */
export function laneOrder(a: Placed, b: Placed): 1 | -1 | null {
  if (a.dx * b.dx + a.dy * b.dy < SAME_WAY) return null;
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  if (Math.abs(rx * a.dy - ry * a.dx) > LANE_WIDE) return null;
  return rx * a.dx + ry * a.dy > 0 ? 1 : -1;
}

export interface ProbeReport {
  frames: number;
  /** Pairs of drawn scooters whose boxes, with `CLEARANCE` between them, meet in one frame. */
  overlaps: Array<{ t: number; a: string; b: string; phases: string }>;
  /** One scooter passing another in their lane: their order changed from one frame to the next. */
  passes: Array<{ t: number; a: string; b: string }>;
  /** Steps far longer than the scooter's usual speed allows in that frame's time. */
  pops: Array<{ t: number; id: string; step: number }>;
  /** Scooters not drawn for under `BLINK_MS` between two frames they were drawn in. */
  blinks: Array<{ t: number; id: string; gone: number }>;
  /** Frame times: the 95th and 99th percentiles and the count over 50 ms. */
  frameMs: { p95: number; p99: number; over50: number };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i] as number;
}

/** What a run of frames shows: overlaps, passes, pops, blinks and frame times. */
export function readProbe(frames: readonly ProbeFrame[]): ProbeReport {
  const overlaps: ProbeReport["overlaps"] = [];
  const passes: ProbeReport["passes"] = [];
  const pops: ProbeReport["pops"] = [];
  const blinks: ProbeReport["blinks"] = [];
  const gaps: number[] = [];
  const speeds = new Map<string, number[]>();
  const last = new Map<string, { t: number; x: number; y: number }>();
  let order = new Map<string, 1 | -1>();
  for (let f = 0; f < frames.length; f++) {
    const frame = frames[f] as ProbeFrame;
    const before = frames[f - 1];
    if (before) gaps.push(frame.t - before.t);
    const drawn = frame.rides.filter((r) => r.alpha > 0);
    const next = new Map<string, 1 | -1>();
    for (let i = 0; i < drawn.length; i++)
      for (let j = i + 1; j < drawn.length; j++) {
        const a = drawn[i] as ProbeRide;
        const b = drawn[j] as ProbeRide;
        if (boxesMeet(a, b)) overlaps.push({ t: frame.t, a: a.id, b: b.id, phases: `${a.phase}/${b.phase}` });
        if (!a.lane || !b.lane) continue;
        // Keyed by the pair in one order, whatever order the frame lists them in.
        const [p, q] = a.id < b.id ? [a, b] : [b, a];
        const o = laneOrder(p, q);
        if (o === null) continue;
        const key = `${p.id}|${q.id}`;
        const was = order.get(key);
        if (was !== undefined && was !== o) passes.push({ t: frame.t, a: p.id, b: q.id });
        next.set(key, o);
      }
    order = next;
    for (const r of frame.rides) {
      const was = last.get(r.id);
      if (was) {
        // Drawn again after a gap of under BLINK_MS: it blinked.
        if (before && !before.rides.some((x) => x.id === r.id) && frame.t - was.t < BLINK_MS)
          blinks.push({ t: frame.t, id: r.id, gone: frame.t - was.t });
        const dt = Math.max(1, frame.t - was.t);
        // Its usual speed is read while it moves: one that stood in its stall for most of the run
        // still has a usual speed on the road.
        const speed = Math.hypot(r.x - was.x, r.y - was.y) / dt;
        const list = speeds.get(r.id) ?? [];
        if (speed > 1e-4) list.push(speed);
        speeds.set(r.id, list);
      }
      last.set(r.id, { t: frame.t, x: r.x, y: r.y });
    }
  }
  // A pop is a step far longer than that scooter's usual speed covers in the frame's own time.
  for (let f = 1; f < frames.length; f++) {
    const frame = frames[f] as ProbeFrame;
    const before = frames[f - 1] as ProbeFrame;
    const dt = Math.max(1, frame.t - before.t);
    for (const r of frame.rides) {
      const was = before.rides.find((x) => x.id === r.id);
      if (!was) continue;
      const step = Math.hypot(r.x - was.x, r.y - was.y);
      const list = [...(speeds.get(r.id) ?? [])].sort((a, b) => a - b);
      const usual = percentile(list, 50) * dt;
      if (step > POP_CELLS && step > usual * POP_FACTOR && step > TOP_SPEED * dt)
        pops.push({ t: frame.t, id: r.id, step });
    }
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    frames: frames.length,
    overlaps,
    passes,
    pops,
    blinks,
    frameMs: {
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      over50: gaps.filter((g) => g > 50).length,
    },
  };
}

/** One moment a scooter's ride was not smooth: what changed, by how much, and where in its delivery. */
export interface Jolt {
  t: number;
  id: string;
  phase: ProbeRide["phase"];
  kind: "speed" | "turn" | "climb";
  /** Cells a second gained or lost in one frame; radians turned in one frame; kerb heights climbed in one frame. */
  by: number;
}

export interface MotionReport {
  /** The hardest change of speed seen, in cells a second each second, and the fastest turn, in radians a second. */
  hardest: { accel: number; turn: number; climb: number };
  jolts: Jolt[];
}

/** A change of speed in one frame that reads as a jerk, in cells a second: a scooter tops out at 5. */
export const JOLT_SPEED = 1.2;
/** A turn in one frame, in radians, that reads as a snap (a quarter turn takes a scooter many frames). */
export const JOLT_TURN = 0.45;
/** A climb or drop in one frame, as a share of the kerb's height: a ramp is ridden over many frames. */
export const JOLT_CLIMB = 0.34;
/** Under this speed, in cells a second, a scooter is standing and its heading is not read. */
const MOVING = 0.4;

/**
 * Whether the scooters rode smoothly down the ramp and into the road: a frame where one gains or loses speed at a jerk,
 * turns at a snap, or steps up or down the kerb instead of riding the ramp. `readProbe` finds
 * what is wrong between scooters; this finds what is wrong in one scooter's own ride. Frames more
 * than 50 ms apart are not judged: a long frame carries everything further.
 */
export function readMotion(frames: readonly ProbeFrame[]): MotionReport {
  const jolts: Jolt[] = [];
  const hardest = { accel: 0, turn: 0, climb: 0 };
  const was = new Map<string, { t: number; r: ProbeRide; speed: number | null }>();
  for (const frame of frames) {
    for (const r of frame.rides) {
      const last = was.get(r.id);
      let speed: number | null = null;
      if (last && frame.t > last.t && frame.t - last.t <= 50) {
        const dt = (frame.t - last.t) / 1000;
        speed = Math.hypot(r.x - last.r.x, r.y - last.r.y) / dt;
        if (last.speed !== null) {
          const change = speed - last.speed;
          hardest.accel = Math.max(hardest.accel, Math.abs(change) / dt);
          if (Math.abs(change) > JOLT_SPEED)
            jolts.push({ t: frame.t, id: r.id, phase: r.phase, kind: "speed", by: change });
        }
        if (speed > MOVING) {
          const turn = Math.abs(
            Math.atan2(last.r.dx * r.dy - last.r.dy * r.dx, last.r.dx * r.dx + last.r.dy * r.dy),
          );
          hardest.turn = Math.max(hardest.turn, turn / dt);
          if (turn > JOLT_TURN) jolts.push({ t: frame.t, id: r.id, phase: r.phase, kind: "turn", by: turn });
        }
        if (r.up !== undefined && last.r.up !== undefined) {
          const climb = r.up - last.r.up;
          hardest.climb = Math.max(hardest.climb, Math.abs(climb) / dt);
          if (Math.abs(climb) > JOLT_CLIMB)
            jolts.push({ t: frame.t, id: r.id, phase: r.phase, kind: "climb", by: climb });
        }
      }
      was.set(r.id, { t: frame.t, r, speed });
    }
  }
  return { hardest, jolts };
}

/** The frames being recorded, if a probe is running, and until when. */
let recording: { until: number; frames: ProbeFrame[]; done: (r: { frames: ProbeFrame[] }) => void } | null =
  null;

/** Start recording for `ms` milliseconds from `now`; the promise gives the frames when it ends. */
export function startProbe(now: number, ms: number): Promise<{ frames: ProbeFrame[] }> {
  return new Promise((done) => {
    recording = { until: now + ms, frames: [], done };
  });
}

/** Whether a probe is recording: the scooter component only builds a frame when one is. */
export function probing(): boolean {
  return recording !== null;
}

/** Add one frame to a running probe; ends it when its time is up. */
export function recordProbe(frame: ProbeFrame): void {
  if (!recording) return;
  recording.frames.push(frame);
  if (frame.t >= recording.until) {
    const r = recording;
    recording = null;
    r.done({ frames: r.frames });
  }
}
