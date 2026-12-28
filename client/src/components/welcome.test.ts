import type { WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { aiAmong, realTowerReady } from "../towerready";
import { wantsWelcome } from "./welcome";

const town = (over: Record<string, unknown> = {}) =>
  ({ world: { name: "x" }, roundOrder: [], settings: {}, ...over }) as unknown as WorldState;

describe("the welcome", () => {
  it("comes by itself to a town that has never run a round, and to no other", () => {
    expect(wantsWelcome(town())).toBe(true);
    expect(wantsWelcome(town({ world: null }))).toBe(false);
    expect(wantsWelcome(town({ roundOrder: ["round-1"] }))).toBe(false);
    expect(wantsWelcome(town({ settings: { "welcome.seen": true } }))).toBe(false);
    // Its first round has been started already: whoever owns it knows the town.
    expect(wantsWelcome(town({ settings: { "firstRun.done": true } }))).toBe(false);
  });

  it("knows a town with only the practice tower from one with a real AI", () => {
    const tower = (id: string, providerId: string, opened: boolean) => ({
      [id]: { id, providerId, opened, status: "open", everOpened: true },
    });
    expect(realTowerReady({ towers: tower("mock", "mock", true) } as unknown as WorldState)).toBe(false);
    expect(realTowerReady({ towers: tower("ollama", "ollama", false) } as unknown as WorldState)).toBe(false);
  });

  it("asks whether an AI is there, and takes a privacy setting or the practice tower for none", () => {
    const row = (id: string, status: "ready" | "not_found" | "optional") => ({ id, status });
    const none = [row("ollama", "not_found"), row("claude", "not_found"), row("keys", "optional")];
    expect(aiAmong([...none, row("claude-privacy", "ready")])).toBe(false);
    expect(aiAmong([row("mock", "ready")])).toBe(false);
    for (const id of ["ollama", "claude", "keys"])
      expect(aiAmong([...none, row(id, "ready")]), id).toBe(true);
  });
});
