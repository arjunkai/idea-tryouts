import { describe, expect, it } from "vitest";
import { applyEvent, initialState, type WorldState } from "../state";
import { freeTowerSites, generateTown, TOWER_SITES, towerSiteRects } from "../town";
import { findTownThing, townThings } from "./scene";
import {
  type PendingTower,
  SITE_PREFIX,
  sitePlates,
  siteSpec,
  towerPlotOn,
  towerSiteAt,
  towerSites,
} from "./sites";

const pending = (id: string): PendingTower => ({
  towerId: id,
  name: `${id} Tower`,
  providerId: id,
  colour: "#336699",
  shape: "block",
});

/** A town with its first towers standing where a new world puts them. */
function town(ids: string[]): WorldState {
  const state = initialState();
  let seq = 0;
  const add = (type: string, towerId: string | null, payload: unknown): void =>
    applyEvent(state, {
      seq: ++seq,
      ts: seq,
      v: 1,
      roundId: null,
      actorId: null,
      towerId,
      type,
      payload,
    } as never);
  add("world.created", null, { seed: "seed-a", name: "Idea Tryouts" });
  for (const id of ids) found(state, id, add);
  for (const plot of generateTown("seed-a", ids, state.town.blocks).plots)
    add("plot.assigned", plot.ownerId, plot);
  return state;
}

/** A tower founded and opened, as the server founds one. */
function found(
  _state: WorldState,
  id: string,
  add: (type: string, towerId: string | null, payload: unknown) => void,
): void {
  add("tower.founded", id, {
    name: `${id} Tower`,
    providerId: id,
    family: "other",
    policy: "mock",
    dataUse: "local",
    colour: "#111111",
    shape: "block",
    blurb: "",
  });
  add("tower.opened", id, {});
}
const at = (p: { x: number; y: number }): string => `${p.x},${p.y}`;

describe("the places a tower can stand", () => {
  it("are twelve, none on another, and a new town's towers take them in order", () => {
    const state = town(["claude", "ollama", "mock"]);
    const sites = towerSiteRects(state.town.blocks);
    expect(sites).toHaveLength(TOWER_SITES);
    expect(new Set(sites.map(at)).size).toBe(TOWER_SITES);
    const plots = ["claude", "ollama", "mock"].map((id) => state.plots[`plot-tower-${id}`]);
    expect(plots.map((p) => at(p as { x: number; y: number }))).toEqual(sites.slice(0, 3).map(at));
    expect(freeTowerSites(state.town.blocks, plots as never).map(at)).toEqual(sites.slice(3).map(at));
  });
});

describe("towerSites: where the towers still to come will stand (decision 450)", () => {
  it("gives each pending tower the next free site, in the order given, with a door on a road", () => {
    const state = town(["claude", "ollama", "mock"]);
    const sites = towerSites(state, [pending("gemini"), pending("groq")]);
    const free = towerSiteRects(state.town.blocks).slice(3);
    expect(sites.map((s) => s.towerId)).toEqual(["gemini", "groq"]);
    expect(sites.map((s) => at(s.plot))).toEqual(free.slice(0, 2).map(at));
    for (const s of sites) {
      expect(s.plot).toMatchObject({
        plotId: `plot-tower-${s.towerId}`,
        kind: "tower",
        ownerId: s.towerId,
        w: 3,
        h: 3,
      });
      // Its door is beside it, not on it.
      const { x, y } = s.plot.entrance;
      expect(x < s.plot.x || x >= s.plot.x + 3 || y < s.plot.y || y >= s.plot.y + 3).toBe(true);
    }
  });

  it("has none in a town with nothing pending, and none before there is a world", () => {
    expect(towerSites(town(["claude"]), [])).toEqual([]);
    expect(towerSites(initialState(), [pending("gemini")])).toEqual([]);
  });

  it("leaves out a tower that is already in the town, and one with no site left", () => {
    const state = town(["claude", "ollama"]);
    expect(towerSites(state, [pending("ollama")])).toEqual([]);
    const many = Array.from({ length: TOWER_SITES }, (_, i) => pending(`p${i}`));
    expect(towerSites(state, many)).toHaveLength(TOWER_SITES - 2);
  });

  it("keeps every site where it was when a tower further down the line opens first", () => {
    const state = town(["claude", "ollama", "mock"]);
    const line = [pending("gemini"), pending("groq"), pending("nvidia")];
    const before = new Map(towerSites(state, line).map((s) => [s.towerId, at(s.plot)]));
    // Groq's key is saved first: it is one place down the line, and takes the site drawn for it.
    const site = towerSiteAt(state, 1);
    expect(site && at(site)).toBe(before.get("groq"));
    const layout = generateTown("seed-a", state.towerOrder, state.town.blocks);
    const plot = towerPlotOn(layout, "groq", site as NonNullable<typeof site>);
    let seq = state.seq;
    const add = (type: string, towerId: string | null, payload: unknown): void =>
      applyEvent(state, {
        seq: ++seq,
        ts: seq,
        v: 1,
        roundId: null,
        actorId: null,
        towerId,
        type,
        payload,
      } as never);
    found(state, "groq", add);
    add("plot.assigned", "groq", plot);
    const after = towerSites(state, [pending("gemini"), pending("nvidia")]);
    expect(after.map((s) => [s.towerId, at(s.plot)])).toEqual([
      ["gemini", before.get("gemini")],
      ["nvidia", before.get("nvidia")],
    ]);
    // And the next: nvidia, now one place down, still rises where its site stood.
    const next = towerSiteAt(state, 1);
    expect(next && at(next)).toBe(before.get("nvidia"));
  });

  it("has no site once downtown is full", () => {
    const ids = Array.from({ length: TOWER_SITES }, (_, i) => `t${i}`);
    const state = town(ids);
    expect(towerSiteAt(state, 0)).toBeNull();
    expect(towerSites(state, [pending("late")])).toEqual([]);
  });
});

describe("a site as a thing in the town", () => {
  const state = town(["claude", "ollama", "mock"]);
  const sites = towerSites(state, [pending("gemini")]);

  it("is drawn as its tower's building site, under an address of its own", () => {
    const spec = siteSpec(sites[0] as NonNullable<(typeof sites)[number]>);
    expect(spec).toMatchObject({
      towerId: `${SITE_PREFIX}gemini`,
      name: "gemini Tower",
      buildingSite: true,
      colour: "#336699",
      shape: "block",
      kitchen: null,
      champion: false,
    });
    expect(spec.plot).toMatchObject({ w: 3, h: 3 });
  });

  it("has a name plate on its own address, in its tower's name and colour", () => {
    expect(sitePlates(sites)).toEqual([{ id: "site:gemini", name: "gemini Tower", colour: "#336699" }]);
    // The plate's address is the one the town draws the scaffold under, and the one a press opens.
    const spec = siteSpec(sites[0] as NonNullable<(typeof sites)[number]>);
    expect(sitePlates(sites)[0]?.id).toBe(spec.towerId);
    expect(findTownThing(state, "site:gemini", sites)?.name).toBe("gemini Tower");
    expect(sitePlates([])).toEqual([]);
  });

  it("is in the list of things after the towers, and found by its address; a tower's id is not taken", () => {
    const things = townThings(state, sites);
    const site = things.find((t) => t.kind === "site");
    expect(site).toMatchObject({
      id: "site:gemini",
      refId: "gemini",
      name: "gemini Tower",
      group: "towers",
      markId: null,
    });
    expect(things.findIndex((t) => t.kind === "site")).toBeGreaterThan(
      things.findIndex((t) => t.id === "mock"),
    );
    expect(findTownThing(state, "site:gemini", sites)?.kind).toBe("site");
    expect(findTownThing(state, "gemini", sites)).toBeNull();
    // With no sites handed in, the town is as it was.
    expect(townThings(state).some((t) => t.kind === "site")).toBe(false);
    expect(findTownThing(state, "site:gemini")).toBeNull();
  });
});
