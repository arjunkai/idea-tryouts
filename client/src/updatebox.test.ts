import { describe, expect, it } from "vitest";
import popover from "./components/popover.tsx?raw";
import update from "./components/update.tsx?raw";
import { KEYS_QUIET_MS, type Moment, mayOpen, OPEN_BOX, wasWelcomed } from "./updatebox";

const good: Moment = {
  newest: "1.1",
  notNow: undefined,
  opened: true,
  welcomed: true,
  playedOne: true,
  playing: false,
  typing: false,
  boxOpen: false,
  sinceKey: KEYS_QUIET_MS,
  inFront: true,
};

describe("the box about a new version", () => {
  it("opens at a quiet moment", () => {
    expect(mayOpen(good)).toBe(true);
  });

  const reasons: Array<[string, Partial<Moment>]> = [
    ["there is no newer version", { newest: null }],
    ["it was closed with Not now", { notNow: "1.1" }],
    ["the opening still plays", { opened: false }],
    ["the welcome wasn't closed", { welcomed: false }],
    ["the town has had no round that ended", { playedOne: false }],
    ["a round is running or waits", { playing: true }],
    ["something is typed and not saved", { typing: true }],
    ["another box is open", { boxOpen: true }],
    ["a key was pressed a moment ago", { sinceKey: KEYS_QUIET_MS - 1 }],
    ["the window isn't in front", { inFront: false }],
  ];
  for (const [why, one] of reasons)
    it(`stays shut while ${why}`, () => {
      expect(mayOpen({ ...good, ...one })).toBe(false);
    });

  it("takes a small question under its button for a box as well (25)", () => {
    // "See the grades now?" is no dialog of the browser's own, and the box opened over it.
    expect(popover).toMatch(/role="dialog"/);
    expect(OPEN_BOX.split(", ")).toEqual(["dialog[open]", '[role="dialog"]']);
    expect(update).toContain("boxOpen: document.querySelector(OPEN_BOX) !== null");
  });

  it("opens once more for a version newer than the one put off", () => {
    expect(mayOpen({ ...good, notNow: "1.0" })).toBe(true);
  });

  it("comes after the welcome in a new town, also when the app was closed half-way through it", () => {
    expect(wasWelcomed({})).toBe(false);
    expect(wasWelcomed({ "update.notNow": "1.0" })).toBe(false);
    expect(wasWelcomed({ "welcome.seen": true })).toBe(true);
    // A town from before there was a welcome.
    expect(wasWelcomed({ "firstRun.done": true })).toBe(true);
  });
});
