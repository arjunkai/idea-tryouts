import type { Plot, WorldState } from "../state";
import { entranceFor, freeTowerSites, generateTown, type TownLayout } from "../town";
import type { TowerSpec } from "./scene";

/**
 * A tower that is in the config and not in the town yet: a cloud tower whose key has not been
 * saved (decision 450): every tower shows, whatever the town's level.
 * It is not a tower in the world: it has no staff, plays no round and is in no table. It has a
 * place, which is drawn as a building site, and a panel with the field its key goes in.
 */
export interface PendingTower {
  towerId: string;
  name: string;
  providerId: string;
  colour: string;
  shape: string;
}

/** A pending tower and the plot kept for it. */
export interface TowerSite extends PendingTower {
  plot: Plot;
}

/** What a site's address in the town starts with: the tower's id follows. */
export const SITE_PREFIX = "site:";

type Rect = Pick<Plot, "x" | "y" | "w" | "h">;

/** Every footprint a tower site must keep clear of: the towers' own plots. */
function towerPlots(state: WorldState): Rect[] {
  return Object.values(state.plots).filter((p) => p.kind === "tower");
}

/**
 * The tower site kept for whoever is `rank` places down the line of towers still to come (0 for
 * the next one), or null when downtown has none left. The line is the pending towers in the
 * config's order, so a tower's site never moves when another's key is saved first: the one that
 * opens leaves the line and takes its site with it, and every tower behind it moves up one place
 * in a list that is one site shorter.
 */
export function towerSiteAt(state: WorldState, rank: number): Rect | null {
  return freeTowerSites(state.town.blocks, towerPlots(state))[rank] ?? null;
}

/** A tower's plot on a site, as the event that assigns it carries it. */
export function towerPlotOn(layout: Pick<TownLayout, "cells" | "size">, towerId: string, site: Rect): Plot {
  const rect = { x: site.x, y: site.y, w: site.w, h: site.h };
  return {
    plotId: `plot-tower-${towerId}`,
    kind: "tower",
    ownerId: towerId,
    ...rect,
    entrance: entranceFor(layout, rect),
  };
}

/**
 * Where each pending tower will stand: the free tower sites in the order they are taken, one for
 * each pending tower in the order given (the config's). A tower with no site left is left out.
 * The server puts a tower on the same site when its key arrives (`towerSiteAt` with its place in
 * the same line), so what was drawn as its building site is where it rises.
 */
export function towerSites(
  state: WorldState,
  pending: readonly PendingTower[],
  layout?: Pick<TownLayout, "cells" | "size">,
): TowerSite[] {
  if (pending.length === 0 || !state.world) return [];
  const town = layout ?? generateTown(state.world.seed, state.towerOrder, state.town.blocks);
  const free = freeTowerSites(state.town.blocks, towerPlots(state));
  return pending.flatMap((tower, i) => {
    const site = free[i];
    // A tower already in the town is not pending, whatever the list says.
    if (!site || state.towers[tower.towerId]) return [];
    return [{ ...tower, plot: towerPlotOn(town, tower.towerId, site) }];
  });
}

/** A site's name plate: the address it stands on, the tower's name and the tower's own colour. */
export interface SitePlate {
  id: string;
  name: string;
  colour: string;
}

/**
 * The name plates over the towers still to come, one for each site, in the sites' order
 * (decision 452), so that it is seen whose it is without a press. A plate stands on the site's own address, so it
 * points at the scaffold and never at a tower.
 */
export function sitePlates(sites: readonly TowerSite[]): SitePlate[] {
  return sites.map((site) => ({
    id: `${SITE_PREFIX}${site.towerId}`,
    name: site.name,
    colour: site.colour,
  }));
}

/**
 * A site as the town draws it: a tower's building site, in the tower's own colour, with nothing
 * that an open tower has. Its id is the site's address, so nothing takes it for the tower.
 */
export function siteSpec(site: TowerSite): TowerSpec {
  return {
    towerId: `${SITE_PREFIX}${site.towerId}`,
    name: site.name,
    plot: { x: site.plot.x, y: site.plot.y, w: site.plot.w, h: site.plot.h, entrance: site.plot.entrance },
    footprint: site.plot.w * site.plot.h,
    shape: site.shape,
    floors: 1,
    colour: site.colour,
    signText: site.name,
    status: "open",
    statusReason: "",
    backAt: null,
    providerId: site.providerId,
    family: "other",
    sharePrice: null,
    champion: false,
    buildingSite: true,
    dark: false,
    kitchen: null,
    tokensPerSecond: null,
    lastActivityAt: 0,
    lobbyTrophies: [],
    link: `#/town/${encodeURIComponent(`${SITE_PREFIX}${site.towerId}`)}`,
  };
}
