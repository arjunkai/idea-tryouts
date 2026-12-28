/**
 * The town's small idle life (brief 05, "Life"): the few things that move with no event behind
 * them, and how much of them still follows the state. Pure functions of the time and of numbers
 * the scene gives; `idle-life.tsx` only draws what these say (decision 159).
 *
 * Cars are left out: on a road, any vehicle reads as a delivery, and a scooter is a real model
 * call. Birds were tried and left out: a few pixels at the home view, black shards close to the
 * camera (decision 159). Nothing here moves when the view is still (reduced motion, Still view).
 */

/**
 * Red obstruction lights flash 30 times a minute: the nominal rate of an FAA L-864 light, whose
 * allowed range is 20 to 40 (FAA AC 150/5345-43H). One flash every two seconds.
 */
export const BEACON_PERIOD = 2;
/** How long each flash is lit, in seconds. */
export const BEACON_ON = 0.6;

/** Whether the aviation lights on cranes and masts are lit at this time. Steady when nothing may move. */
export function beaconOn(seconds: number, still: boolean): boolean {
  if (still) return true;
  const t = ((seconds % BEACON_PERIOD) + BEACON_PERIOD) % BEACON_PERIOD;
  return t < BEACON_ON;
}

/** The most puffs over the chimney at once, so a busy kitchen does not hide the town. */
export const SMOKE_MAX = 6;
/** Seconds a puff takes to rise and thin away. */
export const SMOKE_LIFE = 4.5;
/** How high a puff rises in its life, in world units. */
export const SMOKE_RISE = 0.95;

export interface Puff {
  /** From the top of the chimney. */
  x: number;
  y: number;
  z: number;
  /** Its radius. */
  scale: number;
}

const frac = (x: number): number => x - Math.floor(x);

/**
 * The smoke over the pizzeria's chimney while `ovens` orders are cooking (calls running, not from
 * the cache): none when there are none, two for one order and one more for each further order,
 * up to `SMOKE_MAX`. Each puff rises and drifts a little with the wind, grows, and thins away at
 * the end; its place in its life comes from the time and its index, so the puffs are evenly
 * spaced. When the view is still they stand where they would at time nought.
 */
export function smokePuffs(ovens: number, seconds: number, still: boolean): Puff[] {
  if (ovens <= 0) return [];
  const n = Math.min(SMOKE_MAX, 1 + Math.ceil(ovens));
  const at = still ? 0 : seconds;
  const out: Puff[] = [];
  for (let i = 0; i < n; i++) {
    const life = frac(at / SMOKE_LIFE + i / n);
    const grow = 0.07 + 0.17 * life;
    const fade = life < 0.12 ? life / 0.12 : life > 0.72 ? Math.max(0, 1 - (life - 0.72) / 0.28) : 1;
    out.push({
      x: 0.32 * life + 0.05 * Math.sin(life * 5 + i * 1.9),
      y: 0.04 + SMOKE_RISE * life,
      z: 0.12 * life,
      scale: grow * fade,
    });
  }
  return out;
}
