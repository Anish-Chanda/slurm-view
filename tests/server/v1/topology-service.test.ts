import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseNodesStdout } from '../../../src/server/adapters/slurm/nodes.js';
import type { ClusterNode } from '../../../src/server/models/node.js';
import type { NodeSnapshot } from '../../../src/server/cache/nodes-cache.js';
import type { TopologyConfig } from '../../../src/server/config/runtime-config.js';
import { DEFAULT_CPU_LOAD_THRESHOLDS } from '../../../src/server/services/stats-service.js';
import type { StatsSource } from '../../../src/server/services/stats-service.js';
import { TopologyService, chassisShape, gridCellPosition, gridRowIndex, parseRackGrid } from '../../../src/server/services/topology-service.js';

const FIXTURES = path.join(__dirname, 'fixtures');
const CAPTURED_AT = new Date('2026-10-07T12:00:00.000Z');

// Fixture nodes: gpu01 (MIXED, 16 of 64 CPUs, load 12.5), cpu01 (IDLE),
// gpu02 (IDLE+DRAIN), down01 (DOWN).
function loadNodes(): ClusterNode[] {
  const stdout = fs.readFileSync(path.join(FIXTURES, 'v45-nodes.json'), 'utf8');
  return parseNodesStdout('v0.0.45', stdout);
}

function serviceFor(topology: TopologyConfig | undefined, nodes: ClusterNode[] = loadNodes()): TopologyService {
  const snapshot: NodeSnapshot = { nodes, capturedAt: CAPTURED_AT };
  const source: StatsSource = { getOrLoad: () => Promise.resolve(snapshot) };
  return new TopologyService(source, topology, DEFAULT_CPU_LOAD_THRESHOLDS);
}

const LAYOUT: TopologyConfig = {
  rackHeight: 42,
  pods: [
    {
      name: 'GPU',
      racks: [
        {
          id: 'AD46',
          nodes: [
            { name: 'gpu[01-02]', u: 3, height: 4 },
            { name: 'ghost01', u: 9, height: 1, verify: 'not racked yet' },
          ],
        },
      ],
    },
    {
      name: 'Compute',
      racks: [{ id: 'rack-a', nodes: [{ name: 'down01', u: 1, height: 2 }] }],
    },
  ],
};

describe('TopologyService.getTopology', () => {
  test('places nodes in their boxes and keeps the layout label', async () => {
    const result = await serviceFor(LAYOUT).getTopology();

    expect(result.configured).toBe(true);
    expect(result.rackHeight).toBe(42);
    expect(result.updatedAt).toEqual(CAPTURED_AT);
    expect(result.pods.map((pod) => pod.name)).toEqual(['GPU', 'Compute']);

    const box = result.pods[0]!.racks[0]!.boxes[0]!;
    expect(box).toMatchObject({ u: 3, height: 4, label: 'gpu[01-02]' });
    expect(box.nodes.map((node) => node.name)).toEqual(['gpu01', 'gpu02']);
  });

  test('joins live node state, allocation and GPU inventory', async () => {
    const result = await serviceFor(LAYOUT).getTopology();
    const [gpu01, gpu02] = result.pods[0]!.racks[0]!.boxes[0]!.nodes;

    expect(gpu01).toMatchObject({
      name: 'gpu01',
      inSlurm: true,
      state: 'MIXED',
      availability: 'available',
      partitions: ['gpu', 'debug'],
      cpus: 64,
      allocCpus: 16,
      gpus: 4,
      allocGpus: 2,
    });
    expect(gpu02).toMatchObject({ name: 'gpu02', availability: 'restricted', stateFlags: ['DRAIN'] });
  });

  test('reports raw CPU load ratio, not a pre-bucketed classification', async () => {
    const result = await serviceFor(LAYOUT).getTopology();
    const [gpu01, gpu02] = result.pods[0]!.racks[0]!.boxes[0]!.nodes;
    const down01 = result.pods[1]!.racks[0]!.boxes[0]!.nodes[0]!;

    expect(result.loadThresholds).toEqual(DEFAULT_CPU_LOAD_THRESHOLDS);
    expect(result.loadGradientSteps).toBe(16);
    // 12.5 load over 16 allocated CPUs.
    expect(gpu01!.cpuLoadRatio).toBeCloseTo(0.78125);
    // Nothing allocated: no ratio.
    expect(gpu02!.cpuLoadRatio).toBeNull();
    // Down nodes never get a ratio.
    expect(down01.availability).toBe('down');
    expect(down01.cpuLoadRatio).toBeNull();
  });

  test('a layout name Slurm does not report is kept and marked missing', async () => {
    const result = await serviceFor(LAYOUT).getTopology();
    const ghost = result.pods[0]!.racks[0]!.boxes[1]!.nodes[0]!;

    expect(ghost).toEqual({
      name: 'ghost01',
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
    });
  });

  test('Slurm nodes the layout does not place are unplaced, sorted by name', async () => {
    const result = await serviceFor(LAYOUT).getTopology();

    expect(result.unplaced.map((node) => node.name)).toEqual(['cpu01']);
    expect(result.unplaced[0]).toMatchObject({ inSlurm: true, state: 'IDLE' });
  });

  test('every Slurm node appears exactly once, placed or unplaced', async () => {
    const result = await serviceFor(LAYOUT).getTopology();
    const placed = result.pods
      .flatMap((pod) => pod.racks)
      .flatMap((rack) => rack.boxes)
      .flatMap((box) => box.nodes)
      .filter((node) => node.inSlurm)
      .map((node) => node.name);
    const all = [...placed, ...result.unplaced.map((node) => node.name)].sort();

    expect(all).toEqual(loadNodes().map((node) => node.name).sort());
  });

  test('without a layout every node is unplaced', async () => {
    const result = await serviceFor(undefined).getTopology();

    expect(result.configured).toBe(false);
    expect(result.rackHeight).toBe(42);
    expect(result.pods).toEqual([]);
    expect(result.unplaced.map((node) => node.name)).toEqual(['cpu01', 'down01', 'gpu01', 'gpu02']);
  });

  test('rack grid comes from floor-grid ids only', async () => {
    const result = await serviceFor(LAYOUT).getTopology();

    expect(result.pods[0]!.racks[0]!.grid).toEqual({ row: 'AD', column: 46 });
    expect(result.pods[1]!.racks[0]!.grid).toBeNull();
  });
});

describe('rack placement', () => {
  const PLACED: TopologyConfig = {
    rackHeight: 42,
    floor: { tileMeters: 0.5 },
    rackDefaults: { dimensions: { width: 0.6, depth: 1.07, height: 2 }, facing: 'east' },
    fixtures: [
      { id: 'CRAC-1', kind: 'crac', cell: 'A2', dimensions: { width: 1.8, depth: 1, height: 2 } },
      { id: 'P-1', kind: 'pillar', label: 'Pillar', position: { x: 3, y: 4 }, facing: 'west', dimensions: { width: 0.3, depth: 0.3, height: 3 } },
    ],
    pods: [
      {
        name: 'Compute',
        racks: [
          { id: 'B3', nodes: [{ name: 'cpu01', u: 1, height: 1 }] },
          {
            id: 'rack-a',
            label: 'Rack A',
            position: { x: 10, y: 20 },
            facing: 'north',
            dimensions: { depth: 1.2 },
            nodes: [{ name: 'gpu[01-02]', u: 1, height: 2 }],
          },
          { id: 'rack-b', nodes: [{ name: 'down01', u: 1, height: 1 }] },
        ],
      },
    ],
  } as unknown as TopologyConfig;

  test('a floor-grid id places the rack at its cell center, with the defaults', async () => {
    const rack = (await serviceFor(PLACED).getTopology()).pods[0]!.racks[0]!;
    expect(rack).toMatchObject({
      label: 'B3',
      position: { x: 1.75, y: 0.75 },
      facing: 'east',
      dimensions: { width: 0.6, depth: 1.07, height: 2 },
    });
  });

  test('an explicit position, facing, label and partial dimensions win', async () => {
    const rack = (await serviceFor(PLACED).getTopology()).pods[0]!.racks[1]!;
    expect(rack).toMatchObject({
      label: 'Rack A',
      position: { x: 10, y: 20 },
      facing: 'north',
      dimensions: { width: 0.6, depth: 1.2, height: 2 },
    });
  });

  test('a rack with neither a position nor a grid id has no position', async () => {
    expect((await serviceFor(PLACED).getTopology()).pods[0]!.racks[2]!.position).toBeNull();
  });

  test('fixtures resolve from a cell or a position', async () => {
    const result = await serviceFor(PLACED).getTopology();
    expect(result.floorTileMeters).toBe(0.5);
    expect(result.fixtures).toEqual([
      { id: 'CRAC-1', kind: 'crac', label: 'CRAC-1', position: { x: 1.25, y: 0.25 }, facing: 'south', dimensions: { width: 1.8, depth: 1, height: 2 } },
      { id: 'P-1', kind: 'pillar', label: 'Pillar', position: { x: 3, y: 4 }, facing: 'west', dimensions: { width: 0.3, depth: 0.3, height: 3 } },
    ]);
  });

  test('gridRowIndex orders row codes the way the floor plan does', () => {
    expect(gridRowIndex('AA')).toBeLessThan(gridRowIndex('AB'));
    expect(gridRowIndex('AZ')).toBeLessThan(gridRowIndex('BA'));
    expect(gridCellPosition({ row: 'A', column: 0 }, 1)).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('chassisShape', () => {
  test('four nodes in 2U+ are a 2U Quad: two rows, each cut in half', () => {
    expect(chassisShape(undefined, 4, 2)).toEqual({ columns: 2, rows: 2 });
  });

  test('other multi-node boxes sit side by side', () => {
    expect(chassisShape(undefined, 3, 2)).toEqual({ columns: 3, rows: 1 });
    expect(chassisShape(undefined, 2, 2)).toEqual({ columns: 2, rows: 1 });
    expect(chassisShape(undefined, 4, 1)).toEqual({ columns: 4, rows: 1 });
    expect(chassisShape(undefined, 1, 4)).toEqual({ columns: 1, rows: 1 });
  });

  test('an explicit chassis wins', () => {
    expect(chassisShape({ columns: 2, rows: 2 }, 3, 2)).toEqual({ columns: 2, rows: 2 });
  });
});

describe('parseRackGrid', () => {
  test.each([
    ['BK31', { row: 'BK', column: 31 }],
    ['af49', { row: 'AF', column: 49 }],
    ['A1', { row: 'A', column: 1 }],
    ['rack-a', null],
    ['31BK', null],
    ['BK', null],
  ])('%s', (id, expected) => {
    expect(parseRackGrid(id)).toEqual(expected);
  });
});
