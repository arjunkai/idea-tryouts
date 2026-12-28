import { describe, expect, it, vi } from "vitest";
import {
  dashboardHref,
  gradesOpenedFrom,
  ideaOpenedFrom,
  pageOf,
  pageWithin,
  parseRoute,
  readLastPage,
  rememberPage,
  sawAddress,
} from "./routes";

describe("routes with the town as home", () => {
  it("a wide window with a mouse: empty, unknown and town addresses are the town", () => {
    expect(parseRoute("", true, null)).toEqual({ view: "home", select: null });
    expect(parseRoute("#/", true, "#/board")).toEqual({ view: "home", select: null });
    expect(parseRoute("#/nowhere", true, null)).toEqual({ view: "home", select: null });
    expect(parseRoute("#/town", true, null)).toEqual({ view: "home", select: null });
    expect(parseRoute("#/town/claude", true, null)).toEqual({ view: "home", select: "claude" });
    expect(parseRoute("#/town/field%3Aidea-1", true, null)).toEqual({ view: "home", select: "field:idea-1" });
  });

  it("an address with more after the id opens that thing: an old Look in link still lands", () => {
    expect(parseRoute("#/town/margot-achebe/in", true, null)).toEqual({
      view: "home",
      select: "margot-achebe",
    });
    expect(parseRoute("#/town/delivery%3Ac1/in", true, null)).toEqual({
      view: "home",
      select: "delivery:c1",
    });
    expect(parseRoute("#/town/claude/out", true, null)).toEqual({ view: "home", select: "claude" });
    expect(parseRoute("#/town/claude/in", false, null)).toEqual({
      view: "page",
      page: "town",
      param: "claude",
    });
  });

  it("a page folded into another opens there: Office is on Agents (decision 493)", () => {
    expect(parseRoute("#/office", true, null)).toEqual({ view: "page", page: "agents", param: null });
    expect(pageOf("#/office")).toEqual({ page: "agents", param: null });
    expect(dashboardHref("#/office")).toBe("#/agents");
  });

  it("a wide window: every dashboard page keeps its address", () => {
    expect(parseRoute("#/round", true, null)).toEqual({ view: "page", page: "round", param: null });
    expect(parseRoute("#/agents/coin-flip-colin", true, null)).toEqual({
      view: "page",
      page: "agents",
      param: "coin-flip-colin",
    });
    expect(parseRoute("#/settings", true, null)).toEqual({ view: "page", page: "settings", param: null });
  });

  it("a narrow window or a touch screen: the dashboard only, with the 2D map as its Town page", () => {
    expect(parseRoute("#/town", false, null)).toEqual({ view: "page", page: "town", param: null });
    expect(parseRoute("#/town/claude", false, null)).toEqual({ view: "page", page: "town", param: "claude" });
    expect(parseRoute("", false, null)).toEqual({ view: "page", page: "round", param: null });
    expect(parseRoute("#/", false, "#/board/idea-3")).toEqual({
      view: "page",
      page: "board",
      param: "idea-3",
    });
    expect(parseRoute("#/nowhere", false, "#/decide")).toEqual({
      view: "page",
      page: "myideas",
      param: "compare",
    });
  });

  it("the Dashboard button opens the last page used, the Round page the first time, never the town", () => {
    expect(dashboardHref(null)).toBe("#/round");
    expect(dashboardHref("#/usage")).toBe("#/usage");
    expect(dashboardHref("#/myideas/idea-1")).toBe("#/myideas/idea-1");
    expect(dashboardHref("#/town/claude")).toBe("#/round");
    expect(dashboardHref("rubbish")).toBe("#/round");
    // Opened from the town, Settings, its Back and Dashboard led round and round (the owner, 2026-12-26).
    expect(dashboardHref("#/settings")).toBe("#/round");
    expect(dashboardHref("#/settings/ai")).toBe("#/round");
    expect(pageOf("#/usage/r%2F1")).toEqual({ page: "usage", param: "r/1" });
  });
});

describe("where the pages that went into another lead (decision 561)", () => {
  const now = (hash: string) => {
    const r = parseRoute(hash, true, null);
    return r.view === "page" ? [r.page, r.param] : r;
  };
  it("Calls is on Usage, and whose they are goes with them", () => {
    expect(now("#/calls")).toEqual(["usage", "calls"]);
    expect(now("#/calls/bea-okonkwo")).toEqual(["usage", "calls:bea-okonkwo"]);
  });
  it("Staff and Office are People, and a person's file is their page", () => {
    expect(now("#/staff")).toEqual(["agents", null]);
    expect(now("#/staff/coin-flip-colin")).toEqual(["agents", "coin-flip-colin"]);
    expect(now("#/office")).toEqual(["agents", null]);
  });
  it("Decide is comparing on Saved, and a round's ideas keep an address", () => {
    expect(now("#/decide")).toEqual(["myideas", "compare"]);
    expect(now("#/decide/round-7")).toEqual(["myideas", "round:round-7"]);
  });
  it("rounds to rate are rated on Rounds", () => {
    expect(now("#/board/rate")).toEqual(["round", "rate"]);
    expect(now("#/board/idea-3")).toEqual(["board", "idea-3"]);
  });
  it("what the agents know about you is a setting, and the level and the mayor's card are the town's", () => {
    expect(now("#/profile")).toEqual(["settings", "about"]);
    expect(now("#/profile/level")).toEqual({ view: "home", select: null });
    expect(parseRoute("#/profile/level", false, null)).toEqual({ view: "page", page: "town", param: null });
  });
  it("a report is on its round, and the inbox is the seasons", () => {
    expect(now("#/reports")).toEqual(["round", "seasons"]);
    expect(now("#/reports/r-7")).toEqual(["round", "report:r-7"]);
    expect(dashboardHref("#/reports")).toBe("#/round/seasons");
  });
});

describe("the page Dashboard opens", () => {
  it("is the last one that was read, and never Settings or the town", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
    for (const hash of ["#/usage/groq", "#/settings/ai", "#/town/groq"])
      rememberPage(parseRoute(hash, false, null));
    expect(dashboardHref(readLastPage())).toBe("#/usage/groq");
    vi.unstubAllGlobals();
  });
});

describe("closing an idea", () => {
  it("leads back to the page it was opened from, whatever ideas were read between", () => {
    sawAddress("#/board");
    sawAddress("#/board/idea-3");
    expect(ideaOpenedFrom()).toBe("#/board");
    sawAddress("#/round/round-7");
    sawAddress("#/board/idea-3");
    sawAddress("#/board/idea-4");
    expect(ideaOpenedFrom()).toBe("#/round/round-7");
    sawAddress("rubbish");
    expect(ideaOpenedFrom()).toBe("#/round/round-7");
  });
});

describe("what the grades mean", () => {
  it("leads back to the page whose link led there, and never to itself", () => {
    sawAddress("#/myideas");
    sawAddress("#/lab");
    sawAddress("#/lab/tests");
    expect(gradesOpenedFrom()).toBe("#/myideas");
    // An idea counts here, though closing one never leads to another; and the page itself is no place an idea came from.
    sawAddress("#/round/round-7");
    sawAddress("#/board/idea-3");
    sawAddress("#/lab");
    expect(gradesOpenedFrom()).toBe("#/board/idea-3");
    expect(ideaOpenedFrom()).toBe("#/round/round-7");
  });
});

describe("a badly encoded address", () => {
  it("keeps a stray percent sign as typed instead of failing", () => {
    expect(parseRoute("#/town/50%off", true, null)).toEqual({ view: "home", select: "50%off" });
    expect(parseRoute("#/board/50%off", false, null)).toEqual({
      view: "page",
      page: "board",
      param: "50%off",
    });
  });

  it("tells the pages of one place apart, so each opens at its top", () => {
    expect(pageWithin("agents", null)).toBe(pageWithin("agents", "at:gemini"));
    expect(new Set([null, "graded", "bea-okonkwo"].map((p) => pageWithin("agents", p))).size).toBe(3);
    expect(pageWithin("myideas", "compare")).not.toBe(pageWithin("myideas", null));
    // From the end of an idea "Ideas" in the menu opened the list at its end (2026-12-26). From one idea to the next
    // nothing opens anew.
    expect(pageWithin("board", "idea-1")).not.toBe(pageWithin("board", null));
    expect(pageWithin("board", "idea-1")).toBe(pageWithin("board", "idea-2"));
  });
});
