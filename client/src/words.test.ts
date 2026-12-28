import { describe, expect, it } from "vitest";
import { calledBy, cleanEnd, secondName, shortName, wholeLine } from "./words";

describe("what somebody is called in a sentence (30)", () => {
  it("is their first name, and the whole one for a judge and for the practice people", () => {
    expect(calledBy("Bea Okonkwo")).toBe("Bea");
    expect(calledBy("Qwen judge")).toBe("Qwen judge");
    for (const name of ["Test Pilot Tess", "Generous Gary", "Harsh Hattie", "Coin-flip Colin"])
      expect(calledBy(name)).toBe(name);
  });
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
