import { framesASecond } from "../gpu";
import { S } from "../strings";
import { Question } from "./dialog";

/**
 * Asked before the 3D town is shown on a computer it drew too slowly on (decision 425): what was measured and what it
 * needs. The 2D map has the keyboard and Escape keeps it, so one Enter never slows the computer down. Said yes to once,
 * it isn't asked again.
 */
export function Slow3dDialog({
  open,
  ms,
  onCancel,
  onUse3d,
}: {
  open: boolean;
  /** A frame's cost at the lowest level when it was measured, in milliseconds; null where 3D is drawn without a graphics card and was not tried. */
  ms: number | null;
  onCancel: () => void;
  onUse3d: () => void;
}) {
  if (!open) return null;
  return (
    <Question
      id="slow3d"
      title={S.headings.slow3d}
      text={ms === null ? S.body.slow3dSoftware : S.body.slow3dWhy(framesASecond(ms))}
      safe={{ label: S.buttons.keep2d, press: onCancel }}
      go={{ label: S.buttons.use3d, press: onUse3d }}
    />
  );
}
