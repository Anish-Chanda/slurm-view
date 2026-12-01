// Standalone 3-D rack scene (milestone-3d-view.md's Phase 2 spike): a full
// peer of `RacksGrid`, not nested inside it — `PodView.tsx`'s
// `RackViewToggle` picks one or the other. Owns its own fullscreen toggle
// and filters/legend/detail sidebar, mirroring `RacksGrid`'s shell, with
// `Canvas` standing in for the DOM rack elevation.
//
// Procedural boxes, one draw call for every node via `InstancedMesh`, a
// first-person "fly" camera — mouse look via Pointer Lock plus WASD/Q-E
// movement — (no `@react-three/drei` — "start without it," per the plan),
// `frameloop="demand"` so an idle tab doesn't keep rendering, and
// click-to-select reusing the same `onSelect`/`activeNode` the 2-D view
// wires to `NodeDetailPanel`. Deliberately no hover tooltip: Meeting 4
// replaced the 2-D hover tooltip with a fixed detail panel specifically for
// touch/keyboard accessibility, and that reasoning applies here too.
//
// Fly controls replace the plan's original "orbit + pan" camera sketch
// (milestone-3d-view.md's "Camera" bullet under "3. UX design" — overview
// preset, per-row preset, click-a-rack-to-zoom, orbit/zoom/pan within
// bounds) with a walkthrough-style camera better suited to moving through
// rack rows at human scale; see that doc's "Progress" entry for this change
// for the rationale. Node boxes get a cosmetic front-panel "LED strip"
// (`layout-3d.ts`'s `nodeAccentBox3D`, rendered by `NodeAccents` below) per
// the same doc's "Optional realism, cheapest first" list, short of actual
// bezel textures/glTF.
//
// This file is the one part of the 3-D feature NOT unit-tested directly
// (jsdom has no WebGL) — the geometry/model it renders (layout-3d.ts,
// rack-scene-model.ts, rack-color.ts's nodeColor3D) is pure and tested
// instead. Verify this component by hand in a real browser.
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { Legend } from './Legend.tsx';
import { NodeDetailPanel } from './NodeDetailPanel.tsx';
import { nodeMatches } from './rack-filters.ts';
import { RacksFilters } from './RacksFilters.tsx';
import { buildScene3D } from './rack-scene-model.ts';
import type { RacksGridControlsProps, RacksGridRack } from './RacksGrid.tsx';
import type { Box3D, FanDisc3D } from './layout-3d.ts';
import type { TopologyFixtureDto, TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

interface RackScene3DProps extends RacksGridControlsProps {
  title: string;
  racks: RacksGridRack[];
  rackHeight: number;
  // Configured floor fixtures (UPS/CRAC/PDU/pillars) and the raised-floor
  // tile size, both from the topology response.
  fixtures: TopologyFixtureDto[];
  floorTileMeters: number;
  tabsSlot?: ReactNode;
}

// Blended toward a neutral gray rather than touching alpha: InstancedMesh
// has no built-in per-instance opacity, so "dim" is expressed as desaturated
// color instead — the same visual idea as the 2-D view's `opacity-20
// saturate-50`, achievable without a custom shader.
const DIM_TOWARD = new THREE.Color('#94a3b8'); // slate-400
const DIM_MIX = 0.75;

function dimColor(hex: string): THREE.Color {
  return new THREE.Color(hex).lerp(DIM_TOWARD, DIM_MIX);
}

const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e']);
// Tuned for the real floor-grid layout's scale (tens of meters — see
// rack-scene-model.ts's hasFloorLayout), not the old few-meter
// placeholder: 2.5 m/s took too long to cross the hall.
const FLY_SPEED_M_PER_S = 6;
// Shift-to-run multiplier, read from `runRef` in the movement step below.
const RUN_MULTIPLIER = 2.5;

// First-person fly camera: `PointerLockControls` (three/examples/jsm, not
// @react-three/drei — see file header) handles mouse-look while the
// pointer is locked; this component drives forward/strafe (W/A/S/D, via
// the controls' own `moveForward`/`moveRight`, which stay level — they
// ignore camera pitch, so looking up/down doesn't change ground speed) and
// vertical fly (Q down, E up, a direct `camera.position.y` nudge, since
// "up" has no `moveForward`-style helper on this controls class).
//
// `pressedKeys`/`active` come from the shell (outside the Canvas, where
// DOM keydown/keyup are easy to scope to this view's container) rather
// than listening on `window` from inside here — scoping to the container
// means typing "s" in the sidebar's search box doesn't move the camera.
// `requestLockRef` is how the shell's click handler (also outside the
// Canvas) reaches the `PointerLockControls` instance created in here.
function Controls({
  resetSignal,
  pressedKeys,
  active,
  runRef,
  requestLockRef,
  requestUnlockRef,
  onLockChange,
  lookAt,
}: {
  resetSignal: number;
  pressedKeys: Set<string>;
  active: boolean;
  runRef: { current: boolean };
  requestLockRef: { current: (() => void) | null };
  requestUnlockRef: { current: (() => void) | null };
  onLockChange: (locked: boolean) => void;
  lookAt: [number, number, number];
}) {
  const { camera, gl, invalidate } = useThree();
  const controlsRef = useRef<PointerLockControls | null>(null);
  const initialRef = useRef<{ position: THREE.Vector3; quaternion: THREE.Quaternion } | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  useEffect(() => {
    // Oriented toward the rack rows before anything moves, so "Reset view"
    // (and the initial frame) looks at the scene rather than straight
    // along -Z from wherever the Canvas's `camera` prop happened to place
    // it. `lookAt` is the scene's real center (RackScene3D's `scene.bounds`,
    // not a fixed point), since a real floor-grid layout doesn't
    // necessarily put its content near world (0, 0, 0).
    camera.lookAt(...lookAt);
    initialRef.current = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };

    const controls = new PointerLockControls(camera, gl.domElement);
    controlsRef.current = controls;
    requestLockRef.current = () => controls.lock();
    requestUnlockRef.current = () => controls.unlock();
    const handleLock = () => {
      onLockChange(true);
      invalidate();
    };
    const handleUnlock = () => {
      onLockChange(false);
      invalidate();
    };
    // The actual look-around fix: PointerLockControls rotates `camera`
    // directly on every `mousemove` and fires its own 'change' event for
    // it (same pattern as OrbitControls), but under `frameloop="demand"`
    // nothing re-renders unless something calls `invalidate()`. Without
    // this listener the camera's rotation was updating every frame while
    // the canvas kept showing the last rendered frame — "laggy" because it
    // only caught up whenever some other invalidate (a WASD step, a resize)
    // happened to fire.
    const handleChange = () => invalidate();
    controls.addEventListener('lock', handleLock);
    controls.addEventListener('unlock', handleUnlock);
    controls.addEventListener('change', handleChange);
    invalidate();
    return () => {
      controls.removeEventListener('lock', handleLock);
      controls.removeEventListener('unlock', handleUnlock);
      controls.removeEventListener('change', handleChange);
      controls.unlock();
      requestLockRef.current = null;
      requestUnlockRef.current = null;
      controlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lookAt` is a
    // fresh array each render (scene.bounds is recomputed with the scene);
    // only its value at mount should set the initial orientation, the same
    // way the `camera` prop passed to <Canvas> only applies once.
  }, [camera, gl, invalidate, requestLockRef, requestUnlockRef, onLockChange]);

  useEffect(() => {
    if (resetSignal === 0) {
      return;
    }
    const initial = initialRef.current;
    if (initial === null) {
      return;
    }
    camera.position.copy(initial.position);
    camera.quaternion.copy(initial.quaternion);
    invalidate();
  }, [resetSignal, camera, invalidate]);

  // Starts a self-stopping rAF loop while any movement key is held, so the
  // demand renderer still only repaints while something is actually
  // moving — no background polling once every key is released. Movement
  // only applies while the pointer is actually locked (mirrors a normal
  // fly-cam: looking around and moving are gated by the same "engaged"
  // state), so a stray held key before the canvas is clicked does nothing.
  useEffect(() => {
    if (!active || rafRef.current !== null) {
      return;
    }

    function step(time: number) {
      const controls = controlsRef.current;
      if (pressedKeys.size === 0 || controls === null || !controls.isLocked) {
        rafRef.current = null;
        lastFrameTimeRef.current = null;
        return;
      }
      const last = lastFrameTimeRef.current ?? time;
      const dt = Math.min((time - last) / 1000, 0.1);
      lastFrameTimeRef.current = time;
      const distance = FLY_SPEED_M_PER_S * (runRef.current ? RUN_MULTIPLIER : 1) * dt;

      if (pressedKeys.has('w')) controls.moveForward(distance);
      if (pressedKeys.has('s')) controls.moveForward(-distance);
      if (pressedKeys.has('d')) controls.moveRight(distance);
      if (pressedKeys.has('a')) controls.moveRight(-distance);
      if (pressedKeys.has('e')) camera.position.y += distance;
      if (pressedKeys.has('q')) camera.position.y -= distance;

      invalidate();
      rafRef.current = requestAnimationFrame(step);
    }

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastFrameTimeRef.current = null;
    };
  }, [active, pressedKeys, runRef, camera, invalidate]);

  return null;
}

interface NodeInstancesProps {
  nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'];
  onSelect: (node: TopologyNodeDto) => void;
  // Hover preview, in addition to click-to-select: the sidebar shows
  // whichever node the pointer is currently over, falling back to the
  // last clicked node once the pointer leaves. Click-to-select stays the
  // only way to pin a node for touch/keyboard users, who have no hover.
  onHover: (node: TopologyNodeDto | null) => void;
  // While mouse-look is engaged (Pointer Lock), the OS cursor is hidden and
  // frozen wherever it happened to be when the pointer locked — it no
  // longer tracks screen position, so a DOM `pointermove`-based hover (the
  // `handlePointerMove` path below) stops meaning anything. `locked` swaps
  // hover/selection over to a raycast straight down the camera's look
  // direction instead (the crosshair shown in the overlay), the usual
  // first-person-game substitute for a mouse cursor.
  locked: boolean;
}

// Raycast target for the crosshair: dead center of the viewport in
// normalized device coordinates. Module-level and reused every frame —
// `Raycaster.setFromCamera` only reads it.
const CENTER_NDC = new THREE.Vector2(0, 0);

// A no-rotation quaternion, reused anywhere an InstancedMesh's shared base
// geometry already has whatever rotation it needs baked in (e.g.
// `FLAT_TILE_GEOMETRY` below), so each instance's matrix is just
// position+scale.
const IDENTITY_QUATERNION = new THREE.Quaternion();

// One InstancedMesh for every node box in the scene (milestone-3d-view.md:
// "one draw call for all node boxes, with a per-instance color
// attribute"). Geometry/instance count only changes when the node list
// changes (a different topology snapshot or layout), not on every
// recolor — color-only updates (e.g. toggling color mode) just rewrite the
// color buffer.
function NodeInstances({ nodeBoxes, onSelect, onHover, locked }: NodeInstancesProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempScale = useMemo(() => new THREE.Vector3(), []);
  // Deduplicates onHover calls: pointermove (unlocked) or the per-frame
  // crosshair raycast (locked) both fire continuously, but the hovered
  // node itself only changes when the hit `instanceId` changes.
  const hoveredIdRef = useRef<number | null>(null);

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    nodeBoxes.forEach((entry, i) => {
      const [sx, sy, sz] = entry.box.size;
      tempScale.set(sx, sy, sz);
      tempMatrix.compose(new THREE.Vector3(...entry.box.position), new THREE.Quaternion(), tempScale);
      mesh.setMatrixAt(i, tempMatrix);
      // The chassis body is colored by `bodyColor` — the node's own
      // status/load color (rack-scene-model.ts), requested directly so the
      // casing itself is highlighted, not just the LED strip. A dimmed
      // node's body darkens slightly too, same as everywhere else dimming
      // is applied.
      const color = entry.dimmed ? dimColor(entry.bodyColor) : new THREE.Color(entry.bodyColor);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    invalidate();
  }, [nodeBoxes, tempMatrix, tempScale, invalidate]);

  // The crosshair's own hover/select path: cast a ray from the camera
  // straight down its look direction (screen center) and resolve whatever
  // it hits, same as the DOM pointer path below but driven by where the
  // camera is pointed instead of a (now-frozen) cursor position. Runs once
  // per rendered frame, which under `frameloop="demand"` means once per
  // `invalidate()` — already called on every look/move, so this stays in
  // sync without its own animation loop.
  useFrame(({ camera, raycaster }) => {
    if (!locked) {
      return;
    }
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    raycaster.setFromCamera(CENTER_NDC, camera);
    const id = raycaster.intersectObject(mesh)[0]?.instanceId ?? null;
    if (id === hoveredIdRef.current) {
      return;
    }
    hoveredIdRef.current = id;
    onHover(id !== null ? nodeBoxes[id]?.node ?? null : null);
  });

  function handleClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    // While locked, the shell's own click handler selects whatever the
    // crosshair is currently hovering (see RackScene3D's
    // `handleCanvasClick`) instead — this event's own hit position is the
    // frozen pointer-lock cursor spot, not the crosshair, so it would
    // select the wrong node.
    if (locked) {
      return;
    }
    const id = event.instanceId;
    if (id === undefined) {
      return;
    }
    const entry = nodeBoxes[id];
    if (entry !== undefined) {
      onSelect(entry.node);
    }
  }

  function handlePointerMove(event: ThreeEvent<PointerEvent>) {
    if (locked) {
      return;
    }
    event.stopPropagation();
    const id = event.instanceId ?? null;
    if (id === hoveredIdRef.current) {
      return;
    }
    hoveredIdRef.current = id;
    onHover(id !== null ? nodeBoxes[id]?.node ?? null : null);
  }

  function handlePointerOut(event: ThreeEvent<PointerEvent>) {
    if (locked) {
      return;
    }
    event.stopPropagation();
    document.body.style.cursor = 'auto';
    if (hoveredIdRef.current !== null) {
      hoveredIdRef.current = null;
      onHover(null);
    }
  }

  if (nodeBoxes.length === 0) {
    return null;
  }

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, nodeBoxes.length]}
      onClick={handleClick}
      onPointerMove={handlePointerMove}
      onPointerOver={(e) => {
        if (locked) {
          return;
        }
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={handlePointerOut}
    >
      <boxGeometry args={[1, 1, 1]} />
      {/* Brushed-metal-ish chassis rather than a flat, matte block — part
          of the "looks like hardware" pass alongside NodeAccents below. */}
      <meshStandardMaterial roughness={0.35} metalness={0.5} />
    </instancedMesh>
  );
}

// A second, non-interactive InstancedMesh of thin "LED strip" boxes
// (layout-3d.ts's nodeAccentBox3D), one per node box, sharing index order
// with NodeInstances' mesh so the same color/dimmed state applies without a
// second lookup. `raycast={() => null}` keeps it out of pointer events
// entirely — clicking/hovering a node still resolves against the body mesh
// only, so the accent can't shadow the node's actual hit target.
function NodeAccents({ nodeBoxes }: { nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'] }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempScale = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    nodeBoxes.forEach((entry, i) => {
      const [sx, sy, sz] = entry.accentBox.size;
      tempScale.set(sx, sy, sz);
      tempMatrix.compose(new THREE.Vector3(...entry.accentBox.position), new THREE.Quaternion(), tempScale);
      mesh.setMatrixAt(i, tempMatrix);
      const color = entry.dimmed ? dimColor(entry.color) : new THREE.Color(entry.color);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    invalidate();
  }, [nodeBoxes, tempMatrix, tempScale, invalidate]);

  if (nodeBoxes.length === 0) {
    return null;
  }

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, nodeBoxes.length]} raycast={() => null}>
      <boxGeometry args={[1, 1, 1]} />
      {/* Unlit: an LED strip should read as a light source, not something
          the scene's lamps shade, so it stays legible (and bright) from
          any camera angle. */}
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

// A third, non-interactive InstancedMesh of dark vent-slit boxes
// (layout-3d.ts's nodeVentBoxes3D, flattened — a node can have several).
// Fixed dark color for every instance, so unlike NodeInstances/NodeAccents
// there's no per-instance color buffer to maintain, just position/scale.
function collectVentBoxes(nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes']): Box3D[] {
  const vents: Box3D[] = [];
  for (const entry of nodeBoxes) {
    vents.push(...entry.ventBoxes);
  }
  return vents;
}

function NodeVents({ nodeBoxes }: { nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'] }) {
  const vents = useMemo(() => collectVentBoxes(nodeBoxes), [nodeBoxes]);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempScale = useMemo(() => new THREE.Vector3(), []);
  const identity = useMemo(() => new THREE.Quaternion(), []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    vents.forEach((box, i) => {
      const [sx, sy, sz] = box.size;
      tempScale.set(sx, sy, sz);
      tempMatrix.compose(new THREE.Vector3(...box.position), identity, tempScale);
      mesh.setMatrixAt(i, tempMatrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [vents, tempMatrix, tempScale, identity, invalidate]);

  if (vents.length === 0) {
    return null;
  }

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, vents.length]} raycast={() => null}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#05070d" roughness={0.9} metalness={0.1} />
    </instancedMesh>
  );
}

// Fan hubs, drawn as two concentric instanced cylinders — a dark metal
// housing ring and a smaller inner hub tinted by the node's status/load
// color (the fan "glows" with the same signal the LED strip shows,
// GPU-tray style) — only for nodes with a fan (layout-3d.ts's
// nodeFanDisc3D already restricts this to GPU nodes with a tall-enough
// face). Cylinders are built along their local Y axis by default; each
// instance's quaternion turns that axis to the fan's `normal` (out of the
// node's front, which depends on the rack's facing).
const CYLINDER_AXIS = new THREE.Vector3(0, 1, 0);

interface FanEntry {
  fan: FanDisc3D;
  color: string;
  dimmed: boolean;
}

function collectFans(nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes']): FanEntry[] {
  const fans: FanEntry[] = [];
  for (const entry of nodeBoxes) {
    if (entry.fan !== null) {
      fans.push({ fan: entry.fan, color: entry.color, dimmed: entry.dimmed });
    }
  }
  return fans;
}

function NodeFans({ nodeBoxes }: { nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'] }) {
  const fans = useMemo(() => collectFans(nodeBoxes), [nodeBoxes]);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const hubRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempScale = useMemo(() => new THREE.Vector3(), []);
  const tempPos = useMemo(() => new THREE.Vector3(), []);
  const tempNormal = useMemo(() => new THREE.Vector3(), []);
  const tempQuaternion = useMemo(() => new THREE.Quaternion(), []);

  useEffect(() => {
    const ring = ringRef.current;
    const hub = hubRef.current;
    if (ring === null || hub === null) {
      return;
    }
    fans.forEach((entry, i) => {
      const { center, normal, outerRadius, innerRadius, depth } = entry.fan;
      tempNormal.set(normal[0], normal[1], normal[2]);
      tempQuaternion.setFromUnitVectors(CYLINDER_AXIS, tempNormal);

      tempPos.set(center[0], center[1], center[2]);
      tempScale.set(outerRadius, depth, outerRadius);
      tempMatrix.compose(tempPos, tempQuaternion, tempScale);
      ring.setMatrixAt(i, tempMatrix);

      // Nudged slightly forward of the ring so the two discs don't sit
      // exactly coplanar (which z-fights/flickers).
      tempPos.addScaledVector(tempNormal, 0.002);
      tempScale.set(innerRadius, depth, innerRadius);
      tempMatrix.compose(tempPos, tempQuaternion, tempScale);
      hub.setMatrixAt(i, tempMatrix);
      const color = entry.dimmed ? dimColor(entry.color) : new THREE.Color(entry.color);
      hub.setColorAt(i, color);
    });
    ring.instanceMatrix.needsUpdate = true;
    hub.instanceMatrix.needsUpdate = true;
    if (hub.instanceColor !== null) {
      hub.instanceColor.needsUpdate = true;
    }
    ring.computeBoundingSphere();
    hub.computeBoundingSphere();
    invalidate();
  }, [fans, tempMatrix, tempScale, tempPos, tempNormal, tempQuaternion, invalidate]);

  if (fans.length === 0) {
    return null;
  }

  return (
    <>
      <instancedMesh ref={ringRef} args={[undefined, undefined, fans.length]} raycast={() => null}>
        <cylinderGeometry args={[1, 1, 1, 24]} />
        <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.6} />
      </instancedMesh>
      <instancedMesh ref={hubRef} args={[undefined, undefined, fans.length]} raycast={() => null}>
        <cylinderGeometry args={[1, 1, 1, 16]} />
        {/* Unlit, like NodeAccents' LED strip — the hub reads as glowing,
            not shaded. */}
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

// Rack-kind tint (rack-scene-model.ts's `kind`, same classification as the
// 2-D view's rack-enclosure border/fill) — enough that a GPU row and a
// compute row read as different zones on the floor, matching the color-
// coded pod boxes on the real floor plan (docs/Durham DC - HPC (1).png),
// instead of every rack sharing one neutral frame color.
const RACK_FRAME_TINT: Record<ReturnType<typeof buildScene3D>['frames'][number]['kind'], string> = {
  gpu: '#10b981', // emerald-500, matching rack-color.ts's 2-D GPU tint
  cpu: '#38bdf8', // sky-400, matching rack-color.ts's 2-D CPU tint
};

// A unit cube's true 12 edges — shared by every box-outline in this file
// (rack frames, the active/hover highlights) via `<lineSegments>`'s
// `scale` prop, rather than each computing its own. Built once: `material
// wireframe` on a plain `boxGeometry` (the original approach here) draws
// every *triangle* edge, including the diagonal that splits each square
// face into two triangles — the "diagonal lines" a box wireframe
// shouldn't have. `EdgesGeometry` keeps only edges between faces at an
// angle to each other, i.e. just the cube's 12 real edges.
const UNIT_BOX_EDGES = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));

// Floating text labels (rack labels, fixture names): a small canvas raster
// turned into a sprite, which three.js always billboards to face the
// camera automatically — cheaper and simpler than @react-three/drei's
// `<Html>` (still "start without it," per the file header) for plain
// floating text with no DOM interactivity. One canvas/texture per unique
// label, memoized by text+color so re-renders (filtering, color-mode
// toggles) don't re-rasterize labels that haven't changed.
const LABEL_FONT_PX = 56;
const LABEL_PADDING_X = 22;
const LABEL_PADDING_Y = 14;

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function createLabelTexture(text: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `600 ${LABEL_FONT_PX}px system-ui, sans-serif`;
  ctx.font = font;
  const textWidth = ctx.measureText(text).width;
  canvas.width = Math.ceil(textWidth) + LABEL_PADDING_X * 2;
  canvas.height = LABEL_FONT_PX + LABEL_PADDING_Y * 2;
  // Resizing the canvas resets its 2D context state, so the font has to be
  // set again before drawing.
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.8)'; // slate-900 backing plate
  roundedRectPath(ctx, 0, 0, canvas.width, canvas.height, 10);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

// World-space height of a label — independent of the canvas's pixel
// resolution (that's only for crispness) — tuned small relative to a rack
// (0.48 m wide) so labels read as signage, not dwarf the hardware.
const LABEL_WORLD_HEIGHT = 0.26;

function Label({
  text,
  position,
  color = '#e2e8f0',
  worldHeight = LABEL_WORLD_HEIGHT,
}: {
  text: string;
  position: [number, number, number];
  color?: string;
  worldHeight?: number;
}) {
  const texture = useMemo(() => createLabelTexture(text, color), [text, color]);
  useEffect(() => () => texture.dispose(), [texture]);
  const aspect = texture.image.width / texture.image.height;
  return (
    <sprite position={position} scale={[worldHeight * aspect, worldHeight, 1]} raycast={() => null}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

// Tinted outline enclosures, drawn separately from the node boxes (cheap:
// one rack per frame, never hundreds like the node count) so racks read as
// hardware the nodes sit inside rather than floating boxes.
//
// A translucent solid "panel" for the enclosure's bulk was tried here and
// reverted: a transparent box's back faces render through its own front
// faces (and don't reliably depth-sort against the opaque node
// `InstancedMesh`), which — especially at a grazing angle with several
// racks' depth (~1.07 m) overlapping in the view — produced
// a confusing "crossed lines" look and made nodes appear to poke through
// their rack's casing. An edges-only outline has no such sorting problem.
function RackFrames({ frames }: { frames: ReturnType<typeof buildScene3D>['frames'] }) {
  return (
    <>
      {frames.map((frame) => {
        const [fx, fy, fz] = frame.box.position;
        const topY = fy + frame.box.size[1] / 2;
        return (
          <group key={frame.key}>
            <lineSegments position={frame.box.position} scale={frame.box.size} geometry={UNIT_BOX_EDGES}>
              <lineBasicMaterial color={RACK_FRAME_TINT[frame.kind]} toneMapped={false} />
            </lineSegments>
            <Label text={frame.label} position={[fx, topY + 0.18, fz]} />
          </group>
        );
      })}
    </>
  );
}

// Decorative-only UPS/CRAC/PDU/pillar fixtures (topology.yaml's
// `fixtures`, via rack-scene-model.ts) — a small count (not hundreds like
// nodes), so plain `<mesh>`es per item rather than an InstancedMesh.
// Non-interactive and never status-colored: this is room context, not
// cluster data.
const FIXTURE_COLOR: Record<ReturnType<typeof buildScene3D>['fixtures'][number]['kind'], string> = {
  ups: '#4b5563', // gray-600
  crac: '#3f4a5a', // a shade darker, cooling-unit-ish
  pdu: '#57606f',
  pillar: '#1f2937', // near-black, like structural concrete
  other: '#4b5563',
};

function Fixtures({ fixtures }: { fixtures: ReturnType<typeof buildScene3D>['fixtures'] }) {
  return (
    <>
      {fixtures.map((item) => {
        const [ex, ey, ez] = item.box.position;
        const topY = ey + item.box.size[1] / 2;
        return (
          <group key={item.key}>
            <mesh position={item.box.position} raycast={() => null}>
              <boxGeometry args={item.box.size} />
              <meshStandardMaterial color={FIXTURE_COLOR[item.kind]} roughness={0.85} metalness={0.2} />
            </mesh>
            <Label text={item.label} position={[ex, topY + 0.18, ez]} color="#cbd5e1" />
          </group>
        );
      })}
    </>
  );
}

// A single oversized outline box around the currently-selected node,
// instead of fighting InstancedMesh for a per-instance outline.
function ActiveHighlight({ nodeBoxes }: { nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'] }) {
  const active = nodeBoxes.find((entry) => entry.active);
  if (active === undefined) {
    return null;
  }
  const pad = 1.15;
  const scale: [number, number, number] = [active.box.size[0] * pad, active.box.size[1] * pad, active.box.size[2] * pad];
  return (
    <lineSegments position={active.box.position} scale={scale} geometry={UNIT_BOX_EDGES}>
      <lineBasicMaterial color="#0ea5e9" toneMapped={false} />
    </lineSegments>
  );
}

// The hover counterpart to ActiveHighlight above: outlines whichever node
// `onHover` currently reports (DOM pointer hover when unlocked, the
// crosshair raycast when locked — see NodeInstances), in a different color
// so "what I'm looking at" and "what's selected" stay visually distinct
// even when they're the same node (the outlines nest, active's `pad` a
// little larger so hover's ring stays visible inside it).
function HoverHighlight({
  nodeBoxes,
  hoveredNode,
}: {
  nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'];
  hoveredNode: TopologyNodeDto | null;
}) {
  if (hoveredNode === null) {
    return null;
  }
  const hovered = nodeBoxes.find((entry) => entry.node.name === hoveredNode.name);
  if (hovered === undefined) {
    return null;
  }
  const pad = 1.08;
  const scale: [number, number, number] = [hovered.box.size[0] * pad, hovered.box.size[1] * pad, hovered.box.size[2] * pad];
  return (
    <lineSegments position={hovered.box.position} scale={scale} geometry={UNIT_BOX_EDGES}>
      <lineBasicMaterial color="#fbbf24" toneMapped={false} />
    </lineSegments>
  );
}

// A floor built from actual individual tiles, not a bare blueprint grid: a
// `gridHelper` alone is just lines over the clear-color void underneath,
// which reads as a sheet of graph paper hanging in space rather than a
// surface underfoot. The tile size is the topology's `floorTileMeters`
// (a real 2' raised-floor tile by default), so tiles line up with the
// floor-grid cells racks are placed on;
// `FloorTiles` below checkerboards two close greys across every tile in
// the scene's footprint, with a thin gap between them standing in for tile
// seams — the gaps show the canvas's own dark clear color, so no separate
// grid-line layer is needed.
const TILE_GAP_FRACTION = 0.04; // how much of each tile the seam eats, per side

interface TileCell {
  x: number;
  z: number;
  light: boolean;
}

// Every tile whose center falls within `margin` of the scene's bounding
// circle — generous rather than exact, since a small excess of tiles past
// the real footprint costs nothing visually and is cheaper than computing
// a precise walkable boundary.
function computeTileGrid(centerX: number, centerZ: number, radius: number, margin: number, tile: number): TileCell[] {
  const halfExtent = radius + margin;
  const startIx = Math.floor((centerX - halfExtent) / tile);
  const endIx = Math.ceil((centerX + halfExtent) / tile);
  const startIz = Math.floor((centerZ - halfExtent) / tile);
  const endIz = Math.ceil((centerZ + halfExtent) / tile);
  const cells: TileCell[] = [];
  for (let ix = startIx; ix < endIx; ix += 1) {
    for (let iz = startIz; iz < endIz; iz += 1) {
      cells.push({ x: (ix + 0.5) * tile, z: (iz + 0.5) * tile, light: (ix + iz) % 2 === 0 });
    }
  }
  return cells;
}

// A flat quad, rotated once so its face points +Y (up) instead of the
// default +Z — baked into the geometry itself (not a per-instance or
// per-mesh rotation prop) so every instance's matrix is a plain
// position+scale, the same pattern `UNIT_BOX_EDGES` above uses for a
// shared, pre-transformed base geometry.
const FLAT_TILE_GEOMETRY = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

const TILE_COLOR_LIGHT = new THREE.Color('#2d3645');
const TILE_COLOR_DARK = new THREE.Color('#242c38');

function FloorTiles({ centerX, centerZ, radius, tile }: { centerX: number; centerZ: number; radius: number; tile: number }) {
  const tiles = useMemo(() => computeTileGrid(centerX, centerZ, radius, 6, tile), [centerX, centerZ, radius, tile]);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  const tempMatrix = useMemo(() => new THREE.Matrix4(), []);
  const tempPos = useMemo(() => new THREE.Vector3(), []);
  const tempScale = useMemo(() => new THREE.Vector3(tile * (1 - TILE_GAP_FRACTION), 1, tile * (1 - TILE_GAP_FRACTION)), [tile]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    tiles.forEach((tile, i) => {
      tempPos.set(tile.x, 0, tile.z);
      tempMatrix.compose(tempPos, IDENTITY_QUATERNION, tempScale);
      mesh.setMatrixAt(i, tempMatrix);
      mesh.setColorAt(i, tile.light ? TILE_COLOR_LIGHT : TILE_COLOR_DARK);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    invalidate();
  }, [tiles, tempMatrix, tempPos, tempScale, invalidate]);

  if (tiles.length === 0) {
    return null;
  }

  return (
    <instancedMesh ref={meshRef} args={[FLAT_TILE_GEOMETRY, undefined, tiles.length]} raycast={() => null}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

const CURRENT_TILE_COLOR = '#38bdf8'; // sky-400

// The "you are here" tile: a bright quad that follows whichever tile the
// camera is currently standing over, read straight off `camera.position`
// each rendered frame (not React state — this only needs to be visually
// current, and `frameloop="demand"` already re-renders on every camera
// move via Controls' `invalidate()` calls, so there's nothing to drive
// here beyond reading the camera each time one of those frames happens).
function CurrentTileHighlight({ tile }: { tile: number }) {
  const meshRef = useRef<THREE.Mesh>(null);

  useFrame(({ camera }) => {
    const mesh = meshRef.current;
    if (mesh === null) {
      return;
    }
    const tileX = (Math.floor(camera.position.x / tile) + 0.5) * tile;
    const tileZ = (Math.floor(camera.position.z / tile) + 0.5) * tile;
    mesh.position.set(tileX, 0.004, tileZ);
  });

  return (
    <mesh ref={meshRef} geometry={FLAT_TILE_GEOMETRY} scale={[tile * 0.96, 1, tile * 0.96]} raycast={() => null}>
      <meshBasicMaterial color={CURRENT_TILE_COLOR} transparent opacity={0.4} toneMapped={false} />
    </mesh>
  );
}

// A ceiling, so the room reads as an actual enclosed data center rather
// than open sky above the racks — before this, `SceneLights`' directional
// light and the dark clear color were the only things above the racks,
// which looked like racks sitting outdoors at night. Flat and featureless
// (no cable trays, lighting fixtures, etc. — a stretch goal, not this
// pass), sized and centered from the same bounds as the floor, and set a
// fixed clearance above the tallest rack (`maxRackHeight`) rather than a
// fixed world height, so it still clears every rack regardless of the
// site's configured `rackHeight`.
const CEILING_CLEARANCE_M = 1.5;

function Ceiling({
  centerX,
  centerZ,
  radius,
  maxRackHeight,
}: {
  centerX: number;
  centerZ: number;
  radius: number;
  maxRackHeight: number;
}) {
  const size = Math.ceil((radius * 2 + 10) / 2) * 2;
  return (
    <mesh position={[centerX, maxRackHeight + CEILING_CLEARANCE_M, centerZ]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[size, size]} />
      {/* DoubleSide: the camera only ever sees this from below (inside the
          room looking up), which is the plane's back face under the
          default +Z-normal/flat-rotation convention used elsewhere in this
          file — rather than work out the exact winding, just render both
          faces. */}
      <meshStandardMaterial color="#1a212c" roughness={0.95} metalness={0} side={THREE.DoubleSide} />
    </mesh>
  );
}

function SceneLights() {
  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[5, 8, 5]} intensity={0.8} />
    </>
  );
}

function RackScene3D({
  title,
  racks,
  rackHeight,
  fixtures,
  floorTileMeters,
  tabsSlot,
  density,
  onDensityChange,
  colorMode,
  onColorModeChange,
  loadScale,
  search,
  onSearchChange,
  filters,
  onFiltersChange,
  partitions,
  legendNodes,
  activeNode,
  onSelect,
  onCloseDetail,
}: RackScene3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  // WASD state lives here, outside the Canvas: the container div owns
  // focus/keydown, the ref is read inside the Canvas tree by Controls.
  // `pressedKeysRef` is the fast path (read every animation frame without
  // triggering React renders); `hasPressedKeys` only flips on an empty <->
  // non-empty transition, to start/stop Controls' rAF loop.
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const [hasPressedKeys, setHasPressedKeys] = useState(false);
  // Shift-to-run: tracked separately from `pressedKeysRef` since Shift
  // isn't itself a movement key (it doesn't start/stop the rAF loop below,
  // only scales its speed) — read directly by Controls' movement step.
  const runRef = useRef(false);
  // Hover preview: whichever node the pointer is currently over, shown in
  // the sidebar immediately, falling back to the last clicked node (see
  // the sidebar's NodeDetailPanel below) once the pointer leaves.
  const [hoveredNode, setHoveredNode] = useState<TopologyNodeDto | null>(null);

  // Pointer Lock engages mouse-look: `requestLockRef` lets this click
  // handler (outside the Canvas) reach the `PointerLockControls` instance
  // Controls creates inside it (see that component's comment). `isLocked`
  // only drives the on-screen hint text — Controls tracks the real
  // lock state itself for movement gating.
  const requestLockRef = useRef<(() => void) | null>(null);
  const requestUnlockRef = useRef<(() => void) | null>(null);
  const [isLocked, setIsLocked] = useState(false);

  // Unlocked: a click engages mouse-look (the usual pointer-lock pattern).
  // Locked: the OS cursor is hidden and frozen, so there's no mouse
  // position to click "on" — a click instead selects whatever the
  // crosshair (the look-direction raycast in NodeInstances) is currently
  // hovering, mirroring how the unlocked DOM-hover + click path works.
  const handleCanvasClick = useCallback(() => {
    if (isLocked) {
      if (hoveredNode !== null) {
        onSelect(hoveredNode);
      }
      return;
    }
    requestLockRef.current?.();
  }, [isLocked, hoveredNode, onSelect]);

  // Right-click also releases the mouse, alongside Esc (the browser's own
  // pointer-lock exit) — a second, more discoverable way out for anyone
  // who doesn't know the Esc convention. `preventDefault` so the browser's
  // own context menu doesn't pop up over the canvas on the same click.
  function handleCanvasContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    if (isLocked) {
      requestUnlockRef.current?.();
    }
  }

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!isFullscreen || document.fullscreenElement) {
      return undefined;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsFullscreen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen]);

  function toggleFullscreen() {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    if (document.fullscreenElement === container) {
      void document.exitFullscreen();
      return;
    }
    if (container.requestFullscreen) {
      container.requestFullscreen().catch(() => {
        setIsFullscreen(true);
      });
      return;
    }
    setIsFullscreen((prev) => !prev);
  }

  function handleCanvasKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Shift') {
      runRef.current = true;
    }
    const key = event.key.toLowerCase();
    if (!MOVE_KEYS.has(key)) {
      return;
    }
    event.preventDefault();
    pressedKeysRef.current.add(key);
    if (!hasPressedKeys) {
      setHasPressedKeys(true);
    }
  }

  function handleCanvasKeyUp(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Shift') {
      runRef.current = false;
    }
    const key = event.key.toLowerCase();
    if (!MOVE_KEYS.has(key)) {
      return;
    }
    pressedKeysRef.current.delete(key);
    if (pressedKeysRef.current.size === 0) {
      setHasPressedKeys(false);
    }
  }

  // Dropping focus (e.g. tabbing away, clicking outside) stops movement —
  // otherwise a key released after focus is lost would stay "held" forever.
  function handleCanvasBlur() {
    pressedKeysRef.current.clear();
    setHasPressedKeys(false);
    runRef.current = false;
  }

  const scene = useMemo(
    () => buildScene3D(racks, rackHeight, colorMode, loadScale, search, filters, activeNode, fixtures),
    [racks, rackHeight, colorMode, loadScale, search, filters, activeNode, fixtures],
  );
  const { bounds } = scene;

  // Framed from the scene's own footprint rather than a fixed spot: a real
  // floor-grid layout (rack-scene-model.ts's hasFloorLayout) can be tens
  // of meters across, not the few meters the old placeholder "racks in a
  // row" layout spanned. `cameraStart`/`farPlane` only need to be right on
  // the *first* render — like the `camera` prop they feed, Canvas only
  // reads them at mount — so they're memoized with no dependencies rather
  // than tracking a scene that can keep changing after that (a refetch, a
  // filter) and would otherwise yank the camera back to an overview.
  //
  // A human eye height (not a bird's-eye height scaled by `radius`, like
  // before `Ceiling` existed) pulled back along z — an aerial start would
  // now spawn the camera above the ceiling, looking in from outside the
  // room instead of standing inside it.
  const cameraStart = useMemo<[number, number, number]>(
    () => [bounds.centerX, 1.7, bounds.centerZ + bounds.radius * 1.2 + 4],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const farPlane = Math.max(100, bounds.radius * 6);
  const lookAtPoint: [number, number, number] = [bounds.centerX, Math.min(bounds.maxRackHeight / 2, 1.5), bounds.centerZ];

  const filtering = search.trim() !== '' || filters.status !== 'all' || filters.partition !== 'all';
  const matchCount = legendNodes.filter((node) => nodeMatches(node, search, filters)).length;

  // The canvas itself is the thing that goes fullscreen, and it fills this
  // entire container — no sibling header/sidebar sharing the box, so
  // fullscreen is a true full-bleed 3-D view. Everything else (title,
  // tabs, reset/fullscreen buttons, the filters/legend/detail sidebar)
  // floats on top of it as absolutely-positioned overlays instead of
  // taking up layout space beside or above it.
  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-lg bg-slate-900 ${isFullscreen ? 'fixed inset-0 z-50' : 'h-[560px]'}`}
    >
      <div
        role="application"
        aria-label={`${title}, 3-D view. Click to look around with the mouse, W A S D to move, Q and E to fly down and up, right-click or Escape to release the mouse.`}
        tabIndex={0}
        onClick={handleCanvasClick}
        onContextMenu={handleCanvasContextMenu}
        onKeyDown={handleCanvasKeyDown}
        onKeyUp={handleCanvasKeyUp}
        onBlur={handleCanvasBlur}
        // Safety net alongside NodeInstances' own onPointerOut: a fast
        // pointer leaving the canvas entirely (not just one instance's
        // bounds) should always clear the hover preview and the pointer
        // cursor, even if r3f's per-instance pointerout didn't fire first.
        onPointerLeave={() => {
          document.body.style.cursor = 'auto';
          setHoveredNode(null);
        }}
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <Canvas
          frameloop="demand"
          camera={{ position: cameraStart, fov: 50, near: 0.05, far: farPlane }}
          onCreated={({ gl }) => {
            gl.setClearColor('#0f172a');
          }}
        >
          <SceneLights />
          <FloorTiles centerX={bounds.centerX} centerZ={bounds.centerZ} radius={bounds.radius} tile={floorTileMeters} />
          <CurrentTileHighlight tile={floorTileMeters} />
          <Ceiling
            centerX={bounds.centerX}
            centerZ={bounds.centerZ}
            radius={bounds.radius}
            maxRackHeight={bounds.maxRackHeight}
          />
          <Fixtures fixtures={scene.fixtures} />
          <RackFrames frames={scene.frames} />
          <NodeInstances nodeBoxes={scene.nodeBoxes} onSelect={onSelect} onHover={setHoveredNode} locked={isLocked} />
          <NodeAccents nodeBoxes={scene.nodeBoxes} />
          <NodeVents nodeBoxes={scene.nodeBoxes} />
          <NodeFans nodeBoxes={scene.nodeBoxes} />
          <ActiveHighlight nodeBoxes={scene.nodeBoxes} />
          <HoverHighlight nodeBoxes={scene.nodeBoxes} hoveredNode={hoveredNode} />
          <Controls
            resetSignal={resetSignal}
            pressedKeys={pressedKeysRef.current}
            active={hasPressedKeys}
            runRef={runRef}
            requestLockRef={requestLockRef}
            requestUnlockRef={requestUnlockRef}
            onLockChange={setIsLocked}
            lookAt={lookAtPoint}
          />
        </Canvas>
      </div>

      {/* Crosshair: while mouse-look is engaged, the OS cursor is hidden
          and frozen in place (Pointer Lock), so there's nothing on screen
          marking what the camera is actually pointed at — this is that
          marker, always dead center since it represents the look
          direction, not a movable cursor. `mix-blend-difference` inverts
          against whatever's directly behind it, so it stays visible over
          both the dark scene background and bright node colors without
          needing its own color per case. */}
      {isLocked ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-4 w-4 -translate-x-1/2 -translate-y-1/2 mix-blend-difference"
        >
          <div className="absolute left-1/2 top-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 bg-white" />
          <div className="absolute left-1/2 top-1/2 h-4 w-px -translate-x-1/2 -translate-y-1/2 bg-white" />
        </div>
      ) : null}

      <p className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
        {isLocked
          ? 'Mouse look · W A S D to move · Q / E to fly down / up · hold Shift to run · click a node to select · right-click or Esc to release the mouse'
          : 'Click to enable mouse look and flight controls (W A S D, Q / E up/down, hold Shift to run)'}
      </p>

      {/* Header overlay: tabs/title on the left, reset + fullscreen on the right. */}
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 bg-gradient-to-b from-slate-900/80 to-transparent p-3">
        <div className="flex min-w-0 items-center gap-3">
          {tabsSlot}
          <h3 className="truncate text-sm font-semibold text-slate-100">{title}</h3>
          {filtering ? (
            <p className="shrink-0 rounded-full bg-sky-500/20 px-3 py-1 text-xs font-medium text-sky-200" role="status">
              {matchCount} of {legendNodes.length} nodes match
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setResetSignal((prev) => prev + 1)}
            className="rounded border border-slate-600 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-100 hover:bg-slate-700"
          >
            Reset view
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="shrink-0 rounded border border-slate-600 bg-slate-800/80 p-1.5 text-slate-100 hover:bg-slate-700"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Filters/legend/detail sidebar: a floating panel over the scene's
          right edge, not a layout sibling — this is what lets the canvas
          underneath fill the whole container (and, in fullscreen, the
          whole screen). A light, mostly-opaque panel (not dark, like the
          rest of this view) because RacksFilters/Legend/NodeDetailPanel
          are styled for a light background (gray text, white controls) —
          the same panel RacksGrid.tsx uses, just floating instead of
          laid out beside the content. */}
      <div className="absolute right-3 top-16 z-10 flex max-h-[calc(100%-5rem)] w-[260px] flex-col gap-3 overflow-y-auto rounded-lg border border-gray-200 bg-white/95 p-4 shadow-lg">
        <RacksFilters
          search={search}
          onSearchChange={onSearchChange}
          filters={filters}
          onFiltersChange={onFiltersChange}
          partitions={partitions}
          colorMode={colorMode}
          onColorModeChange={onColorModeChange}
          density={density}
          onDensityChange={onDensityChange}
        />
        <Legend nodes={legendNodes} colorMode={colorMode} loadScale={loadScale} />
        <NodeDetailPanel node={hoveredNode ?? activeNode} onClose={onCloseDetail} />
      </div>
    </div>
  );
}

export { RackScene3D };
export default RackScene3D;
