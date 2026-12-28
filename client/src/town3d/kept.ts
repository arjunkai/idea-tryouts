import type { Rig } from "./rig";

/**
 * The camera's view, kept when the scene is unmounted for a dashboard page so coming back shows
 * the same view. In a module of its own with no three.js, so the main chunk's outline of the
 * town, shown while the scene opens again, is drawn from the view the scene will open on.
 */
export interface KeptView {
  rig: Rig;
  /** The whole town is in view, from whichever side, so it follows the window and the town as they change. */
  whole: boolean;
}

let kept: KeptView | null = null;

export function keptView(): KeptView | null {
  return kept;
}

export function keepView(view: KeptView): void {
  kept = view;
}
