import type { CpuStatsDto, GpuStatsDto, GpuTypeStatsDto, MemoryStatsDto, StatsResponse } from '../../../shared/api/v1/stats.ts';
import { clamp01, diurnalLoadFactor, hashSeed, mulberry32 } from '../snapshot/snapshot-time.ts';

// Cluster-wide utilization half of the client-side snapshot-history demo;
// see ../snapshot/snapshot-time.ts for the shared window/PRNG/diurnal-curve
// primitives and ../racks/dummy-snapshot-history.ts for the per-node
// equivalent that feeds Node Status. Both read the same `diurnalLoadFactor`
// shape so scrubbing to the same instant tells a consistent story across
// sections, even though there's no real historical record behind either.

// CPU, memory, and each GPU type get their own seeded jitter (rather than
// one shared cluster-wide figure) so the three cards don't move in lockstep
// — closer to how a real cluster's resources actually behave somewhat
// independently of each other.
function utilizationAt(seed: string, dayFactor: number): { utilization: number; random: () => number } {
  const random = mulberry32(hashSeed(seed));
  const utilization = clamp01(dayFactor + (random() - 0.5) * 0.3);
  return { utilization, random };
}

// Scales the low/medium/high load buckets to the new allocated-CPU total,
// keeping their relative proportions. Any rounding overshoot is trimmed
// from the high bucket; the chart's own unclassified-remainder logic
// (chart-data.ts) absorbs any undershoot, so this doesn't need to be exact.
function scaleLoadGroups(
  loadGroups: CpuStatsDto['loadGroups'],
  oldAllocated: number,
  newAllocated: number
): CpuStatsDto['loadGroups'] {
  if (oldAllocated <= 0 || newAllocated <= 0) {
    return { low: 0, medium: 0, high: 0, unclassified: 0 };
  }
  const ratio = newAllocated / oldAllocated;
  const low = Math.round(loadGroups.low * ratio);
  const medium = Math.round(loadGroups.medium * ratio);
  let high = Math.round(loadGroups.high * ratio);
  const overshoot = low + medium + high - newAllocated;
  if (overshoot > 0) {
    high = Math.max(0, high - overshoot);
  }
  return { low, medium, high, unclassified: 0 };
}

function synthesizeCpu(cpu: CpuStatsDto, at: Date, dayFactor: number): CpuStatsDto {
  const { utilization } = utilizationAt(`cpu:${at.getTime()}`, dayFactor);
  const capacity = Math.max(0, cpu.configuredCpus - cpu.unavailableCpus);
  const allocatedCpus = Math.min(capacity, Math.round(capacity * utilization));
  const availableCpus = Math.max(0, capacity - allocatedCpus);
  const loadGroups = scaleLoadGroups(cpu.loadGroups, cpu.allocatedCpus, allocatedCpus);
  return { ...cpu, allocatedCpus, availableCpus, loadGroups };
}

function synthesizeMemory(memory: MemoryStatsDto, at: Date, dayFactor: number): MemoryStatsDto {
  const { utilization, random } = utilizationAt(`memory:${at.getTime()}`, dayFactor);
  const capacity = Math.max(0, memory.totalMiB - memory.unavailableMiB);
  const allocatedMiB = Math.min(capacity, Math.round(capacity * utilization));
  const unallocatedMiB = Math.max(0, capacity - allocatedMiB);
  const allocatedUsedMiB =
    memory.allocatedUsedMiB === null
      ? null
      : Math.min(allocatedMiB, Math.round(allocatedMiB * clamp01(utilization * (0.85 + random() * 0.3))));
  // freeMiB is OS-reported and informational only; approximated here as
  // what's left after the used and unavailable portions.
  const freeMiB =
    memory.freeMiB === null
      ? null
      : Math.max(0, memory.totalMiB - (allocatedUsedMiB ?? allocatedMiB) - memory.unavailableMiB);
  return { ...memory, allocatedMiB, unallocatedMiB, allocatedUsedMiB, freeMiB };
}

function synthesizeGpuType(stats: GpuTypeStatsDto, seed: string, dayFactor: number): GpuTypeStatsDto {
  const { utilization } = utilizationAt(seed, dayFactor);
  const capacity = Math.max(0, stats.total - stats.unavailable);
  const allocated = Math.min(capacity, Math.round(capacity * utilization));
  const available = Math.max(0, capacity - allocated);
  return { ...stats, allocated, available };
}

// Totals are the sum of the (independently jittered) per-type figures
// rather than their own separately computed utilization, so
// allocated + available + unavailable always equals gpu.total exactly —
// chart-data.ts's GPU breakdown relies on that invariant.
function synthesizeGpu(gpu: GpuStatsDto, at: Date, dayFactor: number): GpuStatsDto {
  const byType: Record<string, GpuTypeStatsDto> = {};
  let allocated = 0;
  let available = 0;
  Object.keys(gpu.byType)
    .sort()
    .forEach((name) => {
      const stats = gpu.byType[name];
      if (stats === undefined) {
        return;
      }
      const synthesized = synthesizeGpuType(stats, `gpu:${name}:${at.getTime()}`, dayFactor);
      byType[name] = synthesized;
      allocated += synthesized.allocated;
      available += synthesized.available;
    });
  return { ...gpu, allocated, available, byType };
}

// Builds a dummy past-snapshot StatsResponse from the live one already in
// hand. Totals (configuredCpus, totalMiB, gpu.total, per-type total) are
// identical to the live response — only the allocated/available split and
// `updatedAt` change.
function synthesizeSnapshotStats(live: StatsResponse, at: Date): StatsResponse {
  const dayFactor = diurnalLoadFactor(at);
  return {
    cpu: synthesizeCpu(live.cpu, at, dayFactor),
    memory: synthesizeMemory(live.memory, at, dayFactor),
    gpu: synthesizeGpu(live.gpu, at, dayFactor),
    updatedAt: at.toISOString(),
  };
}

export { synthesizeSnapshotStats };
