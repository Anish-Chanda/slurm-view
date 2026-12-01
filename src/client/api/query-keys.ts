import { JOBS_PAGE_DEFAULT, JOBS_PAGE_SIZE_DEFAULT } from '../../shared/api/v1/jobs.ts';
import type { JobState } from '../../shared/api/v1/jobs.ts';

interface JobsListInput {
  page: number;
  pageSize: number;
  id?: string;
  partition?: string;
  name?: string;
  user?: string;
  account?: string;
  state?: JobState;
  stateReason?: string;
}

function jobsListKey(input: JobsListInput): readonly unknown[] {
  const { page, pageSize, id, partition, name, user, account, state, stateReason } = input;
  return [
    'jobs',
    'list',
    {
      page,
      pageSize,
      ...(id !== undefined ? { id } : {}),
      ...(partition !== undefined ? { partition } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(user !== undefined ? { user } : {}),
      ...(account !== undefined ? { account } : {}),
      ...(state !== undefined ? { state } : {}),
      ...(stateReason !== undefined ? { stateReason } : {}),
    },
  ];
}

const jobsKeys = {
  all: ['jobs'] as const,
  list: jobsListKey,
  detail: (id: string) => ['jobs', 'detail', { id }] as const,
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

// UI settings are effectively immutable for the lifetime of the server:
// fetch once and cache indefinitely (staleTime: Infinity at the call
// site). The frontend holds no copy of the admin defaults.
const uiSettingsKeys = {
  all: ['ui-settings'] as const,
  detail: ['ui-settings', 'detail'] as const,
};

// The rack layout only changes when a site admin edits config.d/topology.yaml
// and restarts; node state inside it still polls like the rest of the app
// (see topologyKeys usage at the call site), so this key has no parameters.
// The Snapshot tab (features.snapshotHistory) does not refetch under a
// different key — it derives a synthesized past view from this same live
// query client-side; see dummy-snapshot-history.ts.
const topologyKeys = {
  all: ['topology'] as const,
  detail: ['topology', 'detail'] as const,
};

export { JOBS_PAGE_DEFAULT, JOBS_PAGE_SIZE_DEFAULT, efficiencyKeys, jobsKeys, partitionKeys, pendingAnalysisKeys, statsKeys, topologyKeys, uiSettingsKeys };
export type { JobsListInput };
