import { JOBS_PAGE_DEFAULT, JOBS_PAGE_SIZE_DEFAULT } from '../../shared/api/v1/jobs.ts';
import { JOB_FILTER_FIELDS, sortedFilterValueKeys } from '../../shared/api/v1/job-filters.ts';
import type { JobFilterCriteria, JobFilterField } from '../../shared/api/v1/job-filters.ts';

interface JobsListInput extends JobFilterCriteria {
  page: number;
  pageSize: number;
  myJobs?: boolean;
}

function jobsListKey(input: JobsListInput): readonly unknown[] {
  const { page, pageSize, myJobs } = input;
  const criteria: Partial<Record<JobFilterField, string[]>> = {};
  for (const field of JOB_FILTER_FIELDS) {
    const values = sortedFilterValueKeys(field, input[field]);
    if (values.length > 0) criteria[field] = values;
  }
  return [
    'jobs',
    'list',
    {
      page,
      pageSize,
      ...criteria,
      ...(myJobs === true ? { myJobs } : {}),
    },
  ];
}

const jobsKeys = {
  all: ['jobs'] as const,
  list: jobsListKey,
  detail: (id: string) => ['jobs', 'detail', { id }] as const,
  array: (arrayJobId: string) => ['jobs', 'array', { arrayJobId }] as const,
};

const efficiencyKeys = {
  all: ['efficiency'] as const,
  detail: (id: string) => ['efficiency', 'detail', { id }] as const,
};

function statsDetailKey(partition: string | null): readonly unknown[] {
  return ['stats', 'detail', { partition }];
}

const statsKeys = {
  all: ['stats'] as const,
  detail: statsDetailKey,
};

const partitionKeys = {
  all: ['partitions'] as const,
  list: ['partitions', 'list'] as const,
};

const pendingAnalysisKeys = {
  all: ['pending-analysis'] as const,
  detail: (id: string) => ['pending-analysis', 'detail', { id }] as const,
};

// Server UI settings are immutable for the process lifetime and cached with
// staleTime: Infinity.
const uiSettingsKeys = {
  all: ['ui-settings'] as const,
  detail: ['ui-settings', 'detail'] as const,
};

export { JOBS_PAGE_DEFAULT, JOBS_PAGE_SIZE_DEFAULT, efficiencyKeys, jobsKeys, partitionKeys, pendingAnalysisKeys, statsKeys, uiSettingsKeys };
export type { JobsListInput };
