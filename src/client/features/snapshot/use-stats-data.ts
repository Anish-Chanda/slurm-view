import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchStats } from '../../api/stats.ts';
import { statsKeys } from '../../api/query-keys.ts';
import type { StatsResponse } from '../../../shared/api/v1/stats.ts';
import { synthesizeSnapshotStats } from '../stats/dummy-snapshot-stats.ts';

interface StatsData {
  data: StatsResponse | undefined;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
}

// The data layer behind Resource Utilization: resolves "the cluster stats
// to show right now" for a requested instant, so StatsDashboard.tsx never
// fetches or branches on live-vs-snapshot itself — it just renders
// whatever this returns, the same shape a plain useQuery result would
// have. See use-topology-data.ts for the same pattern applied to Node
// Status, and ../stats/dummy-snapshot-stats.ts for why `at` is currently
// synthesized client-side rather than served by a real history store.
function useStatsData(partition: string | null, at: string | null): StatsData {
  const isSnapshot = at !== null;

  // Explicitly live: cluster stats poll and refresh on remount, regardless
  // of `at` — a snapshot is derived from this data, not a second fetch.
  // Focus and reconnect refetching stay off via project defaults.
  const liveQuery = useQuery({
    queryKey: statsKeys.detail(partition),
    queryFn: ({ signal }) => fetchStats(partition, { signal }),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnMount: true,
  });

  const data = useMemo(() => {
    if (liveQuery.data === undefined) {
      return undefined;
    }
    if (!isSnapshot) {
      return liveQuery.data;
    }
    return synthesizeSnapshotStats(liveQuery.data, new Date(at as string));
  }, [liveQuery.data, at, isSnapshot]);

  return {
    data,
    isPending: liveQuery.isPending,
    isFetching: !isSnapshot && liveQuery.isFetching,
    isError: !isSnapshot && liveQuery.isError,
    error: liveQuery.error,
    refetch: () => void liveQuery.refetch(),
  };
}

export { useStatsData };
export type { StatsData };
