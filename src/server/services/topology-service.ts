import { expandSlurmHostlist } from '../adapters/slurm/hostlist.js';
import {
  DEFAULT_FLOOR_TILE_METERS,
  DEFAULT_LOAD_GRADIENT_STEPS,
  DEFAULT_RACK_DIMENSIONS,
  DEFAULT_RACK_FACING,
  DEFAULT_RACK_HEIGHT,
} from '../config/runtime-config.js';
import type { TopologyConfig } from '../config/runtime-config.js';
import { nodeAvailability } from '../models/node.js';
import type { ClusterNode } from '../models/node.js';
import type { CpuLoadThresholds } from '../models/stats.js';
import type {
  TopologyFacing,
  TopologyFixtureDto,
  TopologyFloorPosition,
  TopologyNodeDto,
  TopologyPodDto,
  TopologyRackDto,
} from '../../shared/api/v1/topology.js';
import type { StatsSource } from './stats-service.js';

// Joins the configured rack layout with one node snapshot. Reads the
// shared node cache only; never issues its own Slurm call.
interface TopologyResult {
  configured: boolean;
  rackHeight: number;
  loadThresholds: CpuLoadThresholds;
  loadGradientSteps: number;
  floorTileMeters: number;
  pods: TopologyPodDto[];
  fixtures: TopologyFixtureDto[];
  unplaced: TopologyNodeDto[];
  updatedAt: Date;
}

const RACK_GRID_PATTERN = /^([A-Za-z]+)(\d+)$/;

function parseRackGrid(rackId: string): TopologyRackDto['grid'] {
  const match = RACK_GRID_PATTERN.exec(rackId);
  if (!match) {
    return null;
  }
  return { row: (match[1] ?? '').toUpperCase(), column: Number.parseInt(match[2] ?? '', 10) };
}

// A floor-grid row letter-code as a strictly increasing index, so row
// codes order the way the floor plan does: "AA" < "AB" < ... < "AZ" <
// "BA". Base-26 with A=0.
function gridRowIndex(row: string): number {
  let index = 0;
  for (const char of row.toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 65);
  }
  return index;
}

// Center of a floor-grid cell, in meters: column -> x (east), row -> y
// (south), one raised-floor tile per grid step.
function gridCellPosition(grid: { row: string; column: number }, tileMeters: number): TopologyFloorPosition {
  return {
    x: (grid.column + 0.5) * tileMeters,
    y: (gridRowIndex(grid.row) + 0.5) * tileMeters,
  };
}

// A 2U+ box of exactly four nodes is a 2U Quad: two 1U-tall rows, each
// cut in half (Meeting 6). Anything else sits side by side in one row
// unless the layout says otherwise.
function chassisShape(
  chassis: { columns: number; rows: number } | undefined,
  nodeCount: number,
  height: number
): { columns: number; rows: number } {
  if (chassis) {
    return { columns: chassis.columns, rows: chassis.rows };
  }
  if (nodeCount === 4 && height >= 2) {
    return { columns: 2, rows: 2 };
  }
  return { columns: Math.max(1, nodeCount), rows: 1 };
}

// The raw per-allocated-CPU load ratio, unbucketed — callers (the rack
// view's load color mode, the detail panel) grade it themselves against
// TopologyResponse.loadThresholds / loadGradientSteps. Null whenever there
// is no load number to show: down, nothing allocated, or Slurm reports no
// load.
function nodeCpuLoadRatio(node: ClusterNode): number | null {
  if (nodeAvailability(node.state, node.stateFlags) === 'down') {
    return null;
  }
  if (node.allocCpus <= 0 || node.cpuLoad === null) {
    return null;
  }
  return node.cpuLoad / node.allocCpus;
}

function toTopologyNode(node: ClusterNode): TopologyNodeDto {
  return {
    name: node.name,
    inSlurm: true,
    state: node.state,
    stateFlags: [...node.stateFlags],
    availability: nodeAvailability(node.state, node.stateFlags),
    reason: node.reason,
    partitions: [...node.partitions],
    cpus: node.cpus,
    allocCpus: node.allocCpus,
    cpuLoadRatio: nodeCpuLoadRatio(node),
    totalMemoryMiB: node.totalMemoryMiB,
    allocMemoryMiB: node.allocMemoryMiB,
    gpus: node.gpuInventoryKnown ? node.gpu.total : null,
    allocGpus: node.gpuInventoryKnown ? node.gpu.allocated : null,
  };
}

function missingTopologyNode(name: string): TopologyNodeDto {
  return {
    name,
    inSlurm: false,
    state: null,
    stateFlags: [],
    availability: null,
    reason: null,
    partitions: [],
    cpus: null,
    allocCpus: null,
    cpuLoadRatio: null,
    totalMemoryMiB: null,
    allocMemoryMiB: null,
    gpus: null,
    allocGpus: null,
  };
}

function buildTopology(
  topology: TopologyConfig | undefined,
  nodes: readonly ClusterNode[],
  thresholds: CpuLoadThresholds
): Omit<TopologyResult, 'updatedAt'> {
  const byName = new Map(nodes.map((node) => [node.name, node]));
  const placed = new Set<string>();
  const gradientSteps = topology?.load?.gradientSteps ?? DEFAULT_LOAD_GRADIENT_STEPS;

  const tileMeters = topology?.floor?.tileMeters ?? DEFAULT_FLOOR_TILE_METERS;
  const defaultDimensions = topology?.rackDefaults?.dimensions ?? DEFAULT_RACK_DIMENSIONS;
  const defaultFacing: TopologyFacing = topology?.rackDefaults?.facing ?? DEFAULT_RACK_FACING;

  const pods: TopologyPodDto[] = (topology?.pods ?? []).map((pod) => ({
    name: pod.name,
    racks: pod.racks.map((rack) => {
      const grid = parseRackGrid(rack.id);
      return {
        id: rack.id,
        label: rack.label ?? rack.id,
        grid,
        position: rack.position ?? (grid ? gridCellPosition(grid, tileMeters) : null),
        facing: rack.facing ?? defaultFacing,
        dimensions: { ...defaultDimensions, ...rack.dimensions },
        boxes: rack.nodes.map((box) => {
          const nodes = expandSlurmHostlist(box.name).map((name) => {
            placed.add(name);
            const node = byName.get(name);
            return node ? toTopologyNode(node) : missingTopologyNode(name);
          });
          return {
            u: box.u,
            height: box.height,
            label: box.name,
            ...chassisShape(box.chassis, nodes.length, box.height),
            nodes,
          };
        }),
      };
    }),
  }));

  const fixtures: TopologyFixtureDto[] = (topology?.fixtures ?? []).map((fixture) => {
    const cell = fixture.cell !== undefined ? parseRackGrid(fixture.cell) : null;
    return {
      id: fixture.id,
      kind: fixture.kind,
      label: fixture.label ?? fixture.id,
      // The schema requires exactly one of position/cell, and `cell` is
      // pattern-checked, so one of these is always set.
      position: fixture.position ?? gridCellPosition(cell!, tileMeters),
      facing: fixture.facing ?? 'south',
      dimensions: fixture.dimensions,
    };
  });

  const unplaced = nodes
    .filter((node) => !placed.has(node.name))
    .map((node) => toTopologyNode(node))
    .sort((left, right) => left.name.localeCompare(right.name));

  return {
    configured: topology !== undefined,
    rackHeight: topology?.rackHeight ?? DEFAULT_RACK_HEIGHT,
    loadThresholds: thresholds,
    loadGradientSteps: gradientSteps,
    floorTileMeters: tileMeters,
    pods,
    fixtures,
    unplaced,
  };
}

class TopologyService {
  constructor(
    private readonly source: StatsSource,
    private readonly topology: TopologyConfig | undefined,
    private readonly thresholds: CpuLoadThresholds
  ) {}

  async getTopology(): Promise<TopologyResult> {
    const snapshot = await this.source.getOrLoad();
    return {
      ...buildTopology(this.topology, snapshot.nodes, this.thresholds),
      updatedAt: snapshot.capturedAt,
    };
  }
}

export { TopologyService, buildTopology, chassisShape, gridCellPosition, gridRowIndex, parseRackGrid };
export type { TopologyResult };
