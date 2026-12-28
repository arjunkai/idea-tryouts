import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type KeptBrief,
  NO_BRIEF,
  questionGone,
  questionLost,
  readKeptBrief,
  withNote,
  writeKeptBrief,
} from "./keptbrief";

const storage = () => {
  const held = new Map<string, string>();
  return {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  };
};
/** A window has its own session storage and shares the browser's. */
const window_ = () => {
  const session = storage();
  let mine: KeptBrief = NO_BRIEF;
  const look = () => vi.stubGlobal("sessionStorage", session);
  look();
  mine = readKeptBrief();
  return {
    set: (patch: Partial<KeptBrief>) => {
      look();
      const next = { ...mine, ...patch };
      writeKeptBrief(next, mine);
      mine = next;
    },
    reload: () => {
      look();
      mine = readKeptBrief();
      return mine;
    },
    get mine() {
      return mine;
    },
  };
};
beforeEach(() => vi.stubGlobal("localStorage", storage()));

describe("what is typed on New round", () => {
  it("is there in the next window, with its tick", () => {
    window_().set({ brief: "For a clinic I know", private: true });
    expect(window_().mine).toEqual({ brief: "For a clinic I know", ownIdea: "", private: true });
  });

  it("never comes back without the tick its words had, whatever another window does", () => {
    const a = window_();
    a.set({ brief: "For a clinic", private: true });
    const b = window_();
    a.set({ brief: "For a clinic I know", ownIdea: "A rota for its nurses" });
    // The other window unticks its own copy, then goes on or empties it.
    b.set({ private: false });
    expect(window_().mine).toEqual({ brief: "For a clinic", ownIdea: "", private: false });
    a.set({ brief: "For a clinic I know well" });
    expect(window_().mine).toMatchObject({ brief: "For a clinic I know well", private: true });
    b.set({ brief: "" });
    expect(window_().mine).toMatchObject({ brief: "For a clinic I know well", private: true });
    expect(a.reload()).toMatchObject({ brief: "For a clinic I know well", private: true });
  });

  it("is gone from the next window once it was sent, and a damaged tick is a private one", () => {
    const a = window_();
    a.set({ brief: "Something for choirs" });
    a.set({ brief: "" });
    expect(window_().mine).toEqual(NO_BRIEF);
    localStorage.setItem("kept.newround", JSON.stringify({ brief: "For a clinic" }));
    expect(window_().mine.private).toBe(true);
    localStorage.setItem("kept.newround", "{");
    expect(window_().mine).toEqual(NO_BRIEF);
  });
});

describe("a question from the phone (42)", () => {
  const quiet = { text: "For my sister's clinic", private: true };
  const open = { text: "For beekeepers", private: false };
  it("is private for the round it goes with, and no longer", () => {
    const with_ = withNote(NO_BRIEF, quiet);
    expect(with_).toMatchObject({ brief: quiet.text, private: true });
    // Another question from the phone in its place brings its own.
    expect(withNote(with_, open)).toMatchObject({ brief: open.text, private: false });
    expect(questionGone(with_)).toMatchObject({ brief: "", private: false });
    // Kept with its words while another page is open.
    const a = window_();
    a.set(with_);
    expect(questionGone(a.reload()).private).toBe(false);
  });
  it("leaves alone what the owner switched on, whatever it says of itself", () => {
    const mine: KeptBrief = { brief: "", ownIdea: "", private: true };
    for (const note of [quiet, open]) {
      expect(withNote(mine, note).private).toBe(true);
      expect(questionGone(withNote(mine, note)).private).toBe(true);
    }
    expect(questionGone(mine).private).toBe(true);
  });
});

describe("the question of a round that came to nothing", () => {
  type Lost = Parameters<typeof questionLost>[0];
  const town = (round: object, briefQueue: object[] = []): Lost =>
    ({
      roundOrder: ["r1", "r2"],
      rounds: {
        r1: {
          id: "r1",
          brief: "An older one",
          status: "aborted",
          abortReason: "The app closed.",
          ideaIds: [],
        },
        r2: {
          id: "r2",
          brief: "For beekeepers",
          private: true,
          ideaIds: ["i1"],
          abortReason: null,
          ...round,
        },
      },
      briefQueue,
    }) as unknown as Lost;
  const none = "startup ideas";
  it("comes back when the round was cut off or no idea came in, with its tick", () => {
    const back = { roundId: "r2", text: "For beekeepers", private: true };
    expect(questionLost(town({ status: "aborted", abortReason: "The app closed." }), none)).toEqual(back);
    expect(questionLost(town({ status: "finished", ideaIds: [] }), none)).toEqual(back);
  });
  it("doesn't when the round went well, the owner stopped it, there was none, or it waits in the queue", () => {
    const off = { status: "aborted", abortReason: "The app closed." };
    expect(questionLost(town({ status: "finished" }), none)).toBeNull();
    expect(questionLost(town({ status: "running" }), none)).toBeNull();
    expect(questionLost(town({ status: "aborted", abortReason: "You stopped it." }), none)).toBeNull();
    expect(questionLost(town({ ...off, brief: none }), none)).toBeNull();
    expect(questionLost(town(off, [{ brief: "For beekeepers", private: true }]), none)).toBeNull();
    expect(questionLost({ roundOrder: [], rounds: {}, briefQueue: [] } as unknown as Lost, none)).toBeNull();
  });
});
