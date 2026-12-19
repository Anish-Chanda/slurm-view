// Jobs API contract. Timestamps are ISO strings; resource units are explicit.
// JOB_STATES is the normalized state vocabulary shared by server and client.
export const JOB_STATES = [
  'BOOT_FAIL',
  'CANCELLED',
  'COMPLETED',
  'DEADLINE',
  'FAILED',
  'NODE_FAIL',
  'OUT_OF_MEMORY',
  'PENDING',
  'PREEMPTED',
  'RUNNING',
  'SUSPENDED',
  'TIMEOUT',
  'UNKNOWN',
] as const;

export type JobState = (typeof JOB_STATES)[number];

// Terminal states are all recognized states in which Slurm has stopped the job.
// UNKNOWN does not prove termination, and active states are not terminal.
export const UNSUCCESSFUL_TERMINAL_JOB_STATES = [
  'BOOT_FAIL',
  'CANCELLED',
  'DEADLINE',
  'FAILED',
  'NODE_FAIL',
  'OUT_OF_MEMORY',
  'PREEMPTED',
  'TIMEOUT',
] as const satisfies readonly JobState[];

export const TERMINAL_JOB_STATES = [
  'COMPLETED',
  ...UNSUCCESSFUL_TERMINAL_JOB_STATES,
] as const satisfies readonly JobState[];

// These flags mean Slurm has not finished recording the job's final outcome.
export const NON_FINAL_JOB_STATE_FLAGS = [
  'COMPLETING',
  'REQUEUED',
  'REQUEUE_FED',
  'REQUEUE_HOLD',
] as const;

const TERMINAL_JOB_STATE_SET: ReadonlySet<string> = new Set(TERMINAL_JOB_STATES);
const UNSUCCESSFUL_TERMINAL_JOB_STATE_SET: ReadonlySet<string> = new Set(
  UNSUCCESSFUL_TERMINAL_JOB_STATES
);

export function isTerminalJobState(state: JobState): boolean {
  return TERMINAL_JOB_STATE_SET.has(state);
}

export function isUnsuccessfulTerminalJobState(state: JobState): boolean {
  return UNSUCCESSFUL_TERMINAL_JOB_STATE_SET.has(state);
}

export type TimeLimitDto = { kind: 'finite'; seconds: number } | { kind: 'infinite' } | null;

export interface GpuBreakdownDto {
  total: number;
  byType: Record<string, number>;
}

export interface RequestedResourcesDto {
  cpus: number | null;
  memoryMiB: number | null;
  nodes: number | null;
  gpus: GpuBreakdownDto;
}

export interface AllocatedResourcesDto extends RequestedResourcesDto {
  nodes: number | null;
}

export interface JobDto {
  id: string;
  jobId: string;
  arrayJobId: string | null;
  arrayTaskId: string | null;
  partition: string | null;
  name: string | null;
  user: string | null;
  account: string | null;
  qos: string | null;
  state: JobState;
  stateFlags: string[];
  stateReason: string | null;
  timeLimit: TimeLimitDto;
  submitTime: string | null;
  eligibleTime: string | null;
  startTime: string | null;
  endTime: string | null;
  priority: number | null;
  taskCount: number | null;
  cpusPerTask: number | null;
  constraints: string | null;
  reservation: string | null;
  nodeCount: number | null;
  nodeExpression: string | null;
  requested: RequestedResourcesDto;
  allocated: AllocatedResourcesDto;
  workdir: string | null;
  command: string | null;
  stdoutPath: string | null;
  stderrPath: string | null;
  dependency: string | null;
  exitCode: string | null;
  derivedExitCode: string | null;
  wckey: string | null;
  batchHost: string | null;
  flags: string[];
}

// Queue responses stay small; the detail endpoint loads one full job at a time.
export interface JobSummaryDto {
  id: string;
  partition: string | null;
  name: string | null;
  user: string | null;
  account: string | null;
  state: JobState;
  timeLimit: TimeLimitDto;
  submitTime: string | null;
  startTime: string | null;
  endTime: string | null;
  nodeCount: number | null;
  nodeExpression: string | null;
}

export interface JobsPaginationDto {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface JobsResponse {
  jobs: JobSummaryDto[];
  pagination: JobsPaginationDto;
  updatedAt: string;
}

export interface JobDetailsResponse {
  job: JobDto;
  arrayThrottle: number | null;
  arrayOverview: ArrayOverviewDto | null;
  updatedAt: string;
}

export interface ArrayPendingReasonDto {
  reason: string | null;
  count: number;
}

// Live counts from the queue snapshot.
export interface ArrayOverviewDto {
  runningTasks: number;
  pendingTasks: number;
  pendingReasons: ArrayPendingReasonDto[];
}

export interface ArrayTaskDto {
  taskId: number;
  state: JobState;
  elapsedSeconds: number | null;
  nodeExpression: string | null;
  exitCode: string | null;
}

export interface ArrayTasksResponse {
  tasks: ArrayTaskDto[];
}

// Job IDs and array task IDs are valid; step suffixes are not.
export const CANONICAL_JOB_ID_PATTERN = /^[0-9]+(_[0-9]+)?$/;

export const JOBS_PAGE_DEFAULT = 1;
export const JOBS_PAGE_SIZE_DEFAULT = 20;
export const JOBS_PAGE_SIZE_MAX = 100;
