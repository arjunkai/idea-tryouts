import type { TowerState, WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { dataUseOf, privateSplit, skipsPrivate } from "./datause";

const tower = (id: string, over: Partial<TowerState>): TowerState =>
  ({
    id,
    name: `${id} Tower`,
    providerId: id,
    policy: "free",
    dataUse: "may train",
    opened: true,
    ...over,
  }) as TowerState;

function world(settings: Record<string, unknown> = {}): WorldState {
  const towers = {
    ollama: tower("ollama", {
      providerId: "ollama",
      policy: "local",
      dataUse: "local",
      name: "Ollama Tower",
    }),
    claude: tower("claude", {
      providerId: "claude-cli",
      policy: "subscription",
      dataUse: "no training",
      name: "Claude Tower",
    }),
    groq: tower("groq", { name: "Groq Tower" }),
    mock: tower("mock", { providerId: "mock", policy: "mock", dataUse: "local", name: "Practice Tower" }),
    site: tower("site", { name: "Site Tower", opened: false }),
  };
  return { towers, towerOrder: Object.keys(towers), settings } as unknown as WorldState;
}

it("knows each tower a private brief skips, and that the practice tower takes one", () => {
  const w = world({ "tower.claude.privacyConfirmed": true });
  expect(["ollama", "claude", "groq", "mock", "nobody"].filter((id) => skipsPrivate(w, id))).toEqual([
    "groq",
  ]);
  expect(skipsPrivate(world(), "claude")).toBe(true);
});

describe("data use where the owner decides what to send (decision 324)", () => {
  it("counts Claude's tower as may train until its privacy is confirmed", () => {
    const w = world();
    expect(dataUseOf(w.towers.claude as TowerState, w)).toBe("may train");
    const confirmed = world({ "tower.claude.privacyConfirmed": true });
    expect(dataUseOf(confirmed.towers.claude as TowerState, confirmed)).toBe("no training");
    expect(dataUseOf(w.towers.groq as TowerState, w)).toBe("may train");
  });

  it("splits the open, real towers by whether a private brief goes to them", () => {
    expect(privateSplit(world())).toEqual({
      goes: ["Ollama Tower"],
      sitsOut: ["Claude Tower", "Groq Tower"],
    });
    expect(privateSplit(world({ "tower.claude.privacyConfirmed": true }))).toEqual({
      goes: ["Ollama Tower", "Claude Tower"],
      sitsOut: ["Groq Tower"],
    });
  });
});
