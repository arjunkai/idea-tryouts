import { describe, expect, it } from "vitest";
import type { TowerState } from "../state";
import { stopKind } from "./stops";

const tower = (over: Partial<TowerState>): TowerState =>
  ({
    providerId: "groq",
    status: "maintenance",
    statusReason: "",
    backAt: null,
    limitHit: null,
    ...over,
  }) as TowerState;

describe("which stop it is, for one short sentence (decision 554)", () => {
  it.each([
    ["program", { providerId: "ollama", status: "power_cut" }],
    ["login", { providerId: "claude-cli", status: "for_lease" }],
    [
      "key",
      { status: "for_lease", statusReason: "Groq has no key. Add one in Settings, under AI providers." },
    ],
    ["keyRefused", { status: "for_lease", statusReason: "Groq refused the key. Change it in Settings." }],
    ["unreachable", { statusReason: "Couldn't reach Groq. Check the internet connection, then retry." }],
    ["model", { statusReason: "Groq doesn't know the model x. It may have been retired." }],
    ["error", { statusReason: "Groq turned the request down (400). (bad schema)" }],
    ["limit", { status: "budget_frozen", statusReason: "30 calls this round." }],
    ["resting", { status: "on_break", backAt: 5 }],
    ["week", { status: "closed_week", backAt: 5 }],
  ] as const)("%s", (kind, over) => {
    expect(stopKind(tower(over as Partial<TowerState>))).toBe(kind);
  });
});
