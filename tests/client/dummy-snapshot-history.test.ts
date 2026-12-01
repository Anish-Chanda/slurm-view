import { synthesizeSnapshotTopology } from '../../src/client/features/racks/dummy-snapshot-history';
import {
  SNAPSHOT_HISTORY_RANGE_MS,
  getSnapshotRange,
  isWithinSnapshotRange,
} from '../../src/client/features/snapshot/snapshot-time';
import type { TopologyNodeDto, TopologyResponse } from '../../src/shared/api/v1/topology';

function node(overrides: Partial<TopologyNodeDto> = {}): TopologyNodeDto {
  return {
    name: 'nova1-1',
    inSlurm: true,
    state: 'IDLE',
    stateFlags: [],
    availability: 'available',
    reason: null,
    partitions: ['nova'],
    cpus: 64,
    allocCpus: 0,
    cpuLoadRatio: null,
    totalMemoryMiB: 256000,
    allocMemoryMiB: 0,
    gpus: 4,
    allocGpus: 0,
    ...overrides,
  };
}

function topologyWithNodes(nodes: TopologyNodeDto[]): TopologyResponse {
  return {
    configured: true,
    rackHeight: 42,
    loadThresholds: { lowMax: 0.33, mediumMax: 0.66 },
    loadGradientSteps: 16,
    floorTileMeters: 0.6096,
    fixtures: [],
    pods: [
      {
        name: 'Compute',
        racks: [
          {
            id: 'BD31',
            label: 'BD31',
            grid: { row: 'BD', column: 31 },
            position: null,
            facing: 'east',
            dimensions: { width: 0.6, depth: 1.07, height: 2 },
            boxes: [{ u: 1, height: 1, label: nodes[0]?.name ?? '', columns: 1, rows: 1, nodes }],
          },
        ],
      },
    ],
    unplaced: [],
    updatedAt: '2026-10-07T12:00:00.000Z',
  };
}

describe('getSnapshotRange / isWithinSnapshotRange', () => {
  test('range spans SNAPSHOT_HISTORY_RANGE_MS ending now', () => {
    const now = new Date('2026-11-16T12:00:00.000Z');
    const range = getSnapshotRange(now);
    expect(range.latest).toEqual(now);
    expect(range.latest.getTime() - range.earliest.getTime()).toBe(SNAPSHOT_HISTORY_RANGE_MS);
  });

  test('accepts a time inside the window, rejects future and too-old times', () => {
    const now = new Date('2026-11-16T12:00:00.000Z');
    expect(isWithinSnapshotRange(new Date('2026-11-15T12:00:00.000Z'), now)).toBe(true);
    expect(isWithinSnapshotRange(new Date('2026-11-17T00:00:00.000Z'), now)).toBe(false);
    expect(isWithinSnapshotRange(new Date('2026-11-01T00:00:00.000Z'), now)).toBe(false);
  });
});

describe('synthesizeSnapshotTopology', () => {
  test('is deterministic for the same (node, timestamp) pair', () => {
    const live = topologyWithNodes([node({ state: 'MIXED', allocCpus: 16, cpuLoadRatio: 0.2 })]);
    const at = new Date('2026-11-10T15:00:00.000Z');
    const first = synthesizeSnapshotTopology(live, at);
    const second = synthesizeSnapshotTopology(live, at);
    expect(first).toEqual(second);
  });

  test('leaves down and draining nodes unchanged, including their load fields', () => {
    const down = node({ name: 'down01', availability: 'down', state: 'DOWN', allocCpus: 0, cpuLoadRatio: null });
    const draining = node({ name: 'drain01', state: 'IDLE', stateFlags: ['DRAIN'], allocCpus: 0 });
    const live = topologyWithNodes([down, draining]);
    const at = new Date('2026-11-10T15:00:00.000Z');

    const result = synthesizeSnapshotTopology(live, at);
    const resultNodes = result.pods[0]?.racks[0]?.boxes[0]?.nodes ?? [];

    expect(resultNodes.find((n) => n.name === 'down01')).toEqual(down);
    expect(resultNodes.find((n) => n.name === 'drain01')).toEqual(draining);
  });

  test('leaves a not-in-Slurm node unchanged', () => {
    const missing = node({ name: 'ghost01', inSlurm: false, state: null, availability: null, cpus: null });
    const live = topologyWithNodes([missing]);
    const result = synthesizeSnapshotTopology(live, new Date('2026-11-10T15:00:00.000Z'));
    expect(result.pods[0]?.racks[0]?.boxes[0]?.nodes[0]).toEqual(missing);
  });

  test('keeps allocated figures within physical capacity and sets updatedAt to the requested time', () => {
    const live = topologyWithNodes([node({ cpus: 64, totalMemoryMiB: 256000, gpus: 4 })]);
    const at = new Date('2026-11-10T15:00:00.000Z');
    const result = synthesizeSnapshotTopology(live, at);
    const synthesized = result.pods[0]?.racks[0]?.boxes[0]?.nodes[0];

    expect(result.updatedAt).toBe(at.toISOString());
    expect(synthesized?.allocCpus).toBeLessThanOrEqual(64);
    expect(synthesized?.allocCpus).toBeGreaterThanOrEqual(0);
    expect(synthesized?.allocMemoryMiB).toBeLessThanOrEqual(256000);
    expect(synthesized?.allocGpus).toBeLessThanOrEqual(4);
  });

  test('preserves layout (pods/racks/rackHeight) unchanged', () => {
    const live = topologyWithNodes([node()]);
    const result = synthesizeSnapshotTopology(live, new Date('2026-11-10T15:00:00.000Z'));
    expect(result.rackHeight).toBe(live.rackHeight);
    expect(result.pods[0]?.racks[0]?.id).toBe('BD31');
    expect(result.loadThresholds).toEqual(live.loadThresholds);
  });
});
