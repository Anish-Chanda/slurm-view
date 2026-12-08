import { useQuery } from '@tanstack/react-query';
import { fetchTopology } from '../../api/topology.ts';
import { topologyKeys } from '../../api/query-keys.ts';

export function useTopologyData(at: string | null, options: { enabled?: boolean } = {}) {
  const key = topologyKeys.detail;
  return useQuery({
    queryKey: at ? [...key, at] : key,
    queryFn: ({ signal }) => fetchTopology({ signal }, at),
    staleTime: at ? Infinity : 15_000,
    refetchInterval: at ? false : 15000,
    refetchOnMount: !at,
    enabled: options.enabled ?? true,
  });
}
