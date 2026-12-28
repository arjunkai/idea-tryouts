import { beforeEach, describe, expect, it } from "vitest";
import type { Route } from "./routes";
import {
  addGuard,
  answerLeave,
  anyDirty,
  askToLeave,
  blockingRoute,
  closingLoses,
  currentAsking,
  type Guard,
  resetUnsaved,
} from "./unsaved";

const board: Route = { view: "page", page: "board", param: null };
const profile: Route = { view: "page", page: "settings", param: null };

function guard(over: Partial<Guard> = {}): Guard & { saves: number } {
  const g = {
    saves: 0,
    dirty: () => true,
    save: async () => {
      g.saves += 1;
      return true;
    },
    what: "your profile",
    ...over,
  };
  return g;
}

describe("unsaved changes", () => {
  beforeEach(() => resetUnsaved());

  it("asks nothing when no form holds a change", async () => {
    addGuard(guard({ dirty: () => false }));
    expect(anyDirty()).toBe(false);
    expect(blockingRoute(profile)).toEqual([]);
    await expect(askToLeave([])).resolves.toBe(true);
    expect(currentAsking()).toBeNull();
  });

  it("a form stays out of the question for the addresses it stays on screen for", () => {
    const ranking = guard({ stays: (next) => next.view === "page" && next.page === "board" });
    addGuard(ranking);
    expect(blockingRoute(board)).toEqual([]);
    expect(blockingRoute(profile)).toEqual([ranking]);
  });

  it("a draft is asked about on leaving, and closing the window loses nothing of it", () => {
    addGuard(guard({ draft: true }));
    expect(blockingRoute(profile)).toHaveLength(1);
    expect(closingLoses()).toBe(false);
    addGuard(guard());
    expect(closingLoses()).toBe(true);
  });

  it("Keep editing stays and Discard goes, saving nothing", async () => {
    const g = guard();
    addGuard(g);
    const stay = askToLeave([g]);
    expect(currentAsking()?.guards).toEqual([g]);
    await answerLeave("stay");
    await expect(stay).resolves.toBe(false);
    const go = askToLeave([g]);
    await answerLeave("discard");
    await expect(go).resolves.toBe(true);
    expect(g.saves).toBe(0);
    expect(currentAsking()).toBeNull();
  });

  it("Save saves every form asked about, and goes", async () => {
    const a = guard();
    const b = guard();
    const leave = askToLeave([a, b]);
    await answerLeave("save");
    await expect(leave).resolves.toBe(true);
    expect([a.saves, b.saves]).toEqual([1, 1]);
  });

  it("a save that fails or throws keeps the page, and saves no more", async () => {
    const bad = guard({ save: async () => false });
    const after = guard();
    const leave = askToLeave([bad, after]);
    await answerLeave("save");
    await expect(leave).resolves.toBe(false);
    expect(after.saves).toBe(0);
    const thrown = askToLeave([guard({ save: () => Promise.reject(new Error("gone")) })]);
    await answerLeave("save");
    await expect(thrown).resolves.toBe(false);
  });

  it("a second question while one is open stays put; answers while saving are ignored", async () => {
    let release: (ok: boolean) => void = () => {};
    const slow = guard({ save: () => new Promise<boolean>((r) => (release = r)) });
    const first = askToLeave([slow]);
    await expect(askToLeave([guard()])).resolves.toBe(false);
    const saving = answerLeave("save");
    expect(currentAsking()?.saving).toBe(true);
    await answerLeave("discard");
    release(true);
    await saving;
    await expect(first).resolves.toBe(true);
  });

  it("Discard puts back a form that stays on screen, and Save or Keep editing leave it", async () => {
    let resets = 0;
    const g = guard({ discard: () => (resets += 1) });
    const stay = askToLeave([g]);
    await answerLeave("stay");
    await stay;
    const save = askToLeave([g]);
    await answerLeave("save");
    await save;
    expect(resets).toBe(0);
    const go = askToLeave([g]);
    await answerLeave("discard");
    await expect(go).resolves.toBe(true);
    expect(resets).toBe(1);
  });

  it("a form taken off the page no longer asks", () => {
    const remove = addGuard(guard());
    expect(anyDirty()).toBe(true);
    remove();
    expect(anyDirty()).toBe(false);
  });
});
