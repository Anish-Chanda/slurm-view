import {
  JOB_STATES,
  TERMINAL_JOB_STATES,
  isTerminalJobState,
  isUnsuccessfulTerminalJobState,
} from '../../shared/api/v1/jobs.js';

// Client and server use the state vocabulary defined by the shared v1 contract.
const JOB_BASE_STATES = JOB_STATES;

type JobBaseState = (typeof JOB_BASE_STATES)[number];

const JOB_STATE_FLAGS = [
  'COMPLETING',
  'CONFIGURING',
  'EXPEDITING',
  'LAUNCH_FAILED',
  'POWER_UP_NODE',
  'RECONFIG_FAIL',
  'REQUEUED',
  'REQUEUE_FED',
  'REQUEUE_HOLD',
  'RESIZING',
  'RESV_DEL_HOLD',
  'REVOKED',
  'SIGNALING',
  'SPECIAL_EXIT',
  'STAGE_OUT',
  'STOPPED',
  'UPDATE_DB',
] as const;

type JobStateFlag = (typeof JOB_STATE_FLAGS)[number];

type TimeLimit = { kind: 'finite'; seconds: number } | { kind: 'infinite' } | null;

interface GpuRequest {
  total: number;
  byType: Record<string, number>;
}

interface JobResources {
  cpus: number | null;
  memoryMiB: number | null;
  nodes: number | null;
  gpus: GpuRequest;
}

interface AllocatedJobResources extends JobResources {
  nodes: number | null;
  // Whether Slurm reported GPU allocation data. If it did not, GPU usage is
  // unknown rather than zero.
  readonly gpuPresent: boolean;
}

interface Job {
  // Array tasks use "<arrayJobId>_<arrayTaskId>"; other jobs use the Slurm job id.
  readonly id: string;
  readonly jobId: string;
  readonly arrayJobId: string | null;
  readonly arrayTaskId: string | null;
  readonly partition: string | null;
  readonly name: string | null;
  readonly user: string | null;
  readonly account: string | null;
  readonly qos: string | null;
  readonly state: JobBaseState;
  readonly stateFlags: readonly string[];
  readonly stateReason: string | null;
  readonly timeLimit: TimeLimit;
  readonly submitTime: Date | null;
  readonly eligibleTime: Date | null;
  readonly startTime: Date | null;
  readonly endTime: Date | null;
  readonly priority: number | null;
  readonly taskCount: number | null;
  readonly cpusPerTask: number | null;
  readonly constraints: string | null;
  readonly reservation: string | null;
  readonly nodeCount: number | null;
  readonly nodeExpression: string | null;
  readonly requested: JobResources;
  readonly allocated: AllocatedJobResources;
  readonly workdir: string | null;
  readonly command: string | null;
  readonly stdoutPath: string | null;
  readonly stderrPath: string | null;
  readonly dependency: string | null;
  readonly exitCode: string | null;
  readonly derivedExitCode: string | null;
  readonly wckey: string | null;
  readonly batchHost: string | null;
  readonly flags: readonly string[];
}

export type {
  AllocatedJobResources,
  GpuRequest,
  Job,
  JobBaseState,
  JobResources,
  JobStateFlag,
  TimeLimit,
};
export {
  JOB_BASE_STATES,
  JOB_STATE_FLAGS,
  TERMINAL_JOB_STATES,
  isTerminalJobState,
  isUnsuccessfulTerminalJobState,
};
