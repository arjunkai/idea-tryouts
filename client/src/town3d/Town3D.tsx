import {
  DELIVERY_PREFIX,
  deliveryFacts,
  deliveryRoute,
  deliveryTrack,
  findTownThing,
  kitchenOrders,
  pizzeriaClosedTo,
  pizzeriaNextOpening,
  pizzeriaOrders,
  pizzeriaThingId,
  sitePlates,
  type TowerSite,
  towerSign,
  townScene,
  type WorldState,
} from "@agent-city/shared";
import { addAfterEffect, addEffect, Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { type EffectComposer as EffectComposerImpl, ToneMappingMode } from "postprocessing";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  type DirectionalLight,
  Fog,
  type HemisphereLight,
  type InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  ShaderChunk,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { keepsFailing } from "../ais";
import { PLATE_NAME_MAX, towerPlateName } from "../components/mapview";
import { shortTower } from "../feedlines";
import { formatBackTime } from "../format";
import { graphicsCard } from "../gpu";
import { keepStill } from "../laststill";
import { roomNow } from "../memory";
import { type Season, seasonFor } from "../season";
import { notesSettled } from "../sound";
import { useWorldChanges, world } from "../store";
import { S } from "../strings";
import { doesNow, SHORT_SIGNS, thingTitle } from "../townwords";
import { DESK_LAMP, deskGeometry, SCREEN } from "./build-desk";
import { buildNotes } from "./build-towers";
import { type CameraControls, CameraRig } from "./camera";
import { watchTowers } from "./director";
import { FrameTimer, type TimerContext } from "./gpu-timer";
import { type Bounds, cellCentre } from "./grid";
import { HaloEffect, type HaloLook } from "./halo";
import { Beacons, KitchenLamp, Smoke } from "./idle-life";
import { type KeptView, keptView } from "./kept";
import { castDepth } from "./kit";
import { BEACON_ON, BEACON_PERIOD } from "./life";
import { C, hourFor, ROOM_LIGHT, skyAt } from "./look";
import {
  type Anchor,
  buildGroundModel,
  buildThingsModel,
  CORE_LIGHT_HEIGHT,
  coreLights,
  districtSpots,
  districtsKey,
  groundKey,
  layoutOf,
  PERSON,
  personAt,
  type SeatModel,
  type SignSpec,
  type Stretch,
  seatProxies,
  seatsModel,
  thingsKey,
} from "./model";
import { type NoteModel, notesKey, notesModel } from "./notes";
import type { PickBox } from "./pick";
import {
  holdPlace,
  orderWithRoom,
  PLATE_FREEZE_MS,
  type PlateMemory,
  type PlateRect,
  type PlateSpot,
  placeDistrictName,
  placePlate,
  plateInView,
  plateOrder,
  plateShows,
  settlePlate,
} from "./plates";
import {
  afterProbe,
  chosenQuality,
  FRAME_BUDGET_MS,
  lowerQuality,
  type Picture,
  PROBE_FRAMES,
  PROBE_OVER,
  pictureFor,
  probeDelay,
  type Quality,
  type SettledLevel,
  START_FRAMES,
  settledLevel,
  startVerdict,
  sustainedMs,
  tooSlowFor3d,
} from "./quality";
import { restWhileHidden, townSight } from "./rest";
import { roadView, type ScooterSpot } from "./rides";
import { clearTopFor, FOV, type Rig, type ZoomEnd } from "./rig";
import type { SceneTools } from "./scenecheck";
import { fadeShadowEdges, shadowRadius, shadowSquare } from "./shadow";
import { specimenBuildings } from "./specimens";
import { followSettled } from "./steady";

// Shadows fade out at the edge of the sun's map instead of stopping on a line (decision 187). Done
// once, when this chunk loads, before any material is compiled.
ShaderChunk.shadowmap_pars_fragment = fadeShadowEdges(ShaderChunk.shadowmap_pars_fragment);

import { SCOOTER_HEIGHT, Scooters } from "./scooters";
import { recolour } from "./seasons";

/**
 * The 3D town. It draws `townScene(state)` and nothing else: the same seed
 * and events always give the same town. This file and everything it imports
 * from three.js load as one lazy chunk, only on the town home; the 2D map is
 * on screen first and stays as the fallback (research 31, part 7).
 */

export interface Town3DControls extends CameraControls {
  /** A picture of the town as it is now, as a PNG. */
  snapshot(): Promise<Blob | null>;
}

export interface Town3DProps {
  /** Ready, and covered by the app's opening: it holds its first picture, so that the opening has the card to itself. */
  holding: boolean;
  /** Out of sight, kept for the way back (`keeptown.tsx`): nothing is drawn, and the world goes on without it. */
  parked: boolean;
  state: WorldState;
  /** The towers still to come, each drawn as a building site (`towerSites`, decision 450). */
  sites: readonly TowerSite[];
  /** The selected thing's town address id. */
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** A click on empty ground. */
  onMiss: () => void;
  /** Draw only when something changes; no idle motion, no flights. */
  still: boolean;
  /** A sheet is open on the right: things are framed in the part that is clear. */
  sheetOpen: boolean;
  /** How wide the menu over the canvas's left is, in pixels; 0 while the town is watched. */
  menuWidth: number;
  /** Watch mode: the camera turns slowly round the town. */
  watching: boolean;
  /**
   * The user has something open (a sheet they opened, the set-up list from its cog, the season's
   * ceremony): the camera does not go off by itself.
   */
  covered: boolean;
  label: string;
  onReady: () => void;
  /** The graphics context was lost and the scene can't go on. */
  onLost: () => void;
  /** The camera is as far out or as close as it goes, or no longer is. */
  onEnd: (at: ZoomEnd) => void;
  /** Even the lowest picture level draws too slowly on this machine (`tooSlowFor3d`): what a frame cost. */
  onTooSlow?: (ms: number) => void;
  controls: RefObject<Town3DControls | null>;
}

const ACTIVE = new Set(["thinking", "writing", "critiquing", "grading"]);
/** How long the town goes on drawing after the last touch: a flight, a name finding its place, a receipt that fades. */
const SETTLE_MS = 2500;
const LAMP: Record<string, string> = {
  idle: "#59627a",
  waiting: "#f0b23e",
  blocked: "#e0674c",
  done: "#8fdcae",
};

/**
 * The town's two models as last built, with what each was built from. The town is taken down
 * whenever a dashboard page is opened and put up again on coming back; building its ground and
 * its buildings again each time held the page for about 0.6 s (measured in an Edge app window on
 * the owner's town, decision 471). The numbers are kept; what the graphics card holds is still
 * given back when the town is taken down (`useDispose`) and sent again when it returns.
 */
let lastGround: { key: string; model: ReturnType<typeof buildGroundModel> } | null = null;
let lastThings: { key: string; model: ReturnType<typeof buildThingsModel> } | null = null;

function useModel(state: WorldState, sites: readonly TowerSite[], poked = 0) {
  const seq = state.seq;
  // The state object is changed in place, so everything derived from it is keyed on its sequence
  // number; `poked` says the page's copy was changed by hand for a look pass (`specimens.ts`).
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  const scene = useMemo(() => townScene(state), [state, seq, poked]);
  const gKey = groundKey(state, scene, sites);
  const tKey = thingsKey(state, scene, sites);
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt when the layout's inputs change.
  const layout = useMemo(
    () => layoutOf(state),
    [state.world?.seed, state.towerOrder.join(","), scene.blocks],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds everything the ground is built from.
  const ground = useMemo(() => {
    if (!layout) return null;
    if (lastGround?.key !== gKey) lastGround = { key: gKey, model: buildGroundModel(state, layout, sites) };
    return lastGround.model;
  }, [gKey, layout]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds everything the things are built from.
  const things = useMemo(() => {
    if (!layout) return null;
    if (lastThings?.key !== tKey) lastThings = { key: tKey, model: buildThingsModel(state, layout, sites) };
    return lastThings.model;
  }, [tKey, layout]);
  const seatKey = JSON.stringify(
    scene.seats.map((s) => [
      s.agentId,
      s.towerId,
      s.floor,
      s.desk,
      s.activity.state,
      s.activity.label,
      s.pizzaBoxes,
      s.deskTrophies.length,
    ]),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what a seat shows.
  const seats = useMemo(() => (things ? seatsModel(scene, things.towers) : []), [seatKey, things]);
  const cores = useMemo(() => (things ? coreLights(things.towers) : []), [things]);
  // The round's notes on the floors' whiteboards: placed again only when a pitch comes or goes.
  const noteKey = notesKey(scene);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what a note's place is made from.
  const notes = useMemo(() => (things ? notesModel(scene, things.towers) : []), [noteKey, things]);
  // The districts' names on the ground, placed again only when a name, a ring or a plot changes.
  const dKey = districtsKey(state, scene.rings);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds what the names are placed from.
  const districts = useMemo(() => (layout ? districtSpots(state, layout, scene.rings) : []), [dKey, layout]);
  return { scene, layout, ground, things, seats, cores, notes, districts };
}

function useDispose(geometry: BufferGeometry | null | undefined): void {
  useEffect(() => () => geometry?.dispose(), [geometry]);
}

/** The shadow pass's material for the merged town: what is marked fine casts nothing (`kit.ts`). */
const shadowDepth = castDepth();

function Merged({
  solid,
  glow,
  night,
  glowLevel,
}: {
  solid: BufferGeometry | null;
  glow: BufferGeometry | null;
  night: BufferGeometry | null;
  glowLevel: number;
}) {
  useDispose(solid);
  useDispose(glow);
  useDispose(night);
  return (
    <>
      {solid ? (
        <mesh geometry={solid} castShadow receiveShadow customDepthMaterial={shadowDepth}>
          <meshStandardMaterial vertexColors roughness={0.92} metalness={0} />
        </mesh>
      ) : null}
      {night && glowLevel > 0.01 ? (
        <mesh geometry={night} renderOrder={2}>
          {/* Pools under the lamps and the windows of houses: added light, there only after dark. */}
          <meshBasicMaterial
            vertexColors
            toneMapped={false}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
            polygonOffset
            polygonOffsetFactor={-2}
            opacity={glowLevel}
          />
        </mesh>
      ) : null}
      {glow ? (
        <mesh geometry={glow}>
          {/* Lights are surfaces, not lamps: faint by day, bright at night. */}
          <meshBasicMaterial
            vertexColors
            toneMapped={false}
            transparent
            depthWrite={false}
            opacity={0.14 + 0.86 * glowLevel}
            color={new Color().setScalar(1 + glowLevel * 0.9)}
          />
        </mesh>
      ) : null}
    </>
  );
}

// A person is looked at from the closest zoom as well as from across town: cut fine enough that the
// outline of a head is round at the closest zoom (decision 456). There are a few dozen in a town.
const unit = {
  box: new BoxGeometry(1, 1, 1),
  desk: deskGeometry(),
  body: new CylinderGeometry(0.04, 0.056, 0.15, 14),
  head: new SphereGeometry(0.05, 16, 11),
  hat: new SphereGeometry(0.053, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  shade: new CylinderGeometry(DESK_LAMP.top, DESK_LAMP.r, DESK_LAMP.h, 10),
};

/**
 * The room's light on the desks and the people after dark (decision 458), as the standard
 * material's own shader takes it: the thing's colour times the light, added to what the sun and
 * the moon give it, so a desk in the shade of the floor above is lit as one by the rail is. One
 * value for every desk in town, set from how far the night has come.
 */
const roomLight = { value: new Color(0, 0, 0) };
function roomLit(shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string }): void {
  shader.uniforms.uRoomLight = roomLight;
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform vec3 uRoomLight;")
    .replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uRoomLight;",
    );
}
/** How dark a desk and its person are after dark in a tower whose lights are out: no room light reaches them. */
const LIGHTS_OUT = 0.12;
/** A lamp's shade by day, when it is off, and what it is lit to after dark. */
const SHADE_OFF = "#d9cdb4";
const SHADE_DARK = "#2a3042";

/** Desks, people, their screens and their lamps, one instanced mesh each: every agent in the town in seven draw calls. */
function Seats({ seats, glowLevel, still }: { seats: SeatModel[]; glowLevel: number; still: boolean }) {
  const desks = useRef<InstancedMesh>(null);
  const bodies = useRef<InstancedMesh>(null);
  const heads = useRef<InstancedMesh>(null);
  const hats = useRef<InstancedMesh>(null);
  const lamps = useRef<InstancedMesh>(null);
  const shades = useRef<InstancedMesh>(null);
  const boxes = useRef<InstancedMesh>(null);
  const count = Math.max(1, seats.length);
  const lampColour = (seat: SeatModel, flicker: number): Color => {
    const c = new Color();
    if (seat.dark) return c.set("#2a3042");
    if (ACTIVE.has(seat.state)) return c.set(C.light).multiplyScalar((1.1 + glowLevel) * flicker);
    return c
      .set(LAMP[seat.state] ?? (LAMP.idle as string))
      .multiplyScalar(seat.state === "idle" ? 0.8 : 1 + glowLevel * 0.5);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the instance count is part of what is laid out.
  useLayoutEffect(() => {
    const o = new Object3D();
    const colour = new Color();
    let box = 0;
    seats.forEach((seat, i) => {
      const place = (
        mesh: InstancedMesh | null,
        dx: number,
        dy: number,
        dz: number,
        sx = 1,
        sy = 1,
        sz = 1,
      ): void => {
        if (!mesh) return;
        const c = Math.cos(seat.ry);
        const s = Math.sin(seat.ry);
        o.position.set(seat.x + dx * c + dz * s, seat.y + dy, seat.z - dx * s + dz * c);
        o.rotation.set(0, seat.ry, 0);
        o.scale.set(sx, sy, sz);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      };
      place(desks.current, 0, 0, 0);
      place(bodies.current, 0, 0.075, -PERSON.back);
      place(heads.current, 0, 0.19, -PERSON.back);
      place(hats.current, 0, 0.2, -PERSON.back);
      place(lamps.current, SCREEN.x, SCREEN.y, SCREEN.z, SCREEN.w, SCREEN.h, SCREEN.d);
      place(shades.current, DESK_LAMP.x, DESK_LAMP.y, DESK_LAMP.z);
      // After dark the room's light is on (`roomLight`). In a tower whose lights are out the
      // desk and its person are dimmed by as much, so that light finds next to nothing there.
      const out = seat.dark ? 1 - (1 - LIGHTS_OUT) * glowLevel : 1;
      const room = (c: Color): Color => c.multiplyScalar(out);
      desks.current?.setColorAt(i, room(colour.set("#ffffff")));
      heads.current?.setColorAt(i, room(colour.set("#ffffff")));
      bodies.current?.setColorAt(i, room(colour.set(seat.body)));
      hats.current?.setColorAt(i, room(colour.set(seat.hat)));
      lamps.current?.setColorAt(i, lampColour(seat, 1));
      // The shade: a pale shade by day, lit once the lamps are on, dark where the power is off.
      shades.current?.setColorAt(
        i,
        seat.dark
          ? colour.set(SHADE_DARK)
          : colour.set(SHADE_OFF).lerp(new Color(C.light).multiplyScalar(1.7), glowLevel),
      );
      // Pizza boxes pile up beside the desk: one for every few pizzas, six at most.
      const pile = Math.min(6, Math.floor(Math.log2(1 + seat.pizzaBoxes / 3)));
      for (let b = 0; b < pile && boxes.current; b++, box++) {
        const c = Math.cos(seat.ry);
        const s = Math.sin(seat.ry);
        o.position.set(
          seat.x + -0.24 * c + 0.02 * s,
          seat.y + 0.012 + b * 0.024,
          seat.z + 0.24 * s + 0.02 * c,
        );
        // A stack, each box a little off the one under it: a wider turn read as crumpled paper.
        o.rotation.set(0, seat.ry + (b % 2 ? 0.14 : -0.08), 0);
        o.scale.set(0.11, 0.022, 0.11);
        o.updateMatrix();
        boxes.current.setMatrixAt(box, o.matrix);
      }
    });
    roomLight.value.set(ROOM_LIGHT).multiplyScalar(glowLevel);
    for (const mesh of [desks, bodies, heads, hats, lamps, shades]) {
      if (!mesh.current) continue;
      mesh.current.count = seats.length;
      mesh.current.instanceMatrix.needsUpdate = true;
      if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
    }
    if (boxes.current) {
      boxes.current.count = box;
      boxes.current.instanceMatrix.needsUpdate = true;
    }
  }, [seats, count, glowLevel]);
  // A working agent's screen flickers; nothing else on the desk moves.
  useFrame(({ clock }) => {
    if (still || !lamps.current) return;
    const t = clock.elapsedTime;
    let any = false;
    seats.forEach((seat, i) => {
      if (seat.dark || !ACTIVE.has(seat.state)) return;
      any = true;
      const flicker = 0.82 + 0.18 * Math.sin(t * 9 + i * 2.1) * Math.sin(t * 3.3 + i);
      lamps.current?.setColorAt(i, lampColour(seat, flicker));
    });
    if (any && lamps.current.instanceColor) lamps.current.instanceColor.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh
        ref={desks}
        args={[unit.desk, undefined, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <meshStandardMaterial vertexColors roughness={0.9} onBeforeCompile={roomLit} />
      </instancedMesh>
      <instancedMesh ref={bodies} args={[unit.body, undefined, count]} castShadow frustumCulled={false}>
        <meshStandardMaterial roughness={0.9} onBeforeCompile={roomLit} />
      </instancedMesh>
      <instancedMesh ref={heads} args={[unit.head, undefined, count]} frustumCulled={false}>
        <meshStandardMaterial color={C.skin} roughness={0.9} onBeforeCompile={roomLit} />
      </instancedMesh>
      <instancedMesh ref={hats} args={[unit.hat, undefined, count]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.9} onBeforeCompile={roomLit} />
      </instancedMesh>
      <instancedMesh ref={lamps} args={[unit.box, undefined, count]} frustumCulled={false}>
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={shades} args={[unit.shade, undefined, count]} frustumCulled={false}>
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={boxes} args={[unit.box, undefined, count * 6]} castShadow frustumCulled={false}>
        <meshStandardMaterial color={C.cream} roughness={0.9} onBeforeCompile={roomLit} />
      </instancedMesh>
    </>
  );
}

/**
 * The pitches of the round that is running, each a note on its floor's whiteboard: one merged
 * mesh for all of them, made again only when the set of notes changes, and not there at all
 * between rounds. A note appears when its idea is pitched and does not move.
 */
function Notes({ notes }: { notes: NoteModel[] }) {
  const geometry = useMemo(() => buildNotes(notes), [notes]);
  useDispose(geometry);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.92} metalness={0} onBeforeCompile={roomLit} />
    </mesh>
  );
}

/** The core's window at each storey: lit while someone on that floor is at work. */
function CoreWindows({
  cores,
  seats,
  glowLevel,
}: {
  cores: ReturnType<typeof coreLights>;
  seats: SeatModel[];
  glowLevel: number;
}) {
  const mesh = useRef<InstancedMesh>(null);
  const count = Math.max(1, cores.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the instance count is part of what is laid out.
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new Object3D();
    const colour = new Color();
    cores.forEach((core, i) => {
      o.position.set(core.x, core.y + CORE_LIGHT_HEIGHT / 2, core.z);
      o.rotation.set(0, core.ry, 0);
      o.scale.set(core.w, CORE_LIGHT_HEIGHT, core.d);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      const here = seats.filter((s) => s.towerId === core.towerId && Math.abs(s.y - (core.y - 0.14)) < 0.05);
      const working = here.some((s) => !s.dark && ACTIVE.has(s.state));
      const dark = here.some((s) => s.dark);
      m.setColorAt(
        i,
        working
          ? colour.set(C.light).multiplyScalar(1 + glowLevel)
          : colour.set(dark ? "#262c3d" : C.glass).multiplyScalar(dark ? 1 : 1 + glowLevel * 0.25),
      );
    });
    m.count = cores.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [cores, seats, count, glowLevel]);
  return (
    <instancedMesh ref={mesh} args={[unit.box, undefined, count]} frustumCulled={false}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

/** Words painted on the model: a tower's roof sign, the town's name on its hill. */
function Sign({ spec }: { spec: SignSpec }) {
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts.load('600 64px "Fredoka"').then(() => {
      if (live) setFonts((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawn once the font has loaded.
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = Math.max(64, Math.round((1024 * spec.h) / spec.w));
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = spec.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let size = canvas.height * 0.72;
      ctx.font = `600 ${size}px "Fredoka", "Trebuchet MS", sans-serif`;
      const wide = ctx.measureText(spec.text).width;
      if (wide > canvas.width * 0.94) {
        size *= (canvas.width * 0.94) / wide;
        ctx.font = `600 ${size}px "Fredoka", "Trebuchet MS", sans-serif`;
      }
      ctx.fillText(spec.text, canvas.width / 2, canvas.height / 2 + size * 0.04);
    }
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 16;
    return t;
  }, [spec.text, spec.w, spec.h, spec.ink, fonts]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh position={[spec.x, spec.y - spec.h / 2 - 0.045, spec.z]} rotation={[0, spec.ry, 0]}>
      <planeGeometry args={[spec.w, spec.h]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  );
}

/** The selected thing's ring, on the ground round its footprint: ink outside, white inside (decision 34). */
/** The window's four corners, as rays from the camera: what the shadow map must cover. */
const CORNERS: Array<[number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const corner = new Vector3();

function Lights({
  hour,
  town,
  shadowMap,
  radius,
}: {
  /** The shadow filter's radius in texels, when a look pass sets one. */
  radius?: number;
  hour: number;
  /** The town's borders: the shadow map covers no more than them. */
  town: Bounds;
  shadowMap: number;
}) {
  const sky = skyAt(hour);
  const sun = useRef<DirectionalLight>(null);
  const hemi = useRef<HemisphereLight>(null);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    scene.background = new Color(sky.horizon);
    if (!scene.fog) scene.fog = new Fog(sky.horizon, 60, 200);
    (scene.fog as Fog).color.set(sky.horizon);
    invalidate();
  }, [scene, sky.horizon, invalidate]);
  // The shadow map covers what is in view, not the whole town: close up, every texel is spent on the
  // few buildings on screen, so a desk casts a shadow with an edge. From above, the square is fitted
  // to the ground the window sees, as far as the town goes, so no part of the view lies past it
  // (`shadowSquare`, decision 187). It moves in whole texels and grows in steps, so shadows do not
  // crawl as the camera moves, and they fade out over its outer part instead of stopping on a line.
  const fit = useRef({ x: Number.NaN, z: Number.NaN, half: 0, sun: "", map: 0 });
  useFrame(({ camera }) => {
    const light = sun.current;
    if (!light) return;
    const sunDir = { x: sky.sun[0], y: sky.sun[1], z: sky.sun[2] };
    const rays = CORNERS.map(([cx, cy]) => {
      corner.set(cx, cy, 0.5).unproject(camera).sub(camera.position);
      return { x: corner.x, y: corner.y, z: corner.z };
    });
    const { x, z, half, distance, near, far } = shadowSquare(camera.position, rays, sunDir, town, shadowMap);
    const key = sky.sun.join(",");
    const f = fit.current;
    if (f.x === x && f.z === z && f.half === half && f.sun === key && f.map === shadowMap) return;
    if (f.map !== shadowMap && light.shadow.map) {
      // A map of another size is a new texture: let the old one go and three makes the next.
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
    fit.current = { x, z, half, sun: key, map: shadowMap };
    light.target.position.set(x, 0, z);
    light.target.updateMatrixWorld();
    light.position.set(x + sky.sun[0] * distance, sky.sun[1] * distance, z + sky.sun[2] * distance);
    const cam = light.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = near;
    cam.far = far;
    cam.updateProjectionMatrix();
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={[sky.skyColour, sky.groundColour, sky.hemiPower]} />
      <directionalLight
        ref={sun}
        color={sky.sunColour}
        intensity={sky.sunPower}
        castShadow
        shadow-mapSize={[shadowMap, shadowMap]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-radius={radius ?? shadowRadius(sky.sun[1])}
      />
    </>
  );
}

interface LabelSpec {
  id: string;
  anchor: Anchor;
  title: string | null;
  sign: string | null;
  /** The tower's own colour, as a chip on the plate: the same colour as the building it points at. */
  chip: string | null;
  /** A scooter's address: the plate goes where that scooter is each frame, and is put away when it is not drawn. */
  follow?: string;
  /** Which plate stays when two would overlap: the higher one. */
  rank: number;
}

/** The camera does not go off by itself within this long of the user's last press, wheel or key, in milliseconds. */
const TRIP_QUIET_MS = 3000;
/** A level is gained as a round's last events arrive: how long to let them settle before setting off. */
const TRIP_GATHER_MS = 350;
/** How long the look at the whole town lasts, the flight there included. */
const WIDE_MS = 3400;

const hidden = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
/**
 * A person's own shape, for their halo: the body, head and hat that are drawn, as one geometry
 * standing on the floor at the person's place. The halo's line follows the figure exactly
 * (decision 457); the capsule it was drawn from looked like a pill.
 */
const figure = mergeGeometries([
  unit.body.clone().translate(0, 0.075, 0),
  unit.head.clone().translate(0, 0.19, 0),
  unit.hat.clone().translate(0, 0.2, 0),
]);

/**
 * The meshes an outline is read from. Each thing is a stretch of the one merged geometry, so its
 * outline is a second mesh over the same vertices that draws nothing itself. A person at a desk
 * is not in that geometry: their shape is `figure`, stood where they sit.
 */
function useShapes(
  ids: string[],
  solid: BufferGeometry | null,
  stretches: Map<string, Stretch>,
  seats: readonly SeatModel[],
): Mesh[] {
  // What each shape is made from: its stretch of the town's geometry, or where its person sits. A
  // shape is made again only when that changes. The seats change whenever anyone's activity does,
  // many times a second in a round, and making every halo's shapes again then swapped the outline's
  // selection under it, so the halo round a picked or stopped tower flashed (decision 185).
  const sigOf = (id: string): string | null => {
    const stretch = stretches.get(id);
    if (stretch && solid) return `s${stretch.start}+${stretch.count}`;
    const seat = seats.find((s) => s.agentId === id);
    return seat ? `d${seat.x},${seat.y},${seat.z},${seat.ry}` : null;
  };
  const key = ids.map((id) => `${id}=${sigOf(id)}`).join("|");
  const made = useRef(new Map<string, { sig: string; solid: BufferGeometry | null; mesh: Mesh }>());
  const retired = useRef<Mesh[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds every id and what its shape is made from.
  const meshes = useMemo(() => {
    const out: Mesh[] = [];
    const keep = new Set<string>();
    for (const id of ids) {
      const sig = sigOf(id);
      if (sig === null) continue;
      keep.add(id);
      const had = made.current.get(id);
      if (had && had.sig === sig && had.solid === solid) {
        out.push(had.mesh);
        continue;
      }
      if (had) retired.current.push(had.mesh);
      const stretch = stretches.get(id);
      const seat = seats.find((s) => s.agentId === id);
      let mesh: Mesh;
      if (stretch && solid) {
        const g = new BufferGeometry();
        g.setAttribute("position", solid.getAttribute("position"));
        g.setDrawRange(stretch.start, stretch.count);
        mesh = new Mesh(g, hidden);
        mesh.frustumCulled = false;
      } else if (seat) {
        mesh = new Mesh(figure, hidden);
        const at = personAt(seat);
        mesh.position.set(at.x, seat.y, at.z);
      } else continue;
      made.current.set(id, { sig, solid, mesh });
      out.push(mesh);
    }
    for (const [id, had] of made.current) {
      if (keep.has(id)) continue;
      retired.current.push(had.mesh);
      made.current.delete(id);
    }
    return out;
  }, [key, solid]);
  const release = (mesh: Mesh): void => {
    if (mesh.geometry === figure) return;
    // The vertices belong to the town's own geometry: let go of them before disposing, so they stay on the card.
    mesh.geometry.deleteAttribute("position");
    mesh.geometry.dispose();
  };
  // Shapes no longer drawn are let go once the new list is in place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after each new list.
  useEffect(() => {
    for (const mesh of retired.current.splice(0)) release(mesh);
  }, [meshes]);
  // On leaving, everything is let go; a development build's second mount (StrictMode) comes back
  // before the timer and keeps the shapes the list still holds.
  const alive = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on leaving only.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.setTimeout(() => {
        if (alive.current) return;
        for (const had of made.current.values()) release(had.mesh);
        for (const mesh of retired.current.splice(0)) release(mesh);
        made.current.clear();
      }, 0);
    };
  }, []);
  return meshes;
}

/**
 * The halos' look (decision 443, research 83). Cream is round the thing the pointer is over and
 * the selected thing; amber, as on a warning plate, is round a tower that has stopped and needs
 * something done, which always has its plate with the warning sign and the words beside it, so
 * the colour is never the only signal (WCAG 1.4.1). Each is a line three pixels wide with an
 * ink hairline outside it: cream on ink is about 15 to 1, so one of the two stands out
 * from any ground, the pale pavement by day and the dark town at night (WCAG technique C40).
 * Where the current thing is behind something its line is drawn faintly, so that it is still found:
 * at a third, as Blender draws a hidden outline, it read as a line across the building in front (2026-12-26).
 */
const HALO_LOOK: HaloLook = {
  current: 0xfffbea,
  warned: 0xf0a030,
  edge: 0x1d2433,
  lineWidth: 3,
  edgeWidth: 1,
  edgeStrength: 0.7,
  behind: 0.16,
};

/** The town's halo effect, given the shapes to mark. */
function Halos({ current, warned }: { current: Mesh[]; warned: Mesh[] }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const effect = useMemo(() => new HaloEffect(scene, camera, HALO_LOOK), [scene, camera]);
  useEffect(() => {
    effect.setShapes(current, warned);
    invalidate();
  }, [effect, current, warned, invalidate]);
  useEffect(() => () => effect.dispose(), [effect]);
  return <primitive object={effect} dispose={null} />;
}

/**
 * The crease shading looks for see-through things in every frame, and where it finds one it draws the town twice more,
 * into two more buffers the size of the picture, so that no crease is shaded over it. Here those are smoke and lit
 * panes, which stand on open ground and flat walls with hardly a crease behind them.
 */
function drawnOnce(
  pass: { autoDetectTransparency: boolean; configuration: { transparencyAware: boolean } } | null,
): void {
  if (!pass) return;
  pass.autoDetectTransparency = false;
  pass.configuration.transparencyAware = false;
}

/**
 * The halos and the rest of the picture's last steps. The picture ends with the tone mapping,
 * after the halos, so their lines keep their colour.
 */
function Outlined({
  parked,
  ids,
  warned,
  extra,
  solid,
  stretches,
  seats,
  glowLevel,
  picture,
}: {
  parked: boolean;
  ids: string[];
  warned: string[];
  /** Shapes that move, for the cream halo: the scooter pointed at and the one selected. */
  extra: Mesh[];
  glowLevel: number;
  picture: Picture;
  solid: BufferGeometry | null;
  stretches: Map<string, Stretch>;
  seats: readonly SeatModel[];
}) {
  const composer = useRef<EffectComposerImpl | null>(null);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  // Out of sight for a minute where memory is short, the town gives its picture's part of it back (rest.ts).
  const sight = useMemo(() => townSight(), []);
  const advanceNow = useThree((s) => s.advance);
  useLayoutEffect(() => {
    // Left for the dashboard: one last picture, which stands here until the town moves again (`laststill.tsx`).
    if (parked) {
      advanceNow(performance.now());
      keepStill(gl.domElement);
    }
    sight.park(parked);
  }, [sight, parked, advanceNow, gl]);
  useEffect(
    () =>
      restWhileHidden({
        buffers: () => composer.current,
        scene,
        send: () => gl.getContext().flush(),
        room: roomNow,
        page: sight,
        // The last picture has stayed on the canvas: the town goes on from it, with nothing put over it meanwhile.
        back: (how) => {
          if (how !== "kept") {
            const { width, height } = gl.getSize(new Vector2());
            composer.current?.setSize(width, height, false);
          }
          invalidate();
        },
      }),
    [scene, gl, invalidate, sight],
  );
  // The first halo is drawn while the loading picture still covers the town: the card builds its programs at the first
  // use, and the first thing the pointer came over stopped the town for a tenth of a second, or for more.
  const [primed, setPrimed] = useState(false);
  const framesSeen = useRef(0);
  useFrame(() => {
    framesSeen.current += 1;
    if (!primed && framesSeen.current >= 2) setPrimed(true);
  });
  const first = primed ? undefined : stretches.keys().next().value;
  const marked = useMemo(
    () => (first === undefined || ids.includes(first) ? ids : [...ids, first]),
    [ids, first],
  );
  const meshes = useShapes(picture.halo > 0 ? marked : [], solid, stretches, seats);
  const amber = useShapes(picture.halo > 0 ? warned : [], solid, stretches, seats);
  // Only when there is one: an outline with anything to draw is a pass over the whole scene's depth.
  const cream = useMemo(
    () => (picture.halo > 0 && extra.length > 0 ? [...meshes, ...extra] : meshes),
    [meshes, extra, picture.halo],
  );
  return (
    <>
      {[...meshes, ...amber].map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
      {/* The order is the style guide's: shade the creases, let lit windows bloom, darken the
          corners, mark the current thing, and map the tones last so every colour before it is the
          painted one. The blur at the near and far edges, "like a photograph of a model", is gone
          (decision 445): it grew with the camera's height, so the widest view, where the whole town
          is read, was the haziest. */}
      <EffectComposer
        ref={composer}
        autoClear={false}
        multisampling={picture.edges === "msaa" ? (picture.samples ?? 4) : 0}
      >
        {picture.ao !== "off" ? (
          <N8AO
            ref={drawnOnce}
            aoRadius={0.7}
            distanceFalloff={0.6}
            intensity={2.2}
            quality={picture.ao}
            halfRes
            color="#3b3350"
          />
        ) : (
          // biome-ignore lint/complexity/noUselessFragments: the composer wants an element in every place.
          <></>
        )}
        {picture.bloom ? (
          <Bloom
            mipmapBlur
            luminanceThreshold={1}
            luminanceSmoothing={0.2}
            intensity={0.25 + glowLevel * 0.9}
          />
        ) : (
          // biome-ignore lint/complexity/noUselessFragments: as above.
          <></>
        )}
        {picture.vignette ? (
          <Vignette eskil={false} offset={0.28} darkness={0.42 + glowLevel * 0.2} />
        ) : (
          // biome-ignore lint/complexity/noUselessFragments: as above.
          <></>
        )}
        {/* The halos, last before the tones are mapped. */}
        <Halos current={cream} warned={amber} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        {picture.edges === "smaa" ? (
          <SMAA />
        ) : (
          // biome-ignore lint/complexity/noUselessFragments: as above.
          <></>
        )}
      </EffectComposer>
    </>
  );
}

/**
 * Pins each label's HTML plate to its place in the world; hides it when that place is off screen,
 * and when it would cover a plate that matters more (the usual rule on a map: labels have a
 * priority, and the lower one gives way).
 */
/**
 * What the page lays over the town (its buttons, an open panel), in the town's own pixels: a name keeps clear of it as of
 * another name. Read twice a second at most.
 */
let coverAt = Number.NEGATIVE_INFINITY;
let cover: PlateRect[] = [];
function coverOf(town: HTMLElement, now: number): PlateRect[] {
  if (now - coverAt < 500) return cover;
  coverAt = now;
  const o = town.getBoundingClientRect();
  cover = [...document.querySelectorAll("[data-over-town]")].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      x0: r.left - o.left - 4,
      y0: r.top - o.top - 4,
      x1: r.right - o.left + 4,
      y1: r.bottom - o.top + 4,
    };
  });
  return cover;
}

function LabelPins({
  labels,
  districts,
  layer,
  spots,
  only,
  drawn: drawnPlates,
}: {
  /** Filled each frame with the plates as drawn, for the pointer (`plateAt`). */
  drawn: RefObject<PlateSpot[]>;
  /** The scooters drawn this frame, for a plate that follows one. */
  spots: RefObject<ScooterSpot[]>;
  /** When set, the one thing whose plate shows (watch mode's close shot): a tower's id or a call's. */
  only?: RefObject<string | null>;
  labels: LabelSpec[];
  districts: ReadonlyArray<{ id: string; name: string; x: number; z: number }>;
  layer: RefObject<HTMLDivElement | null>;
}) {
  const v = useMemo(() => new Vector3(), []);
  const sizes = useMemo(() => new Map<string, { text: string; w: number; h: number }>(), []);
  // Each plate's element, kept from frame to frame (audit P2): looked up again, all in one pass,
  // only when one is missing or has left the page.
  const els = useMemo(() => new Map<string, HTMLElement>(), []);
  // Each plate's place from frame to frame, so it moves as seldom and as smoothly as it can (research 61).
  const memory = useMemo(() => new Map<string, PlateMemory>(), []);
  // The order in which each finds a place, and what it was worked out from.
  const room = useMemo(() => ({ key: "", ids: [] as string[] }), []);
  const lastEye = useMemo(() => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, at: 0 }), []);
  // When the camera last moved, and whether each plate showed last frame and since when its place
  // has been free (research 77, items 4 and 5).
  const lastMove = useMemo(() => ({ at: 0 }), []);
  const shows = useMemo(
    () => new Map<string, { shown: boolean; freeSince: number | null; gaveWay: boolean }>(),
    [],
  );
  // With motion reduced a plate takes its new place at once, never sliding (WCAG 2.3.3); it still fades.
  const calm = useMemo(
    () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    [],
  );
  /** Put a plate away: fading out where it stood, or at once (out of the picture, another's shot). */
  const hide = (el: HTMLElement, id: string, fade: boolean): void => {
    el.style.opacity = "0";
    el.setAttribute("data-off", "");
    if (!fade) {
      el.style.visibility = "hidden";
      shows.delete(id);
    }
  };
  useFrame(({ camera, size }) => {
    const root = layer.current;
    if (!root) return;
    const nowMs = performance.now();
    const dtMs = lastEye.at === 0 ? 1000 : nowMs - lastEye.at;
    // Whether the eye moved since the last frame, and whether it jumped (a cut): a plate is drawn
    // between pixels while the view moves, and snapped to whole ones once it is still.
    const p = camera.position;
    const q = camera.quaternion;
    const moved = Math.hypot(p.x - lastEye.x, p.y - lastEye.y, p.z - lastEye.z);
    const turned = 1 - Math.abs(q.x * lastEye.qx + q.y * lastEye.qy + q.z * lastEye.qz + q.w * lastEye.qw);
    const still = moved < 1e-5 && turned < 1e-9;
    const cut = moved > 4 || turned > 0.01;
    Object.assign(lastEye, { x: p.x, y: p.y, z: p.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w, at: nowMs });
    let fresh = false;
    const elFor = (key: string): HTMLElement | undefined => {
      let el = els.get(key);
      if (!el?.isConnected && !fresh) {
        fresh = true;
        els.clear();
        for (const found of root.querySelectorAll<HTMLElement>("[data-label], [data-district]")) {
          const { label, district } = found.dataset;
          if (label !== undefined) els.set(`label:${label}`, found);
          else if (district !== undefined) els.set(`district:${district}`, found);
        }
        el = els.get(key);
      }
      return el?.isConnected ? el : undefined;
    };
    const covered = coverOf(root, nowMs);
    const placed: PlateRect[] = [...covered];
    const spotsNow: PlateSpot[] = [];
    // The stems of the plates placed so far: a later plate keeps clear of them too (decision 191).
    const stems: PlateRect[] = [];
    const subject = only?.current ?? null;
    // While the camera moves, each plate keeps the place it had and rides with its thing; the places
    // are worked out again once it has been still a moment (research 77, item 4).
    if (!still) lastMove.at = nowMs;
    const frozen = nowMs - lastMove.at < PLATE_FREEZE_MS;
    // Where each foot is this frame, and the order they are placed in: by rank, then nearest first,
    // so the order holds still and pointing at a thing reshuffles nothing (research 77, item 3).
    const feet: Array<{
      label: LabelSpec;
      el: HTMLElement;
      foot: { x: number; y: number };
      behind: boolean;
    }> = [];
    for (const label of labels) {
      const el = elFor(`label:${label.id}`);
      if (!el) continue;
      if (subject !== null && label.id !== subject && label.follow !== `${DELIVERY_PREFIX}${subject}`) {
        hide(el, label.id, false);
        memory.delete(label.id);
        continue;
      }
      const scooter = label.follow ? spots.current.find((s) => s.id === label.follow) : undefined;
      if (label.follow && !scooter) {
        // Not drawn (still below, or handed over): no plate.
        hide(el, label.id, false);
        continue;
      }
      // The foot of the stem stands on the top of the thing itself.
      if (scooter) v.set(scooter.x, scooter.y + SCOOTER_HEIGHT + 0.04, scooter.z).project(camera);
      else v.set(label.anchor.x, (label.anchor.y ?? 0) + label.anchor.height, label.anchor.z).project(camera);
      feet.push({
        label,
        el,
        foot: { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height },
        behind: v.z > 1,
      });
    }
    const canStand = (foot: { x: number; y: number }, behind: boolean): boolean =>
      plateInView(foot, behind, size) &&
      !covered.some((r) => foot.x > r.x0 && foot.x < r.x1 && foot.y > r.y0 && foot.y < r.y1);
    // A plate's size only changes with its words: measured once for each wording.
    const sizeOf = (label: LabelSpec, el: HTMLElement): { w: number; h: number } => {
      const text = `${label.title ?? ""}|${label.sign ?? ""}`;
      const had = sizes.get(label.id);
      if (had?.text === text) return had;
      const box = { text, w: el.offsetWidth, h: el.offsetHeight };
      sizes.set(label.id, box);
      return box;
    };
    // Where the plain order would leave a name without a place it is worked out anew, once the view is still and only when
    // something changed. One that rides with a scooter comes first by its rank, and is somewhere else in every frame.
    if (!frozen) {
      const asks = feet
        .filter((f) => !f.label.follow && canStand(f.foot, f.behind))
        .map(({ label, el, foot }) => {
          const { w, h } = sizeOf(label, el);
          return { id: label.id, rank: label.rank, x: foot.x, y: foot.y, w, h };
        });
      const key = JSON.stringify([
        size.width,
        size.height,
        covered,
        asks.map((a) => [a.id, a.rank, Math.round(a.x / 4), Math.round(a.y / 4), a.w, a.h]),
      ]);
      if (key !== room.key) Object.assign(room, { key, ids: orderWithRoom(asks, size, covered) });
    }
    const ordered = plateOrder(
      feet.map((f) => ({ ...f, id: f.label.id, rank: f.label.rank, footY: f.foot.y })),
    );
    const turnOf = (f: { id: string; label: LabelSpec }): number => {
      const at = room.ids.indexOf(f.id);
      return f.label.follow ? -1 : at < 0 ? room.ids.length : at;
    };
    ordered.sort((a, b) => turnOf(a) - turnOf(b));
    for (const { label, el, foot, behind } of ordered) {
      const was = memory.get(label.id);
      const seen = shows.get(label.id);
      // Where it goes, on how long a stem, or that it stands down: `plates.ts`.
      let at: ReturnType<typeof placePlate> = null;
      const inView = canStand(foot, behind);
      if (inView) {
        const box = sizeOf(label, el);
        // The place it had, if still clear, held against a better one until that has stayed free;
        // while the camera moves, the place it had or none.
        const kept = was ? placePlate(foot, box, size, placed, stems, { stem: was.stem, dx: was.dx }) : null;
        if (frozen && was && seen?.shown) at = kept;
        else {
          const fresh = placePlate(foot, box, size, placed, stems);
          const held = holdPlace(fresh, kept, was, nowMs);
          at = held.place;
          if (at && was) was.betterSince = held.betterSince;
        }
      }
      // Shown, with hysteresis: a plate that gave way to another comes back only once its place has
      // stayed free a moment; one that left the view comes back as soon as it is in it again.
      const gaveWay = inView && at === null;
      const freeSince = at ? (seen?.freeSince ?? nowMs) : null;
      const showing = at !== null && (seen?.gaveWay ? plateShows(true, seen.shown, freeSince, nowMs) : true);
      shows.set(label.id, {
        shown: showing,
        freeSince,
        gaveWay: gaveWay || (seen?.gaveWay === true && !showing),
      });
      if (!showing || !at) {
        hide(el, label.id, true);
        if (!inView) memory.delete(label.id);
        continue;
      }
      memory.set(label.id, {
        stem: at.stem,
        dx: at.dx,
        shownStem: was?.shownStem ?? at.stem,
        shownDx: was?.shownDx ?? at.dx,
        betterSince: was?.betterSince ?? null,
      });
      placed.push(at.rect);
      stems.push(at.stemRect);
      // Drawn easing to its place; at once on a cut, the first time it shows, or with motion reduced.
      const mem = memory.get(label.id) as PlateMemory;
      const drawn = settlePlate(
        { stem: mem.shownStem, dx: mem.shownDx },
        { stem: mem.stem, dx: mem.dx },
        dtMs,
        cut || !was || calm,
      );
      mem.shownStem = drawn.stem;
      mem.shownDx = drawn.dx;
      const settled = Math.abs(drawn.stem - mem.stem) < 0.05 && Math.abs(drawn.dx - mem.dx) < 0.05;
      const whole = (n: number): number => (still && settled ? Math.round(n) : n);
      const stem = whole(drawn.stem);
      const x = whole(at.x);
      const y = whole(at.y);
      const dx = whole(drawn.dx);
      el.style.visibility = "visible";
      el.style.opacity = "1";
      el.removeAttribute("data-off");
      el.style.setProperty("--stem", `${stem}px`);
      // A plate slid to keep clear has its stem off its middle, under the same foot.
      el.style.setProperty("--stem-dx", `${-dx}px`);
      // The plate keeps its size at any distance; only its place follows the world.
      el.style.transform = `translate(${x + dx}px, ${y - stem}px) translate(-50%, -100%)`;
      // The plate placed first lies on top, so a later one's stem passes behind its words and never over
      // them: a plate keeps clear of the stems before it, and its own stem cannot move off its foot.
      el.style.zIndex = String(ordered.length - spotsNow.length);
      const half = (at.rect.x1 - at.rect.x0) / 2 - 3;
      const tall = at.rect.y1 - at.rect.y0 - 6;
      spotsNow.push({
        id: label.id,
        x0: x + dx - half,
        x1: x + dx + half,
        y0: y - stem - tall,
        y1: y - stem,
      });
    }
    drawnPlates.current = spotsNow;
    // The districts' names, after every plate: a plate names a thing, and a name gives way to it.
    for (const d of districts) {
      const el = elFor(`district:${d.id}`);
      if (!el) continue;
      v.set(d.x, 0.05, d.z);
      const distance = camera.position.distanceTo(v);
      v.project(camera);
      // Between pixels while the view moves, whole ones once it is still.
      const px = (n: number): number => (still ? Math.round(n) : n);
      const foot = { x: px(((v.x + 1) / 2) * size.width), y: px(((1 - v.y) / 2) * size.height) };
      const key = `district:${d.id}`;
      let box = sizes.get(key);
      if (!box || box.text !== d.name) {
        box = { text: d.name, w: el.offsetWidth, h: el.offsetHeight };
        sizes.set(key, box);
      }
      // A name keeps clear of the plates and of their stems (decision 191).
      const at = placeDistrictName(foot, box, v.z > 1, distance, size, [...placed, ...stems]);
      el.style.visibility = at ? "visible" : "hidden";
      if (at) {
        // A later name gives way to this one, as names give way to plates.
        placed.push(at);
        el.style.transform = `translate(${foot.x}px, ${foot.y}px) translate(-50%, -50%)`;
      }
    }
  });
  return null;
}

/** How long the town waits for the graphics card to say its shaders are built before drawing anyway. */
const WARM_PATIENCE_MS = 10_000;

/** The room the town is drawn in: the window's, once it has settled (`steady.ts`). */
function Steady({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const [room, drawn] = [outer.current, inner.current];
    if (!room || !drawn) return;
    return followSettled({
      room: () => ({ width: room.clientWidth, height: room.clientHeight }),
      onChange: (tell) => {
        const watch = new ResizeObserver(tell);
        watch.observe(room);
        return () => watch.disconnect();
      },
      apply: ({ width, height }) => {
        drawn.style.width = `${width}px`;
        drawn.style.height = `${height}px`;
      },
    });
  }, []);
  return (
    <div className="town3d-room" ref={outer}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

/**
 * Has the graphics card build the town's shaders before the first frame is drawn, without holding
 * the page. A program is built by the card in the background, but the first frame that uses one
 * waits for it: in an Edge app window on the owner's town that wait was one task of 1.6 to 2.8 s
 * in which the window could not answer (decision 471). Here the programs are asked for at once
 * (`compileAsync`), no frame is drawn until the card says they are ready, and the loading sketch
 * stays up and the page stays live meanwhile. The scene is drawn into the composer's buffer, never
 * straight to the screen, and a program differs between the two (no tone mapping, another colour
 * space): so the programs are asked for with a buffer in hand, or they would be built twice.
 */
function Warm({ warm, parked, onWarm }: { warm: boolean; parked: boolean; onWarm: () => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the scene has been put together.
  useEffect(() => {
    let live = true;
    let told = false;
    const began = performance.now();
    // Reading a program's log back waits for the card; a built app has no use for the log.
    gl.debug.checkShaderErrors = import.meta.env.DEV;
    const tell = (): void => {
      if (told) return;
      told = true;
      window.clearTimeout(late);
      // For a look at the opening, in a development build: how many programs the card built before
      // the first frame and how long it took. More programs after the first frames than here means
      // some were asked for in another form than they are drawn in, and were built twice.
      if (import.meta.env.DEV)
        (globalThis as { town3dWarm?: unknown }).town3dWarm = {
          programs: gl.info.programs?.length ?? 0,
          names: (gl.info.programs ?? []).map((p) => p.cacheKey),
          ms: Math.round(performance.now() - began),
          now: () => (gl.info.programs ?? []).map((p) => `${p.name}|${p.cacheKey}`),
        };
      if (live) onWarm();
    };
    // A card that never answers must not keep the town shut.
    const late = window.setTimeout(tell, WARM_PATIENCE_MS);
    const buffer = new WebGLRenderTarget(1, 1);
    const was = gl.getRenderTarget();
    try {
      gl.setRenderTarget(buffer);
      // The effects' own programs are left to the first picture on purpose: built ahead, they gathered the card's work into one
      // lump of 118 ms at the opening's first blink, where waiting for each lets the browser draw in between (54 at most).
      void Promise.all([gl.compileAsync(scene, camera), notesSettled()]).then(() => {
        // Each program is read once when it is first used, and that read waits for everything the
        // card has been sent. Read them now, while it has been sent nothing else.
        if (live && !told)
          for (const program of gl.info.programs ?? []) {
            program.getUniforms();
            program.getAttributes();
          }
        tell();
      }, tell);
    } catch {
      tell();
    } finally {
      gl.setRenderTarget(was);
      buffer.dispose();
    }
    return () => {
      live = false;
      window.clearTimeout(late);
    };
  }, []);
  // The first frame, once frames are being drawn at all, and the first after the town was parked.
  useEffect(() => {
    if (!warm || parked) return;
    const frame = requestAnimationFrame(() => invalidate());
    return () => cancelAnimationFrame(frame);
  }, [warm, parked, invalidate]);
  return null;
}

/** Keeps the scene drawing while things move, and tells the shell when the first frames are on screen. */
function Pulse({
  moves,
  changed,
  still,
  fps,
  quality,
  measure,
  automatic,
  onLower,
  onStepDown,
  onReady,
  onLost,
  onTooSlow,
}: {
  /** Something in the town moves by itself now: a scooter, somebody at work, the camera on its tour. */
  moves: () => boolean;
  /** Counts up with everything that happens. */
  changed: number;
  still: boolean;
  fps: number;
  quality: Quality;
  /** Find out what a frame costs before showing the town, and step down while it costs too much. */
  measure: boolean;
  /** The level is the town's to choose: it keeps measuring while it runs (T17, decision 465). */
  automatic: boolean;
  onLower: (to: Quality) => void;
  /** A level that stayed over the budget while the town ran: one down, for the rest of the visit. */
  onStepDown: (to: Quality) => void;
  /** The town is ready to be shown; with `measure`, at the level that fits this machine. */
  onReady: (quality: Quality) => void;
  onLost: () => void;
  onTooSlow?: (ms: number) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const advance = useThree((s) => s.advance);
  const gl = useThree((s) => s.gl);
  const frames = useRef(0);
  const settled = useRef(false);
  const clock = useThree((s) => s.clock);
  const movesNow = useRef(moves);
  movesNow.current = moves;
  const awake = useRef(0);
  const wake = useRef<() => void>(() => undefined);
  const alive = useRef(true);
  const live = useRef({ quality, measure, automatic, onLower, onStepDown, onReady, onTooSlow });
  live.current = { quality, measure, automatic, onLower, onStepDown, onReady, onTooSlow };
  // What a frame costs comes from the card's own timer where the browser has one (gpu-timer.ts):
  // every frame drawn while `timing` is set is timed, whoever asked for it.
  const timer = useMemo(() => FrameTimer.for(gl.getContext() as unknown as TimerContext), [gl]);
  const timing = useRef(false);
  const timed = useRef(0);
  useEffect(() => {
    if (!timer) return;
    const before = addEffect(() => {
      if (timing.current) timer.begin();
    });
    const after = addAfterEffect(() => {
      if (!timing.current) return;
      timer.end();
      timed.current += 1;
    });
    return () => {
      before();
      after();
      timer.clear();
    };
  }, [timer]);
  // Time a run of frames, one for each of the screen's frames, as a drag asks for them: nothing
  // on screen stops, and the card is never handed more than it can draw (a dozen frames queued at
  // once took a weak card seconds to get through). The answers come later; none at all where
  // there is no timer.
  const sample = useCallback(
    (count: number): Promise<number[]> => {
      if (!timer) return Promise.resolve([]);
      return new Promise((resolve) => {
        timer.clear();
        const got: number[] = [];
        const started = performance.now();
        const late = (): boolean => performance.now() - started > SAMPLE_PATIENCE_MS;
        const collect = (): void => {
          got.push(...timer.read());
          if (!alive.current || timer.pending === 0 || late()) {
            timer.clear();
            resolve(got);
            return;
          }
          window.setTimeout(collect, 16);
        };
        timed.current = 0;
        timing.current = true;
        const tick = (): void => {
          if (!alive.current || timed.current >= count || late()) {
            timing.current = false;
            collect();
            return;
          }
          invalidate();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },
    [timer, invalidate],
  );
  // The older way, kept for a browser with no timer and for timing by hand: draw frames back
  // to back and wait for the graphics card after each by reading one pixel. It reads a few
  // milliseconds high, and a whole refresh high while anything on the page animates.
  const cost = useCallback(
    (count: number): { ms: number; calls: number; triangles: number } => {
      const context = gl.getContext();
      const pixel = new Uint8Array(4);
      let calls = 0;
      let triangles = 0;
      // Count every pass of a frame, not only the last.
      const auto = gl.info.autoReset;
      gl.info.autoReset = false;
      const start = performance.now();
      for (let i = 0; i < count; i++) {
        gl.info.reset();
        advance(performance.now());
        calls = gl.info.render.calls;
        triangles = gl.info.render.triangles;
        context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel);
      }
      const ms = (performance.now() - start) / count;
      gl.info.autoReset = auto;
      return { ms, calls, triangles };
    },
    [gl, advance],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A new level starts again from its first frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the level is the trigger.
  useEffect(() => {
    frames.current = 0;
    invalidate();
  }, [quality, invalidate]);
  // Asked to measure after settling at a level the user had picked (Picture set back to Automatic):
  // nothing has been measured yet, so it starts again from the first frame.
  useEffect(() => {
    if (!measure) return;
    settled.current = false;
    frames.current = 0;
    invalidate();
  }, [measure, invalidate]);
  const measuredOnce = useRef(false);
  useFrame(() => {
    frames.current += 1;
    if (frames.current < 3) {
      invalidate();
      return;
    }
    if (frames.current !== 3 || settled.current) return;
    if (!live.current.measure) {
      settled.current = true;
      live.current.onReady(live.current.quality);
      return;
    }
    // Not from inside a frame: the measuring asks for frames of its own. And, the first time, not
    // while the page is still loading: what it paints then is on the same card, and every frame
    // reads high. A level tried after the first does not wait again.
    const first = !measuredOnce.current;
    measuredOnce.current = true;
    (first ? whenIdle : soon)(() => {
      if (!alive.current || settled.current) return;
      const at = live.current.quality;
      // A town that has just loaded reads high and falls run by run: `startVerdict` says when a
      // level has had runs enough.
      const readings: number[] = [];
      const raw: string[] = [];
      const run = (): void => {
        void sample(START_FRAMES).then((frames) => {
          // The level changed while its frames were out: the new level measures itself.
          if (!alive.current || settled.current || live.current.quality !== at) return;
          if (!live.current.measure) {
            settled.current = true;
            live.current.onReady(at);
            return;
          }
          // A run's first frames compile the level's shaders and wake the card: `sustainedMs`
          // reads its end. With no timer, the pixel read, after three frames that are not counted.
          const timedMs = sustainedMs(frames);
          if (import.meta.env.DEV) raw.push(frames.map((f) => Math.round(f * 10) / 10).join(" "));
          if (timedMs !== null) readings.push(timedMs);
          const verdict = timedMs === null ? null : startVerdict(readings);
          if (verdict === "again") {
            run();
            return;
          }
          // The level's cost is its best run: the others had the page's loading in them.
          const ms = verdict === null ? pixelRead(cost) : Math.min(...readings);
          // The pixel read is held to the looser line: it reads a few milliseconds high, and while
          // the loading line's spinner turns it reads a whole frame of the screen (16.7 ms for
          // anything that fits in one), which the budget itself would call over.
          const tooMuch = verdict === null ? ms > FRAME_BUDGET_MS * PROBE_OVER : verdict === "over";
          saw({ when: "opening", quality: at, ms, by: verdict === null ? "pixel" : "timer", readings, raw });
          const lower = lowerQuality(at);
          if (tooMuch && lower) {
            live.current.onLower(lower);
            return;
          }
          if (tooSlowFor3d(ms, at) && live.current.onTooSlow) {
            settled.current = true;
            live.current.onTooSlow(ms);
            return;
          }
          settled.current = true;
          live.current.onReady(at);
        });
      };
      run();
    });
  });
  // While the town runs in Automatic it measures again, on frames the screen shows anyway: three
  // times in a level's first quarter of a minute, then every half minute (`probeDelay`). A level
  // that stays over the budget steps down one (`afterProbe`). A model that takes the card when a
  // round starts, or a window made larger, is found this way: the measure on opening ran before
  // either, and it gives a level the benefit of the doubt.
  const over = useRef(0);
  const taken = useRef(0);
  const probing = useRef(false);
  const probe = useCallback((): Promise<number | null> => {
    if (probing.current || !settled.current || !live.current.automatic) return Promise.resolve(null);
    if (document.visibilityState !== "visible") return Promise.resolve(null);
    probing.current = true;
    const at = live.current.quality;
    return sample(PROBE_FRAMES).then((frames) => {
      probing.current = false;
      const ms = sustainedMs(frames);
      if (!alive.current || ms === null || live.current.quality !== at || !live.current.automatic)
        return null;
      const next = afterProbe(over.current, ms, at, true);
      over.current = next.over;
      saw({ when: "running", quality: at, ms, by: "timer", over: next.over, lower: next.lower });
      if (next.lower) live.current.onStepDown(next.lower);
      return ms;
    });
  }, [sample]);
  // A new level starts its count again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the level is the trigger.
  useEffect(() => {
    over.current = 0;
    taken.current = 0;
  }, [quality]);
  useEffect(() => {
    if (!automatic || !timer) return;
    let next = 0;
    let stopped = false;
    const wait = (): void => {
      next = window.setTimeout(() => {
        // The next wait starts when this measurement is in, so it is counted before the wait is chosen.
        void probe().then((ms) => {
          if (ms !== null) taken.current += 1;
          if (!stopped) wait();
        });
      }, probeDelay(taken.current));
    };
    wait();
    return () => {
      stopped = true;
      window.clearTimeout(next);
    };
  }, [automatic, timer, probe]);
  useEffect(() => {
    if (still) return;
    let frame = 0;
    let last = 0;
    let timer = 0;
    // A little under the gap, so on a 60 Hz screen a cap of 30 lands on every second frame. A drag,
    // a zoom or a flight asks for its own frames and is not held to this.
    const gap = 1000 / fps - 3;
    const loop = (now: number): void => {
      timer = 0;
      if (now - last >= gap) {
        last = now;
        invalidate();
      }
      // Nothing moves, and names and shadows have settled since the last touch: the next picture is
      // the one in which a red light goes on or off.
      if (now > awake.current && !movesNow.current()) {
        const at = ((performance.now() - clock.startTime) / 1000) % BEACON_PERIOD;
        const wait = ((at < BEACON_ON ? BEACON_ON : BEACON_PERIOD) - at) * 1000 + 8;
        timer = window.setTimeout(() => {
          last = 0;
          loop(performance.now());
        }, wait);
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    wake.current = () => {
      awake.current = performance.now() + SETTLE_MS;
      if (timer === 0) return;
      window.clearTimeout(timer);
      timer = 0;
      frame = requestAnimationFrame(loop);
    };
    wake.current();
    frame = requestAnimationFrame(loop);
    const touched = (): void => wake.current();
    const touches = ["pointermove", "pointerdown", "wheel", "keydown", "resize"] as const;
    for (const t of touches) window.addEventListener(t, touched, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      for (const t of touches) window.removeEventListener(t, touched);
    };
  }, [still, fps, invalidate, clock]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: anything that happens wakes the town.
  useEffect(() => wake.current(), [changed, moves]);
  // In a development build only: the same measurement, from the console.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    // `town3dCost(frames)` is the card's own timer; `town3dProbeNow()` is the running
    // measure without the half minute's wait; `town3dSeen` lists what each measure read.
    const dev = globalThis as {
      town3dBench?: typeof cost;
      town3dCost?: typeof sample;
      town3dProbeNow?: typeof probe;
    };
    dev.town3dBench = cost;
    dev.town3dCost = sample;
    dev.town3dProbeNow = probe;
    return () => {
      delete dev.town3dBench;
      delete dev.town3dCost;
      delete dev.town3dProbeNow;
    };
  }, [cost, sample, probe]);
  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (e: Event): void => {
      e.preventDefault();
      onLost();
    };
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [gl, onLost]);
  return null;
}

function Snapshot({
  controls,
  camera,
}: {
  controls: RefObject<Town3DControls | null>;
  camera: RefObject<CameraControls | null>;
}) {
  const gl = useThree((s) => s.gl);
  const advance = useThree((s) => s.advance);
  useImperativeHandle(controls, () => ({
    reset: () => camera.current?.reset(),
    zoom: (direction) => camera.current?.zoom(direction),
    turn: () => camera.current?.turn(),
    go: (to) => camera.current?.go(to),
    home: () => camera.current?.home() ?? true,
    view: () =>
      camera.current?.view() ?? keptView() ?? { rig: { tx: 0, tz: 0, dist: 30, az: 0 }, whole: true },
    back: (to) => camera.current?.back(to),
    wide: () => camera.current?.wide(),
    rig: () => camera.current?.rig() ?? { tx: 0, tz: 0, dist: 30, az: 0 },
    snapshot: () =>
      new Promise<Blob | null>((resolve) => {
        // Draw and read in one go: the drawing buffer is only kept until the browser next paints.
        // A whole frame, so the picture has the shading, the glow and the tone mapping the screen has.
        advance(performance.now());
        gl.domElement.toBlob((blob) => resolve(blob), "image/png");
      }),
  }));
  return null;
}

/** The level the measurement settled on, and the size of the window it was measured in. */
let fitted: { quality: Quality; pixels: number } | null = null;
/** The same, kept in this browser from one start to the next (`settledLevel`). */
const LEVEL_KEY = "agent-city.level";
function savedLevel(): Quality | null {
  try {
    return settledLevel(JSON.parse(localStorage.getItem(LEVEL_KEY) ?? "null"), {
      pixels: pixels(),
      card: graphicsCard(),
      at: Date.now(),
    });
  } catch {
    return null;
  }
}
function fits(quality: Quality): void {
  fitted = { quality, pixels: pixels() };
  try {
    localStorage.setItem(
      LEVEL_KEY,
      JSON.stringify({ ...fitted, card: graphicsCard(), at: Date.now() } satisfies SettledLevel),
    );
  } catch {
    // It is measured again at the next start.
  }
}
/**
 * The best level Automatic may still use in this visit: a level that stayed over the budget while
 * the town ran is not tried again until the page is loaded again (decision 465).
 */
let ceiling: Quality = "high";
/** How long a run of timed frames may take before what has come back is all there is, in milliseconds. */
const SAMPLE_PATIENCE_MS = 4000;
/** How long the opening measure waits for the page to finish loading before it goes ahead anyway, in milliseconds. */
const IDLE_PATIENCE_MS = 1500;
/** Run something once the page has nothing else to do, or after `IDLE_PATIENCE_MS`; at once where the browser cannot say (Safari). */
function whenIdle(then: () => void): void {
  if (typeof window.requestIdleCallback === "function")
    window.requestIdleCallback(() => then(), { timeout: IDLE_PATIENCE_MS });
  else window.setTimeout(then, 0);
}
/** A frame's cost by the pixel read, where there is no timer: three frames that are not counted, then the better of two runs of four. */
function pixelRead(cost: (count: number) => { ms: number }): number {
  cost(3);
  return Math.min(cost(4).ms, cost(4).ms);
}
/** Run something in a task of its own, straight away. */
function soon(then: () => void): void {
  window.setTimeout(then, 0);
}
/** In a development build, what each measurement read: `town3dSeen` in the console. */
function saw(reading: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  const dev = globalThis as { town3dSeen?: unknown[] };
  dev.town3dSeen = [...(dev.town3dSeen ?? []), { ...reading, at: Math.round(performance.now()) }];
}
/** How many pixels the window asks for. */
const pixels = (): number => window.innerWidth * window.innerHeight * window.devicePixelRatio ** 2;

/**
 * Paint a model in a season's colours before it is drawn: its summer colours are kept the first
 * time, and every season after is made from them (`recolour` in `seasons.ts`).
 */
function useSeason(geometry: BufferGeometry | null | undefined, season: Season): void {
  useLayoutEffect(() => {
    const colour = geometry?.getAttribute("color");
    if (!geometry || !colour) return;
    const kept = geometry.userData.summer as Float32Array | undefined;
    const summer = kept ?? new Float32Array(colour.array as Float32Array);
    geometry.userData.summer = summer;
    (colour.array as Float32Array).set(recolour(summer, season));
    colour.needsUpdate = true;
  }, [geometry, season]);
}

/** Watch mode is the picture alone: no district names and no plates. */
const NO_DISTRICTS: ReadonlyArray<{ id: string; name: string; x: number; z: number }> = [];
const NO_LABELS: LabelSpec[] = [];

/** Draw the component again just after `at`, so something that ends then goes then. Nothing when null. */
function useRedrawAt(at: number | null): void {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (at === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A timer cannot wait longer than about 24 days: one that long wakes and waits again.
    const arm = (): void => {
      timer = setTimeout(
        () => (Date.now() >= at ? redraw((n) => n + 1) : arm()),
        Math.min(Math.max(0, at - Date.now()) + 50, 2_000_000_000),
      );
    };
    arm();
    return () => clearTimeout(timer);
  }, [at]);
}

export default function Town3D(props: Town3DProps) {
  const {
    state,
    selectedId,
    still,
    sheetOpen,
    menuWidth,
    watching,
    covered,
    label,
    onReady,
    onLost,
    controls,
  } = props;
  const { parked } = props;
  const resting = parked || props.holding;
  useWorldChanges(!parked);
  const wrap = useRef<HTMLDivElement>(null);
  const labelLayer = useRef<HTMLDivElement>(null);
  const camera = useRef<CameraControls | null>(null);
  const [poked, poke] = useState(0);
  const { scene, layout, ground, things, seats, cores, notes, districts } = useModel(
    state,
    props.sites,
    poked,
  );
  // The camera's one trip of its own: when the town gains a level it rises to show every open ring,
  // then goes back to where it was. It never starts over something the user is doing: not over a
  // sheet they opened, a selection or the ceremony, and not just after a press. Any press, wheel or
  // key ends it where it is. With Still view or reduced motion the look is two cuts. A round's end
  // moves nothing: the camera used to visit each launched idea's desk and show every critic's
  // grade there, and no grade is shown in the town now (decision 169).
  const [trip, setTrip] = useState<{ start: number; from: KeptView } | null>(null);
  const touchedAt = useRef(0);
  const quiet = useRef({ selectedId, covered });
  quiet.current = { selectedId, covered };
  const due = useRef<number | null>(null);
  useEffect(() => {
    const setOff = (): void => {
      due.current = null;
      const q = quiet.current;
      const now = performance.now();
      if (q.selectedId || q.covered || now - touchedAt.current < TRIP_QUIET_MS) return;
      // "No score" hides the level, so nothing marks one being gained.
      if (world.state.settings["town.noScore"] === true) return;
      // The whole town is in view already, and goes out with its borders by itself (`camera.tsx`).
      const from = camera.current?.view();
      if (!from || from.whole) return;
      // Already away (two levels close together): the look starts again, and still ends where the first began.
      setTrip((was) => (was ? { ...was, start: now } : { start: now, from }));
    };
    const off = world.onEvent((event) => {
      if (event.type !== "town.level_up") return;
      if (due.current === null) due.current = window.setTimeout(setOff, TRIP_GATHER_MS);
    });
    return () => {
      off();
      if (due.current !== null) window.clearTimeout(due.current);
      due.current = null;
    };
  }, []);
  useEffect(() => {
    if (!trip) return;
    camera.current?.wide();
    const timer = window.setTimeout(() => {
      // Over: the camera goes back to where it was.
      camera.current?.back(trip.from);
      setTrip(null);
    }, WIDE_MS);
    return () => window.clearTimeout(timer);
  }, [trip]);
  // Picking something, opening a sheet or turning Still view on ends it where it is.
  useEffect(() => {
    if (selectedId || covered) setTrip(null);
  }, [selectedId, covered]);
  useEffect(() => {
    if (still) setTrip(null);
  }, [still]);
  const touch = (): void => {
    touchedAt.current = performance.now();
    if (trip) setTrip(null);
  };
  const [hover, setHover] = useState<string | null>(null);
  const [warm, setWarm] = useState(false);
  const onWarm = useCallback(() => setWarm(true), []);
  const [minute, setMinute] = useState(0);
  // The light goes by the clock and the season by the date: look again every minute.
  useEffect(() => {
    const timer = window.setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the minute counter is the trigger.
  const hour = useMemo(
    () => hourFor(state.settings["town.dayNight"], new Date()),
    [state.settings["town.dayNight"], minute],
  );
  const glowLevel = skyAt(hour).glow;
  // The season: the one the setting holds, or the date's where this browser's clock is (decision 160).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the minute counter is the trigger.
  const season = useMemo(
    () =>
      seasonFor(
        state.settings["town.season"],
        new Date().getMonth(),
        Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
      ),
    [state.settings["town.season"], minute],
  );
  useSeason(ground?.solid, season);
  useSeason(things?.solid, season);
  // Orders cooking: calls that are running, not waiting their turn. The pizzeria's chimney smokes
  // while it has any; a tower that cooks its own has its own flue, and its orders never show here.
  const ovens = pizzeriaOrders(state).cooking;
  // The picture's level: the one the user picked, or the best one this machine draws inside a frame.
  const chosen = chosenQuality(state.settings["town.picture"]);
  // Measured once for a window of this size; coming back from the dashboard does not measure again.
  const known = useMemo(
    () => (fitted && pixels() <= fitted.pixels * 1.2 ? fitted.quality : savedLevel()),
    [],
  );
  const [found, setFound] = useState<Quality>(known ?? ceiling);
  const stepDown = useCallback((to: Quality) => {
    ceiling = to;
    fits(to);
    setFound(to);
  }, []);
  const quality = chosen ?? found;
  // A level picked by hand is drawn as picked: Full then takes its dearer, sharper edges.
  const picture = useMemo(() => pictureFor(quality, chosen !== null), [quality, chosen]);
  const ready = useCallback(
    (at: Quality) => {
      // Only what was measured now: a level taken as settled keeps the day it was measured.
      if (chosenQuality(stateRef.current.settings["town.picture"]) === null) {
        if (known === null) fits(at);
        else fitted = { quality: at, pixels: pixels() };
      }
      onReady();
    },
    [onReady, known],
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  const anchors = useMemo(() => {
    const all = new Map<string, Anchor>(things?.anchors ?? []);
    // A person's plate points at the person: its foot stands on their hat, wherever the desk faces.
    for (const seat of seats) {
      const at = personAt(seat);
      all.set(seat.agentId, {
        x: at.x,
        z: at.z,
        radius: 0.3,
        height: PERSON.top,
        w: 0.5,
        d: 0.56,
        y: seat.y,
      });
    }
    // A note on a whiteboard is found at its author's desk.
    for (const note of scene.whiteboards) {
      const at = all.get(note.agentId);
      if (at) all.set(`idea:${note.ideaId}`, at);
    }
    return all;
  }, [things, seats, scene.whiteboards]);
  const proxies = useMemo(() => [...(things?.proxies ?? []), ...seatProxies(seats)], [things, seats]);
  const proxiesRef = useRef<PickBox[]>(proxies);
  proxiesRef.current = proxies;
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  // For a look pass, in a development build only: put the camera anywhere from a script
  // (`town3dLook.go({ tx, tz, dist, az, tilt })`), and find where things stand.
  const lookRef = useRef({ scene, layout, bounds: ground?.bounds ?? null });
  lookRef.current = { scene, layout, bounds: ground?.bounds ?? null };
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const dev = globalThis as { town3dLook?: unknown };
    dev.town3dLook = {
      go: (to: Rig) => camera.current?.go(to),
      rig: () => camera.current?.rig(),
      anchors: () =>
        Object.fromEntries(
          [...anchorsRef.current].map(([id, a]) => [
            id,
            { x: a.x, z: a.z, height: a.height, w: a.w, d: a.d },
          ]),
        ),
      scene: () => lookRef.current.scene,
      bounds: () => lookRef.current.bounds,
      /** The middle of a grid cell, in the scene's units. */
      cell: (x: number, y: number) =>
        lookRef.current.layout ? cellCentre(lookRef.current.layout.size, x, y) : null,
      /**
       * Stand a built idea of every kind, roof and stage on free lots, in this page's copy of the
       * world only (`specimens.ts`). Returns each one's name and place; a reload takes them away.
       */
      specimens: () => {
        const world = stateRef.current;
        const plan = lookRef.current.layout;
        if (!plan) return [];
        const added = specimenBuildings(world, plan).filter((b) => !world.buildings[b.id]);
        for (const b of added) {
          world.buildings[b.id] = b;
          world.buildingOrder.push(b.id);
        }
        poke((n) => n + 1);
        return added.map((b) => {
          const at = cellCentre(
            plan.size,
            b.spec.plot.x + (b.spec.plot.w - 1) / 2,
            b.spec.plot.y + (b.spec.plot.h - 1) / 2,
          );
          return {
            id: b.id,
            stage: b.stage,
            roof: b.spec.roofStyle,
            floors: b.spec.floors,
            x: at.x,
            z: at.z,
          };
        });
      },
    };
    // The hook the skill's scene-scan reads, on top of the same tools (`scenecheck.ts`).
    const hooked = globalThis as { sceneCheck?: unknown };
    const tools = dev.town3dLook as Omit<SceneTools, "layout" | "world" | "spots" | "redraw">;
    let gone = false;
    void import("./scenecheck").then(({ sceneCheck }) => {
      const ready = (): void => {
        if (gone) return;
        if (!lookRef.current.bounds || !camera.current?.rig()) {
          setTimeout(ready, 200);
          return;
        }
        hooked.sceneCheck = sceneCheck({
          ...tools,
          layout: () => lookRef.current.layout,
          world: () => stateRef.current,
          spots: () => spotsRef.current,
          redraw: () => poke((n) => n + 1),
        });
      };
      ready();
    });
    return () => {
      gone = true;
      delete dev.town3dLook;
      delete hooked.sceneCheck;
    };
  }, []);
  // The towers watch mode may cut to (decision 248): those with a place in the town.
  const watchTowersRef = useRef<string[]>([]);
  // What watch mode's close shot is about, so only its plate shows.
  const shotSubjectRef = useRef<string | null>(null);
  watchTowersRef.current = watchTowers(state.towerOrder, (id) => anchors.has(id));

  // Every scooter drawn this frame: what the pointer finds, and where a plate follows.
  const spotsRef = useRef<ScooterSpot[]>([]);
  const platesRef = useRef<PlateSpot[]>([]);
  // A scooter is looked at from one place: a view that holds the road it has still to ride, so the
  // scooter stays in it and the camera never has to chase (decision 163). Found once, when it is
  // picked; a delivery that has been handed over is looked at where it went.
  const deliveryId = selectedId?.startsWith(DELIVERY_PREFIX)
    ? selectedId.slice(DELIVERY_PREFIX.length)
    : null;
  // The scooter's place and the state are read through refs on purpose: the frame is found when
  // the selection changes, and does not move again as the scooter does.
  const deliveryLook = useMemo((): { road: Anchor | null; towerId: string } | null => {
    if (deliveryId === null || !layout) return null;
    const facts = deliveryFacts(stateRef.current, deliveryId);
    if (!facts) return null;
    if (facts.stage === "delivered") return { road: null, towerId: facts.towerId };
    const spot = spotsRef.current.find((at) => at.callId === deliveryId) ?? null;
    const track = deliveryTrack(deliveryRoute(layout, stateRef.current, facts.towerId));
    return { road: roadView(layout.size, track, spot), towerId: facts.towerId };
  }, [deliveryId, layout]);
  // With no road to show (handed over, or its tower has none), its tower: looked up here and not
  // in the memo, so a link opened before the town's things are built still finds it.
  const selectedAnchor = selectedId
    ? (anchors.get(selectedId) ??
      deliveryLook?.road ??
      (deliveryLook ? anchors.get(deliveryLook.towerId) : undefined) ??
      null)
    : null;
  // The scooter the pointer is over and the one that is selected: each gets the cream halo.
  const [scooterMarks, setScooterMarks] = useState<Mesh[]>([]);
  // Watch mode is the picture alone (the owner, 2026-12-20; decision 393): no plate, no district name,
  // no halo for what the pointer was over or what was picked, and no warning outline.
  const hoverScooter = !watching && hover?.startsWith(DELIVERY_PREFIX) ? hover : null;
  const selectedScooter = !watching && selectedId?.startsWith(DELIVERY_PREFIX) ? selectedId : null;
  const markedScooters = useMemo(() => [hoverScooter, selectedScooter], [hoverScooter, selectedScooter]);
  // Only the markers in use go to the outline: with none it has nothing to draw and skips its passes.
  const marksInUse = useMemo(
    () => scooterMarks.filter((_, k) => markedScooters[k] !== null),
    [scooterMarks, markedScooters],
  );
  const focus = useMemo(
    () => (selectedAnchor && selectedId ? { ...selectedAnchor, id: selectedId } : null),
    [selectedAnchor, selectedId],
  );

  // Labels: every tower's name, always, with its sign when it has stopped; a name for whatever else
  // the pointer is over or is selected. A name on a plate faces the reader from every side, which
  // words painted on a roof cannot. The closing "Tower" is left off, as on the 2D map, since every
  // plate would say it (decision 495); the thing's own panel says the whole name.
  const labels: LabelSpec[] = [];
  const named = new Set([hover, selectedId].filter((id): id is string => id !== null));
  const rankOf = (id: string, base: number): number => (id === selectedId ? 5 : id === hover ? 4 : base);
  const warned: string[] = [];
  for (const tower of scene.towers) {
    const anchor = anchors.get(tower.towerId);
    if (!anchor) continue;
    const stopped = !tower.buildingSite && tower.status !== "open";
    // One that is open and gives nothing back looked as well as the others (a tester, 2026-12-27).
    const fails = !stopped && !tower.buildingSite && keepsFailing(state, tower.towerId);
    if ((stopped || fails) && !named.has(tower.towerId) && !watching) warned.push(tower.towerId);
    const back =
      tower.backAt !== null && tower.backAt > Date.now() && tower.status === "on_break"
        ? ` ${S.body.backAtTime(formatBackTime(tower.backAt, Date.now()))}`
        : "";
    labels.push({
      id: tower.towerId,
      anchor,
      title: towerPlateName(tower.name, PLATE_NAME_MAX),
      chip: tower.colour,
      sign: stopped
        ? `${SHORT_SIGNS[tower.status] ?? towerSign(tower.status, state.towers[tower.towerId]?.statusReason)}${back}`
        : tower.buildingSite
          ? S.labels.siteNotConnected
          : fails
            ? S.body.keepsFailing
            : null,
      rank: rankOf(tower.towerId, stopped || fails ? 2 : tower.buildingSite ? 0 : 1),
    });
    named.delete(tower.towerId);
  }
  // A tower still to come has its name over its building site, as a tower has over its roof
  // (decision 452): whose site it is, and why it is one. It gives way to every tower's plate.
  for (const site of sitePlates(props.sites)) {
    const anchor = anchors.get(site.id);
    if (!anchor) continue;
    labels.push({
      id: site.id,
      anchor,
      title: towerPlateName(site.name, PLATE_NAME_MAX),
      chip: site.colour,
      sign: S.labels.siteNotConnected,
      rank: rankOf(site.id, 0),
    });
    named.delete(site.id);
  }
  // The pizzeria says who it is closed to: a tower a usage limit has stopped gets no scooter, and
  // the place the scooters come from is where that shows. Its plate is there while that holds,
  // and the town is drawn again when the soonest reset time comes round, so the plate goes then.
  const closedTo = pizzeriaClosedTo(state, Date.now());
  useRedrawAt(pizzeriaNextOpening(closedTo));
  const pizzeriaId = closedTo.length > 0 ? pizzeriaThingId(state) : null;
  const pizzeriaAt = pizzeriaId ? anchors.get(pizzeriaId) : undefined;
  if (pizzeriaId && pizzeriaAt) {
    const only = closedTo[0];
    labels.push({
      id: pizzeriaId,
      anchor: pizzeriaAt,
      title: S.headings.pizzeria,
      sign:
        closedTo.length === 1 && only
          ? S.body.pizzeriaClosedTo(shortTower(only.name))
          : S.body.pizzeriaClosedSeveral(closedTo.length),
      chip: null,
      rank: rankOf(pizzeriaId, 2),
    });
    named.delete(pizzeriaId);
  }
  for (const id of named) {
    if (id.startsWith(DELIVERY_PREFIX)) {
      // A scooter's plate rides with it: whose order it is, and what the call is for.
      const facts = deliveryFacts(state, id.slice(DELIVERY_PREFIX.length));
      const bound = facts ? anchors.get(facts.towerId) : undefined;
      // Kept once the call is done: the scooter still has its last stretch to ride, and the plate
      // goes when it does (a plate that follows is put away when its scooter is not drawn).
      if (!facts || !bound) continue;
      labels.push({
        id,
        anchor: bound,
        follow: id,
        title: S.headings.deliveryTo(shortTower(facts.tower)),
        sign: facts.label,
        chip: facts.colour,
        rank: rankOf(id, 4),
      });
      continue;
    }
    const anchor = anchors.get(id);
    const thing = findTownThing(state, id);
    if (!anchor || !thing) continue;
    const seat = seats.find((s) => s.agentId === id);
    labels.push({
      id,
      anchor,
      title: thingTitle(thing),
      sign: seat ? (doesNow(state, id) ?? S.body.waitsForRound) : null,
      chip: null,
      rank: rankOf(id, 4),
    });
  }
  // Cream marks the one current thing (decision 34): what the pointer is over, and what is picked.
  const haloed = (watching ? [] : [hover, selectedId]).filter(
    (id, i, all): id is string => id !== null && all.indexOf(id) === i,
  );

  const b = ground?.bounds;
  if (!ground || !things || !b || !layout) return null;

  return (
    <div
      className="town3d"
      ref={wrap}
      // Not an image: it takes the keyboard for its camera (arrows, plus and minus, Home), and a
      // screen reader only hands keys on to something that says it wants them. The label names
      // the keys; everything in the town is also in the View menu's list.
      role="application"
      aria-label={label}
      // The Graphics level in use, for a measurement to read: what Automatic settled on is not
      // written anywhere else.
      data-graphics={quality}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: an application region is what takes the keyboard here; the rule does not count it as interactive.
      tabIndex={0}
      onPointerDownCapture={touch}
      onWheelCapture={touch}
      onKeyDownCapture={touch}
    >
      <Steady>
        <Canvas
          // No frame until the card has built the shaders (`Warm`).
          frameloop={warm && !resting ? "demand" : "never"}
          shadows="percentage"
          // How many pixels are drawn for each CSS pixel comes from the picture's level.
          dpr={picture.dpr}
          camera={{ fov: FOV, near: 1, far: 900, position: [20, 30, 30] }}
          // No request for the stronger graphics card: where a browser honours one, that card is the
          // one a local model wants, and the town fits the weaker.
          // Opaque (decision 192): the scene always paints its own sky, and a canvas with alpha whose
          // last pass leaves it near nought is added onto what is behind it, which a Windows contrast
          // theme turns to its page colour; on the light themes the whole town washed out to white.
          gl={{ antialias: false, powerPreference: "default", alpha: false }}
        >
          <Lights hour={hour} town={b} shadowMap={picture.shadowMap} radius={picture.shadowRadius} />
          <Merged solid={ground.solid} glow={ground.glow} night={ground.night} glowLevel={glowLevel} />
          <Merged solid={things.solid} glow={things.glow} night={things.night} glowLevel={glowLevel} />
          <Beacons geometry={ground.blink} still={still} glowLevel={glowLevel} />
          <Beacons geometry={things.blink} still={still} glowLevel={glowLevel} />
          <Smoke at={things.chimney} ovens={ovens} still={still} />
          {things.kitchens.map((k) => {
            const cooking = kitchenOrders(state, k.towerId).cooking;
            return (
              <group key={k.towerId}>
                <Smoke at={k.flue} ovens={cooking} still={still} />
                <KitchenLamp at={k.lamp} on={cooking > 0 && !k.dark} glowLevel={glowLevel} />
              </group>
            );
          })}
          <Seats seats={seats} glowLevel={glowLevel} still={still} />
          <Notes notes={notes} />
          <CoreWindows cores={cores} seats={seats} glowLevel={glowLevel} />
          <Scooters
            state={state}
            layout={layout}
            still={still}
            spots={spotsRef}
            marked={markedScooters}
            onMarks={setScooterMarks}
          />
          {things.signs.map((sign) => (
            <Sign key={sign.key} spec={sign} />
          ))}
          <CameraRig
            wrap={wrap}
            bounds={b}
            still={still}
            focus={focus}
            clearRight={sheetOpen ? 376 / Math.max(760, (wrap.current?.clientWidth ?? 1280) - menuWidth) : 0}
            menuWidth={menuWidth}
            clearTop={clearTopFor(wrap.current?.clientHeight ?? 800)}
            proxies={proxiesRef}
            moving={spotsRef}
            anchors={anchorsRef}
            plates={platesRef}
            onSelect={props.onSelect}
            onMiss={props.onMiss}
            onHover={setHover}
            onEnd={props.onEnd}
            controls={camera}
            orbit={watching}
            watchTowers={watchTowersRef}
            shotSubject={shotSubjectRef}
          />
          <Outlined
            parked={parked}
            ids={haloed}
            warned={warned}
            extra={marksInUse}
            picture={picture}
            solid={things.solid}
            stretches={things.stretches}
            seats={seats}
            glowLevel={glowLevel}
          />
          <LabelPins
            labels={watching ? NO_LABELS : labels}
            districts={watching ? NO_DISTRICTS : districts}
            layer={labelLayer}
            spots={spotsRef}
            only={shotSubjectRef}
            drawn={platesRef}
          />
          <Pulse
            moves={() =>
              watching ||
              Object.keys(state.calls).length > 0 ||
              spotsRef.current.some((s) => s.riding) ||
              seats.some((s) => ACTIVE.has(s.state))
            }
            changed={state.seq}
            still={still || resting}
            fps={picture.idleFps}
            quality={quality}
            measure={chosen === null && known === null}
            automatic={chosen === null && !resting}
            onLower={setFound}
            onStepDown={stepDown}
            onReady={ready}
            onLost={onLost}
            onTooSlow={props.onTooSlow}
          />
          <Snapshot controls={controls} camera={camera} />
          <Warm warm={warm} parked={resting} onWarm={onWarm} />
        </Canvas>
      </Steady>
      <div className="town3d-labels" ref={labelLayer} aria-hidden="true">
        {watching
          ? null
          : districts.map((d) => (
              <div key={d.id} data-district={d.id} className="town3d-district">
                {d.name}
              </div>
            ))}
        {(watching ? NO_LABELS : labels).map((l) => (
          <div key={l.id} data-label={l.id} className="town3d-label">
            {l.title ? (
              <strong>
                {l.chip ? <i className="town3d-chip" style={{ background: l.chip }} /> : null}
                {l.title}
              </strong>
            ) : null}
            {l.sign ? <span>{l.sign}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
