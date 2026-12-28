import { type AppEvent, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import { buildGroundModel, layoutOf } from "../town3d/model";
import { homeRig } from "../town3d/rig";
import { ghostTown } from "./ghost";

const state = (): WorldState =>
  reduceEvents(
    seasonOne
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as AppEvent),
  );

describe("the town's outline while it opens", () => {
  it("is drawn from the view the 3D town opens on", () => {
    const s = state();
    const layout = layoutOf(s);
    if (!layout) throw new Error("no layout");
    const ground = buildGroundModel(s, layout);
    for (const [w, h] of [
      [1280, 800],
      [1280, 480],
      [700, 900],
    ] as const) {
      const expected = homeRig(ground.bounds, w / h);
      const ghost = ghostTown(s, w, h);
      expect(ghost?.rig.tx).toBeCloseTo(expected.tx, 9);
      expect(ghost?.rig.tz).toBeCloseTo(expected.tz, 9);
      expect(ghost?.rig.dist).toBeCloseTo(expected.dist, 9);
    }
  });

  it("has the open blocks and a piece of glass for every tower, inside the window", () => {
    const s = state();
    const ghost = ghostTown(s, 1280, 800);
    expect(ghost?.blocks.length).toBeGreaterThan(0);
    for (const id of s.towerOrder) {
      const solid = ghost?.solids.find((g) => g.id === id);
      expect(solid?.faces.some((f) => f.side === "top")).toBe(true);
      for (const face of solid?.faces ?? []) {
        for (const pair of face.points.split(" ")) {
          const [x, y] = pair.split(",").map(Number);
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(1280);
          expect(y).toBeGreaterThan(0);
          expect(y).toBeLessThan(800);
        }
      }
    }
  });

  it("is nothing before the town is known", () => {
    expect(ghostTown(reduceEvents([]), 1280, 800)).toBeNull();
  });
});
