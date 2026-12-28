import {
  type AppEvent,
  landmarksFor,
  reduceEvents,
  type TowerSite,
  towerSites,
  townThings,
  type WorldState,
} from "@agent-city/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import cloudTowers from "../../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import type { ConfigView } from "../api";
import { PAGE_IDS } from "../routes";
import { S } from "../strings";

const log = (raw: string): AppEvent[] =>
  raw
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as AppEvent);
const worlds: Record<string, () => WorldState> = {
  "a first round": () => reduceEvents(log(firstRound)),
  "seven towers": () => reduceEvents(log(cloudTowers)),
  "a season": () => reduceEvents(log(seasonOne)),
  "a large town": () => {
    // No recorded town has grown to where its landmarks open: they stand here on the ground kept for them.
    const state = reduceEvents(log(seasonOne));
    state.town.blocks = 7;
    for (const { id, kind, rect } of landmarksFor(7))
      state.plots[`plot-${id}`] = {
        plotId: `plot-${id}`,
        kind,
        ownerId: id,
        ...rect,
        entrance: { x: rect.x, y: rect.y },
      };
    return state;
  },
};
/** An AI nobody has connected yet, on the plot kept for it. */
const toCome = (state: WorldState): TowerSite[] =>
  towerSites(state, [
    { towerId: "later", name: "Later Tower", providerId: "later", colour: "#345678", shape: "slab" },
  ]);

let draw: (state: WorldState, id: string, config?: ConfigView | null) => string;
beforeAll(async () => {
  const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal("matchMedia", () => ({ matches: false, ...quiet }));
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "", hostname: "127.0.0.1" });
  vi.stubGlobal("window", { ...quiet, location, matchMedia, innerWidth: 1280, innerHeight: 800 });
  vi.stubGlobal("document", {
    ...quiet,
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({}),
  });
  const { TownPanel } = await import("./townpanel");
  draw = (state, id, config = null) =>
    renderToStaticMarkup(
      createElement(TownPanel, { state, config, sites: toCome(state), id, onClose: () => undefined }),
    );
});

describe("the panel of a thing in the town", () => {
  it("says what it is, whatever is pressed, with no gap and no grade, and leads to pages that are there", () => {
    const kinds = new Set<string>();
    for (const [world, make] of Object.entries(worlds)) {
      const state = make();
      for (const thing of townThings(state, toCome(state))) {
        kinds.add(thing.kind);
        const html = draw(state, thing.id);
        const where = `${thing.kind} ${thing.id} in ${world}`;
        const words = html.replace(/<[^>]*>/g, "\n");
        expect(words, where).not.toMatch(/\b(NaN|undefined|null)\b|\[object |&#x27;/);
        expect(html, where).not.toContain(S.body.notInTown);
        expect(/<h2[^>]*>\s*([^<]+)</.exec(html)?.[1]?.length ?? 0, where).toBeGreaterThan(2);
        // No grade of an idea is said in the town (decision 169).
        expect(html, where).not.toMatch(/class="gr g[A-F]"/);
        for (const [, href] of html.matchAll(/href="(#[^"]+)"/g))
          expect([...PAGE_IDS], `${where}: ${href}`).toContain((href ?? "").split("/")[1]);
      }
    }
    for (const kind of ["tower", "site", "agent", "pizzeria", "landmark"]) expect([...kinds]).toContain(kind);
  });

  it("says that a thing which has gone isn't in the town", () => {
    expect(draw((worlds["a season"] as () => WorldState)(), "nothing-of-this-name")).toContain(
      S.body.notInTown,
    );
  });
});
