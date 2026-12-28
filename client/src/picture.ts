import { S } from "./strings";

/** The town's picture levels, chosen under Settings, Appearance (decision 156; the View menu kept them until 2026-12-20). */
export const PICTURE_LEVELS = ["auto", "high", "medium", "low"] as const;
export type PictureLevel = (typeof PICTURE_LEVELS)[number];
export const PICTURE_LABEL: Record<PictureLevel, string> = {
  auto: S.labels.pictureAuto,
  high: S.labels.pictureHigh,
  medium: S.labels.pictureMedium,
  low: S.labels.pictureLow,
};
