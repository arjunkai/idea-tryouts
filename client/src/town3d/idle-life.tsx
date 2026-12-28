import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  type InstancedMesh,
  type Mesh,
  Object3D,
  SphereGeometry,
} from "three";
import { KITCHEN_LAMP } from "./build-towers";
import { beaconOn, SMOKE_MAX, smokePuffs } from "./life";
import { C } from "./look";
import type { KitchenModel } from "./model";

/**
 * The town's small idle life, drawn: aviation lights that flash, smoke over the pizzeria while
 * orders cook, and the same over a tower's own kitchen. Where each thing is comes from `life.ts`;
 * these only draw it (decision 159). Each is one draw call.
 */

/**
 * The aviation lights on cranes and masts: one merged mesh, lit or not by `beaconOn`. Faint by day
 * and bright at night, as every light in the town is (the glow layer's own scaling).
 */
export function Beacons({
  geometry,
  still,
  glowLevel,
}: {
  geometry: BufferGeometry | null;
  still: boolean;
  glowLevel: number;
}) {
  const mesh = useRef<Mesh>(null);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  useFrame(({ clock }) => {
    if (mesh.current) mesh.current.visible = beaconOn(clock.elapsedTime, still);
  });
  if (!geometry) return null;
  return (
    <mesh ref={mesh} geometry={geometry}>
      <meshBasicMaterial
        vertexColors
        toneMapped={false}
        transparent
        depthWrite={false}
        opacity={0.14 + 0.86 * glowLevel}
        color={new Color().setScalar(1 + glowLevel * 0.9)}
      />
    </mesh>
  );
}

const unitBall = new SphereGeometry(1, 10, 8);

const unitBox = new BoxGeometry(1, 1, 1);

/**
 * The light along the front of a kitchen's portal: on while an order cooks there, by day too, as
 * a lit window in a tower's core is.
 */
export function KitchenLamp({
  at,
  on,
  glowLevel,
}: {
  at: KitchenModel["lamp"];
  on: boolean;
  glowLevel: number;
}) {
  const colour = useMemo(() => new Color(C.light).multiplyScalar(1 + glowLevel), [glowLevel]);
  if (!on) return null;
  return (
    <mesh
      geometry={unitBox}
      position={[at.x, at.y, at.z]}
      rotation={[0, at.ry, 0]}
      scale={[KITCHEN_LAMP.w, KITCHEN_LAMP.h, 0.008]}
    >
      <meshBasicMaterial color={colour} toneMapped={false} />
    </mesh>
  );
}

/** Puffs of smoke over a chimney or a flue, while `ovens` orders are cooking under it. */
export function Smoke({
  at,
  ovens,
  still,
}: {
  at: { x: number; y: number; z: number } | null;
  ovens: number;
  still: boolean;
}) {
  const mesh = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m || !at) return;
    const puffs = smokePuffs(ovens, clock.elapsedTime, still);
    puffs.forEach((p, i) => {
      dummy.position.set(at.x + p.x, at.y + p.y, at.z + p.z);
      dummy.scale.setScalar(Math.max(p.scale, 1e-4));
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.count = puffs.length;
    m.instanceMatrix.needsUpdate = true;
  });
  if (!at) return null;
  return (
    <instancedMesh ref={mesh} args={[unitBall, undefined, SMOKE_MAX]} count={0} frustumCulled={false}>
      <meshStandardMaterial color="#ebe6dd" roughness={1} transparent opacity={0.55} depthWrite={false} />
    </instancedMesh>
  );
}
