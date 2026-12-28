import { describe, expect, it } from "vitest";
import { move, press, release } from "./pill";

const box = { left: 100, right: 220, top: 10, bottom: 44 };
const YES = [130, 25] as const;
const NO = [190, 25] as const;
const LONG = 5000;

describe("the Yes/No pill", () => {
  it("answers the side pressed as the button goes down, and keeps it", () => {
    const held = press(box, "", ...YES);
    expect(held.at).toBe("yes");
    expect(release(held, LONG)).toBe("yes");
  });

  it("changes sides, and follows a pointer that is held and moved", () => {
    expect(release(press(box, "yes", ...NO), LONG)).toBe("no");
    expect(release(move(press(box, "", ...YES), box, ...NO), LONG)).toBe("no");
  });

  it("goes back to what was when the pointer is let go well outside", () => {
    const away = move(press(box, "no", ...YES), box, 130, 120);
    expect(away.at).toBe("no");
    expect(release(away, LONG)).toBe("no");
    expect(release(move(press(box, "", ...YES), box, 400, 25), LONG)).toBe("");
  });

  it("is cleared by a press on the chosen side, but not by the second half of a double press", () => {
    expect(release(press(box, "yes", ...YES), LONG)).toBe("");
    expect(release(press(box, "yes", ...YES), 180)).toBe("yes");
  });

  it("isn't cleared by a drag that ends where it began", () => {
    const there = move(press(box, "yes", ...YES), box, ...NO);
    expect(release(move(there, box, ...YES), LONG)).toBe("yes");
  });
});
