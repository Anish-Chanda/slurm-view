// Fetch a job's detail-page and pending-analysis data, including requested
// resources, dependencies, and array limits missing from the queue snapshot.
import { z } from 'zod';
import { schedulerRunner } from './context.js';
import type { SlurmContext, SlurmRunFn } from './context.js';
import { describeNotice, normalizeSlurmNumber, slurmNumericSchema, slurmNoticeSchema } from './schemas/common.js';
import { rawJobSchema } from './schemas/jobs.js';
import type { RawJob } from './schemas/jobs.js';
import type { SupportedDataParser } from './parser-version.js';
import { normalizeJob } from './job-normalizer.js';
import type { Job } from '../../models/job.js';
import type { QueueJob } from '../../models/queue-job.js';
import { SlurmUpstreamError, UpstreamInvalidError, summarizeZodIssues } from './errors.js';
import { parseMemoryToMiB } from './tres.js';
import { canonicalJobIdSchema } from '../../validation/job-id.js';

const TARGETED_JOB_COMMAND_TIMEOUT_MS = 15_000;
const TARGETED_JOB_COMMAND_MAX_BUFFER_BYTES = 4 * 1024 * 1024;

// These additional fields are used by pending analysis. Their scontrol JSON
// names vary by parser generation, so common aliases are accepted; missing
// fields remain null.
const rawTargetedJobSchema = rawJobSchema.extend({
  sched_nodes: z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).nullish(),
  sched_nodelist: z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).nullish(),
  req_nodes: z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).nullish(),
  req_nodelist: z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).nullish(),
  array_throttle: slurmNumericSchema.nullish(),
  min_memory_node: slurmNumericSchema.nullish(),
  min_memory_cpu: slurmNumericSchema.nullish(),
  min_memory_per_cpu: slurmNumericSchema.nullish(),
  min_memory_per_gpu: slurmNumericSchema.nullish(),
  num_nodes: slurmNumericSchema.nullish(),
  user_id: slurmNumericSchema.nullish(),
  begin_time: slurmNumericSchema.nullish(),
});

type RawTargetedJob = z.infer<typeof rawTargetedJobSchema>;

const targetedJobResponseEnvelopeSchema = z.object({
  jobs: z.array(rawTargetedJobSchema),
  meta: z.unknown().optional(),
  errors: z.array(slurmNoticeSchema).nullish(),
  warnings: z.array(slurmNoticeSchema).nullish(),
  last_update: z.unknown().optional(),
});

interface TargetedJob {
  readonly job: Job;
  readonly schedNodeList: string | null;
  readonly reqNodeList: string | null;
  readonly arrayThrottle: number | null;
  // Combined memory value used by limit analyzers.
  readonly minMemoryMiB: number | null;
  readonly memory: MemoryRequirement;
  readonly requestedNodes: number | null;
  readonly capturedAt: Date;
}

interface FetchTargetedJobOptions {
  readonly signal?: AbortSignal;
  readonly liveJob?: QueueJob | null;
}

// Slurm supports mutually exclusive --mem, --mem-per-cpu, and --mem-per-gpu
// modes. Resource-fit analysis uses this mode instead of minMemoryMiB.
type MemoryRequirement =
  | { kind: 'perNode'; memoryMiB: number }
  | { kind: 'perCpu'; memoryMiB: number }
  | { kind: 'perGpu'; memoryMiB: number }
  | { kind: 'unknown'; memoryMiB: number | null };

function cleanText(input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  return trimmed.length > 0 && trimmed !== '(null)' ? trimmed : null;
}

function joinNodeList(input: RawTargetedJob[keyof RawTargetedJob]): string | null {
  if (typeof input === 'string') {
    return cleanText(input);
  }
  if (Array.isArray(input)) {
    const parts = input
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0 && entry !== '(null)');
    return parts.length > 0 ? parts.join(',') : null;
  }
  return null;
}

function normalizeThrottleText(input: unknown): number | null {
  if (input === null || input === undefined) {
    return null;
  }
  const text = String(input).trim();
  if (text.length === 0 || text.toUpperCase() === 'N/A' || text.toUpperCase() === 'UNKNOWN') {
    return null;
  }
  // scontrol reports throttle inside ArrayTaskId as "1-10%2".
  const percentMatch = text.match(/%\s*(\d+)\s*$/);
  const candidate = percentMatch?.[1] ?? text;
  const parsed = Number(candidate);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return Math.floor(parsed);
}

function normalizeThrottleNumeric(input: unknown, arrayTaskId: string | null): number | null {
  if (input !== null && input !== undefined) {
    const text = String(
      typeof input === 'object'
        ? (input as { number?: unknown }).number ?? ''
        : input
    ).trim();
    if (text.length > 0 && text !== '-1' && text.toUpperCase() !== 'N/A') {
      const parsed = Number(text);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
      if (Number.isFinite(parsed) && parsed === 0) {
        return null; // 0 = no throttle limit.
      }
    }
  }
  return normalizeThrottleText(arrayTaskId);
}

function normalizeMinMemoryValue(candidate: unknown): number | null {
  if (candidate === null || candidate === undefined) {
    return null;
  }
  if (typeof candidate === 'number') {
    return Number.isFinite(candidate) && candidate > 0 ? Math.round(candidate) : null;
  }
  if (typeof candidate === 'string') {
    const parsed = parseMemoryToMiB(candidate);
    return parsed !== null && parsed > 0 ? parsed : null;
  }
  if (typeof candidate === 'object') {
    const inner = (candidate as { number?: unknown }).number;
    if (typeof inner === 'number') {
      return Number.isFinite(inner) && inner > 0 ? Math.round(inner) : null;
    }
    if (typeof inner === 'string') {
      const parsed = parseMemoryToMiB(inner);
      return parsed !== null && parsed > 0 ? parsed : null;
    }
  }
  return null;
}

function normalizeMemoryRequirement(
  raw: RawTargetedJob,
  requestedMemoryMiB: number | null
): MemoryRequirement {
  // Each Slurm submission uses one memory mode.
  const perNode = normalizeMinMemoryValue(raw.min_memory_node ?? null);
  if (perNode !== null) {
    return { kind: 'perNode', memoryMiB: perNode };
  }
  const perCpu = normalizeMinMemoryValue(raw.min_memory_cpu ?? null)
    ?? normalizeMinMemoryValue(raw.min_memory_per_cpu ?? null);
  if (perCpu !== null) {
    return { kind: 'perCpu', memoryMiB: perCpu };
  }
  const perGpu = normalizeMinMemoryValue(raw.min_memory_per_gpu ?? null);
  if (perGpu !== null) {
    return { kind: 'perGpu', memoryMiB: perGpu };
  }
  return { kind: 'unknown', memoryMiB: requestedMemoryMiB };
}

function normalizeMinMemoryMiB(raw: RawTargetedJob, requestedMemoryMiB: number | null): number | null {
  // Limit analyzers need one combined amount; resource-fit analysis uses the
  // mode-specific `memory` field instead.
  for (const candidate of [raw.min_memory_node, raw.min_memory_cpu, raw.min_memory_per_cpu]) {
    const parsed = normalizeMinMemoryValue(candidate ?? null);
    if (parsed !== null) {
      return parsed;
    }
  }
  return requestedMemoryMiB;
}

function normalizeRequestedNodes(raw: RawTargetedJob, fallback: number | null): number | null {
  const { value } = normalizeSlurmNumber(raw.num_nodes ?? null);
  if (value !== null && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return fallback;
}

function toTargetedJob(raw: RawTargetedJob, capturedAt: Date): TargetedJob {
  const job = normalizeJob(raw as RawJob);
  const schedNodeList =
    joinNodeList(raw.sched_nodes ?? null) ?? joinNodeList(raw.sched_nodelist ?? null);
  const reqNodeList =
    joinNodeList(raw.req_nodes ?? null) ?? joinNodeList(raw.req_nodelist ?? null);
  // A dedicated array_throttle key is preferred when present.
  const arrayTaskRaw =
    typeof raw.array_task_id === 'string' ? raw.array_task_id : null;
  const fromTaskId = normalizeThrottleText(arrayTaskRaw);
  const fromNumeric = normalizeThrottleNumeric(raw.array_throttle ?? null, null);
  return {
    job,
    schedNodeList,
    reqNodeList,
    arrayThrottle: fromNumeric ?? fromTaskId,
    minMemoryMiB: normalizeMinMemoryMiB(raw, job.requested.memoryMiB),
    memory: normalizeMemoryRequirement(raw, job.requested.memoryMiB),
    requestedNodes: normalizeRequestedNodes(raw, job.requested.nodes),
    capturedAt,
  };
}

function rawCanonicalId(raw: RawTargetedJob): string | null {
  const jobId = String(raw.job_id).trim();
  const arrayJob = normalizeSlurmNumber(raw.array_job_id ?? null).value;
  const arrayTask = normalizeSlurmNumber(raw.array_task_id ?? null).value;
  if (
    arrayJob !== null && Number.isInteger(arrayJob) && arrayJob > 0 &&
    arrayTask !== null && Number.isInteger(arrayTask) && arrayTask >= 0 &&
    !jobId.includes('_')
  ) {
    return `${Math.trunc(arrayJob)}_${Math.trunc(arrayTask)}`;
  }
  // ArrayTaskId may be a range ("1-10%2"). Only a single numeric task ID
  // identifies one exact task.
  if (typeof raw.array_task_id === 'string' && /^\d+$/.test(raw.array_task_id.trim()) && /^\d+$/.test(jobId)) {
    return `${jobId}_${raw.array_task_id.trim()}`;
  }
  return jobId.length > 0 ? jobId : null;
}

function isArrayPlaceholder(raw: RawTargetedJob, arrayJobId: string): boolean {
  const rawJobId = String(raw.job_id).trim();
  const rawArrayJobId = normalizeSlurmNumber(raw.array_job_id ?? null).value;
  const rawArrayTaskId = raw.array_task_id ?? null;
  const taskIdUnset =
    rawArrayTaskId === null ||
    (typeof rawArrayTaskId === 'object' &&
      (rawArrayTaskId as { set?: unknown }).set === false);

  return (
    rawJobId === arrayJobId &&
    rawArrayJobId !== null &&
    Number.isInteger(rawArrayJobId) &&
    String(Math.trunc(rawArrayJobId)) === arrayJobId &&
    taskIdUnset
  );
}

function toPendingArrayTask(
  raw: RawTargetedJob,
  liveJob: QueueJob,
  capturedAt: Date
): TargetedJob {
  const targeted = toTargetedJob(raw, capturedAt);
  const job = targeted.job;

  return {
    ...targeted,
    job: {
      ...job,
      id: liveJob.id,
      jobId: liveJob.jobId,
      arrayJobId: liveJob.arrayJobId,
      arrayTaskId: liveJob.arrayTaskId,
      partition: liveJob.partition ?? job.partition,
      name: liveJob.name ?? job.name,
      user: liveJob.user ?? job.user,
      account: liveJob.account ?? job.account,
      qos: liveJob.qos ?? job.qos,
      state: liveJob.state,
      stateFlags: liveJob.stateFlags,
      stateReason: liveJob.stateReason,
      timeLimit: liveJob.timeLimit ?? job.timeLimit,
      submitTime: liveJob.submitTime ?? job.submitTime,
      startTime: liveJob.startTime,
      endTime: liveJob.endTime,
      priority: liveJob.priority ?? job.priority,
      nodeCount: liveJob.nodeCount,
      nodeExpression: liveJob.nodeExpression,
      allocated: liveJob.allocated,
      exitCode: liveJob.exitCode,
    },
  };
}

function resolvePendingArrayPlaceholder(
  jobs: readonly RawTargetedJob[],
  jobId: string,
  liveJob: QueueJob | null,
  capturedAt: Date
): TargetedJob | null {
  if (
    liveJob === null ||
    liveJob.id !== jobId ||
    liveJob.state !== 'PENDING' ||
    liveJob.arrayJobId === null ||
    liveJob.arrayTaskId === null
  ) {
    return null;
  }

  const arrayJobId = liveJob.arrayJobId;
  const placeholder = jobs.find((entry) => isArrayPlaceholder(entry, arrayJobId)) ?? null;
  return placeholder === null ? null : toPendingArrayTask(placeholder, liveJob, capturedAt);
}

function parseTargetedJobStdout(
  parser: SupportedDataParser,
  stdout: string,
  jobId: string,
  liveJob: QueueJob | null = null
): TargetedJob | null {
  void parser;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    throw new UpstreamInvalidError(
      `scontrol returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  // Pending-specific fields are optional, so the same schema covers every
  // parser generation.
  const envelope = targetedJobResponseEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    throw new UpstreamInvalidError(
      `scontrol response failed validation: ${summarizeZodIssues(envelope.error.issues)}`
    );
  }
  if (envelope.data.errors && envelope.data.errors.length > 0) {
    throw new SlurmUpstreamError(envelope.data.errors.map(describeNotice));
  }
  if (envelope.data.warnings && envelope.data.warnings.length > 0) {
    console.warn(
      `[Slurm] scontrol warnings: ${envelope.data.warnings.map(describeNotice).join('; ')}`
    );
  }
  const capturedAt = new Date();
  // The returned canonical ID must match the request, not the array master.
  const match = envelope.data.jobs.find((entry) => rawCanonicalId(entry) === jobId) ?? null;
  if (match === null) {
    return resolvePendingArrayPlaceholder(envelope.data.jobs, jobId, liveJob, capturedAt);
  }
  return toTargetedJob(match, capturedAt);
}

// Null means Slurm reports no such job (the service maps it to 404).
async function fetchTargetedJob(
  context: SlurmContext,
  jobId: string,
  options: FetchTargetedJobOptions = {}
): Promise<TargetedJob | null> {
  const parsed = canonicalJobIdSchema.safeParse(jobId);
  if (!parsed.success) {
    throw new UpstreamInvalidError(`Invalid job ID: ${jobId}`);
  }
  const run: SlurmRunFn = schedulerRunner(context, 'job', parsed.data);
  const { stdout } = await run('scontrol', [`--json=${context.parser}`, 'show', 'job', parsed.data], {
    timeoutMs: TARGETED_JOB_COMMAND_TIMEOUT_MS,
    maxBufferBytes: TARGETED_JOB_COMMAND_MAX_BUFFER_BYTES,
    signal: options.signal,
  });
  return parseTargetedJobStdout(context.parser, stdout, parsed.data, options.liveJob ?? null);
}

export {
  TARGETED_JOB_COMMAND_MAX_BUFFER_BYTES,
  TARGETED_JOB_COMMAND_TIMEOUT_MS,
  fetchTargetedJob,
  parseTargetedJobStdout,
};
export type { MemoryRequirement, RawTargetedJob, TargetedJob };
