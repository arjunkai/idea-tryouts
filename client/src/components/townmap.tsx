import {
  type BuildingState,
  deliveryRoutesKey,
  type FieldOffice,
  generateTown,
  isScenery,
  isSite,
  PITCH,
  type TownLayout,
  towerSign,
  townScene,
  type WorldState,
} from "@agent-city/shared";
import {
  ClipboardCheck,
  FlaskConical,
  Landmark,
  type LucideIcon,
  RadioTower,
  Server,
  Trees,
  Trophy,
} from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { keepsFailing } from "../ais";
import { world } from "../store";
import { S } from "../strings";
import {
  advanceRides,
  type BoxPlace,
  boxPlace,
  type Dispatch,
  type Ride,
  type RidePlace,
  stepRides,
  type TowerTrack,
  towerTrack,
  trackOfRide,
} from "../town3d/rides";
import { type Box, districtNames, placeMapLabels } from "./labels";
import {
  bringIn,
  type Frame,
  fitRoofNames,
  flatRidePlace,
  frameOf,
  hitBox,
  homeView,
  isMainRoadCell,
  limitsFor,
  NAME_PX,
  presetFrame,
  scooterSize,
  secondMainLines,
  towerPlateName,
  unitsFor,
} from "./mapview";

/**
 * The 2D town map. Everything on it comes from events and the seeded layout:
 * same seed and events, same town. Positions are grid units; this file only
 * turns them into SVG. The dashboard's Town page draws it in a panel; the
 * town home draws it edge to edge under the HUD, until the 3D scene takes
 * its place, and keeps it as the first paint and the fallback.
 *
 * Deliveries: a scooter leaves the pizzeria when a model call starts and
 * arrives when it finishes. Nobody knows how long a call takes, so the
 * scooter rides to the tower and circles its block until the call is done.
 */

const CELL = 18;
/** The side of a landmark's symbol, in map units. */
const SYMBOL = 13;
/** A thing's name on the map, in screen pixels: its size and the height of each of its lines. */
const LABEL_PX = 14;
/** The smallest a name on a roof is drawn, in screen pixels; below it, names stand beside their towers. */
const ROOF_MIN_PX = 11;
/** A plate's line height, as a share of its type size; its padding across and down, in screen pixels. */
const LINE_RATIO = 1.25;
const PLATE_PAD_X = 6;
const PLATE_PAD_Y = 3;
/** The least room between a plate on a roof and the roof's edge, in screen pixels. */
const ROOF_MARGIN_PX = 2;
/** The room the view leaves round the towers and the pizzeria, and its least side, in grid cells. */
const VIEW_MARGIN = 2.5;
const VIEW_LEAST = 16;
/** The most screen pixels a grid cell is drawn at: a tower, three cells, is then about 100 px across. */
const VIEW_CELL_PX = 35;
/**
 * The corner of every thing on the map, in map units: one for the towers, the pizzeria, a building
 * site and the places (the owner, 2026-12-20: the garage's squarer corner read as a mistake beside
 * the rest). The selection and focus rings take their corner from the thing they hug.
 */
const THING_CORNER = 6;
/** How far the town home's plates reach in from the top and the bottom of the window, in screen pixels. */
const HUD_ROW_PX = 64;
/** How much of the window an open sheet covers on the right, and the least room round a marked thing, in screen pixels. */
const SHEET_PX = 392;
const MARK_PAD_PX = 16;

/**
 * One symbol for each landmark, each a different outline, so a landmark reads as a place and
 * not as an empty box (ROADMAP, "A symbol on each landmark"). Line icons from the set the
 * rest of the interface uses.
 */
const LANDMARK_SYMBOL: Record<string, LucideIcon> = {
  "town-hall": Landmark,
  "grader-lab": FlaskConical,
  "data-centre": Server,
  "town-square": Trees,
  "test-site": ClipboardCheck,
  stadium: Trophy,
  skyline: RadioTower,
};

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (): void => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export const STAGE_LABEL: Record<string, string> = {
  surveyed: S.labels.stageSurveyed,
  foundation: S.labels.stageFoundation,
  frame: S.labels.stageFrame,
  facade: S.labels.stageFacade,
  complete: S.labels.stageComplete,
};

const FIELD_SIGN: Record<FieldOffice["sign"], string> = {
  testing: S.labels.fieldTesting,
  open: S.labels.fieldOpen,
  closed: S.labels.fieldClosed,
};
/** Where an idea in testing stands: a test with its result is over, and is not said to be running. */
export function fieldSign(office: Pick<FieldOffice, "sign" | "resultIn">): string {
  return office.sign === "testing" && office.resultIn ? S.labels.fieldResultIn : FIELD_SIGN[office.sign];
}

/**
 * A building from an idea, drawn by its construction stage: a pegged-out plot, a slab, a
 * frame, a facade, then the finished building in its own three colours. The stage is told
 * by shape as well as shade.
 */
function BuildingMark({ building }: { building: BuildingState }) {
  const { plot, palette } = building.spec;
  const x = plot.x * CELL + 2;
  const y = plot.y * CELL + 2;
  const w = plot.w * CELL - 4;
  const h = plot.h * CELL - 4;
  const [wall, trim] = palette;
  switch (building.stage) {
    case "surveyed":
      return <rect x={x} y={y} width={w} height={h} rx={2} className="map-site map-site-surveyed" />;
    case "foundation":
      return <rect x={x} y={y} width={w} height={h} rx={2} className="map-site map-site-foundation" />;
    case "frame":
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx={2} className="map-site map-site-frame" />
          <path d={`M${x} ${y} l${w} ${h} M${x + w} ${y} l${-w} ${h}`} className="map-site-cross" />
        </>
      );
    case "facade":
      return (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={3}
          fill={trim}
          className="map-building map-building-facade"
        />
      );
    default:
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx={3} fill={wall} className="map-building" />
          <rect x={x + 3} y={y + 3} width={w - 6} height={Math.max(3, h / 3)} rx={1.5} fill={trim} />
        </>
      );
  }
}

/** The part of the map that changes only with the seed and the rings that are open. Drawn once per change. */
const StaticMap = memo(function StaticMap({
  layout,
  rings,
  survey,
  secondMain,
}: {
  layout: TownLayout;
  rings: string;
  /** The pattern's id: two maps on one page must not share one. */
  survey: string;
  /** Level 5: a second pair of main roads, one block out, as in the 3D town. */
  secondMain: boolean;
}) {
  const open = new Set(rings.split(",").map(Number));
  const size = layout.size * CELL;
  const pitch = PITCH * CELL;
  const mains = secondMain ? secondMainLines(layout.blocks, PITCH) : [];
  return (
    <>
      {/* Past the town's edge the ground goes on to the window's, with the road grid as faint
          survey lines, as the 3D town's board does: the map is not a picture in a frame. */}
      <defs>
        <pattern id={survey} width={pitch} height={pitch} patternUnits="userSpaceOnUse">
          <rect width={pitch} height={pitch} className="map-ground" />
          <rect width={pitch} height={CELL} className="map-survey" />
          <rect width={CELL} height={pitch} className="map-survey" />
        </pattern>
      </defs>
      <rect x={-2 * size} y={-2 * size} width={5 * size} height={5 * size} fill={`url(#${survey})`} />
      <rect width={size} height={size} className="map-ground" />
      {layout.lots.map((lot) => (
        <rect
          key={lot.id}
          x={lot.x * CELL + 2.5}
          y={lot.y * CELL + 2.5}
          width={lot.w * CELL - 5}
          height={lot.h * CELL - 5}
          rx={2.5}
          className={`map-lot map-ring-${Math.min(3, lot.ring)} ${open.has(lot.ring) ? "" : "map-lot-closed"} ${open.has(lot.ring) && lot.ambient === "park" ? "map-park" : ""} ${open.has(lot.ring) && lot.ambient === "home" ? "map-home" : ""}`}
        />
      ))}
      {layout.cells.map((kind, i) => {
        if (kind === "lot") return null;
        const x = i % layout.size;
        const y = Math.floor(i / layout.size);
        return (
          <rect
            key={`${x}-${y}`}
            x={x * CELL}
            y={y * CELL}
            width={CELL}
            height={CELL}
            className={isMainRoadCell(kind, x, y, mains) ? "map-main-road" : "map-road"}
          />
        );
      })}
    </>
  );
});

/** An element's size in CSS pixels, kept current as it resizes. Attach with the returned ref. */
function useSize(): [{ w: number; h: number }, (el: HTMLDivElement | null) => void] {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = (): void => {
      const { width, height } = el.getBoundingClientRect();
      setSize((was) => (was.w === width && was.h === height ? was : { w: width, h: height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [size, setEl];
}

export interface TownMapProps {
  state: WorldState;
  /** The mark to ring: a plot id, or a building's id (`TownThing.markId`). */
  marked: string | null;
  /** With this, every thing on the map is a button that selects it by its town address id. */
  onSelect?: (thingId: string) => void;
  /** Edge to edge: the view widens to the window's shape instead of staying square. */
  fill?: boolean;
  /** Draw only when something changes: no scooters on the move (Still view, or reduced motion). */
  still?: boolean;
  /** A label for the whole map, for screen readers. */
  label: string;
}

export function TownMap({ state, marked, onSelect, fill = false, still = false, label }: TownMapProps) {
  const survey = useId();
  const reducedMotion = usePrefersReducedMotion();
  const reduced = reducedMotion || still;
  const [wrapSize, wrap] = useSize();
  const aspect = fill && wrapSize.w > 0 && wrapSize.h > 0 ? wrapSize.w / wrapSize.h : 1;
  // The 2D map is one fixed view of the whole town, fitted to the window: no zoom, no drag; the 3D town is where to look closer.
  // The thing with keyboard focus, for its ring; set only when the browser would show a focus ring.
  const [focusMark, setFocusMark] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [rings, setRings] = useState<{ marked: RingBox | null; focused: RingBox | null }>({
    marked: null,
    focused: null,
  });
  // Rings hug the shape of whatever they mark, measured after drawing, so they follow its rounded
  // corners instead of the square box a CSS outline draws around an SVG group.
  // biome-ignore lint/correctness/useExhaustiveDependencies: state and aspect are triggers: a new world or window shape can move what a ring marks.
  useLayoutEffect(() => {
    const box = (id: string | null): RingBox | null => {
      if (!id) return null;
      const el = svgRef.current?.querySelector<SVGGraphicsElement>(`[data-mark="${CSS.escape(id)}"]`);
      if (!el) return null;
      const body = el.querySelector<SVGGraphicsElement>("[data-body]");
      const b = (body ?? el).getBBox();
      // The ring takes the corner of the thing's own base shape, so a small board isn't ringed as a pill.
      const shape = body ?? el.querySelector("rect, circle");
      const r =
        shape instanceof SVGCircleElement
          ? Math.min(b.width, b.height) / 2
          : Number(shape?.getAttribute("rx") ?? 0) || 0;
      return { x: b.x, y: b.y, w: b.width, h: b.height, r };
    };
    const next = { marked: box(marked), focused: box(focusMark) };
    const same = (a: RingBox | null, b: RingBox | null): boolean =>
      a === b ||
      (a !== null && b !== null && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.r === b.r);
    setRings((prev) => (same(prev.marked, next.marked) && same(prev.focused, next.focused) ? prev : next));
    // Measured when the selection, the focus, the world or the window changes; not on every
    // animation frame while a delivery is on the road.
  }, [marked, focusMark, state, aspect]);
  const [, setTick] = useState(0);
  // Names are measured in the font they are drawn in, once the font is in: a guess at a letter's
  // width sent "OpenRouter" off a roof it fits on.
  const [fontsIn, setFontsIn] = useState(false);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsIn(true));
    return () => {
      alive = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again once the font is in.
  const measure = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    const kept = new Map<string, number>();
    return (text: string, weight: number): number => {
      const key = `${weight}|${text}`;
      let w = kept.get(key);
      if (w === undefined) {
        if (ctx) ctx.font = `${weight} ${LABEL_PX}px "Hanken Grotesk", "Segoe UI", sans-serif`;
        w = ctx ? ctx.measureText(text).width : text.length * 0.56 * LABEL_PX;
        kept.set(key, w);
      }
      return w;
    };
  }, [fontsIn]);
  const seed = state.world?.seed ?? "";
  const towerKey = state.towerOrder.join(",");
  const blocks = state.town.blocks;
  const layout: TownLayout | null = useMemo(
    () => (seed && towerKey ? generateTown(seed, towerKey.split(","), blocks) : null),
    [seed, towerKey, blocks],
  );
  const scene = townScene(state);
  const plots = Object.values(state.plots);
  const pizzeria = plots.find((p) => p.kind === "pizzeria");

  // Deliveries ride the same tracks, by the same rules, as the 3D town's scooters (`rides.ts`):
  // down the pizzeria's drive, out along the road in their lane, into a stall at the tower, and
  // their box goes in when the call ends. The pizza is the usage meter, not decoration.
  const rides = useRef(new Map<string, Ride>());
  const rideSeq = useRef(-1);
  const leftAt = useRef<Dispatch>({});
  const plotKey = deliveryRoutesKey(state);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what a track depends on.
  const tracks = useMemo(() => new Map<string, TowerTrack>(), [layout, plotKey]);
  const live = useRef({ state, tracks, layout, reduced });
  live.current = { state, tracks, layout, reduced };
  const trackFor = (towerId: string): TowerTrack => {
    const { tracks: all, layout: town, state: st } = live.current;
    let track = all.get(towerId);
    if (!track && town) {
      track = towerTrack(town, st, towerId);
      all.set(towerId, track);
    }
    return track ?? { points: [], at: [], kerbAt: 0, stopAt: 0, doorAt: 0, lap: 0, bends: [], stalls: [] };
  };
  const trackRef = useRef(trackFor);
  trackRef.current = trackFor;

  // One animation loop, and only while a delivery is out: an idle map
  // redraws nothing. With reduced motion or Still view, a scooter stands in its stall while its
  // call runs and the map redraws a few times a second.
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => {
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let last = 0;
    const step = (): void => {
      const now = performance.now();
      const { state: st, layout: town } = live.current;
      if (town && st.seq !== rideSeq.current) {
        rideSeq.current = st.seq;
        stepRides(rides.current, st, (id) => trackRef.current(id));
      }
      const dt = last === 0 ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      if (town && rides.current.size > 0) {
        const moved = advanceRides(
          rides.current,
          (id) => trackRef.current(id),
          dt,
          now,
          leftAt.current,
          reduced,
        );
        leftAt.current = moved.leftAt;
      }
      setTick((t) => (t + 1) % 1_000_000);
      if (rides.current.size === 0) {
        running = false;
        last = 0;
      } else if (reduced) {
        timer = setTimeout(step, 250);
      } else {
        frame = requestAnimationFrame(step);
      }
    };
    wake.current = () => {
      if (running) return;
      running = true;
      step();
    };
    const off = world.onEvent(() => queueMicrotask(() => wake.current()));
    wake.current();
    return () => {
      off();
      wake.current = () => undefined;
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [reduced]);
  if (!layout || plots.length === 0 || !pizzeria) return null;

  const size = layout.size * CELL;
  const now = performance.now();
  // With onSelect, a click or Enter selects a thing; its name is on it, or heard.
  const hoverable = (markId: string, thingId: string) => ({
    onFocus: (e: React.FocusEvent<SVGGElement>) => {
      if (e.currentTarget.matches(":focus-visible")) setFocusMark(markId);
    },
    onBlur: () => setFocusMark(null),
    tabIndex: 0,
    "data-mark": markId,
    role: onSelect ? "button" : "img",
    ...(onSelect
      ? {
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            onSelect(thingId);
          },
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(thingId);
            }
          },
        }
      : {}),
  });
  // The view takes in the towers and the pizzeria, the things the work goes between, in the
  // window's shape, and not every block the town has opened: a tower is then big enough to carry
  // its whole name (decision 441). Positions stay grid units; only the window moves.
  const preset = presetFrame(
    plots
      .filter((p) => p.kind === "tower")
      .map((p) => ({ x: p.x * CELL, y: p.y * CELL, w: p.w * CELL, h: p.h * CELL })),
    {
      x: pizzeria.x * CELL,
      y: pizzeria.y * CELL,
      w: pizzeria.w * CELL,
      h: pizzeria.h * CELL,
    },
    {
      margin: VIEW_MARGIN * CELL,
      // Never closer than `VIEW_CELL_PX` to a cell: in a tall window the towers filled the screen.
      least: Math.max(VIEW_LEAST, Math.min(wrapSize.w, wrapSize.h) / VIEW_CELL_PX) * CELL,
      aspect,
      town: size,
    },
  );
  // A thing picked from the list, or reached with Tab, that lies past the window's edge or under the plates
  // is brought in, and the view goes back when it is let go: the test site of a grown town stood below the
  // window and nothing could show it (the pass of 2026-12-23).
  const wanted = focusMark ?? marked;
  const wantedAt = wanted
    ? (plots.find((p) => p.plotId === wanted) ?? state.buildings[wanted]?.spec.plot ?? null)
    : null;
  const presetUnits =
    wrapSize.w > 0 && wrapSize.h > 0 ? Math.max(preset.w / wrapSize.w, preset.h / wrapSize.h) : 0;
  const {
    x: viewX,
    y: viewY,
    w: viewW,
    h: viewH,
  } = wantedAt
    ? bringIn(
        preset,
        { x: wantedAt.x * CELL, y: wantedAt.y * CELL, w: wantedAt.w * CELL, h: wantedAt.h * CELL },
        {
          top: (fill ? HUD_ROW_PX : MARK_PAD_PX) * presetUnits,
          bottom: (fill ? HUD_ROW_PX : MARK_PAD_PX) * presetUnits,
          left: MARK_PAD_PX * presetUnits,
          right: (fill && marked ? SHEET_PX : MARK_PAD_PX) * presetUnits,
        },
      )
    : preset;
  // One fixed view (decision 420): its borders are the view itself.
  const limits = limitsFor(
    { x: viewX, y: viewY, w: viewW, h: viewH },
    { x: viewX, y: viewY, w: viewW, h: viewH },
    7 * CELL,
  );
  // A view kept from a smaller town or another window shape is held to today's borders as it is drawn.
  const shown = homeView(limits);
  const frame = frameOf(shown, limits);
  // How many map units one CSS pixel covers; 0 until the map has been measured.
  const unitsPerPx =
    wrapSize.w > 0 && wrapSize.h > 0 ? Math.max(frame.w / wrapSize.w, frame.h / wrapSize.h) : 0;
  const rideSize = scooterSize(unitsPerPx, CELL);
  // Each name placed wholly inside the home view, at the size it is drawn on screen there, then
  // kept clear of plots and other names (the audit's P2-7). Before the map is measured, as before.
  const homeUnitsPerPx =
    wrapSize.w > 0 && wrapSize.h > 0 ? Math.max(viewW / wrapSize.w, viewH / wrapSize.h) : 0;
  const districtLabels = (
    homeUnitsPerPx > 0
      ? districtNames(
          state,
          layout,
          scene.rings,
          (name) => ({
            w: (name.length * NAME_PX * 0.58 * homeUnitsPerPx) / CELL,
            h: (NAME_PX * 1.2 * homeUnitsPerPx) / CELL,
          }),
          // On the town home the plates' two rows lie over the view's top and bottom: a name keeps
          // out from under them.
          {
            x: viewX / CELL,
            y: viewY / CELL + (fill ? (HUD_ROW_PX * homeUnitsPerPx) / CELL : 0),
            w: viewW / CELL,
            h: viewH / CELL - (fill ? (2 * HUD_ROW_PX * homeUnitsPerPx) / CELL : 0),
          },
        )
      : districtNames(state, layout, scene.rings)
  ).map((d) => ({ ...d, x: d.x * CELL, y: d.y * CELL }));
  const cellBox = (p: { x: number; y: number; w: number; h: number }): Frame => ({
    x: p.x * CELL,
    y: p.y * CELL,
    w: p.w * CELL,
    h: p.h * CELL,
  });
  // Names: every one on the same small plate, a tower's in the middle of its roof, every tower's at one size: the largest
  // at which each fits its roof on one line or, broken where its words part, on two (`fitRoofNames`, decision 441). Only
  // where a roof would not hold a few letters do they all stand beside their towers, as the places' always do. A building
  // site has its name and says it isn't connected; what else a tower has to say, its panel says.
  type Named = {
    id: string;
    box: Frame;
    /** The name's line or lines, then a line under it (a count, "Building site") if there is one. */
    lines: string[];
    /** How many of the lines are the name. */
    name: number;
    first: number;
    tower: boolean;
  };
  const named: Named[] = [];
  for (const towerId of state.towerOrder) {
    const tower = state.towers[towerId];
    const plot = plots.find((p) => p.kind === "tower" && p.ownerId === towerId);
    if (!tower || !plot) continue;
    const site = isSite(tower);
    named.push({
      id: plot.plotId,
      box: cellBox(plot),
      lines: [towerPlateName(tower.name, 99)],
      name: 1,
      first: marked === tower.id || marked === plot.plotId ? 0 : site ? 2 : 1,
      tower: true,
    });
  }
  // The pizzeria needs no plate: its slice says what it is, and its hover and its sheet name it.
  for (const { name, plot } of scene.landmarks.filter((l) => !isScenery(l.id)))
    named.push({
      id: plot.plotId,
      box: cellBox(plot),
      lines: [name],
      name: 1,
      first: 3,
      tower: false,
    });
  named.sort((a, b) => a.first - b.first);
  /** A plate's size in screen pixels at type size `px`: its words and its padding. */
  const plateSize = (n: Named, px: number): { w: number; h: number; text: number[] } => {
    const text = n.lines.map((line) => (measure(line, 400) * px) / LABEL_PX);
    const w = Math.max(...text) + 2 * PLATE_PAD_X;
    return { w, h: n.lines.length * px * LINE_RATIO + 2 * PLATE_PAD_Y, text };
  };
  const towersNamed = named.filter((n) => n.tower);
  /** The widest a plate may be on a roof, in screen pixels. */
  const roofRoom = (n: Named): number => (n.box.w - 4) / unitsPerPx - 2 * ROOF_MARGIN_PX;
  const roofs =
    unitsPerPx > 0
      ? fitRoofNames(
          towersNamed.map((n) => ({
            id: n.id,
            name: n.lines[0] ?? "",
            room: {
              w: roofRoom(n) - 2 * PLATE_PAD_X,
              h: (n.box.h - 4) / unitsPerPx - 2 * PLATE_PAD_Y,
            },
          })),
          (line) => measure(line, 400),
          { max: LABEL_PX, min: ROOF_MIN_PX, lineRatio: LINE_RATIO },
        )
      : null;
  const onRoofs = roofs !== null;
  const roofPx = roofs?.px ?? 0;
  /** A tower as its roof names it: its name on the lines that fit, then its line under the name. */
  const roofed = (n: Named): Named => {
    const lines = roofs?.lines[n.id] ?? n.lines.slice(0, 1);
    return { ...n, lines: [...lines, ...n.lines.slice(1)], name: lines.length };
  };
  const beside = named.filter((n) => !(onRoofs && n.tower));
  const footprints: Box[] = [
    ...plots.filter((p) => p.kind !== "noticeboard").map(cellBox),
    ...scene.buildings.map((b) => cellBox(b.spec.plot)),
  ];
  const placedLabels =
    unitsPerPx > 0
      ? placeMapLabels(
          beside.map((n) => {
            const s = plateSize(n, LABEL_PX);
            return { id: n.id, box: n.box, w: s.w * unitsPerPx, h: s.h * unitsPerPx };
          }),
          footprints,
          { x: viewX, y: viewY, w: viewW, h: viewH },
          3 * unitsPerPx,
        )
      : [];
  const plates: PlateDraw[] = [
    ...placedLabels.map((p) => {
      const n = named.find((m) => m.id === p.id) as Named;
      return {
        id: p.id,
        box: p.box,
        px: LABEL_PX,
        lines: n.lines,
        text: plateSize(n, LABEL_PX).text,
      };
    }),
    ...(onRoofs
      ? towersNamed.map((n) => {
          const on = roofed(n);
          const s = plateSize(on, roofPx);
          const w = s.w * unitsPerPx;
          const h = s.h * unitsPerPx;
          return {
            id: n.id,
            box: { x: n.box.x + n.box.w / 2 - w / 2, y: n.box.y + n.box.h / 2 - h / 2, w, h },
            px: roofPx,
            lines: on.lines,
            text: s.text,
          };
        })
      : []),
  ];
  // A district's name gives way to a thing's.
  const districtShown = districtLabels.filter((d) => {
    const w = (d.name.length * NAME_PX * 0.58 * unitsPerPx) / 2;
    const h = (NAME_PX * 1.2 * unitsPerPx) / 2;
    return !placedLabels.some(
      (p) =>
        d.x - w < p.box.x + p.box.w && d.x + w > p.box.x && d.y - h < p.box.y + p.box.h && d.y + h > p.box.y,
    );
  });
  // A thing drawn smaller than a fingertip still answers the pointer over a 24 px area (WCAG 2.5.8).
  // The areas lie under every drawn thing, so a small thing's area never takes a click from the
  // shape of its neighbour.
  const pad = (markId: string, thingId: string, box: Frame) => {
    if (unitsPerPx === 0) return null;
    const hit = hitBox(box, unitsPerPx);
    if (hit.w === box.w && hit.h === box.h) return null;
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: the thing itself is the button, with the keyboard handlers; this only widens where the pointer finds it.
      <rect
        key={`pad-${markId}`}
        x={hit.x}
        y={hit.y}
        width={hit.w}
        height={hit.h}
        className="map-hit"
        onClick={
          onSelect
            ? (e) => {
                e.stopPropagation();
                onSelect(thingId);
              }
            : undefined
        }
      />
    );
  };
  return (
    <div className={fill ? "map-wrap map-fill" : "map-wrap"} ref={wrap}>
      {/* biome-ignore lint/a11y/useSemanticElements: an SVG can't be a fieldset; the group role exposes its focusable plots */}
      <svg
        ref={svgRef}
        viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
        className="map"
        role="group"
        aria-label={label}
        preserveAspectRatio="xMidYMid meet"
      >
        <StaticMap
          layout={layout}
          rings={scene.rings.join(",")}
          survey={survey}
          secondMain={scene.features.includes("second_main_road")}
        />
        {districtShown.map((d) => (
          <text
            key={d.id}
            x={d.x}
            y={d.y}
            textAnchor="middle"
            dominantBaseline="central"
            className="map-district"
            style={{ fontSize: unitsFor(NAME_PX, unitsPerPx), strokeWidth: unitsFor(3, unitsPerPx) }}
          >
            {d.name}
          </text>
        ))}
        {scene.buildings.map((b) => pad(b.id, b.id, cellBox(b.spec.plot)))}
        {plots.map((p) => {
          if (p.kind === "pizzeria") return pad(p.plotId, p.plotId, cellBox(p));
          const owner = p.kind === "tower" && p.ownerId ? state.towers[p.ownerId] : undefined;
          return owner ? pad(p.plotId, owner.id, cellBox(p)) : null;
        })}
        {/* Scenery is the 3D town's alone: the 2D map draws only places with something in them (decision 430). */}
        {scene.landmarks
          .filter((l) => !isScenery(l.id))
          .map(({ id, name, plot }) => {
            const Mark = LANDMARK_SYMBOL[id] ?? Landmark;
            const cx = (plot.x + plot.w / 2) * CELL;
            const cy = (plot.y + plot.h / 2) * CELL;
            return (
              <g key={plot.plotId} {...hoverable(plot.plotId, id)} aria-label={S.body.landmarkLine(name)}>
                <Footprint box={cellBox(plot)} radius={THING_CORNER} className="map-place" />
                {/* What the place is, as one symbol; its name stands beside it with the others. */}
                <Mark
                  x={cx - SYMBOL / 2}
                  y={cy - SYMBOL / 2}
                  width={SYMBOL}
                  height={SYMBOL}
                  strokeWidth={1.75}
                  className="map-symbol"
                  aria-hidden="true"
                />
                {/* Once the test-site plot is open, each tested idea has a small field office on it. */}
                {plot.kind === "test_site"
                  ? scene.fieldOffices.slice(0, plot.w * plot.h).map((office, i) => (
                      <rect
                        key={office.ideaId}
                        x={(plot.x + (i % plot.w)) * CELL + 4}
                        y={(plot.y + Math.floor(i / plot.w)) * CELL + 4}
                        width={CELL - 8}
                        height={CELL - 8}
                        rx={2}
                        className={`map-field map-field-${office.sign}`}
                      >
                        <title>
                          {S.body.fieldOfficeLine(office.title, office.testName, fieldSign(office))}
                        </title>
                      </rect>
                    ))
                  : null}
              </g>
            );
          })}
        {scene.buildings.map((building) => (
          <g
            key={building.id}
            {...hoverable(building.id, building.id)}
            aria-label={S.body.buildingLine(
              building.spec.name,
              building.spec.archetype,
              STAGE_LABEL[building.stage] ?? "",
            )}
          >
            <BuildingMark building={building} />
          </g>
        ))}
        {plots.map((plot) => {
          const tower = plot.ownerId ? state.towers[plot.ownerId] : undefined;
          const box = cellBox(plot);
          const cx = box.x + box.w / 2;
          const cy = box.y + box.h / 2;
          if (plot.kind === "pizzeria") {
            const s = Math.min(box.w, box.h) * 0.64;
            return (
              <g key={plot.plotId} {...hoverable(plot.plotId, plot.plotId)} aria-label={S.labels.pizzeria}>
                <Footprint box={box} radius={THING_CORNER} className="map-pizzeria" />
                <PizzaSlice x={cx - s / 2} y={cy - s / 2} size={s} />
              </g>
            );
          }
          if (!tower || plot.kind !== "tower") return null;
          if (isSite(tower)) {
            // One that was never connected is a building site.
            return (
              <g
                key={plot.plotId}
                {...hoverable(plot.plotId, tower.id)}
                aria-label={S.body.hoverPlot(tower.name, S.labels.siteNotConnected)}
              >
                <rect
                  data-body=""
                  x={box.x + 2}
                  y={box.y + 2}
                  width={box.w - 4}
                  height={box.h - 4}
                  rx={THING_CORNER}
                  className="map-tower map-tower-off"
                  style={{ stroke: tower.colour }}
                />
              </g>
            );
          }
          const fails = tower.status === "open" && keepsFailing(state, tower.id);
          const stoppedTower = tower.status !== "open" || fails;
          return (
            <g
              key={plot.plotId}
              {...hoverable(plot.plotId, tower.id)}
              aria-label={S.body.hoverPlot(
                tower.name,
                fails ? S.body.keepsFailing : towerSign(tower.status, tower.statusReason),
              )}
            >
              <Footprint
                box={box}
                radius={THING_CORNER}
                fill={tower.colour}
                className={stoppedTower ? "map-tower map-tower-stopped" : "map-tower"}
              />
            </g>
          );
        })}
        {/* Every name on one kind of plate, on its tower's roof or beside its thing, never cut short. */}
        {plates.map((plate) => (
          <Plate key={`name-${plate.id}`} plate={plate} unitsPerPx={unitsPerPx} />
        ))}
        {[...rides.current.values()].map((ride) => {
          const track = trackOfRide(ride, trackFor);
          const drawnNow = flatRidePlace(ride, track, now, reduced);
          if (!drawnNow) return null;
          // In its tower's colour, so where it is going reads at a glance (as Mini Motorways' cars
          // take their house's colour); its box rides on its back and goes in at the door.
          const colour = state.towers[ride.towerId]?.colour ?? null;
          const box = boxPlace(ride, drawnNow.place, track, now, reduced);
          return (
            <Scooter
              key={ride.callId}
              at={drawnNow.place}
              size={rideSize}
              colour={colour}
              alpha={drawnNow.alpha}
              box={box}
            />
          );
        })}
        {/* Selection: a thin lamp ring outside the thing. Keyboard focus: ink inside gold (decision 34). */}
        {rings.marked ? <Ring box={rings.marked} kind="selected" unitsPerPx={unitsPerPx} /> : null}
        {rings.focused ? <Ring box={rings.focused} kind="focus" unitsPerPx={unitsPerPx} /> : null}
      </svg>
    </div>
  );
}

/**
 * The pizzeria's mark: one solid slice, point down, on a tile in the pizzeria's own red, the way a
 * map marks a place to eat (a filled tile and a plain glyph: Apple Maps, Google Maps). The line
 * icon it replaces lay on its side on a blank tile and read as a placeholder (the owner,
 * 2026-12-20). Drawn here because the icon set has no filled slice.
 */
export function PizzaSlice({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" className="map-slice" aria-hidden="true">
      <path className="map-slice-crust" d="M3.6 7.4C8.6 4.2 15.4 4.2 20.4 7.4" />
      <path d="M5.3 10.2C9.5 8.2 14.5 8.2 18.7 10.2L13.1 21C12.6 21.9 11.4 21.9 10.9 21Z" />
      <circle className="map-slice-top" cx="9.7" cy="12.4" r="1.45" />
      <circle className="map-slice-top" cx="14.1" cy="12.9" r="1.3" />
      <circle className="map-slice-top" cx="11.9" cy="16.4" r="1.25" />
    </svg>
  );
}

/** A name's plate as drawn: its box in map units, its type size in screen pixels, its lines' widths. */
interface PlateDraw {
  id: string;
  box: Frame;
  px: number;
  lines: string[];
  /** Each line's width in screen pixels, at `px`. */
  text: number[];
}

/** A name on the 2D map: the same small plate and ink for every thing. Sizes are screen pixels turned into map units. */
function Plate({ plate, unitsPerPx: u }: { plate: PlateDraw; unitsPerPx: number }) {
  const { box, px, lines, text } = plate;
  const lineH = px * LINE_RATIO * u;
  const cx = box.x + box.w / 2;
  return (
    <g className="map-plate">
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={4 * u} className="map-plate-back" />
      {lines.map((line, i) => (
        <text
          key={line}
          x={cx - ((text[i] ?? 0) * u) / 2}
          y={box.y + PLATE_PAD_Y * u + i * lineH + lineH * 0.76}
          className="map-plate-name"
          style={{ fontSize: px * u }}
        >
          {line}
        </text>
      ))}
    </g>
  );
}

/**
 * A thing on the flat map seen from above: one fill and no outline. The map is flat (the owner,
 * 2026-12-20: no shadows); a thing stands off the ground by its tone, not by a frame.
 * The body carries `data-body`, the shape a ring hugs.
 */
function Footprint({
  box,
  radius,
  fill,
  className,
}: {
  box: Frame;
  radius: number;
  fill?: string;
  className: string;
}) {
  const inset = 2;
  return (
    <rect
      data-body=""
      x={box.x + inset}
      y={box.y + inset}
      width={box.w - 2 * inset}
      height={box.h - 2 * inset}
      rx={radius}
      className={className}
      style={fill ? { fill } : undefined}
    />
  );
}

/**
 * One delivery on the flat map, seen from above: a rounded body in its tower's colour with a white
 * edge, and its pizza box
 * on its back, which lifts and goes in at the door when the call ends. Positions are grid cells
 * (whole numbers are the middles of cells); the body turns with the way it rides.
 */
function Scooter({
  at,
  size,
  colour,
  alpha,
  box,
}: {
  at: RidePlace;
  size: { length: number; width: number };
  /** Its tower's colour; null for the pizzeria's own, parked in pizza red. */
  colour: string | null;
  alpha: number;
  box: BoxPlace | null;
}) {
  const x = (at.x + 0.5) * CELL;
  const y = (at.y + 0.5) * CELL;
  const turn = (Math.atan2(at.dy, at.dx) * 180) / Math.PI;
  const { length: l, width: w } = size;
  const side = w * 0.62;
  // On the rack it sits on the scooter's back; on its way in it rises a little as it arcs.
  const lift = box ? 1 + 1.6 * box.progress * (1 - box.progress) : 1;
  return (
    <g className="map-ride" style={{ opacity: alpha }}>
      <rect
        x={x - l / 2}
        y={y - w / 2}
        width={l}
        height={w}
        rx={w / 2}
        transform={`rotate(${turn} ${x} ${y})`}
        className={colour ? "map-ride-body" : "map-ride-body map-ride-parked"}
        style={colour ? { fill: colour } : undefined}
        strokeWidth={w * 0.2}
      />
      {box ? (
        <rect
          x={(box.x + 0.5) * CELL - (side * lift) / 2}
          y={(box.y + 0.5) * CELL - (side * lift) / 2}
          width={side * lift}
          height={side * lift}
          rx={side * 0.18}
          transform={`rotate(${turn} ${(box.x + 0.5) * CELL} ${(box.y + 0.5) * CELL})`}
          className="map-ride-box"
          strokeWidth={w * 0.1}
        />
      ) : null}
    </g>
  );
}

/** A marked thing's box, with the corner radius of its own shape. */
type RingBox = Box & { r: number };

/** The gap between a thing and the ring round it, in screen pixels. */
const RING_GAP_PX = 2;

/**
 * The ring round the selected thing, or the one with keyboard focus (in two colours side by side,
 * W3C technique C40, so one of them shows on any ground).
 */
function Ring({ box, kind, unitsPerPx }: { box: RingBox; kind: "selected" | "focus"; unitsPerPx: number }) {
  const u = unitsPerPx > 0 ? unitsPerPx : 1;
  // Outside the thing with a gap, so it never touches what is drawn on it (the staff's dots, a
  // plate), and the same thickness at any size: Apple's maps mark a selected place with an outline
  // and a colour, and here the colour of what is selected is the lamp (decision 34).
  const ring = (gapPx: number, cls: string) => {
    const out = gapPx * u;
    return (
      <rect
        x={box.x - out}
        y={box.y - out}
        width={box.w + 2 * out}
        height={box.h + 2 * out}
        rx={Math.max(0, Math.min(box.r + out, box.w / 2 + out, box.h / 2 + out))}
        className={cls}
      />
    );
  };
  return kind === "selected" ? (
    ring(RING_GAP_PX + 1, "map-ring-selected")
  ) : (
    <>
      {ring(RING_GAP_PX + 1, "map-ring-focus-line")}
      {ring(RING_GAP_PX + 3, "map-ring-focus-edge")}
    </>
  );
}
