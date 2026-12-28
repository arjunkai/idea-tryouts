import { type PendingTower, towerSiteAt } from "@agent-city/shared";
import type { App } from "../app";
import { CloudProvider } from "../providers/cloud";

type Parts = Pick<App, "config" | "providers" | "store" | "env">;

/**
 * The towers still to come: every enabled tower in the config whose cloud provider has no key yet,
 * in the config's order. Each has a building site in the town until its key is saved (decision
 * 450), in practice mode too: left out there, they were taken for lost (the owner, 2026-12-25).
 */
export function pendingTowers(app: Parts): PendingTower[] {
  return app.config.towers.flatMap((tower) => {
    const provider = app.providers.get(tower.providerId);
    if (!tower.enabled || app.store.state.towers[tower.id]) return [];
    if (!(provider instanceof CloudProvider) || provider.configured) return [];
    return [
      {
        towerId: tower.id,
        name: tower.name,
        providerId: tower.providerId,
        colour: tower.colour,
        shape: tower.shape,
      },
    ];
  });
}

/**
 * Where a tower that has just been founded stands. A cloud tower takes the site that was kept for
 * it, which is where its building site was drawn: as many free sites along as there are towers
 * still pending before it in the config. A tower that never waits for a key takes the first free
 * site, and one the mayor founded (`towerId` not in the config) takes the first after every site
 * that is kept. Null when downtown has no site left.
 */
export function siteForNewTower(app: Parts, towerId: string | null): ReturnType<typeof towerSiteAt> {
  const pending = pendingTowers(app);
  const order = app.config.towers.map((t) => t.id);
  const at = towerId === null ? -1 : order.indexOf(towerId);
  const provider = at === -1 ? undefined : app.providers.get(app.config.towers[at]?.providerId ?? "");
  const rank =
    at === -1
      ? pending.length
      : provider instanceof CloudProvider
        ? pending.filter((p) => order.indexOf(p.towerId) < at).length
        : 0;
  return towerSiteAt(app.store.state, rank);
}
