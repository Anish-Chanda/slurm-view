// Standalone 3-D rack scene (milestone-3d-view.md's Phase 2 spike): a full
// peer of `RacksGrid`, not nested inside it — `PodView.tsx`'s
// `RackViewToggle` picks one or the other. Owns its own fullscreen toggle
// and filters/legend/detail sidebar, mirroring `RacksGrid`'s shell, with
// `Canvas` standing in for the DOM rack elevation.
//
// Procedural boxes, one draw call for every node via `InstancedMesh`,
// hand-rolled `OrbitControls` + WASD panning (no `@react-three/drei` —
// "start without it," per the plan), `frameloop="demand"` so an idle tab
// doesn't keep rendering, and click-to-select reusing the same
// `onSelect`/`activeNode` the 2-D view wires to `NodeDetailPanel`.
// Deliberately no hover tooltip: Meeting 4 replaced the 2-D hover tooltip
// with a fixed detail panel specifically for touch/keyboard accessibility,
// and that reasoning applies here too.
//
// This file is the one part of the 3-D feature NOT unit-tested directly
// (jsdom has no WebGL) — the geometry/model it renders (layout-3d.ts,
// rack-scene-model.ts, rack-color.ts's nodeColor3D) is pure and tested
// instead. Verify this component by hand in a real browser.
import { Canvas, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Legend } from './Legend.tsx';
import { NodeDetailPanel } from './NodeDetailPanel.tsx';
import { nodeMatches } from './rack-filters.ts';
import { RacksFilters } from './RacksFilters.tsx';
import { buildScene3D } from './rack-scene-model.ts';
import type { RacksGridControlsProps, RacksGridRack } from './RacksGrid.tsx';
import type { TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

interface RackScene3DProps extends RacksGridControlsProps {
  title: string;
  racks: RacksGridRack[];
  rackHeight: number;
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

const WASD_KEYS = new Set(['w', 'a', 's', 'd']);
const WASD_SPEED_M_PER_S = 2.5;

// Manual OrbitControls (three/examples/jsm, not @react-three/drei — see
// file header) plus WASD panning, merged into one component since both
// need to move the same `camera`/`controls.target` pair in lockstep: WASD
// shifts both by the same delta so orbiting afterward still pivots around
// where the user panned to, not the original spawn point.
//
// `pressedKeys`/`active` come from the shell (outside the Canvas, where
// DOM keydown/keyup are easy to scope to this view's container) rather
// than listening on `window` from inside here — scoping to the container
// means typing "s" in the sidebar's search box doesn't move the camera.
function Controls({ resetSignal, pressedKeys, active }: { resetSignal: number; pressedKeys: Set<string>; active: boolean }) {
  const { camera, gl, invalidate } = useThree();
  const controlsRef = useRef<OrbitControls | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enableDamping = false;
    controls.minDistance = 0.5;
    controls.maxDistance = 30;
    controls.target.set(0, 0.5, 0);
    const handleChange = () => invalidate();
    controls.addEventListener('change', handleChange);
    controlsRef.current = controls;
    invalidate();
    return () => {
      controls.removeEventListener('change', handleChange);
      controls.dispose();
      controlsRef.current = null;
    };
  }, [camera, gl, invalidate]);

  useEffect(() => {
    if (resetSignal === 0) {
      return;
    }
    const controls = controlsRef.current;
    if (controls === null) {
      return;
    }
    controls.reset();
    invalidate();
  }, [resetSignal, invalidate]);

  // Starts a self-stopping rAF loop while any WASD key is held, so the
  // demand renderer still only repaints while something is actually
  // moving — no background polling once every key is released.
  useEffect(() => {
    if (!active || rafRef.current !== null) {
      return;
    }
    const forward = new THREE.Vector3();
    const right = new THREE.Vector3();
    const delta = new THREE.Vector3();

    function step(time: number) {
      if (pressedKeys.size === 0) {
        rafRef.current = null;
        lastFrameTimeRef.current = null;
        return;
      }
      const last = lastFrameTimeRef.current ?? time;
      const dt = Math.min((time - last) / 1000, 0.1);
      lastFrameTimeRef.current = time;

      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() > 0) {
        forward.normalize();
      }
      right.crossVectors(forward, camera.up).normalize();

      delta.set(0, 0, 0);
      if (pressedKeys.has('w')) delta.add(forward);
      if (pressedKeys.has('s')) delta.addScaledVector(forward, -1);
      if (pressedKeys.has('d')) delta.add(right);
      if (pressedKeys.has('a')) delta.addScaledVector(right, -1);

      if (delta.lengthSq() > 0) {
        delta.normalize().multiplyScalar(WASD_SPEED_M_PER_S * dt);
        camera.position.add(delta);
        controlsRef.current?.target.add(delta);
        controlsRef.current?.update();
        invalidate();
      }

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
  }, [active, pressedKeys, camera, invalidate]);

  return null;
}

interface NodeInstancesProps {
  nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'];
  onSelect: (node: TopologyNodeDto) => void;
}

// One InstancedMesh for every node box in the scene (milestone-3d-view.md:
// "one draw call for all node boxes, with a per-instance color
// attribute"). Geometry/instance count only changes when the node list
// changes (a different topology snapshot or layout), not on every
// recolor — color-only updates (e.g. toggling color mode) just rewrite the
// color buffer.
function NodeInstances({ nodeBoxes, onSelect }: NodeInstancesProps) {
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
      const [sx, sy, sz] = entry.box.size;
      tempScale.set(sx, sy, sz);
      tempMatrix.compose(new THREE.Vector3(...entry.box.position), new THREE.Quaternion(), tempScale);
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

  function handleClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    const id = event.instanceId;
    if (id === undefined) {
      return;
    }
    const entry = nodeBoxes[id];
    if (entry !== undefined) {
      onSelect(entry.node);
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
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'auto';
      }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.6} metalness={0.1} />
    </instancedMesh>
  );
}

// Wireframe enclosures, drawn separately from the node boxes (cheap: one
// rack per frame, never hundreds like the node count) so racks read as
// hardware the nodes sit inside rather than floating boxes.
function RackFrames({ frames }: { frames: ReturnType<typeof buildScene3D>['frames'] }) {
  return (
    <>
      {frames.map((frame) => (
        <mesh key={frame.key} position={frame.box.position}>
          <boxGeometry args={frame.box.size} />
          <meshBasicMaterial color="#1e293b" wireframe />
        </mesh>
      ))}
    </>
  );
}

// A single oversized wireframe box around the currently-selected node,
// instead of fighting InstancedMesh for a per-instance outline.
function ActiveHighlight({ nodeBoxes }: { nodeBoxes: ReturnType<typeof buildScene3D>['nodeBoxes'] }) {
  const active = nodeBoxes.find((entry) => entry.active);
  if (active === undefined) {
    return null;
  }
  const [sx, sy, sz] = active.box.size;
  const pad = 1.15;
  return (
    <mesh position={active.box.position}>
      <boxGeometry args={[sx * pad, sy * pad, sz * pad]} />
      <meshBasicMaterial color="#0ea5e9" wireframe />
    </mesh>
  );
}

function Floor() {
  return <gridHelper args={[40, 80, '#475569', '#cbd5e1']} position={[0, -0.01, 0]} />;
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
    const key = event.key.toLowerCase();
    if (!WASD_KEYS.has(key)) {
      return;
    }
    event.preventDefault();
    pressedKeysRef.current.add(key);
    if (!hasPressedKeys) {
      setHasPressedKeys(true);
    }
  }

  function handleCanvasKeyUp(event: ReactKeyboardEvent<HTMLDivElement>) {
    const key = event.key.toLowerCase();
    if (!WASD_KEYS.has(key)) {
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
  }

  const scene = useMemo(
    () => buildScene3D(racks, rackHeight, colorMode, loadScale, search, filters, activeNode),
    [racks, rackHeight, colorMode, loadScale, search, filters, activeNode],
  );

  const filtering = search.trim() !== '' || filters.status !== 'all' || filters.partition !== 'all';
  const matchCount = legendNodes.filter((node) => nodeMatches(node, search, filters)).length;

  return (
    <div
      ref={containerRef}
      className={`overflow-auto overscroll-contain rounded-lg bg-slate-50 ${
        isFullscreen ? 'fixed inset-0 z-50 p-5' : 'max-h-[560px] p-4'
      }`}
    >
      <div className={`mb-3 flex items-center justify-between gap-2 ${tabsSlot ? 'border-b border-gray-200' : ''}`}>
        {tabsSlot}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setResetSignal((prev) => prev + 1)}
            className="rounded border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Reset view
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="shrink-0 rounded border border-gray-300 bg-white p-1.5 text-gray-700 hover:bg-gray-50"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-700">{title}</h3>
      </div>

      {filtering ? (
        <p className="mb-3 inline-flex items-center rounded-full bg-sky-50 px-3 py-1 text-sm font-medium text-sky-700" role="status">
          {matchCount} of {legendNodes.length} nodes match
        </p>
      ) : null}

      <div className="flex items-start gap-4">
        <div
          role="application"
          aria-label={`${title}, 3-D view. Drag to orbit, scroll to zoom, W A S D to move.`}
          tabIndex={0}
          onKeyDown={handleCanvasKeyDown}
          onKeyUp={handleCanvasKeyUp}
          onBlur={handleCanvasBlur}
          className="relative h-[560px] min-w-0 flex-1 overflow-hidden rounded-md bg-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <Canvas
            frameloop="demand"
            camera={{ position: [3, 2.5, 4], fov: 50, near: 0.05, far: 100 }}
            onCreated={({ gl }) => {
              gl.setClearColor('#0f172a');
            }}
          >
            <SceneLights />
            <Floor />
            <RackFrames frames={scene.frames} />
            <NodeInstances nodeBoxes={scene.nodeBoxes} onSelect={onSelect} />
            <ActiveHighlight nodeBoxes={scene.nodeBoxes} />
            <Controls resetSignal={resetSignal} pressedKeys={pressedKeysRef.current} active={hasPressedKeys} />
          </Canvas>
          <p className="pointer-events-none absolute bottom-2 left-2 rounded bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
            Drag to orbit · scroll to zoom · click a node to select · click here, then WASD to move
          </p>
        </div>

        <div className="sticky right-2 top-0 ml-auto flex w-[260px] flex-shrink-0 flex-col gap-3 self-start rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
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
          <NodeDetailPanel node={activeNode} onClose={onCloseDetail} />
        </div>
      </div>
    </div>
  );
}

export { RackScene3D };
export default RackScene3D;
