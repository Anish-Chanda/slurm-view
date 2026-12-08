import { useQuery } from '@tanstack/react-query';
import { fetchStats } from '../../api/stats.ts';
import { statsKeys } from '../../api/query-keys.ts';

export function useStatsData(partition: string | null, at: string | null) {
  const key = statsKeys.detail(partition);
  return useQuery({
    queryKey: at ? [...key, at] : key,
    queryFn: ({ signal }) => fetchStats(partition, { signal }, at),
    staleTime: at ? Infinity : 15_000,
    refetchInterval: at ? false : 30000,
    refetchOnMount: !at,
  });
}
