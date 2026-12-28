import {
  allowsPrivate,
  claudePaysBy,
  type DataUse,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";

/**
 * What each tower does with what it is sent, where the owner decides what to send (decision 324;
 * the owner's whole pass, decision 304). One rule for every page: Claude's tower counts as "may
 * train" until the owner confirms its privacy setting in Settings.
 */

/** The label that applies to a tower right now. */
export function dataUseOf(tower: TowerState, state: Pick<WorldState, "settings">): DataUse {
  if (tower.providerId === "claude-cli")
    return state.settings[`tower.${tower.id}.privacyConfirmed`] === true ||
      claudePaysBy(state.settings) === "key"
      ? "no training"
      : "may train";
  return tower.dataUse;
}

/** Whether a private brief passes this tower by. The practice tower sends nothing anywhere. */
export function skipsPrivate(state: WorldState, towerId: string): boolean {
  const tower = state.towers[towerId];
  return tower !== undefined && tower.policy !== "mock" && !allowsPrivate(dataUseOf(tower, state));
}

/** The towers that are open, split by whether a private brief or profile may go to them. */
export function privateSplit(state: WorldState): { goes: string[]; sitsOut: string[] } {
  const goes: string[] = [];
  const sitsOut: string[] = [];
  for (const id of state.towerOrder) {
    const tower = state.towers[id];
    if (!tower?.opened || tower.policy === "mock") continue;
    (allowsPrivate(dataUseOf(tower, state)) ? goes : sitsOut).push(tower.name);
  }
  return { goes, sitsOut };
}
