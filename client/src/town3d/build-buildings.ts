import { type BuildingState, rngFromString } from "@agent-city/shared";
import { tree } from "./build-ground";
import { crane, peg, scaffold } from "./build-towers";
import { KERB, STOREY } from "./heights";
import type { Layers } from "./kit";
import { mix } from "./kit";
import { C, SNOW_ANGLE, snowOn, snowyRoof } from "./look";

/**
 * A built idea: its archetype's shape in the
 * spec's three colours, floors and roof style, or the construction stage it
 * has reached. Drawn in the lot's own frame: +z is the side its door is on,
 * `w` by `d` is the lot.
 */

export { buildingHeight } from "./heights";

function windows(
  L: Layers,
  w: number,
  d: number,
  floors: number,
  z0: number,
  seed: string,
  groundFloor: boolean,
): void {
  const rng = rngFromString(`${seed}|windows`);
  const cols = Math.max(1, Math.round(w / 0.42));
  const rows = Math.max(1, Math.round(d / 0.5));
  for (let f = groundFloor ? 0 : 1; f < floors; f++) {
    const y = KERB + 0.13 + f * STOREY;
    for (let i = 0; i < cols; i++) {
      const x = -w / 2 + (w / cols) * (i + 0.5);
      // The front and the back.
      for (const side of [1, -1]) {
        if (f === 0 && side === 1) continue;
        L.solid.box(x, y, z0 + (side * d) / 2, 0.17, 0.2, 0.03, C.glass, 0.01);
        if (rng.chance(0.55))
          L.glow.box(x, y + 0.015, z0 + side * (d / 2 + 0.017), 0.14, 0.17, 0.004, C.light);
      }
    }
    for (let j = 0; j < rows; j++) {
      const z = z0 - d / 2 + (d / rows) * (j + 0.5);
      for (const side of [1, -1]) {
        L.solid.box((side * w) / 2, y, z, 0.03, 0.2, 0.17, C.glass, 0.01);
        if (rng.chance(0.55)) L.glow.box(side * (w / 2 + 0.017), y + 0.015, z, 0.004, 0.17, 0.14, C.light);
      }
    }
  }
}

/** How much of its wall's colour a roof takes: enough to be a colour, still the darkest part. */
const ROOF_LIFT = 0.42;
const roofColour = (dark: string, wall: string): string => mix(dark, wall, ROOF_LIFT);

function roof(
  L: Layers,
  style: string,
  w: number,
  d: number,
  y: number,
  z0: number,
  dark: string,
  trim: string,
  wall: string,
): void {
  // A roof in the palette's darkest colour was nearly black in sun and by night: its wall's colour
  // is mixed in, so a roof reads as the same building's, a shade deeper.
  const roofC = roofColour(dark, wall);
  const rng = rngFromString(`roof-snow|${style}|${w}|${d}`);
  const lay = (at: number, z: number, lw: number, ld: number, colour: string): void =>
    L.solid.drift(0, at, z, lw, ld, snowOn(colour), 0.03, 0.06, () => rng.next());
  switch (style) {
    case "pitched":
      L.solid.prism(0, y, z0, w + 0.1, 0.34, d + 0.1, roofC, w < d, snowyRoof(roofC));
      L.solid.box(w * 0.22, y + 0.1, z0 - d * 0.15, 0.09, 0.3, 0.09, trim);
      break;
    case "sawtooth": {
      const teeth = Math.max(2, Math.round(d / 0.5));
      for (let i = 0; i < teeth; i++) {
        const z = z0 - d / 2 + (d / teeth) * (i + 0.5);
        L.solid.wedge(0, y, z, w, 0.22, d / teeth, roofC, 0, snowyRoof(roofC));
        L.solid.box(0, y + 0.03, z - d / teeth / 2 + 0.012, w * 0.82, 0.15, 0.012, C.glass);
      }
      break;
    }
    case "dome":
      L.solid.box(0, y, z0, w, 0.06, d, trim, 0.02);
      lay(y + 0.06, z0, w - 0.06, d - 0.06, trim);
      L.solid.dome(0, y + 0.06, z0, Math.min(w, d) * 0.4, roofC, 0.75, 14, 6, {
        colour: snowOn(roofC),
        angle: SNOW_ANGLE,
      });
      break;
    case "terrace":
      // A set-back top with a rail and planters.
      L.solid.box(0, y, z0, w, 0.05, d, trim, 0.02);
      lay(y + 0.05, z0, w - 0.12, d - 0.12, trim);
      L.solid.box(0, y + 0.05, z0 - d * 0.15, w * 0.7, 0.25, d * 0.5, wall, 0.03);
      lay(y + 0.3, z0 - d * 0.15, w * 0.7 - 0.06, d * 0.5 - 0.06, wall);
      L.solid.box(0, y + 0.05, z0 + d / 2 - 0.04, w - 0.08, 0.08, 0.02, dark);
      L.solid.ball(w * 0.32, y + 0.05, z0 + d * 0.28, 0.07, "#8fc27c");
      L.solid.ball(-w * 0.32, y + 0.05, z0 + d * 0.28, 0.07, "#a6d08b");
      break;
    default:
      L.solid.box(0, y, z0, w + 0.04, 0.08, d + 0.04, trim, 0.02);
      L.solid.box(0, y + 0.06, z0, w - 0.1, 0.025, d - 0.1, mix(dark, C.card, 0.5));
      lay(y + 0.085, z0, w - 0.14, d - 0.14, mix(dark, C.card, 0.5));
      L.solid.box(w * 0.2, y + 0.08, z0 - d * 0.2, 0.2, 0.1, 0.16, C.cardShade, 0.02);
  }
}

/** The one feature that tells each archetype apart from above. `fz` is the front wall's z; the forecourt is in front of it. */
function feature(
  L: Layers,
  category: string,
  w: number,
  bd: number,
  fz: number,
  yard: number,
  h: number,
  pal: [string, string, string],
  seed: string,
): void {
  const [wall, trim, dark] = pal;
  const g = KERB;
  const rng = rngFromString(`${seed}|feature`);
  switch (category) {
    case "food-drink": {
      // An awning, and tables with umbrellas out front.
      L.solid.wedge(0, g + 0.3, fz + 0.14, w * 0.9, 0.1, 0.28, wall, Math.PI);
      L.solid.box(0, g + 0.28, fz + 0.27, w * 0.9, 0.03, 0.02, trim);
      const tables = Math.max(1, Math.min(3, Math.round(w / 0.6)));
      for (let i = 0; i < tables; i++) {
        const x = -w / 2 + (w / tables) * (i + 0.5);
        const z = fz + Math.max(0.3, yard * 0.6);
        L.solid.cyl(x, g, z, 0.08, 0.09, C.card, 0.08, 8);
        L.solid.cyl(x, g + 0.09, z, 0.012, 0.2, C.steel, 0.012, 5);
        L.solid.cyl(x, g + 0.27, z, 0.15, 0.07, i % 2 ? trim : wall, 0.01, 8);
      }
      break;
    }
    case "retail":
      // A wide shop window, a sign board on the roof edge, crates outside.
      L.solid.box(0, g + 0.06, fz, w * 0.78, 0.26, 0.04, C.glass, 0.01);
      L.glow.box(0, g + 0.08, fz + 0.022, w * 0.72, 0.2, 0.004, C.light);
      L.solid.box(0, g + h - 0.02, fz + 0.03, w * 0.7, 0.2, 0.05, dark, 0.02);
      L.solid.box(w * 0.3, g, fz + 0.2, 0.14, 0.1, 0.12, C.wood, 0.01);
      L.solid.box(w * 0.3 - 0.12, g, fz + 0.24, 0.1, 0.08, 0.1, trim, 0.01);
      break;
    case "games-fun": {
      // A marquee: a deep canopy with a row of bulbs, and a ball on the roof.
      L.solid.box(0, g + 0.34, fz + 0.14, w * 0.94, 0.07, 0.3, dark, 0.02);
      const bulbs = Math.max(3, Math.round(w / 0.16));
      for (let i = 0; i < bulbs; i++)
        L.glow.ball(
          -w * 0.44 + (w * 0.88 * i) / (bulbs - 1),
          g + 0.3,
          fz + 0.28,
          0.022,
          i % 2 ? "#ffe9a8" : "#ffb37a",
        );
      L.solid.ball(-w * 0.25, g + h, fz - bd * 0.3, 0.13, trim);
      break;
    }
    case "health-care":
      // A ramp to the door and a plain sign post. No cross: that emblem is protected.
      L.solid.wedge(w * 0.2, g, fz + 0.22, 0.3, 0.07, 0.44, C.concrete, Math.PI);
      L.solid.box(w * 0.2 + 0.17, g, fz + 0.22, 0.015, 0.16, 0.44, C.steel);
      L.solid.box(-w * 0.34, g, fz + 0.2, 0.03, 0.34, 0.03, C.steel);
      L.solid.box(-w * 0.34, g + 0.26, fz + 0.2, 0.2, 0.14, 0.03, dark, 0.01);
      L.solid.box(0, g + h * 0.55, fz + 0.012, w * 0.5, 0.06, 0.02, dark);
      break;
    case "education":
      // A bell tower with a clock, and a yard behind a low fence.
      L.solid.box(-w * 0.28, g + h, fz - 0.16, 0.24, 0.3, 0.24, wall, 0.02);
      L.solid.prism(
        -w * 0.28,
        g + h + 0.3,
        fz - 0.16,
        0.3,
        0.16,
        0.3,
        roofColour(dark, wall),
        false,
        snowyRoof(roofColour(dark, wall)),
      );
      L.solid.cyl(-w * 0.28, g + h + 0.08, fz - 0.03, 0.07, 0.02, C.card, 0.07, 10);
      L.glow.cyl(-w * 0.28, g + h + 0.1, fz - 0.025, 0.05, 0.012, C.light, 0.05, 10);
      for (let i = 0; i <= 4; i++)
        L.solid.box(-w / 2 + 0.06 + ((w - 0.12) * i) / 4, g, fz + yard - 0.04, 0.025, 0.1, 0.025, C.card);
      L.solid.box(0, g + 0.07, fz + yard - 0.04, w - 0.1, 0.02, 0.02, C.card);
      break;
    case "finance-admin": {
      // Columns, steps and a pediment.
      L.solid.box(0, g, fz + 0.16, w * 0.9, 0.04, 0.34, C.card);
      L.solid.box(0, g + 0.04, fz + 0.11, w * 0.8, 0.04, 0.24, C.card);
      const cols = Math.max(2, Math.round(w / 0.3));
      for (let i = 0; i < cols; i++)
        L.solid.cyl(
          -w * 0.36 + (w * 0.72 * i) / (cols - 1),
          g + 0.08,
          fz + 0.14,
          0.035,
          Math.min(h, 0.7) - 0.08,
          C.card,
          0.03,
          8,
        );
      L.solid.prism(0, g + Math.min(h, 0.7), fz + 0.1, w * 0.86, 0.16, 0.3, trim, true);
      break;
    }
    case "work-tools":
      // An office block: bands of glass, and plant on the roof.
      L.solid.box(w * 0.18, g + h, fz - bd * 0.6, 0.3, 0.16, 0.24, C.steel, 0.02);
      L.solid.cyl(-w * 0.2, g + h, fz - bd * 0.3, 0.07, 0.12, C.cardShade, 0.07, 8);
      L.solid.box(0, g + 0.3, fz + 0.1, 0.5, 0.04, 0.22, dark, 0.01);
      break;
    case "home-property":
      // A shed front with a tool rack and a stack of timber.
      L.solid.box(0, g + 0.02, fz + 0.01, w * 0.7, 0.3, 0.03, dark, 0.01);
      L.solid.box(-w * 0.34, g, fz + 0.16, 0.24, 0.26, 0.03, C.wood);
      for (let i = 0; i < 3; i++)
        L.solid.box(-w * 0.34 - 0.07 + i * 0.07, g + 0.06, fz + 0.18, 0.015, 0.18, 0.015, C.steel);
      for (let i = 0; i < 3; i++)
        L.solid.log(w * 0.3, g + Math.floor(i / 2) * 0.07, fz + 0.14 + (i % 2) * 0.08, 0.035, 0.34, C.wood);
      break;
    case "transport-travel":
      // A roll-up door, a forecourt and a charge post.
      L.solid.box(-w * 0.12, g, fz + 0.01, Math.min(0.7, w * 0.6), 0.32, 0.03, C.steel, 0.01);
      for (let i = 0; i < 3; i++)
        L.solid.box(-w * 0.12, g + 0.07 + i * 0.09, fz + 0.03, Math.min(0.64, w * 0.55), 0.012, 0.01, dark);
      L.solid.flat(0, g, fz + yard / 2, w - 0.1, Math.max(0.1, yard - 0.08), C.mainRoad);
      L.solid.box(w * 0.36, g, fz + yard * 0.6, 0.07, 0.24, 0.07, C.card, 0.02);
      L.glow.box(w * 0.36, g + 0.15, fz + yard * 0.6 + 0.037, 0.04, 0.05, 0.004, "#9fe0b0");
      break;
    case "community-social": {
      // Bunting across the front and a noticeboard by the door.
      const flags = Math.max(4, Math.round(w / 0.13));
      for (let i = 0; i < flags; i++) {
        const t = i / (flags - 1);
        L.solid.box(
          -w * 0.45 + w * 0.9 * t,
          g + h * 0.78 - Math.sin(t * Math.PI) * 0.07,
          fz + 0.03,
          0.06,
          0.07,
          0.01,
          [trim, wall, C.gold][i % 3] as string,
        );
      }
      L.solid.box(w * 0.34, g, fz + 0.2, 0.22, 0.26, 0.03, C.wood, 0.01);
      L.solid.box(w * 0.34, g + 0.06, fz + 0.22, 0.17, 0.15, 0.01, C.card);
      break;
    }
    case "creative-media":
      // A mural down one wall, and an easel out front.
      for (let i = 0; i < 5; i++)
        L.solid.box(
          w / 2 + 0.006,
          g + 0.06 + rng.next() * (h * 0.5),
          fz - bd * (0.15 + i * 0.17),
          0.012,
          0.16 + rng.next() * 0.14,
          0.13,
          [trim, C.gold, "#e07a5f", "#7dbf9d", "#3d6f9e"][i] as string,
        );
      L.solid.box(-w * 0.3, g, fz + 0.24, 0.15, 0.2, 0.02, C.card);
      L.solid.box(-w * 0.3, g, fz + 0.27, 0.02, 0.22, 0.02, C.wood);
      break;
    case "environment-repair":
      // Solar panels on the roof and crates of things waiting to be mended.
      for (let i = 0; i < 2; i++)
        L.solid.wedge(-w * 0.2 + i * w * 0.4, g + h + 0.1, fz - bd * 0.5, w * 0.32, 0.1, 0.3, "#2f4a78");
      L.solid.box(w * 0.3, g, fz + 0.18, 0.16, 0.12, 0.14, C.wood, 0.01);
      L.solid.box(w * 0.3, g + 0.12, fz + 0.18, 0.12, 0.1, 0.1, trim, 0.01);
      L.solid.box(w * 0.14, g, fz + 0.24, 0.12, 0.09, 0.1, C.wood, 0.01);
      break;
    case "pets-animals": {
      // A fenced pen and a bale of hay.
      const pz = fz + yard / 2;
      for (let i = 0; i <= 3; i++) {
        L.solid.box(-w / 2 + 0.07 + ((w - 0.14) * i) / 3, g, fz + yard - 0.05, 0.03, 0.14, 0.03, C.wood);
      }
      L.solid.box(0, g + 0.09, fz + yard - 0.05, w - 0.12, 0.022, 0.02, C.wood);
      L.solid.box(-w / 2 + 0.07, g + 0.09, pz, 0.02, 0.022, yard - 0.1, C.wood);
      L.solid.box(w / 2 - 0.07, g + 0.09, pz, 0.02, 0.022, yard - 0.1, C.wood);
      L.solid.log(w * 0.24, g, pz, 0.07, 0.16, "#e2c46a");
      L.solid.flat(0, g, pz, w - 0.2, Math.max(0.1, yard - 0.14), "#bcd9a2");
      break;
    }
    default:
      // A plain awning.
      L.solid.wedge(0, g + 0.3, fz + 0.1, w * 0.7, 0.07, 0.2, trim, Math.PI);
  }
}

/** A lot's building at its stage. `recent` puts a crane over it. */
export function drawBuilding(L: Layers, b: BuildingState, w: number, d: number): void {
  const { spec, stage } = b;
  const [wall, trim, dark] = spec.palette as [string, string, string];
  const g = KERB;
  const iw = w - 0.26;
  const id = d - 0.26;
  if (stage === "surveyed") {
    // Pegged out: four pegs, string between them, and a board saying what is coming.
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as Array<[number, number]>) {
      L.solid.box((sx * iw) / 2, g, (sz * id) / 2, 0.035, 0.16, 0.035, C.wood);
      L.solid.box((sx * iw) / 2, g + 0.16, (sz * id) / 2, 0.045, 0.03, 0.045, C.pizza);
    }
    L.solid.box(0, g + 0.1, id / 2, iw, 0.008, 0.008, C.card);
    L.solid.box(0, g + 0.1, -id / 2, iw, 0.008, 0.008, C.card);
    L.solid.box(iw / 2, g + 0.1, 0, 0.008, 0.008, id, C.card);
    L.solid.box(-iw / 2, g + 0.1, 0, 0.008, 0.008, id, C.card);
    L.solid.box(0, g, id / 2 - 0.1, 0.025, 0.26, 0.025, C.wood);
    L.solid.box(0, g + 0.18, id / 2 - 0.1, 0.26, 0.14, 0.02, wall, 0.01);
    return;
  }
  const full = spec.floors * STOREY;
  if (stage === "foundation") {
    L.solid.box(0, g, 0, iw, 0.09, id, C.concrete, 0.02);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
      [0, -1],
      [0, 1],
    ] as Array<[number, number]>)
      L.solid.box(sx * (iw / 2 - 0.08), g + 0.09, sz * (id / 2 - 0.08), 0.02, 0.14, 0.02, C.steel);
    L.solid.cyl(iw * 0.2, g + 0.09, 0, 0.14, 0.12, "#e2cf9a", 0.01, 8);
    return;
  }
  if (stage === "frame") {
    L.solid.box(0, g, 0, iw, 0.09, id, C.concrete, 0.02);
    const xs = iw > 1.1 ? [-1, 0, 1] : [-1, 1];
    const zs = id > 1.1 ? [-1, 0, 1] : [-1, 1];
    for (const sx of xs)
      for (const sz of zs)
        L.solid.box(sx * (iw / 2 - 0.05), g + 0.09, sz * (id / 2 - 0.05), 0.035, full, 0.035, C.scaffold);
    for (let f = 1; f <= spec.floors; f++) {
      const y = g + 0.09 + f * STOREY - 0.03;
      for (const sz of zs) L.solid.box(0, y, sz * (id / 2 - 0.05), iw - 0.06, 0.03, 0.03, C.scaffold);
      for (const sx of xs) L.solid.box(sx * (iw / 2 - 0.05), y, 0, 0.03, 0.03, id - 0.06, C.scaffold);
    }
    crane(L, iw / 2 - 0.02, -id / 2 + 0.02, full + 0.8, Math.max(0.5, iw * 0.6));
    return;
  }
  if (stage === "facade") {
    // The walls are up in primer, the roof is still open, and a scaffold stands against the front.
    L.solid.box(0, g, 0, iw, full, id, mix(wall, C.card, 0.6), 0.04);
    L.solid.box(0, g + full, 0, iw - 0.12, 0.02, id - 0.12, C.concrete);
    scaffold(L, 0, id / 2 + 0.04, iw, full + 0.1);
    crane(L, iw / 2 - 0.02, -id / 2 + 0.02, full + 0.8, Math.max(0.5, iw * 0.6));
    return;
  }

  // Finished. Some archetypes keep a forecourt in front of a shorter body.
  const wantsYard = ["food-drink", "education", "transport-travel", "pets-animals"].includes(spec.category);
  const yard = wantsYard && id > 0.9 ? Math.min(id * 0.38, 0.8) : 0;
  const bd = id - yard;
  const z0 = -yard / 2;
  const fz = z0 + bd / 2;
  L.solid.box(0, g, z0, iw, full, bd, wall, 0.045);
  // A trim band under the roof and a darker plinth, so the three colours all show.
  L.solid.box(0, g + full - 0.07, z0, iw + 0.014, 0.05, bd + 0.014, trim);
  L.solid.box(0, g, z0, iw + 0.014, 0.05, bd + 0.014, dark);
  if (spec.category === "pets-animals") {
    // A barn: the gable faces the front whatever the spec's roof says.
    const barn = roofColour(dark, wall);
    L.solid.prism(0, g + full, z0, iw + 0.1, 0.4, bd + 0.1, barn, true, snowyRoof(barn));
    L.solid.box(0, g + 0.02, fz + 0.01, 0.34, 0.32, 0.03, trim, 0.01);
    L.solid.box(0, g + 0.02, fz + 0.028, 0.03, 0.3, 0.01, dark);
  } else if (spec.category === "community-social") {
    const gable = roofColour(dark, wall);
    L.solid.prism(0, g + full, z0, iw + 0.12, 0.38, bd + 0.1, gable, true, snowyRoof(gable));
  } else {
    roof(L, spec.roofStyle, iw, bd, g + full, z0, dark, trim, wall);
  }
  windows(L, iw, bd, spec.floors, z0, spec.seed, spec.category === "work-tools");
  // The door, and the light behind it.
  if (!["transport-travel", "home-property", "pets-animals"].includes(spec.category)) {
    L.solid.box(0, g, fz + 0.012, 0.2, 0.28, 0.03, dark, 0.01);
    L.glow.box(0.0, g + 0.16, fz + 0.03, 0.12, 0.08, 0.004, C.light);
  }
  // The sign board over the door; the words are in the building's sheet.
  if (spec.category !== "retail")
    L.solid.box(
      0,
      g + Math.min(full - 0.12, 0.42),
      fz + 0.03,
      Math.min(iw * 0.6, 0.7),
      0.1,
      0.03,
      trim,
      0.01,
    );
  feature(L, spec.category, iw, bd, fz, yard, full, [wall, trim, dark], spec.seed);
  if (iw * id > 2.2 && yard === 0) tree(L, -iw / 2 + 0.02, g, id / 2 - 0.02, 0.7, 1);
}

export { peg };
