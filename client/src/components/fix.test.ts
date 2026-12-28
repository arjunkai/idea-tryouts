import { describe, expect, it } from "vitest";
import { testSays, towerFix } from "./fix";

const tower = (providerId: string, status: string, opened = true) =>
  ({ id: "t1", providerId, status, opened }) as Parameters<typeof towerFix>[0];

const cloud = [{ towerId: "t1", keyVar: "GROQ_API_KEY" }];

it("calls a tower a limit holds stopped, and only a failed connection failed", () => {
  const plan = "Your Claude plan is at 85% of its week.";
  expect(testSays({ ok: false, status: "budget_frozen", message: plan })).toBe(`It is stopped. ${plan}`);
  expect(testSays({ ok: false, status: "maintenance", message: "Groq refused this key." })).toMatch(
    /^Connection failed\. /,
  );
  expect(testSays({ ok: true, status: "open", message: "Groq has a key." })).toMatch(/^Connected\. /);
});

describe("towerFix", () => {
  it("offers nothing to an open tower or to one only waiting", () => {
    for (const status of ["open", "short_staffed", "on_break", "closed_week"]) {
      expect(towerFix(tower("ollama", status), cloud)).toBeNull();
    }
  });

  it("offers nothing to a building site", () => {
    expect(towerFix(tower("ollama", "power_cut", false), cloud)).toBeNull();
  });

  it("asks for Ollama to be started when the local model is off", () => {
    expect(towerFix(tower("ollama", "power_cut"), cloud)).toEqual({ kind: "retry-ollama" });
  });

  it("connects Claude when it is not installed or not logged in", () => {
    expect(towerFix(tower("claude-cli", "for_lease"), cloud)).toEqual({ kind: "connect-claude" });
  });

  it("names a cloud tower's key", () => {
    expect(towerFix(tower("groq", "for_lease"), cloud)).toEqual({ kind: "key", keyVar: "GROQ_API_KEY" });
  });

  it("still asks for a key when the config has not come yet", () => {
    expect(towerFix(tower("groq", "for_lease"), [])).toEqual({ kind: "key", keyVar: null });
  });

  it("tests a provider that failed, and leads to the limit that stopped one", () => {
    expect(towerFix(tower("groq", "maintenance"), cloud)).toEqual({ kind: "test" });
    expect(towerFix(tower("ollama", "budget_frozen"), cloud)).toEqual({ kind: "limit" });
  });
});

describe("a stop no limit on Usage holds (decision 539)", () => {
  const stopped = (status: string, reason: string, kind: string | null) =>
    ({
      id: "t1",
      providerId: "groq",
      status,
      opened: true,
      statusReason: reason,
      backAt: null,
      limitHit: kind ? { kind, message: reason, resetsAt: null, at: 1 } : null,
    }) as unknown as Parameters<typeof towerFix>[0];
  it("is reopened by hand for an empty account and a limit with no end", () => {
    expect(towerFix(stopped("budget_frozen", "No credit left.", "credit"), cloud)).toEqual({
      kind: "reopen",
    });
    expect(towerFix(stopped("closed_week", "Weekly limit.", "week"), cloud)).toEqual({ kind: "reopen" });
  });
  it("leads to the models for a retired one", () => {
    expect(
      towerFix(
        stopped("maintenance", "Groq takes the key, but no longer lists m-1. Pick another.", null),
        cloud,
      ),
    ).toEqual({ kind: "models" });
  });
  it("offers nothing for the build's own allowance, with or without a limit on record", () => {
    const why = "The build's test allowance for groq is used up (40 of 40 calls).";
    expect(towerFix(stopped("budget_frozen", why, "dev_cap"), cloud)).toBeNull();
    expect(towerFix(stopped("budget_frozen", why, null), cloud)).toBeNull();
  });
});
