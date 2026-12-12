import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useTable } from '@tanstack/react-table';
import { useCallback, useEffect, useMemo } from 'react';
import type { JobFilterPreset } from '../../../shared/api/v1/ui-settings.ts';
import { errorMessage } from '../../api/client.ts';
import { fetchJobs } from '../../api/jobs.ts';
import { fetchPartitions } from '../../api/partitions.ts';
import { fetchUiSettings } from '../../api/ui-settings.ts';
import { jobsKeys, partitionKeys, uiSettingsKeys } from '../../api/query-keys.ts';
import type { JobsListInput } from '../../api/query-keys.ts';
import { EmptyState } from '../../components/EmptyState.tsx';
import { ErrorPanel } from '../../components/ErrorPanel.tsx';
import { RefreshWarning } from '../../components/RefreshWarning.tsx';
import { columns, jobsTableFeatures } from './columns.tsx';
import { JobsFilters } from './JobsFilters.tsx';
import {
  EMPTY_FILTERS,
  applyPreset,
  filtersEqual,
  reconcilePreset,
  removePreset,
  updatePresetOwnership,
} from './filter-presets.ts';
import type { ActivePreset, JobsFilterValues } from './filter-presets.ts';
import { JobsPagination } from './JobsPagination.tsx';
import { JobsTable, JobsTableSkeleton } from './JobsTable.tsx';
import { dashboardSearchParams, readDashboardSearch } from './jobs-search.ts';

const NO_PRESETS: JobFilterPreset[] = [];

function toQueryInput(filters: JobsFilterValues, page: number, pageSize: number): JobsListInput {
  return {
    page,
    pageSize,
    ...(filters.id !== '' ? { id: filters.id } : {}),
    ...(filters.partition !== '' ? { partition: filters.partition } : {}),
    ...(filters.name !== '' ? { name: filters.name } : {}),
    ...(filters.user !== '' ? { user: filters.user } : {}),
    ...(filters.account !== '' ? { account: filters.account } : {}),
    ...(filters.state !== '' ? { state: filters.state } : {}),
    ...(filters.stateReason !== '' ? { stateReason: filters.stateReason } : {}),
    ...(filters.myJobs ? { myJobs: true } : {}),
  };
}

function queryUsesMyJobs(queryKey: readonly unknown[] | undefined): boolean {
  const input = queryKey?.[2];
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as { myJobs?: unknown }).myJobs === true
  );
}

function MyJobsUnavailableNotice({ onRemove }: { onRemove: () => void }) {
  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800"
    >
      <p className="font-medium">My Jobs is unavailable</p>
      <p className="mt-1">
        My Jobs is unavailable on this deployment. Remove the My Jobs filter to view the job
        queue.
      </p>
      <button
        type="button"
        className="mt-3 rounded bg-amber-600 px-3 py-1.5 text-white hover:bg-amber-700"
        onClick={onRemove}
      >
        Clear My Jobs filter
      </button>
    </div>
  );
}

function JobsSection() {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate();
  const { filters, page, pageSize, activePreset: bookmarkedPreset } = useMemo(
    () => readDashboardSearch(search), [search]
  );

  const commitSearch = useCallback(
    (nextFilters: JobsFilterValues, nextPage: number, nextPageSize: number, preset?: ActivePreset) => {
      void navigate({
        to: '/',
        search: dashboardSearchParams(nextFilters, nextPage, nextPageSize, preset),
        replace: true,
      });
    },
    [navigate]
  );

  const queryInput = useMemo(() => toQueryInput(filters, page, pageSize), [filters, page, pageSize]);

  const partitionsQuery = useQuery({
    queryKey: partitionKeys.list,
    queryFn: ({ signal }) => fetchPartitions({ signal }),
    staleTime: 600_000,
  });

  // View settings are fixed for the server lifetime and cached indefinitely.
  const uiSettingsQuery = useQuery({
    queryKey: uiSettingsKeys.detail,
    queryFn: ({ signal }) => fetchUiSettings({ signal }),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const myJobsAvailable = uiSettingsQuery.data?.filters?.myJobs?.available === true;
  const myJobsUnavailable =
    filters.myJobs && uiSettingsQuery.data !== undefined && !myJobsAvailable;
  const presets = uiSettingsQuery.isSuccess
    ? uiSettingsQuery.data.filters?.presets ?? NO_PRESETS
    : undefined;
  const activePreset = useMemo(
    () => reconcilePreset(bookmarkedPreset, filters, presets),
    [bookmarkedPreset, filters, presets]
  );
  const presetDefinition = presets?.find(({ id }) => id === activePreset?.id);
  const presetGroup = presetDefinition && activePreset ? {
    ...activePreset,
    label: presetDefinition.label,
    edited: activePreset.fields.length < Object.keys(presetDefinition.filters).length,
  } : undefined;

  function handleFiltersChange(next: JobsFilterValues) {
    if (activePreset && filtersEqual(filters, next)) return;
    commitSearch(next, 1, pageSize, updatePresetOwnership(activePreset, filters, next));
  }

  function handlePresetSelect(preset: JobFilterPreset) {
    const selection = applyPreset(preset);
    commitSearch(selection.filters, 1, pageSize, selection.activePreset);
  }

  function handlePresetRemove() {
    if (activePreset) commitSearch(removePreset(filters, activePreset), 1, pageSize);
  }

  function clearFilters() {
    commitSearch(EMPTY_FILTERS, 1, pageSize);
  }

  const jobsQuery = useQuery({
    queryKey: jobsKeys.list(queryInput),
    queryFn: ({ signal }) => fetchJobs(queryInput, { signal }),
    staleTime: 30_000,
    // Poll the queue and refresh on remount. Focus and reconnect refetches
    // remain disabled by the query defaults.
    refetchInterval: 30_000,
    refetchOnMount: true,
    placeholderData: (previousData, previousQuery) =>
      queryUsesMyJobs(previousQuery?.queryKey) === filters.myJobs ? previousData : undefined,
  });

  const totalPages = jobsQuery.data?.pagination.totalPages ?? 0;
  useEffect(() => {
    const shouldClamp =
      jobsQuery.data !== undefined &&
      jobsQuery.isPlaceholderData !== true &&
      totalPages > 0 &&
      page > totalPages;
    if (shouldClamp || activePreset !== bookmarkedPreset) {
      commitSearch(filters, shouldClamp ? totalPages : page, pageSize, activePreset);
    }
  }, [
    jobsQuery.data, jobsQuery.isPlaceholderData, totalPages, page, filters, pageSize,
    activePreset, bookmarkedPreset, commitSearch,
  ]);

  const table = useTable({
    features: jobsTableFeatures,
    columns,
    data: jobsQuery.data?.jobs ?? [],
    getRowId: (job) => job.id,
    manualPagination: true,
    rowCount: jobsQuery.data?.pagination.totalItems ?? 0,
    state: { pagination: { pageIndex: page - 1, pageSize } },
    onPaginationChange: (updater) => {
      const prev = { pageIndex: page - 1, pageSize };
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next.pageSize !== prev.pageSize) {
        commitSearch(filters, 1, next.pageSize, activePreset);
      } else if (next.pageIndex !== prev.pageIndex) {
        commitSearch(filters, next.pageIndex + 1, pageSize, activePreset);
      }
    },
  });

  const partitionsUnavailable =
    partitionsQuery.data === undefined && partitionsQuery.isError;
  const partitionsStale =
    partitionsQuery.data !== undefined && partitionsQuery.isError;

  const filterBar = (
    <JobsFilters
      filters={filters}
      partitions={partitionsQuery.data?.partitions ?? []}
      partitionsUnavailable={partitionsUnavailable}
      partitionsStale={partitionsStale}
      myJobsAvailable={myJobsAvailable}
      presets={presets ?? NO_PRESETS}
      activePreset={presetGroup}
      onPartitionsRetry={() => partitionsQuery.refetch()}
      onFiltersChange={handleFiltersChange}
      onPresetSelect={handlePresetSelect}
      onPresetRemove={handlePresetRemove}
      onClear={clearFilters}
    />
  );

  if (jobsQuery.data === undefined) {
    return (
      <section aria-label="Slurm job queue">
        <h2 id="job-queue" className="mb-6 scroll-mt-24 text-center text-2xl text-gray-800">
          Slurm Job Queue
        </h2>
        {filterBar}
        {myJobsUnavailable ? (
          <MyJobsUnavailableNotice
            onRemove={() => handleFiltersChange({ ...filters, myJobs: false })}
          />
        ) : null}
        {jobsQuery.isPending ? (
          <JobsTableSkeleton columnCount={columns.length} />
        ) : myJobsUnavailable ? null : (
          <ErrorPanel message={errorMessage(jobsQuery.error)} onRetry={() => jobsQuery.refetch()} />
        )}
      </section>
    );
  }

  const { pagination } = jobsQuery.data;
  const isPlaceholder = jobsQuery.isPlaceholderData === true;
  const lastUpdated = new Date(jobsQuery.data.updatedAt).toLocaleTimeString();
  const refreshFailed = jobsQuery.isError;

  return (
    <section aria-label="Slurm job queue">
      <h2 id="job-queue" className="mb-6 scroll-mt-24 text-center text-2xl text-gray-800">
        Slurm Job Queue
      </h2>
      {filterBar}
      {pagination.totalItems === 0 ? (
        <EmptyState
          message="No jobs match the current filters."
          action={
            filtersEqual(filters, EMPTY_FILTERS) ? undefined : (
              <button
                type="button"
                className="rounded bg-blue-500 px-3 py-1.5 text-white hover:bg-blue-600"
                onClick={clearFilters}
              >
                Clear filters
              </button>
            )
          }
        />
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
            <span>Last updated: {lastUpdated}</span>
            <span className="flex items-center gap-3">
              {isPlaceholder ? (
                <span aria-live="polite">Updating results…</span>
              ) : jobsQuery.isFetching ? (
                <span aria-live="polite">Refreshing…</span>
              ) : null}
              <button
                type="button"
                className="rounded bg-gray-200 px-3 py-1 hover:bg-gray-300"
                onClick={() => jobsQuery.refetch()}
              >
                Refresh
              </button>
            </span>
          </div>
          {refreshFailed ? (
            <div className="mb-2">
              <RefreshWarning
                message="Showing previous results because the latest request failed."
                onRetry={() => jobsQuery.refetch()}
              />
            </div>
          ) : null}
          <div className={isPlaceholder ? 'opacity-60' : undefined}>
            <JobsTable table={table} />
          </div>
          <JobsPagination
            table={table}
            pagination={pagination}
            disabled={isPlaceholder || jobsQuery.isFetching}
          />
        </div>
      )}
    </section>
  );
}

export { JobsSection };
