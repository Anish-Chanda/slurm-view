import {
  NON_FINAL_JOB_STATE_FLAGS,
  isTerminalJobState,
  isUnsuccessfulTerminalJobState,
} from './jobs.js';
import type { JobState } from './jobs.js';

// Efficiency API contract. Percentages are reported by seff; units are explicit.
export interface CpuEfficiencyDto {
  efficiencyPercent: number | null;
  utilizedSeconds: number | null;
  allocatedCoreSeconds: number | null;
}

export interface MemoryEfficiencyDto {
  efficiencyPercent: number | null;
  utilizedMiB: number | null;
  allocatedMiB: number | null;
}

export interface EfficiencyResponse {
  cpu: CpuEfficiencyDto;
  memory: MemoryEfficiencyDto;
  wallClockSeconds: number | null;
  updatedAt: string;
}

interface EfficiencyEligibilityResources {
  readonly cpus?: number | null;
  readonly memoryMiB?: number | null;
  readonly nodes?: number | null;
  readonly gpus?: { readonly total?: number | null } | null;
}

interface EfficiencyEligibilityJob {
  readonly state: JobState;
  readonly stateFlags?: readonly string[];
  readonly flags?: readonly string[];
  readonly startTime?: string | Date | null;
  readonly endTime?: string | Date | null;
  readonly allocated?: EfficiencyEligibilityResources | null;
}

const NON_FINAL_FLAG_SET: ReadonlySet<string> = new Set(NON_FINAL_JOB_STATE_FLAGS);

function hasNonFinalFlag(job: Pick<EfficiencyEligibilityJob, 'stateFlags' | 'flags'>): boolean {
  return [...(job.stateFlags ?? []), ...(job.flags ?? [])].some((flag) =>
    NON_FINAL_FLAG_SET.has(flag.trim().toUpperCase())
  );
}

function timestampMs(value: string | Date | null | undefined): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function isPositive(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function hasAllocationEvidence(allocated: EfficiencyEligibilityResources | null | undefined): boolean {
  if (!allocated) {
    return false;
  }
  return (
    isPositive(allocated.cpus) ||
    isPositive(allocated.memoryMiB) ||
    isPositive(allocated.nodes) ||
    isPositive(allocated.gpus?.total)
  );
}

// A nonzero recorded duration proves the job ran. Slurm 25.05.7 gives pending
// jobs cancelled before they start equal start and end timestamps, so a zero
// duration is not enough by itself. A real allocation distinguishes genuinely
// short-lived jobs from jobs that never left the queue.
function hasExecutionEvidence(job: EfficiencyEligibilityJob, startedAt: number): boolean {
  const endedAt = timestampMs(job.endTime);
  if (endedAt !== null && endedAt > startedAt) {
    return true;
  }
  return hasAllocationEvidence(job.allocated);
}

// Completed jobs always keep their existing efficiency behavior. Unsuccessful
// terminal jobs are eligible only when they actually executed; active,
// requeuing, boot-failure, and never-started jobs never request seff.
export function isEfficiencyEligibleJob(job: EfficiencyEligibilityJob): boolean {
  if (!isTerminalJobState(job.state) || hasNonFinalFlag(job)) {
    return false;
  }
  if (job.state === 'COMPLETED') {
    return true;
  }
  // A boot failure never ran the job, even when Slurm recorded a start time.
  if (job.state === 'BOOT_FAIL') {
    return false;
  }
  const startedAt = timestampMs(job.startTime);
  if (startedAt === null) {
    return false;
  }
  return hasExecutionEvidence(job, startedAt);
}

// Only call this for jobs that passed isEfficiencyEligibleJob; the note is
// about the job's terminal outcome, not about re-running eligibility rules.
export function requiresIncompleteAccountingNote(
  job: Pick<EfficiencyEligibilityJob, 'state'>
): boolean {
  return isUnsuccessfulTerminalJobState(job.state);
}
