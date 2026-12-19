import type { JobsResponse } from '../../shared/api/v1/jobs.ts';
import { JOB_FILTER_FIELDS } from '../../shared/api/v1/job-filters.ts';
import { apiUrl } from './base.ts';
import { fetchJson } from './client.ts';
import type { JobsListInput } from './query-keys.ts';

function fetchJobs(input: JobsListInput, options: { signal?: AbortSignal } = {}): Promise<JobsResponse> {
  const params = new URLSearchParams();
  params.set('page', String(input.page));
  params.set('pageSize', String(input.pageSize));
  for (const field of JOB_FILTER_FIELDS) {
    for (const value of input[field] ?? []) params.append(field, value);
  }
  if (input.myJobs === true) params.set('myJobs', 'true');
  return fetchJson<JobsResponse>(apiUrl(`jobs?${params.toString()}`), options);
}

export { fetchJobs };
