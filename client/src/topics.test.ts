import { describe, expect, it } from "vitest";
import { hasTopic, toggleTopic, topicLabel, topicPhrase } from "./topics";

describe("topics picked for the idea focus", () => {
  it("are saved in lower case and shown with a capital", () => {
    expect(topicPhrase("Health and care")).toBe("health and care");
    expect(topicLabel("health and care")).toBe("Health and care");
  });

  it("are added at the end and taken out again, whatever the case", () => {
    const one = toggleTopic([], "Health and care", 10) as string[];
    expect(one).toEqual(["health and care"]);
    expect(toggleTopic(one, "Developer tools", 10)).toEqual(["health and care", "developer tools"]);
    expect(hasTopic(["Health and care"], "Health and care")).toBe(true);
    expect(toggleTopic(["Health and care", "developer tools"], "Health and care", 10)).toEqual([
      "developer tools",
    ]);
  });

  it("stop at the limit, and taking one out is always allowed", () => {
    const full = Array.from({ length: 10 }, (_, i) => `t${i}`);
    expect(toggleTopic(full, "Housing and renting", 10)).toBeNull();
    expect(toggleTopic(full, "t3", 10)).toHaveLength(9);
  });
});
