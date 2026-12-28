import { describe, expect, it } from "vitest";
import { shortModel } from "./calls";

describe("a model's name", () => {
  it("goes without its maker's prefix, and says practice for the practice ones", () => {
    expect(shortModel("nvidia/nemotron-3-ultra-550b-a55b")).toBe("nemotron-3-ultra-550b-a55b");
    expect(shortModel("qwen3.5:4b")).toBe("qwen3.5:4b");
    expect(shortModel("mock-large")).toBe("practice");
  });
});
