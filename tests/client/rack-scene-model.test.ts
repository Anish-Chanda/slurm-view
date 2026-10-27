import { buildScene3D } from '../../src/client/features/racks/rack-scene-model';
import { DEFAULT_RACK_FILTERS } from '../../src/client/features/racks/rack-filters';
import type { LoadScale } from '../../src/client/features/racks/rack-color';
import type { RacksGridRack } from '../../src/client/features/racks/RacksGrid';
import type { TopologyBoxDto, TopologyNodeDto, TopologyRackDto } from '../../src/shared/api/v1/topology';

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

function box(u: number, height: number, nodes: TopologyNodeDto[]): TopologyBoxDto {
  return { u, height, label: nodes.map((n) => n.name).join(','), nodes };
}

function rack(id: string, boxes: TopologyBoxDto[]): TopologyRackDto {
  return { id, grid: null, boxes };
}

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
});
