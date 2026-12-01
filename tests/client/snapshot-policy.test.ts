import {
  DEFAULT_SNAPSHOT_POLICY,
  diurnalLoadFactor,
  floorToInterval,
  highUsageSnapshotTimes,
  regularSnapshotCount,
  regularSnapshotTimes,
} from '../../src/client/features/snapshot/snapshot-time';
import type { SnapshotsViewPolicy } from '../../src/shared/api/v1/ui-settings';

const NOW = new Date('2026-11-18T12:07:00.000Z');

function policy(overrides: Partial<SnapshotsViewPolicy> = {}): SnapshotsViewPolicy {
  return { ...DEFAULT_SNAPSHOT_POLICY, ...overrides };
}

describe('regularSnapshotTimes', () => {
  test('snapshots sit on the interval grid, newest at or before now', () => {
    const times = regularSnapshotTimes(NOW, policy({ intervalMinutes: 15 }));
    const latest = times[times.length - 1]!;
    expect(latest.toISOString()).toBe('2026-11-18T12:00:00.000Z');
    expect(times[1]!.getTime() - times[0]!.getTime()).toBe(15 * 60_000);
    for (const t of times) {
      expect(t.getTime() % (15 * 60_000)).toBe(0);
    }
  });

  test('retention bounds how far back they go', () => {
    const times = regularSnapshotTimes(NOW, policy({ intervalMinutes: 60, retentionDays: 2 }));
    expect(NOW.getTime() - times[0]!.getTime()).toBeLessThanOrEqual(2 * 24 * 60 * 60_000);
    expect(times).toHaveLength(48);
  });

  test('the configured interval changes the step', () => {
    expect(regularSnapshotTimes(NOW, policy({ intervalMinutes: 5, retentionDays: 1 }))).toHaveLength(288);
    expect(regularSnapshotCount(policy({ intervalMinutes: 5, retentionDays: 1 }))).toBe(288);
  });
});

describe('floorToInterval', () => {
  test('rounds down to the interval grid', () => {
    expect(floorToInterval(NOW, 30).toISOString()).toBe('2026-11-18T12:00:00.000Z');
  });
});

describe('highUsageSnapshotTimes', () => {
  test('one snapshot per busy stretch, at or above the threshold, newest first', () => {
    const p = policy({ highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 } });
    const times = highUsageSnapshotTimes(NOW, p);
    expect(times.length).toBeGreaterThan(0);
    for (const t of times) {
      expect(diurnalLoadFactor(t)).toBeGreaterThanOrEqual(0.85);
    }
    for (let i = 1; i < times.length; i += 1) {
      // Newest first, and distinct stretches are hours apart, not one per interval.
      expect(times[i - 1]!.getTime() - times[i]!.getTime()).toBeGreaterThan(60 * 60_000);
    }
  });

  test('reach back past regular retention, up to their own retention', () => {
    const p = policy({ retentionDays: 7, highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 } });
    const oldest = highUsageSnapshotTimes(NOW, p).at(-1)!;
    const ageDays = (NOW.getTime() - oldest.getTime()) / (24 * 60 * 60_000);
    expect(ageDays).toBeGreaterThan(7);
    expect(ageDays).toBeLessThanOrEqual(30);
  });

  test('a higher threshold keeps fewer; disabled keeps none', () => {
    const loose = highUsageSnapshotTimes(NOW, policy({ highUsage: { enabled: true, minCpuAllocation: 0.5, retentionDays: 30 } }));
    const strict = highUsageSnapshotTimes(NOW, policy({ highUsage: { enabled: true, minCpuAllocation: 0.9, retentionDays: 30 } }));
    expect(strict.length).toBeLessThanOrEqual(loose.length);
    expect(highUsageSnapshotTimes(NOW, policy({ highUsage: { enabled: false, minCpuAllocation: 0.5, retentionDays: 30 } }))).toEqual([]);
  });
});
