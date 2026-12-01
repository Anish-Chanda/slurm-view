import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.ts';
import { fetchPartitions } from '../../api/partitions.ts';
import { fetchUiSettings } from '../../api/ui-settings.ts';
import { partitionKeys, uiSettingsKeys } from '../../api/query-keys.ts';
import { ErrorPanel } from '../../components/ErrorPanel.tsx';
import { RefreshWarning } from '../../components/RefreshWarning.tsx';
import { SnapshotBanner } from '../snapshot/SnapshotBanner.tsx';
import { useStatsData } from '../snapshot/use-stats-data.ts';
import { CpuChart } from './CpuChart.tsx';
import { GpuChart } from './GpuChart.tsx';
import { MemoryChart } from './MemoryChart.tsx';
import { PartitionSelect } from './PartitionSelect.tsx';

function ChartSkeleton() {
  return (
    <div className="flex items-center justify-center p-4" aria-busy="true" aria-label="Loading chart">
      <div className="h-48 w-48 animate-pulse rounded-full bg-gray-200" />
    </div>
  );
}

interface StatsDashboardProps {
  // Dashboard-wide selection from DashboardPage.tsx's SnapshotControls —
  // null is live. This component doesn't fetch or synthesize anything
  // itself; useStatsData() (the data layer) resolves what `at` means and
  // hands back a plain query-shaped result to render. See RacksSection.tsx
  // for the same pattern applied to Node Status.
  snapshotAt?: string | null;
}

function StatsDashboard({ snapshotAt = null }: StatsDashboardProps) {
  const [partition, setPartition] = useState<string | null>(null);

  const partitionsQuery = useQuery({
    queryKey: partitionKeys.list,
    queryFn: ({ signal }) => fetchPartitions({ signal }),
    staleTime: 600_000,
  });

  // View policy is effectively immutable for the server lifetime: fetch
  // once and cache indefinitely. No admin defaults are encoded here; if
  // the request fails the charts fall back to primary rings only (below).
  const uiSettingsQuery = useQuery({
    queryKey: uiSettingsKeys.detail,
    queryFn: ({ signal }) => fetchUiSettings({ signal }),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const stats = useStatsData(partition, snapshotAt);

  const partitionsUnavailable =
    partitionsQuery.data === undefined && partitionsQuery.isError;
  const partitionsStale =
    partitionsQuery.data !== undefined && partitionsQuery.isError;

  const isSnapshot = snapshotAt !== null;

  const showCpuSecondary = uiSettingsQuery.data?.charts.cpu.showSecondaryLayer ?? false;
  const showGpuSecondary = uiSettingsQuery.data?.charts.gpu.showSecondaryLayer ?? false;
  // Memory's outer ring needs allocatedUsedMiB, which is null unless every
  // counted node reports free memory. The description below follows this
  // effective state so it never promises a ring that is not drawn.
  const showMemorySecondary =
    (uiSettingsQuery.data?.charts.memory.showSecondaryLayer ?? false) &&
    (stats.data?.memory.allocatedUsedMiB ?? null) !== null;
  const uiSettingsFailed =
    uiSettingsQuery.data === undefined && uiSettingsQuery.isError;
  const uiSettingsLoading =
    uiSettingsQuery.data === undefined && uiSettingsQuery.isPending;

  return (
    <div id="resource-utilization" className="mb-12 scroll-mt-24">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-semibold">Resource Utilization</h2>
        <div className="flex flex-col items-end gap-1">
          <PartitionSelect
            value={partition}
            partitions={partitionsQuery.data?.partitions ?? []}
            disabled={partitionsUnavailable}
            onChange={setPartition}
          />
          {partitionsUnavailable ? (
            <p className="text-sm text-amber-700" role="status">
              Partition list unavailable.{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => partitionsQuery.refetch()}
              >
                Retry
              </button>
            </p>
          ) : partitionsStale ? (
            <p className="text-sm text-gray-500" role="status">
              Partition list may be out of date.
            </p>
          ) : null}
        </div>
      </div>

      {partition !== null ? (
        <div className="mb-4">
          <span className="inline-flex items-center rounded-full bg-gray-200 px-3 py-1 text-sm text-gray-700">
            Showing stats for: <span className="ml-1 font-semibold">{partition}</span>
          </span>
        </div>
      ) : null}

      {uiSettingsFailed ? (
        <p className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" role="status">
          Chart display settings could not be loaded. Showing primary resource rings only.{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => uiSettingsQuery.refetch()}
          >
            Retry
          </button>
        </p>
      ) : null}

      {stats.data === undefined || uiSettingsLoading ? (
        stats.isPending || uiSettingsLoading ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <ChartSkeleton />
            <ChartSkeleton />
            <ChartSkeleton />
          </div>
        ) : (
          <ErrorPanel message={errorMessage(stats.error)} onRetry={stats.refetch} />
        )
      ) : (
        <div>
          <div className="mb-2 flex items-center justify-end gap-3 text-sm text-gray-600">
            {stats.isFetching ? <span aria-live="polite">Refreshing…</span> : null}
            <span>
              {isSnapshot ? 'Snapshot of' : 'Last updated:'}{' '}
              {isSnapshot
                ? new Date(stats.data.updatedAt).toLocaleString()
                : new Date(stats.data.updatedAt).toLocaleTimeString()}
            </span>
            {!isSnapshot ? (
              <button
                type="button"
                className="rounded bg-gray-200 px-3 py-1 hover:bg-gray-300"
                onClick={stats.refetch}
              >
                Refresh
              </button>
            ) : null}
          </div>
          {isSnapshot ? <SnapshotBanner /> : null}
          {stats.isError ? (
            <div className="mb-2">
              <RefreshWarning
                message="Showing previous stats because the latest refresh failed."
                onRetry={stats.refetch}
              />
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="flex flex-col rounded-lg border bg-white shadow">
              <div className="border-b p-4 pb-2">
                <h3 className="text-lg font-medium">CPU Utilization</h3>
                <p className="text-sm text-gray-600">
                  {showCpuSecondary
                    ? 'Inner ring shows allocated, available, and unavailable CPUs; outer ring splits allocated CPUs by low, medium, and high CPU load, plus an Unclassified bucket when load data is unavailable.'
                    : 'Shows allocated, available, and unavailable CPUs without the load-breakdown outer ring.'}
                </p>
              </div>
              <div className="flex flex-1 items-center justify-center p-6">
                <CpuChart cpu={stats.data.cpu} showSecondaryLayer={showCpuSecondary} />
              </div>
            </div>
            <div className="flex flex-col rounded-lg border bg-white shadow">
              <div className="border-b p-4 pb-2">
                <h3 className="text-lg font-medium">Memory Utilization</h3>
                <p className="text-sm text-gray-600">
                  {showMemorySecondary
                    ? 'Shows allocated, unallocated, and unavailable memory, with allocated memory split into estimated used and unused portions derived from Slurm and OS free-memory data (not a direct measurement).'
                    : 'Shows allocated, unallocated, and unavailable memory without the allocated-memory outer ring.'}
                </p>
              </div>
              <div className="flex flex-1 items-center justify-center p-6">
                <MemoryChart
                  memory={stats.data.memory}
                  showSecondaryLayer={showMemorySecondary}
                />
              </div>
            </div>
            <div className="flex flex-col rounded-lg border bg-white shadow">
              <div className="border-b p-4 pb-2">
                <h3 className="text-lg font-medium">GPU Utilization</h3>
                <p className="text-sm text-gray-600">
                  {showGpuSecondary
                    ? 'Breaks down GPU counts by allocated, available, and unavailable states, with type-level detail in each group where available.'
                    : 'Shows GPU counts by allocated, available, and unavailable states without the type-level outer ring.'}
                </p>
              </div>
              <div className="flex flex-1 items-center justify-center p-6">
                <GpuChart gpu={stats.data.gpu} showSecondaryLayer={showGpuSecondary} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { StatsDashboard };
