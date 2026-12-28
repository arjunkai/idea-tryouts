import {
  pizzeriaClosedTo,
  pizzeriaNextOpening,
  pizzeriaThingId,
  type TowerStatus,
  townThings,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { fixedClock } from "../clock";
import { ProviderError } from "../providers/types";
import { type TestApp, type TestAppOptions, testApp } from "../testing/harness";

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

async function app(options: TestAppOptions = {}): Promise<TestApp> {
  const a = testApp(options);
  apps.push(a);
  await a.game.settle();
  return a;
}

const NOON = Date.UTC(2026, 10, 26, 12, 0, 0);
const HOUR = 3_600_000;

/** A limit as a provider reports it, through the gate: the limit and the status sign together. */
function limit(a: TestApp, towerId: string, resetsAt: number | null, status: TowerStatus = "on_break"): void {
  a.gate.reportLimit(
    towerId,
    new ProviderError("usage_limit", "The allowance is used up.", { limitKind: "session", status, resetsAt }),
  );
}

describe("the pizzeria's Closed sign", () => {
  it("is closed to a tower a usage limit has stopped, until the limit clears", async () => {
    const a = await app();
    const state = a.store.state;
    expect(pizzeriaClosedTo(state, NOON)).toEqual([]);

    limit(a, "mock", NOON + HOUR);
    expect(pizzeriaClosedTo(state, NOON)).toEqual([
      { towerId: "mock", name: state.towers.mock?.name, resetsAt: NOON + HOUR },
    ]);

    // A second tower, with no time given: both are listed, in the town's own order.
    const other = state.towerOrder.find((id) => id !== "mock");
    if (!other) throw new Error("the test world has one tower");
    limit(a, other, null, "closed_week");
    const closed = pizzeriaClosedTo(state, NOON);
    expect(closed.map((c) => c.towerId)).toEqual(
      state.towerOrder.filter((id) => id === "mock" || id === other),
    );
    expect(closed.find((c) => c.towerId === other)?.resetsAt).toBeNull();

    a.gate.reopen("mock");
    expect(pizzeriaClosedTo(state, NOON).map((c) => c.towerId)).toEqual([other]);
    a.gate.reopen(other);
    expect(pizzeriaClosedTo(state, NOON)).toEqual([]);
  });

  it("is not closed to a tower whose status is back to open, though the limit was never cleared", async () => {
    const a = await app();
    limit(a, "mock", null);
    expect(pizzeriaClosedTo(a.store.state, NOON)).toHaveLength(1);
    // Something other than the gate's reopening sets the sign back to open: the gate reads a limit
    // on an open tower as over (`runtime` in gate.ts), so the pizzeria does too.
    a.store.append({
      type: "tower.status_changed",
      towerId: "mock",
      payload: { status: "open", reason: "", backAt: null },
    });
    expect(a.store.state.towers.mock?.limitHit).not.toBeNull();
    expect(pizzeriaClosedTo(a.store.state, NOON)).toEqual([]);
  });

  it("opens again at the reset time the provider gave, as the gate does, with no event in between", async () => {
    const clock = fixedClock(NOON, 0);
    const a = await app({ clock });
    limit(a, "mock", NOON + HOUR);
    const state = a.store.state;
    expect(pizzeriaClosedTo(state, NOON + HOUR - 1)).toHaveLength(1);
    // At the reset time the gate lets the next call try; until a call comes, the log still holds
    // the limit and the "on a break" sign. The pizzeria goes by the time.
    expect(pizzeriaClosedTo(state, NOON + HOUR)).toEqual([]);
    expect(pizzeriaClosedTo(state, NOON + 2 * HOUR)).toEqual([]);
    expect(state.towers.mock?.limitHit).not.toBeNull();
    clock.advance(HOUR);
    expect(a.gate.isPaused("mock")).toBe(false);
    expect(pizzeriaClosedTo(a.store.state, NOON + HOUR)).toEqual([]);
  });

  it("stays closed with no reset time until the limit is cleared, however late it gets", async () => {
    const a = await app();
    limit(a, "mock", null);
    expect(pizzeriaClosedTo(a.store.state, NOON + 1000 * HOUR)).toHaveLength(1);
  });

  it("says when the soonest closed tower opens again by itself", () => {
    expect(pizzeriaNextOpening([])).toBeNull();
    expect(pizzeriaNextOpening([{ towerId: "a", name: "A", resetsAt: null }])).toBeNull();
    expect(
      pizzeriaNextOpening([
        { towerId: "a", name: "A", resetsAt: 9 },
        { towerId: "b", name: "B", resetsAt: null },
        { towerId: "c", name: "C", resetsAt: 4 },
      ]),
    ).toBe(4);
  });

  it("names the pizzeria by the id the list of things in town gives it", async () => {
    const a = await app();
    const thing = townThings(a.store.state).find((t) => t.kind === "pizzeria");
    expect(thing).toBeDefined();
    expect(pizzeriaThingId(a.store.state)).toBe(thing?.id);
  });
});
