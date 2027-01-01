import { type AppEvent, isSite, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import server from "../../server/src/api/dashboard.ts?raw";
import menu from "./components/menu.tsx?raw";
import still from "./town3d/still.ts?raw";
import { pictureKey, readyFor, townOnly } from "./townpicture";
import keeping from "./townpicture.ts?raw";
import { CARD_SHOWN, CARD_WIDE, SHIPPED, SHIPPED_NEW } from "./townstill";
import { SIZES } from "./townwords";

const events = seasonOne
  .split("\n")
  .filter((l) => l.trim() !== "")
  .map((l) => JSON.parse(l) as AppEvent);
const town = (): WorldState => reduceEvents(events);

describe("the pictures that come with the app", () => {
  it("are all there, by day and by night, and none that no page asks for", () => {
    const ships = Object.keys(import.meta.glob("../public/town/**/*", { query: "?url" }))
      .map((f) => f.replace("../public/town/", ""))
      .sort();
    const ais = [...new Set([...Object.keys(SHIPPED.towers), ...Object.keys(SHIPPED_NEW.towers)])];
    const asked = ["day", "night"].flatMap((sky) => [
      `city-${sky}.webp`,
      `city-${sky}-m.webp`,
      `new/city-${sky}.webp`,
      ...Object.keys(SHIPPED.towers).map((id) => `lit-${id}-${sky}.webp`),
      ...Object.keys(SHIPPED_NEW.towers).map((id) => `new/lit-${id}-${sky}.webp`),
      ...ais.flatMap((id) => [`ai-${id}-${sky}.webp`, `ai-${id}-off-${sky}.webp`]),
      ...SIZES.flatMap((s) => [`size-${s.size}-${sky}.webp`, `size-${s.size}-near-${sky}.webp`]),
    ]);
    expect(ships).toEqual(asked.sort());
    expect(server).toContain('".webp": "image/webp"');
  });
});

describe("the town's own picture", () => {
  it("has the menu's card in a size of its own, and ready before the card asks (660)", () => {
    // Taken from the whole picture, 18 million dots, the card came 0.15 s after its page.
    expect(CARD_WIDE).toBeGreaterThanOrEqual(CARD_SHOWN * 3);
    expect(CARD_WIDE).toBeLessThan(SHIPPED.size[0] / 3);
    expect(still).toMatch(/await forCard\(blob, CARD_WIDE \/ W\)/);
    expect(menu).toMatch(/<City [^>]*at=\{CARD\} card \/>/);
    expect(keeping).toMatch(/held: \[\.\.\.at\]/);
  });

  it("is drawn again when a building comes, grows or gets a plot, and not for a round or an idea", () => {
    const state = town();
    // Every AI has answered at some time: one that never did is a building site, which is another picture.
    for (const tower of Object.values(state.towers)) tower.totals.calls = 1;
    const was = pictureKey(state, []);
    state.feed.pop();
    for (const idea of Object.values(state.ideas)) idea.vote = "up";
    for (const agent of Object.values(state.agents)) agent.pizzas += 5;
    for (const tower of Object.values(state.towers)) tower.status = "closed_week";
    expect(pictureKey(state, [])).toBe(was);
    const first = state.towers[state.towerOrder[0] ?? ""];
    if (!first) throw new Error("no building");
    first.floors += 1;
    expect(pictureKey(state, [])).not.toBe(was);
  });

  it("hands the drawing no word of an idea, a round or a person", () => {
    const state = town();
    const said = JSON.stringify(townOnly(state));
    const title = Object.values(state.ideas)[0]?.current.title ?? "none";
    const person = Object.values(state.agents)[0]?.profile.name ?? "none";
    expect(JSON.stringify(state)).toContain(title);
    expect(said).not.toContain(title);
    expect(said).not.toContain(person);
    // The town the page shows is left as it is.
    expect(Object.keys(state.ideas).length).toBeGreaterThan(0);
  });

  it("has a ready picture for every town until its own is drawn: a full one, or one of a first day", () => {
    const state = town();
    expect(readyFor(state).url("city-night")).toBe("/town/new/city-night.webp");
    expect(Object.keys(readyFor(state).places.towers)).toEqual(["mock"]);
    const like = state.towers.mock;
    if (!like) throw new Error("no practice AI");
    for (const id of ["claude", "ollama", "gemini", "groq"])
      state.towers[id] = { ...like, id, policy: "free", status: "open" };
    expect(readyFor(state).url("city-night")).toBe("/town/city-night.webp");
  });

  it("is drawn again when an AI is connected, whose building site it was until then", () => {
    const state = town();
    const was = pictureKey(state, []);
    const claude = state.towers.claude;
    if (!claude) throw new Error("no Claude");
    claude.status = "for_lease";
    claude.totals.calls = 0;
    expect(isSite(claude)).toBe(true);
    // Drawn from the words the worker gets, it is still a building site there.
    expect(isSite(townOnly(state).towers.claude ?? claude)).toBe(true);
    const site = pictureKey(state, []);
    claude.status = "open";
    expect(pictureKey(state, [])).not.toBe(site);
    expect(was.length).toBeGreaterThan(0);
  });
});
