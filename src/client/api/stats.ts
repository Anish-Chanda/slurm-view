import type { StatsResponse } from '../../shared/api/v1/stats.ts';
import { apiUrl } from './base.ts';
import { fetchJson } from './client.ts';

// Null means cluster-wide; omitting the parameter avoids scoping to a
// literal partition named "all".
function fetchStats(partition: string | null, options: { signal?: AbortSignal } = {}, at?: string | null): Promise<StatsResponse> {
  const params = new URLSearchParams();
  if (partition !== null) params.set('partition', partition);
  const query = params.toString();
  const suffix = query === '' ? '' : `?${query}`;
  return fetchJson<StatsResponse>(apiUrl(`stats${suffix}`, at), options);
}

export { fetchStats };
