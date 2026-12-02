import type { TopologyResponse } from '../../shared/api/v1/topology.ts';
import { apiUrl } from './base.ts';
import { fetchJson } from './client.ts';

function fetchTopology(options: { signal?: AbortSignal } = {}, at?: string | null): Promise<TopologyResponse> {
  return fetchJson<TopologyResponse>(apiUrl('topology', at), options);
}

export { fetchTopology };
