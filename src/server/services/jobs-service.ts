import { JOB_FILTER_FIELDS, uniqueFilterValues } from '../../shared/api/v1/job-filters.js';
import type { JobFilterCriteria } from '../../shared/api/v1/job-filters.js';
import type { JobSnapshot } from '../cache/jobs-cache.js';
import type { QueueJob } from '../models/queue-job.js';

interface JobsSource {
  getOrLoad(options?: { signal?: AbortSignal }): Promise<JobSnapshot>;
}

interface JobsFilter extends JobFilterCriteria {
  userExact?: string;
}

interface PaginationInput {
  page: number;
  pageSize: number;
}

interface Pagination extends PaginationInput {
  totalItems: number;
  totalPages: number;
}

interface JobsResult {
  jobs: QueueJob[];
  pagination: Pagination;
  updatedAt: Date;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
}

function matchesWildcard(value: string, pattern: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => escapeRegExp(part))
    .join('.*');
  return new RegExp(`^${source}$`, 'i').test(value);
}

function equals(value: string | null, filter: string): boolean {
  return value !== null && value === filter.trim();
}

function equalsIgnoreCase(value: string | null, filter: string): boolean {
  return value !== null && value.toLowerCase() === filter.trim().toLowerCase();
}

function containsIgnoreCase(value: string | null, filter: string): boolean {
  return value !== null && value.toLowerCase().includes(filter.trim().toLowerCase());
}

function containsOrWildcard(value: string | null, filter: string): boolean {
  if (value === null) {
    return false;
  }
  const trimmed = filter.trim();
  if (trimmed.includes('*')) {
    return matchesWildcard(value, trimmed);
  }
  return containsIgnoreCase(value, trimmed);
}

const fieldMatchers = {
  id: equals,
  partition: equalsIgnoreCase,
  name: containsOrWildcard,
  user: containsIgnoreCase,
  account: containsIgnoreCase,
  state: equals,
  stateReason: containsOrWildcard,
};

function applyJobsFilter(jobs: readonly QueueJob[], filter: JobsFilter): QueueJob[] {
  const activeFields = JOB_FILTER_FIELDS.flatMap((field) => {
    const values = uniqueFilterValues(field, (filter[field] ?? []).filter((value) => value.trim() !== ''));
    return values.length > 0 ? [{ field, values, matches: fieldMatchers[field] }] : [];
  });
  const username = filter.userExact?.trim();
  return jobs.filter((job) =>
    (!username || equals(job.user, username)) &&
    activeFields.every(({ field, values, matches }) => values.some((value) => matches(job[field], value)))
  );
}

class JobsService {
  constructor(private readonly source: JobsSource) {}

  async findSnapshotJobById(id: string): Promise<QueueJob | null> {
    const snapshot = await this.source.getOrLoad();
    return snapshot.byId.get(id) ?? null;
  }

  async listJobs(filter: JobsFilter, pagination: PaginationInput): Promise<JobsResult> {
    const snapshot = await this.source.getOrLoad();
    const filtered = applyJobsFilter(snapshot.jobs, filter);
    const totalItems = filtered.length;
    const totalPages = Math.ceil(totalItems / pagination.pageSize);
    const start = (pagination.page - 1) * pagination.pageSize;
    return {
      jobs: filtered.slice(start, start + pagination.pageSize),
      pagination: {
        page: pagination.page,
        pageSize: pagination.pageSize,
        totalItems,
        totalPages,
      },
      updatedAt: snapshot.capturedAt,
    };
  }
}

export { JobsService, applyJobsFilter };
export type { JobsFilter, JobsResult, JobsSource, Pagination, PaginationInput };
