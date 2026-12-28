import { describe, expect, it } from "vitest";
import { Bag, castDepth, FINE } from "./kit";

describe("Bag.fine: rods too thin for a clean shadow cast none (decision 469)", () => {
  it("marks every vertex of what is drawn in it, and nothing else", () => {
    const bag = new Bag(2);
    bag.box(0, 0, 0, 1, 1, 1, "#ffffff");
    bag.fine(() => {
      bag.box(2, 0, 0, 0.04, 2, 0.04, "#d9a441");
    });
    bag.box(4, 0, 0, 1, 1, 1, "#ffffff");
    const g = bag.build();
    const mark = g?.getAttribute(FINE);
    const at = g?.getAttribute("position");
    if (!mark || !at) throw new Error("no geometry");
    expect(mark.count).toBe(at.count);
    let fine = 0;
    for (let i = 0; i < at.count; i++) {
      // The rod stands at x = 2, a twenty-fifth of a cell thick; the two boxes are half a cell from 0 and 4.
      const isRod = Math.abs(at.getX(i) - 2) < 0.03;
      expect(mark.getX(i), `vertex ${i} at x ${at.getX(i)}`).toBe(isRod ? 1 : 0);
      if (isRod) fine++;
    }
    expect(fine).toBe(36);
  });

  it("goes back to casting after the call, and nests", () => {
    const bag = new Bag(1);
    bag.fine(() => {
      bag.fine(() => bag.box(0, 0, 0, 0.02, 1, 0.02, "#000000"));
      bag.box(1, 0, 0, 0.02, 1, 0.02, "#000000");
    });
    bag.box(2, 0, 0, 1, 1, 1, "#ffffff");
    const g = bag.build();
    const mark = g?.getAttribute(FINE);
    const at = g?.getAttribute("position");
    if (!mark || !at) throw new Error("no geometry");
    for (let i = 0; i < at.count; i++) expect(mark.getX(i)).toBe(at.getX(i) < 1.2 ? 1 : 0);
  });

  it("leaves a geometry with nothing fine in it unmarked, so all of it casts", () => {
    const bag = new Bag(1);
    bag.box(0, 0, 0, 1, 1, 1, "#ffffff");
    expect(bag.build()?.getAttribute(FINE)).toBeUndefined();
    // A bag is used again after building: nothing is carried over.
    const again = new Bag(1);
    again.fine(() => again.box(0, 0, 0, 0.02, 1, 0.02, "#000000"));
    again.build();
    again.box(0, 0, 0, 1, 1, 1, "#ffffff");
    expect(again.build()?.getAttribute(FINE)).toBeUndefined();
  });

  it("gives the shadow pass a depth material that reads the mark", () => {
    const material = castDepth();
    const shader = {
      vertexShader: "void main() {\n\t#include <project_vertex>\n}",
      fragmentShader: "",
      uniforms: {},
    };
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain(`attribute float ${FINE};`);
    expect(shader.vertexShader).toContain("gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 )");
    // The mark is read after the vertex has been placed, so the move is the last word.
    expect(shader.vertexShader.indexOf("gl_Position")).toBeGreaterThan(
      shader.vertexShader.indexOf("project_vertex"),
    );
  });
});
