// Shared primitives for the client-side snapshot-history demo (see
// docs/meeting5.md's "Backend: snapshot history / time-travel" item). The
// server has no history store, so every dummy-synthesis module —
// `features/racks/dummy-snapshot-history.ts` (per-node topology),
// `features/stats/dummy-snapshot-stats.ts` (cluster-wide utilization) —
// builds a past snapshot from live data already on hand, using the same
// window and the same deterministic "what was the load like at time T"
// curve defined here, so the two sections tell a consistent story when you
// scrub to the same instant.

import type { SnapshotsViewPolicy } from '../../../shared/api/v1/ui-settings.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_HISTORY_RANGE_MS = 7 * DAY_MS;

// What the client falls back to before (or without) the server's
// `snapshots` policy — the same values as runtime-config.ts's
// DEFAULT_SNAPSHOTS.
const DEFAULT_SNAPSHOT_POLICY: SnapshotsViewPolicy = {
  intervalMinutes: 15,
  retentionDays: 7,
  maxStorageMiB: 1024,
  highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 },
};

interface SnapshotRange {
  earliest: Date;
  latest: Date;
}

function getSnapshotRange(now: Date = new Date(), retentionMs: number = SNAPSHOT_HISTORY_RANGE_MS): SnapshotRange {
  return { earliest: new Date(now.getTime() - retentionMs), latest: now };
}

function isWithinSnapshotRange(at: Date, now: Date = new Date(), retentionMs: number = SNAPSHOT_HISTORY_RANGE_MS): boolean {
  const range = getSnapshotRange(now, retentionMs);
  return at.getTime() >= range.earliest.getTime() && at.getTime() <= range.latest.getTime();
}

// Snapshots are taken on the wall-clock interval grid (every
// `intervalMinutes` since the epoch), so two viewers scrubbing to the same
// moment land on the same snapshot.
function floorToInterval(at: Date, intervalMinutes: number): Date {
  const intervalMs = intervalMinutes * 60_000;
  return new Date(Math.floor(at.getTime() / intervalMs) * intervalMs);
}

// Every regular snapshot instant still inside retention, oldest first,
// ending at the latest one at or before `now`.
function regularSnapshotTimes(now: Date, policy: SnapshotsViewPolicy): Date[] {
  const intervalMs = policy.intervalMinutes * 60_000;
  const latest = floorToInterval(now, policy.intervalMinutes).getTime();
  const earliest = now.getTime() - policy.retentionDays * DAY_MS;
  const times: Date[] = [];
  for (let t = Math.ceil(earliest / intervalMs) * intervalMs; t <= latest; t += intervalMs) {
    times.push(new Date(t));
  }
  return times;
}

// Rough count of regular snapshots retention implies. Shown next to the
// storage cap so an admin can sanity-check the two against each other;
// enforcing the cap is the (future) store's job.
function regularSnapshotCount(policy: SnapshotsViewPolicy): number {
  return Math.floor((policy.retentionDays * 24 * 60) / policy.intervalMinutes);
}

// Cluster CPU allocation (0-1) recorded with the snapshot taken at `at`.
// There is no store, so this is the same diurnal curve the dummy synthesis
// builds its past snapshots from; a real store would return the value it
// saved. Drives the slider's usage bars and the high-usage rule below, so
// both always agree.
function snapshotUsage(at: Date): number {
  return diurnalLoadFactor(at);
}

// The high-usage snapshots the store would keep past regular retention
// (Meeting 6: "also save snapshots of high usage"): one per busy stretch —
// a run of consecutive interval snapshots at or above
// `highUsage.minCpuAllocation` — at that stretch's peak, newest first. Utilization
// comes from the same diurnal curve the dummy synthesis uses, so a
// high-usage snapshot really does look busy when opened.
function highUsageSnapshotTimes(now: Date, policy: SnapshotsViewPolicy): Date[] {
  if (!policy.highUsage.enabled) {
    return [];
  }
  const intervalMs = policy.intervalMinutes * 60_000;
  const latest = floorToInterval(now, policy.intervalMinutes).getTime();
  const earliest = now.getTime() - policy.highUsage.retentionDays * DAY_MS;
  const peaks: Date[] = [];
  let runPeak: { at: number; load: number } | null = null;
  for (let t = Math.ceil(earliest / intervalMs) * intervalMs; t <= latest; t += intervalMs) {
    const load = snapshotUsage(new Date(t));
    if (load >= policy.highUsage.minCpuAllocation) {
      if (runPeak === null || load > runPeak.load) {
        runPeak = { at: t, load };
      }
    } else if (runPeak !== null) {
      peaks.push(new Date(runPeak.at));
      runPeak = null;
    }
  }
  if (runPeak !== null) {
    peaks.push(new Date(runPeak.at));
  }
  return peaks.reverse();
}

// FNV-1a over a string, used only to seed the PRNG below — not a security
// hash.
function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// mulberry32: a small, fast, deterministic PRNG. Good enough for "plausible
// dummy jitter", not for anything security-sensitive.
function mulberry32(seed: number): () => number {
  let state = seed;
  return function random(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A bell-shaped daily utilization curve: low overnight, peaking
// mid-afternoon, flatter and lower on weekends. Just enough shape that
// "which past hour was busiest" has a plausible, non-flat answer with no
// real history behind it yet.
function diurnalLoadFactor(at: Date): number {
  const hour = at.getHours() + at.getMinutes() / 60;
  const isWeekend = at.getDay() === 0 || at.getDay() === 6;
  const peakHour = isWeekend ? 14 : 15;
  const spreadHours = isWeekend ? 7 : 5.5;
  const baseline = isWeekend ? 0.18 : 0.12;
  const amplitude = isWeekend ? 0.35 : 0.8;
  const distance = Math.min(Math.abs(hour - peakHour), 24 - Math.abs(hour - peakHour));
  const curve = Math.exp(-(distance * distance) / (2 * spreadHours * spreadHours));
  return Math.min(1, baseline + amplitude * curve);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export {
  DEFAULT_SNAPSHOT_POLICY,
  SNAPSHOT_HISTORY_RANGE_MS,
  clamp01,
  diurnalLoadFactor,
  floorToInterval,
  getSnapshotRange,
  hashSeed,
  highUsageSnapshotTimes,
  isWithinSnapshotRange,
  mulberry32,
  regularSnapshotCount,
  regularSnapshotTimes,
  snapshotUsage,
};
export type { SnapshotRange };
