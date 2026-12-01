import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchTopology } from '../../api/topology.ts';
import { topologyKeys } from '../../api/query-keys.ts';
import type { TopologyResponse } from '../../../shared/api/v1/topology.ts';
import { synthesizeSnapshotTopology } from '../racks/dummy-snapshot-history.ts';

interface TopologyData {
  data: TopologyResponse | undefined;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
}

interface UseTopologyDataOptions {
  enabled?: boolean;
}

// The data layer behind Node Status: resolves "the topology to show right
// now" for a requested instant, so RacksSection.tsx never fetches or
// branches on live-vs-snapshot itself — it just renders whatever this
// returns, the same shape a plain useQuery result would have.
//
// `at: null` is the live shared node snapshot (polled, per CLAUDE.md's
// cache table). `at` set to a past instant is, today, a synthesized
// snapshot derived from that same live data client-side — there is no
// backend history store yet (see ../racks/dummy-snapshot-history.ts and
// docs/meeting5.md). When a real store exists, only this hook's body
// should need to change (e.g. call the server with `at` instead of
// synthesizing); its return shape and every caller stay the same.
function useTopologyData(at: string | null, options: UseTopologyDataOptions = {}): TopologyData {
  const { enabled = true } = options;
  const isSnapshot = at !== null;

  // Always the live query, regardless of `at` — a snapshot is derived from
  // it, not a second fetch. Same cadence as the NodesCache TTL it reads —
  // explicitly live, like stats and jobs — no focus/reconnect refetch
  // (project defaults), but a fresh poll every 15s and on remount.
  const liveQuery = useQuery({
    queryKey: topologyKeys.detail,
    queryFn: ({ signal }) => fetchTopology({ signal }),
    staleTime: 15_000,
    refetchInterval: 15_000,
    refetchOnMount: true,
    enabled,
  });

  // Recomputed only when the live data or the requested instant changes,
  // not on every render — the synthesis walks every node.
  const data = useMemo(() => {
    if (liveQuery.data === undefined) {
      return undefined;
    }
    if (!isSnapshot) {
      return liveQuery.data;
    }
    return synthesizeSnapshotTopology(liveQuery.data, new Date(at as string));
  }, [liveQuery.data, at, isSnapshot]);

  return {
    data,
    isPending: liveQuery.isPending,
    // A frozen past instant is never "refreshing," even if a background
    // live refetch happens to be in flight underneath it.
    isFetching: !isSnapshot && liveQuery.isFetching,
    isError: !isSnapshot && liveQuery.isError,
    error: liveQuery.error,
    refetch: () => void liveQuery.refetch(),
  };
}

export { useTopologyData };
export type { TopologyData };
