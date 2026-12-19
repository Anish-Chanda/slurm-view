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

type ValueMatcher = (value: string | null) => boolean;

function exactMatcher(filter: string): ValueMatcher {
  return (value) => value === filter;
}

function caseInsensitiveExactMatcher(filter: string): ValueMatcher {
  const needle = filter.toLowerCase();
  return (value) => value !== null && value.toLowerCase() === needle;
}

function substringMatcher(filter: string): ValueMatcher {
  const needle = filter.toLowerCase();
  return (value) => value !== null && value.toLowerCase().includes(needle);
}

function substringOrWildcardMatcher(filter: string): ValueMatcher {
  if (!filter.includes('*')) return substringMatcher(filter);
  const source = filter.split('*').map(escapeRegExp).join('.*');
  const pattern = new RegExp(`^${source}$`, 'i');
  return (value) => value !== null && pattern.test(value);
}

const prepareFieldMatcher = {
  id: exactMatcher,
  partition: caseInsensitiveExactMatcher,
  name: substringOrWildcardMatcher,
  user: substringMatcher,
  account: substringMatcher,
  state: exactMatcher,
  stateReason: substringOrWildcardMatcher,
};

function applyJobsFilter(jobs: readonly QueueJob[], filter: JobsFilter): QueueJob[] {
  const activeFields = JOB_FILTER_FIELDS.flatMap((field) => {
    const values = uniqueFilterValues(field, (filter[field] ?? []).map((value) => value.trim()).filter(Boolean));
    return values.length > 0 ? [{ field, matchers: values.map(prepareFieldMatcher[field]) }] : [];
  });
  const username = filter.userExact?.trim();
  return jobs.filter((job) =>
    (!username || job.user === username) &&
    activeFields.every(({ field, matchers }) => matchers.some((matches) => matches(job[field])))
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
