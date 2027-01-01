import { describe, expect, it } from "vitest";
import app from "./App.tsx?raw";
import keeper from "./keeptown.tsx?raw";
import styles from "./styles.css?raw";
import { mayMakeAhead, QUIET_MS, type Quiet } from "./townahead";

const good: Quiet = { onPage: true, sinceTouch: QUIET_MS, visible: true, kept: false, in3d: true };

describe("the town made before it is asked for (decision 660)", () => {
  it("is made while a page is up and nobody is at it", () => {
    expect(mayMakeAhead(good)).toBe(true);
  });

  const reasons: Array<[string, Partial<Quiet>]> = [
    ["the town itself is up, or the window is too narrow for it", { onPage: false }],
    ["somebody is typing, pressing or scrolling", { sinceTouch: QUIET_MS - 1 }],
    ["the window can't be seen", { visible: false }],
    ["there is one already", { kept: true }],
    ["this computer shows the 2D map", { in3d: false }],
  ];
  for (const [why, one] of reasons)
    it(`isn't while ${why}`, () => {
      expect(mayMakeAhead({ ...good, ...one })).toBe(false);
    });

  it("is asked for on every page and never on the town", () => {
    expect(app).toContain('useTownAhead(state, config, route.view !== "home")');
  });

  it("is parked once it stands, and out of sight and reach until then", () => {
    expect(keeper).toContain("kept.ahead ? { ready: true, parked: true, ahead: false }");
    const rule = styles.slice(styles.indexOf(".town-parking {"), styles.indexOf(".town3d {"));
    expect(rule).toMatch(/visibility: hidden/);
    expect(rule).toMatch(/\.town-parking\.making \{[^}]*pointer-events: none/);
  });
});
