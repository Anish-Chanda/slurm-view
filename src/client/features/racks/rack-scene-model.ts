// Pure data model for the 3-D rack scene: flattens the same
// `RacksGridRack[]` the 2-D `RackColumn`/`RackBox` components walk into a
// flat list of positioned, colored boxes `RackScene3D.tsx` can hand
// straight to an `InstancedMesh`. Kept free of `three`/`@react-three/fiber`
// imports so it's unit-testable under jsdom (see milestone-3d-view.md's
// "Testing" section).
import { nodeColor3D, rackHardwareKind } from './rack-color.ts';
import type { ColorMode, LoadScale, RackHardwareKind } from './rack-color.ts';
import { nodeMatches } from './rack-filters.ts';
import type { RackFilters } from './rack-filters.ts';
import {
  chassisSlot,
  fallbackPlacement,
  fixtureBox3D,
  nodeAccentBox3D,
  nodeFanDisc3D,
  nodeLocalBox,
  nodeVentBoxes3D,
  placeBox,
  placeFan,
  rackFrameBox3D,
} from './layout-3d.ts';
import type { Box3D, FanDisc3D, FloorPlacement } from './layout-3d.ts';
import type { RacksGridRack } from './RacksGrid.tsx';
import type { TopologyFixtureDto, TopologyFixtureKind, TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

function nodeHasGpu(node: TopologyNodeDto): boolean {
  return node.gpus !== null && node.gpus > 0;
}

interface SceneNodeBox {
  key: string;
  node: TopologyNodeDto;
  box: Box3D;
  // The node's outer casing color: the status/load color itself (same
  // value as `color`), so the casing carries the signal, not just the LED
  // strip. The metal material and vent/fan/LED detail keep it reading as
  // lit hardware rather than a flat-filled box.
  bodyColor: string;
  // Front-panel "LED strip" (layout-3d.ts's nodeAccentBox3D).
  accentBox: Box3D;
  // Dark bezel vent slits (layout-3d.ts's nodeVentBoxes3D).
  ventBoxes: Box3D[];
  // A fan hub, only for GPU nodes with a face tall enough to read as one.
  fan: FanDisc3D | null;
  color: string;
  // Non-matching nodes under an active search/filter fade out, mirroring
  // the 2-D view's `opacity-20 saturate-50` treatment, rather than
  // disappearing — world positions stay put.
  dimmed: boolean;
  active: boolean;
}

interface SceneRackFrame {
  key: string;
  box: Box3D;
  // Floated above the frame (the rack's configured label, else its id).
  label: string;
  // GPU vs. CPU tint, the same classification the 2-D rack enclosure uses.
  kind: RackHardwareKind;
}

// A configured floor fixture (UPS/CRAC/PDU/pillar), decorative only.
interface SceneFixture {
  key: string;
  kind: TopologyFixtureKind;
  label: string;
  box: Box3D;
}

// Horizontal extent of the whole scene, in world space, so RackScene3D.tsx
// can frame its camera, floor and ceiling on whatever the data spans.
interface SceneBounds {
  centerX: number;
  centerZ: number;
  // Half the longer side of the bounding footprint, floored at a sane
  // minimum so a one-rack scene still frames with some headroom.
  radius: number;
  // Tallest rack frame — the ceiling sits a fixed clearance above it.
  // Fixtures don't count (a floor-to-ceiling pillar would push the ceiling
  // up with it).
  maxRackHeight: number;
}

interface Scene3D {
  nodeBoxes: SceneNodeBox[];
  frames: SceneRackFrame[];
  fixtures: SceneFixture[];
  bounds: SceneBounds;
}

const EMPTY_BOUNDS: SceneBounds = { centerX: 0, centerZ: 0, radius: 4, maxRackHeight: 2 };

function computeBounds(boxes: Box3D[], frames: Box3D[]): SceneBounds {
  if (boxes.length === 0) {
    return EMPTY_BOUNDS;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const box of boxes) {
    const [x, , z] = box.position;
    const [sx, , sz] = box.size;
    minX = Math.min(minX, x - sx / 2);
    maxX = Math.max(maxX, x + sx / 2);
    minZ = Math.min(minZ, z - sz / 2);
    maxZ = Math.max(maxZ, z + sz / 2);
  }
  let maxRackHeight = 0;
  for (const frame of frames) {
    maxRackHeight = Math.max(maxRackHeight, frame.position[1] + frame.size[1] / 2);
  }
  return {
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    radius: Math.max((maxX - minX) / 2, (maxZ - minZ) / 2, 4),
    maxRackHeight: maxRackHeight > 0 ? maxRackHeight : EMPTY_BOUNDS.maxRackHeight,
  };
}

// The configured floor layout applies when every rack has a floor
// position (an explicit `position`, or one derived server-side from a
// floor-grid id like "BK31"). All-or-nothing: a rack with no position has
// nowhere defined to go relative to the placed ones, so the whole scene
// falls back to plain rows of racks, one row per pod. Fixtures only make
// sense alongside a real floor layout and are dropped in the fallback.
function hasFloorLayout(racks: RacksGridRack[]): boolean {
  return racks.length > 0 && racks.every(({ rack }) => rack.position !== null);
}

function fixturePlacement(fixture: TopologyFixtureDto): FloorPlacement {
  return { x: fixture.position.x, z: fixture.position.y, facing: fixture.facing, ...fixture.dimensions };
}

function buildScene3D(
  racks: RacksGridRack[],
  rackHeightUnits: number,
  colorMode: ColorMode,
  loadScale: LoadScale,
  search: string,
  filters: RackFilters,
  activeNode: TopologyNodeDto | null,
  fixtures: TopologyFixtureDto[] = [],
): Scene3D {
  const floorLayout = hasFloorLayout(racks);

  // Fallback grouping: racks sharing a `podName` (or all racks, outside
  // the combined view) share a row; racks keep the order they were given
  // in (already sorted by the caller, e.g. PodView.tsx's rackOrder sort).
  const podNames = Array.from(new Set(racks.map((r) => r.podName ?? '')));
  const podIndexByName = new Map(podNames.map((name, i) => [name, i]));
  const nextIndexByPod = new Map<string, number>();

  const nodeBoxes: SceneNodeBox[] = [];
  const frames: SceneRackFrame[] = [];

  for (const { rack, podName } of racks) {
    const pod = podName ?? '';
    let placement: FloorPlacement;
    if (floorLayout && rack.position !== null) {
      placement = { x: rack.position.x, z: rack.position.y, facing: rack.facing, ...rack.dimensions };
    } else {
      const rackIndex = nextIndexByPod.get(pod) ?? 0;
      nextIndexByPod.set(pod, rackIndex + 1);
      placement = fallbackPlacement(rackIndex, podIndexByName.get(pod) ?? 0, rack.dimensions);
    }

    frames.push({
      key: `${pod}/${rack.id}`,
      box: rackFrameBox3D(placement),
      label: rack.label,
      kind: rackHardwareKind(rack),
    });

    for (const box of rack.boxes) {
      box.nodes.forEach((node, nodeIndex) => {
        const slot = chassisSlot(nodeIndex, box.columns, box.rows);
        const local = nodeLocalBox(placement, rackHeightUnits, box.u, box.height, slot);
        const localFan = nodeHasGpu(node) ? nodeFanDisc3D(local) : null;
        const color = nodeColor3D(node, colorMode, loadScale);
        nodeBoxes.push({
          key: `${pod}/${rack.id}/${node.name}`,
          node,
          box: placeBox(local, placement),
          bodyColor: color,
          accentBox: placeBox(nodeAccentBox3D(local), placement),
          ventBoxes: nodeVentBoxes3D(local).map((vent) => placeBox(vent, placement)),
          fan: localFan !== null ? placeFan(localFan, placement) : null,
          color,
          dimmed: !nodeMatches(node, search, filters),
          active: node.name === activeNode?.name,
        });
      });
    }
  }

  const sceneFixtures: SceneFixture[] = floorLayout
    ? fixtures.map((fixture) => ({
        key: `fixture/${fixture.id}`,
        kind: fixture.kind,
        label: fixture.label,
        box: fixtureBox3D(fixturePlacement(fixture)),
      }))
    : [];

  const frameBoxes = frames.map((f) => f.box);
  return {
    nodeBoxes,
    frames,
    fixtures: sceneFixtures,
    bounds: computeBounds([...frameBoxes, ...sceneFixtures.map((f) => f.box)], frameBoxes),
  };
}

export { buildScene3D };
export type { Scene3D, SceneBounds, SceneFixture, SceneNodeBox, SceneRackFrame };
