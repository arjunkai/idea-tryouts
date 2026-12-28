import { claudePaysBy, type DataUse, type WorldState } from "@agent-city/shared";
import type { TowerConfig } from "./config";

/**
 * The data-use label that applies right now: the Claude tower counts as "may train" until the user confirms. What a key
 * pays for falls under Anthropic's commercial terms, which rule training out (`anthropic-api` in cloud-providers.json).
 */
export function effectiveDataUse(state: WorldState, tower: TowerConfig): DataUse {
  if (
    tower.providerId === "claude-cli" &&
    (state.settings[`tower.${tower.id}.privacyConfirmed`] === true || claudePaysBy(state.settings) === "key")
  ) {
    return "no training";
  }
  return tower.dataUse;
}
