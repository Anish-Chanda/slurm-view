// Pure data model for the 3-D rack scene: flattens the same
// `RacksGridRack[]` the 2-D `RackColumn`/`RackBox` components walk into a
// flat list of positioned, colored boxes `RackScene3D.tsx` can hand
// straight to an `InstancedMesh`. Kept free of `three`/`@react-three/fiber`
// imports so it's unit-testable under jsdom (see milestone-3d-view.md's
// "Testing" section).
import { nodeColor3D } from './rack-color.ts';
import type { ColorMode, LoadScale } from './rack-color.ts';
import { nodeMatches } from './rack-filters.ts';
import type { RackFilters } from './rack-filters.ts';
import { nodeBox3D, rackFrameBox3D, rackOrigin } from './layout-3d.ts';
import type { Box3D } from './layout-3d.ts';
import type { RacksGridRack } from './RacksGrid.tsx';
import type { TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

interface SceneNodeBox {
  key: string;
  node: TopologyNodeDto;
  box: Box3D;
  color: string;
  // Non-matching nodes under an active search/filter fade out, mirroring
  // the 2-D view's `opacity-20 saturate-50` treatment, rather than
  // disappearing — rack positions (here, world positions) stay put.
  dimmed: boolean;
  active: boolean;
}

interface SceneRackFrame {
  key: string;
  box: Box3D;
}

interface Scene3D {
  nodeBoxes: SceneNodeBox[];
  frames: SceneRackFrame[];
}

// Grouping key for pod rows: pods lay out as separate rows along z
// (layout-3d.ts's podIndex), so racks sharing a `podName` (or all racks,
// when there's no combined view / podName is absent) get the same z.
function buildScene3D(
  racks: RacksGridRack[],
  rackHeightUnits: number,
  colorMode: ColorMode,
  loadScale: LoadScale,
  search: string,
  filters: RackFilters,
  activeNode: TopologyNodeDto | null,
): Scene3D {
  const podNames = Array.from(new Set(racks.map((r) => r.podName ?? '')));
  const podIndexByName = new Map(podNames.map((name, i) => [name, i]));

  // Racks within a pod keep the order they were given in (already sorted
  // by the caller, e.g. PodView.tsx's grid-column/rackOrder sort).
  const rackIndexByKey = new Map<string, number>();
  const nextIndexByPod = new Map<string, number>();
  for (const { rack, podName } of racks) {
    const pod = podName ?? '';
    const index = nextIndexByPod.get(pod) ?? 0;
    rackIndexByKey.set(`${pod}\u0000${rack.id}`, index);
    nextIndexByPod.set(pod, index + 1);
  }

  const nodeBoxes: SceneNodeBox[] = [];
  const frames: SceneRackFrame[] = [];

  for (const { rack, podName } of racks) {
    const pod = podName ?? '';
    const podIndex = podIndexByName.get(pod) ?? 0;
    const rackIndex = rackIndexByKey.get(`${pod}\u0000${rack.id}`) ?? 0;
    const origin = rackOrigin(rackIndex, podIndex);

    frames.push({
      key: `${pod}/${rack.id}`,
      box: rackFrameBox3D(origin, rackHeightUnits),
    });

    for (const box of rack.boxes) {
      box.nodes.forEach((node, nodeIndex) => {
        const matches = nodeMatches(node, search, filters);
        nodeBoxes.push({
          key: `${pod}/${rack.id}/${node.name}`,
          node,
          box: nodeBox3D(origin, box.u, box.height, nodeIndex, box.nodes.length),
          color: nodeColor3D(node, colorMode, loadScale),
          dimmed: !matches,
          active: node.name === activeNode?.name,
        });
      });
    }
  }

  return { nodeBoxes, frames };
}

export { buildScene3D };
export type { Scene3D, SceneNodeBox, SceneRackFrame };
