import { describe, expect, it } from "vitest";
import { boxesMeet, laneOrder, type ProbeFrame, type ProbeRide, readMotion, readProbe } from "./probe";

const ride = (id: string, x: number, y = 0, alpha = 1, dx = 1, dy = 0): ProbeRide => ({
  id,
  x,
  y,
  dx,
  dy,
  alpha,
  phase: "riding",
  lane: true,
});

describe("the probe of what moves", () => {
  it("finds two scooters' boxes meeting, faint or not, and not two with air between them", () => {
    const frames: ProbeFrame[] = [
      { t: 0, rides: [ride("a", 0), ride("b", 1)] },
      { t: 33, rides: [ride("a", 0.1), ride("b", 0.2)] },
      { t: 66, rides: [ride("a", 0.2), ride("b", 0.3, 0, 0.2)] },
    ];
    const r = readProbe(frames);
    expect(r.overlaps.map((o) => o.t)).toEqual([33, 66]);
    expect(r.overlaps[0]).toMatchObject({ t: 33, a: "a", b: "b" });
  });

  it("reads a scooter as a box 0.30 by 0.14 with 0.03 of air round it, turned as it faces", () => {
    const a = { x: 0, y: 0, dx: 1, dy: 0 };
    // Nose to tail: 0.33 apart meets, 0.34 does not.
    expect(boxesMeet(a, { x: 0.32, y: 0, dx: 1, dy: 0 })).toBe(true);
    expect(boxesMeet(a, { x: 0.34, y: 0, dx: 1, dy: 0 })).toBe(false);
    // Side by side: 0.17 apart.
    expect(boxesMeet(a, { x: 0, y: 0.16, dx: 1, dy: 0 })).toBe(true);
    expect(boxesMeet(a, { x: 0, y: 0.18, dx: 1, dy: 0 })).toBe(false);
    // Turned a quarter: its length is across now.
    expect(boxesMeet(a, { x: 0, y: 0.24, dx: 0, dy: 1 })).toBe(true);
    expect(boxesMeet(a, { x: 0, y: 0.26, dx: 0, dy: 1 })).toBe(false);
  });

  it("counts one scooter passing another in their lane, and not one in the other lane", () => {
    expect(laneOrder({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 1, y: 0.1, dx: 1, dy: 0 })).toBe(1);
    expect(laneOrder({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 1, y: 0.4, dx: 1, dy: 0 })).toBeNull();
    expect(laneOrder({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 1, y: 0, dx: -1, dy: 0 })).toBeNull();
    const frames: ProbeFrame[] = Array.from({ length: 6 }, (_, k) => ({
      t: k * 33,
      rides: [ride("slow", 2 + k * 0.05), ride("fast", 1 + k * 0.4), ride("other", 1 + k * 0.4, 0.4)],
    }));
    const r = readProbe(frames);
    expect(r.passes.map((p) => `${p.a}|${p.b}`)).toEqual(["fast|slow"]);
    // Out of its lane (turning in to its stall), going by is no pass.
    const turning = frames.map((f) => ({
      ...f,
      rides: f.rides.map((x) => ({ ...x, lane: x.id !== "slow" })),
    }));
    expect(readProbe(turning).passes).toEqual([]);
  });

  it("finds a jump far longer than a scooter's usual speed allows in the frame's own time", () => {
    const frames: ProbeFrame[] = Array.from({ length: 10 }, (_, k) => ({
      t: k * 33,
      rides: [ride("a", k === 6 ? 5 : k * 0.1)],
    }));
    const r = readProbe(frames);
    expect(r.pops.map((p) => p.t)).toContain(6 * 33);
    expect(readProbe(frames.slice(0, 6)).pops).toEqual([]);
    // A long frame (a hitch) carries it further, at its usual speed: that is no pop.
    const hitch: ProbeFrame[] = Array.from({ length: 10 }, (_, k) => ({
      t: k < 6 ? k * 33 : k * 33 + 200,
      rides: [ride("a", k < 6 ? k * 0.1 : k * 0.1 + 0.6)],
    }));
    expect(readProbe(hitch).pops).toEqual([]);
  });

  it("finds a scooter gone for a frame and back, and times the frames", () => {
    const frames: ProbeFrame[] = [
      { t: 0, rides: [ride("a", 0)] },
      { t: 33, rides: [] },
      { t: 66, rides: [ride("a", 0.2)] },
      { t: 160, rides: [ride("a", 0.4)] },
    ];
    const r = readProbe(frames);
    expect(r.blinks).toEqual([{ t: 66, id: "a", gone: 66 }]);
    expect(r.frameMs.over50).toBe(1);
    expect(r.frameMs.p99).toBe(94);
  });
});

describe("readMotion: whether one scooter's own ride was smooth", () => {
  // Thirty frames a second, 33 ms apart.
  const run = (steps: Array<Partial<ProbeRide>>): ProbeFrame[] =>
    steps.map((s, i) => ({ t: i * 33, rides: [{ ...ride("a", 0), up: 0, ...s }] }));

  it("finds nothing in a steady ride, a gentle bend and a ramp taken over several frames", () => {
    const steps = Array.from({ length: 30 }, (_, i) => {
      const turn = Math.min(1, Math.max(0, (i - 8) / 8)) * (Math.PI / 2);
      return {
        x: i * 0.1,
        dx: Math.cos(turn),
        dy: Math.sin(turn),
        up: Math.min(1, Math.max(0, (i - 20) / 6)),
      };
    });
    expect(readMotion(run(steps)).jolts).toEqual([]);
  });

  it("finds a drop off the kerb in one frame, and says where in the delivery", () => {
    const r = readMotion(
      run([
        { x: 0, up: 1 },
        { x: 0.05, up: 1 },
        { x: 0.1, up: 0.4 },
        { x: 0.15, up: 0 },
      ]),
    );
    expect(r.jolts.map((j) => j.kind)).toEqual(["climb", "climb"]);
    expect(r.jolts[0]).toMatchObject({ id: "a", phase: "riding", t: 66 });
    expect(r.jolts[0]?.by).toBeCloseTo(-0.6);
  });

  it("finds a jerk of speed and a snap of the nose", () => {
    const jerk = readMotion(run([{ x: 0 }, { x: 0.05 }, { x: 0.1 }, { x: 0.25 }, { x: 0.4 }]));
    expect(jerk.jolts.map((j) => j.kind)).toEqual(["speed"]);
    const snap = readMotion(run([{ x: 0 }, { x: 0.1 }, { x: 0.2 }, { x: 0.3, dx: 0, dy: 1 }]));
    expect(snap.jolts.map((j) => j.kind)).toEqual(["turn"]);
  });

  it("does not judge a standing scooter's heading, nor a frame that came late", () => {
    const standing = readMotion(run([{ x: 0 }, { x: 0 }, { x: 0, dx: 0, dy: 1 }]));
    expect(standing.jolts).toEqual([]);
    const late: ProbeFrame[] = [
      { t: 0, rides: [{ ...ride("a", 0), up: 1 }] },
      { t: 33, rides: [{ ...ride("a", 0.1), up: 1 }] },
      { t: 400, rides: [{ ...ride("a", 2), up: 0 }] },
    ];
    expect(readMotion(late).jolts).toEqual([]);
  });
});
