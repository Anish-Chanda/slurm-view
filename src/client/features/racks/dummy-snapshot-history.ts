import type {
  TopologyBoxDto,
  TopologyNodeDto,
  TopologyPodDto,
  TopologyRackDto,
  TopologyResponse,
} from '../../../shared/api/v1/topology.ts';
import { diurnalLoadFactor, hashSeed, mulberry32 } from '../snapshot/snapshot-time.ts';

// Per-node topology half of the client-side snapshot-history demo; see
// ../snapshot/snapshot-time.ts for the shared window/PRNG/diurnal-curve
// primitives and docs/meeting5.md for the backend item this stands in for.
// The server has no history store at all — this demo doesn't call it for a
// past time; it synthesizes a plausible past snapshot entirely in the
// browser from the live `/api/v1/topology` response already on hand.
// Swapping this for a real backend-backed history later means calling the
// server with `at` instead of `synthesizeSnapshotTopology`; the rest of
// RacksSection.tsx's wiring (the picker, the "which topology am I showing"
// state) should not need to change.

function isDownOrDraining(node: TopologyNodeDto): boolean {
  if (node.availability === 'down') {
    return true;
  }
  return node.stateFlags.some((flag) => flag === 'DRAIN' || flag === 'DRAINED' || flag === 'DRAINING');
}

// Identity, layout, and down/draining state pass through unchanged — there's
// no historical record for those either, and overwriting "down" with a fake
// load number would be actively misleading. Allocation/load figures are
// replaced with synthesized values.
function synthesizeNode(node: TopologyNodeDto, at: Date, dayFactor: number): TopologyNodeDto {
  if (!node.inSlurm || node.cpus === null || isDownOrDraining(node)) {
    return node;
  }

  const random = mulberry32(hashSeed(`${node.name}:${at.getTime()}`));
  const jitter = (random() - 0.5) * 0.3;
  const utilization = Math.min(1, Math.max(0, dayFactor + jitter));

  const cpus = node.cpus;
  const allocCpus = Math.min(cpus, Math.round(cpus * utilization));
  const cpuLoadRatio = utilization > 0 ? utilization * (0.85 + random() * 0.3) : 0;
  const totalMemoryMiB = node.totalMemoryMiB ?? 0;
  const allocMemoryMiB = Math.min(
    totalMemoryMiB,
    Math.round(totalMemoryMiB * Math.min(1, utilization * (0.9 + random() * 0.2)))
  );
  const gpuTotal = node.gpus ?? 0;
  const allocGpus = gpuTotal > 0 ? Math.min(gpuTotal, Math.round(gpuTotal * utilization)) : node.allocGpus;

  return {
    ...node,
    state: allocCpus === 0 ? 'IDLE' : allocCpus >= cpus ? 'ALLOCATED' : 'MIXED',
    availability: 'available',
    allocCpus,
    cpuLoadRatio,
    allocMemoryMiB,
    allocGpus,
  };
}

function synthesizeBox(box: TopologyBoxDto, at: Date, dayFactor: number): TopologyBoxDto {
  return { ...box, nodes: box.nodes.map((node) => synthesizeNode(node, at, dayFactor)) };
}

function synthesizeRack(rack: TopologyRackDto, at: Date, dayFactor: number): TopologyRackDto {
  return { ...rack, boxes: rack.boxes.map((box) => synthesizeBox(box, at, dayFactor)) };
}

function synthesizePod(pod: TopologyPodDto, at: Date, dayFactor: number): TopologyPodDto {
  return { ...pod, racks: pod.racks.map((rack) => synthesizeRack(rack, at, dayFactor)) };
}

// Builds a dummy past-snapshot TopologyResponse from the live one already in
// hand. Layout (`pods`/`rackHeight`/`loadThresholds`/etc.) is identical to
// the live response — only per-node dynamic fields and `updatedAt` change.
function synthesizeSnapshotTopology(live: TopologyResponse, at: Date): TopologyResponse {
  const dayFactor = diurnalLoadFactor(at);
  return {
    ...live,
    pods: live.pods.map((pod) => synthesizePod(pod, at, dayFactor)),
    unplaced: live.unplaced.map((node) => synthesizeNode(node, at, dayFactor)),
    updatedAt: at.toISOString(),
  };
}

export { synthesizeSnapshotTopology };
