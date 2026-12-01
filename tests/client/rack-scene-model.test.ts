import { buildScene3D } from '../../src/client/features/racks/rack-scene-model';
import { DEFAULT_RACK_FILTERS } from '../../src/client/features/racks/rack-filters';
import type { LoadScale } from '../../src/client/features/racks/rack-color';
import type { RacksGridRack } from '../../src/client/features/racks/RacksGrid';
import type {
  TopologyBoxDto,
  TopologyFacing,
  TopologyFixtureDto,
  TopologyNodeDto,
  TopologyRackDto,
} from '../../src/shared/api/v1/topology';

const SCALE: LoadScale = { thresholds: { lowMax: 0.33, mediumMax: 0.66 }, steps: 16 };

function node(name: string, overrides: Partial<TopologyNodeDto> = {}): TopologyNodeDto {
  return {
    name,
    inSlurm: true,
    state: 'IDLE',
    stateFlags: [],
    availability: 'available',
    reason: null,
    partitions: [],
    cpus: 64,
    allocCpus: 0,
    cpuLoadRatio: null,
    totalMemoryMiB: 256000,
    allocMemoryMiB: 0,
    gpus: 0,
    allocGpus: 0,
    ...overrides,
  };
}

function box(u: number, height: number, nodes: TopologyNodeDto[], columns = nodes.length || 1, rows = 1): TopologyBoxDto {
  return { u, height, label: nodes.map((n) => n.name).join(','), columns, rows, nodes };
}

function rack(
  id: string,
  boxes: TopologyBoxDto[],
  position: TopologyRackDto['position'] = null,
  facing: TopologyFacing = 'east',
): TopologyRackDto {
  return { id, label: `Rack ${id}`, grid: null, position, facing, dimensions: { width: 0.6, depth: 1.07, height: 2 }, boxes };
}

const FIXTURE: TopologyFixtureDto = {
  id: 'CRAC-1',
  kind: 'crac',
  label: 'CRAC-1',
  position: { x: 5, y: 1 },
  facing: 'south',
  dimensions: { width: 1.8, depth: 1, height: 2 },
};

describe('buildScene3D', () => {
  test('one node box per node across every rack box', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('A01', [box(1, 2, [node('n1')]), box(3, 1, [node('n2'), node('n3')])]) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.nodeBoxes).toHaveLength(3);
    expect(scene.nodeBoxes.map((b) => b.node.name).sort()).toEqual(['n1', 'n2', 'n3']);
  });

  test('one frame per rack, independent of node count', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('A01', [box(1, 1, [node('n1')])]) },
      { rack: rack('A02', []) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.frames).toHaveLength(2);
  });

  test('racks in different pods get different frame z (separate rows)', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('A01', []), podName: 'Compute' },
      { rack: rack('B01', []), podName: 'GPU' },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    const [frameA, frameB] = scene.frames;
    expect(frameA!.box.position[2]).not.toBe(frameB!.box.position[2]);
  });

  test('a node not matching the active search/filter is marked dimmed', () => {
    const racks: RacksGridRack[] = [{ rack: rack('A01', [box(1, 1, [node('n1'), node('other')])]) }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, 'n1', DEFAULT_RACK_FILTERS, null);
    const n1 = scene.nodeBoxes.find((b) => b.node.name === 'n1')!;
    const other = scene.nodeBoxes.find((b) => b.node.name === 'other')!;
    expect(n1.dimmed).toBe(false);
    expect(other.dimmed).toBe(true);
  });

  test('the active node (by name) is marked active, others are not', () => {
    const racks: RacksGridRack[] = [{ rack: rack('A01', [box(1, 1, [node('n1'), node('n2')])]) }];
    const activeNode = node('n2');
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, activeNode);
    expect(scene.nodeBoxes.find((b) => b.node.name === 'n1')!.active).toBe(false);
    expect(scene.nodeBoxes.find((b) => b.node.name === 'n2')!.active).toBe(true);
  });

  test('status color mode colors a down node differently from an idle one', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('A01', [box(1, 1, [node('down-node', { availability: 'down' }), node('idle-node')])]) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    const down = scene.nodeBoxes.find((b) => b.node.name === 'down-node')!;
    const idle = scene.nodeBoxes.find((b) => b.node.name === 'idle-node')!;
    expect(down.color).not.toBe(idle.color);
  });

  test('a rack whose nodes all have a GPU is tagged "gpu"; otherwise "cpu"', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('AD46', [box(1, 1, [node('gpu-node', { gpus: 4 })])]) },
      { rack: rack('BD31', [box(1, 1, [node('cpu-node')])]) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.frames.find((f) => f.key.endsWith('AD46'))!.kind).toBe('gpu');
    expect(scene.frames.find((f) => f.key.endsWith('BD31'))!.kind).toBe('cpu');
  });

  test('frames carry the rack label, not the bare id', () => {
    const scene = buildScene3D([{ rack: rack('A01', []) }], 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.frames[0]!.label).toBe('Rack A01');
  });

  test('racks with floor positions are placed there: floor x -> world x, floor y -> world z', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('A', [], { x: 3, y: 7 }) },
      { rack: rack('B', [], { x: 3, y: 7.6 }) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.frames[0]!.box.position[0]).toBeCloseTo(3);
    expect(scene.frames[0]!.box.position[2]).toBeCloseTo(7);
    expect(scene.frames[1]!.box.position[2]).toBeCloseTo(7.6);
  });

  test('east-facing racks in a north-south row stand side by side without overlapping', () => {
    // The Durham floor plan's rows of racks run along the grid's row
    // letters, one 0.61 m tile apart: turned to face east, each 0.6 m wide
    // rack spans 0.6 m along z, so neighbors touch but don't overlap.
    const racks: RacksGridRack[] = [
      { rack: rack('BD31', [], { x: 19.2, y: 34.4 }, 'east') },
      { rack: rack('BE31', [], { x: 19.2, y: 35.01 }, 'east') },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    const [first, second] = scene.frames;
    expect(first!.box.size[0]).toBeCloseTo(1.07);
    expect(first!.box.size[2]).toBeCloseTo(0.6);
    const centerGap = Math.abs(first!.box.position[2] - second!.box.position[2]);
    expect(centerGap).toBeGreaterThanOrEqual((first!.box.size[2] + second!.box.size[2]) / 2);
  });

  test("nodes follow their rack's facing: an east-facing rack's nodes sit on its east side", () => {
    const racks: RacksGridRack[] = [{ rack: rack('A', [box(1, 1, [node('n1')])], { x: 10, y: 10 }, 'east') }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.nodeBoxes[0]!.box.position[0]).toBeGreaterThan(10);
    expect(scene.nodeBoxes[0]!.accentBox.position[0]).toBeGreaterThan(scene.nodeBoxes[0]!.box.position[0]);
  });

  test('a 2U Quad renders as a 2 x 2 grid of short, wide sleds', () => {
    const quad = [node('q1'), node('q2'), node('q3'), node('q4')];
    const racks: RacksGridRack[] = [{ rack: rack('A', [box(1, 2, quad, 2, 2)]) }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    const ys = new Set(scene.nodeBoxes.map((b) => b.box.position[1].toFixed(4)));
    expect(ys.size).toBe(2);
    for (const entry of scene.nodeBoxes) {
      expect(entry.box.size[0]).toBeGreaterThan(entry.box.size[1]);
    }
  });

  test('falls back to the row-per-pod layout when any rack lacks a floor position', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('AD46', [], { x: 20, y: 30 }) },
      { rack: rack('custom-rack-1', []) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null, [FIXTURE]);
    // The fallback places the first rack of the pod at x = 0, facing south.
    expect(scene.frames[0]!.box.position[0]).toBeCloseTo(0);
    expect(scene.frames[0]!.box.size[2]).toBeCloseTo(1.07);
    // Fixtures need the real floor layout to line up against.
    expect(scene.fixtures).toHaveLength(0);
  });

  test('configured fixtures are placed in the same floor frame as racks; there are no ghost racks', () => {
    const racks: RacksGridRack[] = [{ rack: rack('AD46', [], { x: 2, y: 2 }) }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null, [FIXTURE]);
    expect(scene.frames).toHaveLength(1);
    expect(scene.fixtures).toHaveLength(1);
    expect(scene.fixtures[0]!.box.position[0]).toBeCloseTo(5);
    expect(scene.fixtures[0]!.box.position[2]).toBeCloseTo(1);
    expect(scene.fixtures[0]!.label).toBe('CRAC-1');
  });

  test('a tall fixture does not raise the ceiling height', () => {
    const pillar: TopologyFixtureDto = { ...FIXTURE, id: 'P', kind: 'pillar', dimensions: { width: 0.3, depth: 0.3, height: 6 } };
    const racks: RacksGridRack[] = [{ rack: rack('AD46', [], { x: 2, y: 2 }) }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null, [pillar]);
    expect(scene.bounds.maxRackHeight).toBeCloseTo(2);
  });

  test('the chassis body carries the status/load color itself, not just the LED strip, in either color mode', () => {
    // Requested directly: the casing should be highlighted by color, not
    // only a thin LED strip — `bodyColor` is just `color` now, in both
    // modes, not a neutral chassis tone confined to a separate accent.
    const statusRacks: RacksGridRack[] = [
      { rack: rack('A01', [box(1, 1, [node('down-node', { availability: 'down' }), node('idle-node')])]) },
    ];
    const statusScene = buildScene3D(statusRacks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    for (const entry of statusScene.nodeBoxes) {
      expect(entry.bodyColor).toBe(entry.color);
    }

    const loadRacks: RacksGridRack[] = [{ rack: rack('A01', [box(1, 1, [node('n1', { cpuLoadRatio: 0.9 })])]) }];
    const loadScene = buildScene3D(loadRacks, 42, 'load', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(loadScene.nodeBoxes[0]!.bodyColor).toBe(loadScene.nodeBoxes[0]!.color);
  });

  test('every node gets vent boxes on its front face', () => {
    const racks: RacksGridRack[] = [{ rack: rack('A01', [box(1, 4, [node('n1')])]) }];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.nodeBoxes[0]!.ventBoxes.length).toBeGreaterThan(0);
  });

  test('a fan hub only appears for a GPU node on a tall-enough box', () => {
    const racks: RacksGridRack[] = [
      {
        rack: rack('A01', [
          box(1, 4, [node('tall-gpu', { gpus: 2 })]),
          box(5, 1, [node('short-gpu', { gpus: 2 })]),
          box(6, 4, [node('tall-cpu')]),
        ]),
      },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.nodeBoxes.find((b) => b.node.name === 'tall-gpu')!.fan).not.toBeNull();
    expect(scene.nodeBoxes.find((b) => b.node.name === 'short-gpu')!.fan).toBeNull();
    expect(scene.nodeBoxes.find((b) => b.node.name === 'tall-cpu')!.fan).toBeNull();
  });

  test('bounds cover every rack frame, with some margin', () => {
    const racks: RacksGridRack[] = [
      { rack: rack('AD46', [], { x: 0, y: 0 }) },
      { rack: rack('AD49', [], { x: 1.8, y: 0 }) },
    ];
    const scene = buildScene3D(racks, 42, 'status', SCALE, '', DEFAULT_RACK_FILTERS, null);
    expect(scene.bounds.radius).toBeGreaterThan(0);
    expect(scene.bounds.centerX).toBeCloseTo(0.9);
    expect(Number.isFinite(scene.bounds.centerZ)).toBe(true);
  });
});
