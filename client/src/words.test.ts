import { describe, expect, it } from "vitest";
import { calledBy, cleanEnd, ruleWords, searchAddress, secondName, shortName, wholeLine } from "./words";

describe("what somebody is called in a sentence (30)", () => {
  it("is their first name, and the whole one for a judge and for the practice people", () => {
    expect(calledBy("Bea Okonkwo")).toBe("Bea");
    expect(calledBy("Qwen judge")).toBe("Qwen judge");
    for (const name of ["Test Pilot Tess", "Generous Gary", "Harsh Hattie", "Coin-flip Colin"])
      expect(calledBy(name)).toBe(name);
  });
});

describe("looking an idea up on the web (646)", () => {
  const words = (oneLiner: string): string | null => new URL(searchAddress(oneLiner)).searchParams.get("q");
  it("asks with the idea's own sentence, without its price and its marks", () => {
    expect(words("An inbox sorter for electricians, for $5 a month.")).toBe("inbox sorter for electricians");
    expect(words("$3/mo flat rate text alerts for appliances & tools?")).toBe(
      "flat rate text alerts for appliances tools",
    );
    expect(words("Students pay £5/day to lock their phones; café-style (Kraków).")).toBe(
      "Students pay to lock their phones café-style Kraków",
    );
    expect(words("A reply chaser for game makers, on a one-page site: $29 once.")).toBe(
      "reply chaser for game makers on a one-page site",
    );
    expect(new URL(searchAddress("A “quoted” name")).origin).toBe("https://www.google.com");
  });
  it("leaves out a price with a free part before it", () => {
    expect(
      words(
        "A reply chaser for village newsletter editors, as a small desktop app: free for the first 50 files, then $12 a month.",
      ),
    ).toBe("reply chaser for village newsletter editors as a small desktop app");
    // Free without a price behind it is a part of the idea.
    expect(words("A free library for tools, then shared by the street")).toBe(
      "free library for tools then shared by the street",
    );
  });
  it("knows a price however it is written", () => {
    expect(words("An app that sorts photos: 5 € a month")).toBe("app that sorts photos");
    expect(words("A budget app for people earning under $30k a year")).toBe("budget app for people earning");
    expect(words("Finds grants from $5,000 to $50,000 for small farms")).toBe("Finds grants for small farms");
    expect(words("Sells a $5-$10 box of soil")).toBe("Sells a box of soil");
    expect(words("A meal planner that costs $9.99/mo per seat")).toBe("meal planner");
    expect(words("Holds $20 on orders for under-$45 used parts")).toBe("Holds on orders for used parts");
    expect(words("Turns R&D notes into tax claims, 24/7")).toBe("Turns R D notes into tax claims 24 7");
  });
  it("sends no more words than are read", () => {
    expect(words("word ".repeat(60))?.split(" ")).toHaveLength(32);
  });
});

it("says nothing for a rule nobody gave", () => {
  // It was a full stop by itself, in the table of saved ideas side by side.
  expect(ruleWords("")).toBe("");
  expect(ruleWords("if 3 of 5 pay")).toBe("3 of 5 pay.");
});

describe("an idea's words in a list", () => {
  it("has one name, without the writer's second one", () => {
    expect(shortName("Loud Shift: Pay-per-minute Quiet Pods")).toBe("Loud Shift");
    expect(secondName("Loud Shift: Pay-per-minute Quiet Pods")).toBe("Pay-per-minute Quiet Pods");
    expect(shortName("Denial Clock")).toBe("Denial Clock");
    expect(secondName("Denial Clock")).toBe("");
  });

  it("ends at the last clean word where the text slips into another script, and leaves one written in it", () => {
    expect(cleanEnd("Nobody enters the data, 数据")).toBe("Nobody enters the data…");
    expect(cleanEnd("A plain sentence.")).toBe("A plain sentence.");
    expect(cleanEnd("数据")).toBe("数据");
  });

  it("never stops in the middle of a word or on a small one", () => {
    expect(wholeLine("Checks kits and expiry-")).toBe("Checks kits…");
    expect(wholeLine("Sends a note to the")).toBe("Sends a note to…");
    expect(wholeLine("Reads forms aloud,")).toBe("Reads forms aloud.");
  });
});
