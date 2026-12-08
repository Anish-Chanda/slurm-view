import { JOBS_COMMAND_MAX_BUFFER_BYTES, JOBS_COMMAND_TIMEOUT_MS, fetchJobs, parseJobsStdout } from '../adapters/slurm/jobs.js';
import type { SlurmContext } from '../adapters/slurm/context.js';
import type { QueueJob } from '../models/queue-job.js';
import { TtlDataCache } from './ttl-data-cache.js';

// Replace the snapshot as one value, then filter and paginate it in memory.
interface JobSnapshot {
  jobs: readonly QueueJob[];
  byId: ReadonlyMap<string, QueueJob>;
  byArrayJobId: ReadonlyMap<string, readonly QueueJob[]>;
  capturedAt: Date;
}

// The TTL exceeds the poll interval slightly to absorb scheduling jitter.
const JOBS_TTL_MS = 60_000;
const JOBS_POLL_INTERVAL_MS = 30_000;

function createJobSnapshot(jobs: QueueJob[], capturedAt: Date = new Date()): JobSnapshot {
  const byId = new Map<string, QueueJob>();
  const siblings = new Map<string, QueueJob[]>();
  for (const job of jobs) {
    byId.set(job.id, job);
    if (job.arrayJobId !== null && job.arrayTaskId !== null) {
      const group = siblings.get(job.arrayJobId);
      if (group === undefined) {
        siblings.set(job.arrayJobId, [job]);
      } else {
        group.push(job);
      }
    }
  }
  return { jobs: [...jobs], byId, byArrayJobId: siblings, capturedAt };
}

interface JobsCacheOptions {
  ttlMs?: number;
}

class JobsCache {
  private readonly snapshots: TtlDataCache<JobSnapshot>;

  constructor(
    private readonly context: SlurmContext,
    options: JobsCacheOptions = {}
  ) {
    this.snapshots = new TtlDataCache<JobSnapshot>(
      options.ttlMs ?? JOBS_TTL_MS,
      (signal, refresh) => this.load(signal, refresh),
      !context.shared
    );
  }

  getOrLoad(options: { signal?: AbortSignal } = {}): Promise<JobSnapshot> {
    return this.snapshots.getOrLoad(options);
  }

  refresh(options: { signal?: AbortSignal } = {}): Promise<JobSnapshot> {
    return this.snapshots.refresh(options);
  }

  peek(): JobSnapshot | undefined {
    return this.snapshots.peek();
  }

  invalidate(): void {
    this.snapshots.invalidate();
  }

  private async load(signal?: AbortSignal, refresh = false): Promise<JobSnapshot> {
    if (this.context.shared) {
      const result = await this.context.shared.read('jobs', '', {
        signal,
        timeoutMs: JOBS_COMMAND_TIMEOUT_MS,
        maxBufferBytes: JOBS_COMMAND_MAX_BUFFER_BYTES,
      }, refresh, this.context.snapshotMs);
      return createJobSnapshot(parseJobsStdout(result.stdout), new Date(result.capturedAtMs));
    }
    const jobs = await fetchJobs(this.context, { signal });
    return createJobSnapshot(jobs);
  }
}

export { JOBS_POLL_INTERVAL_MS, JOBS_TTL_MS, JobsCache, createJobSnapshot };
export type { JobSnapshot, JobsCacheOptions };
