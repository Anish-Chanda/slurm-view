import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiUrl } from '../../api/base.ts';
import { fetchJson } from '../../api/client.ts';
import type { SnapshotsViewPolicy } from '../../../shared/api/v1/ui-settings.ts';
import { SnapshotUsageChart } from './SnapshotUsageChart.tsx';

type Capture = [number, number];

interface Props {
  at: string | null;
  onChange: (at: string | null) => void;
  policy?: SnapshotsViewPolicy;
  showUsageChart?: boolean;
}

export function SnapshotControls({ at, onChange, policy, showUsageChart = true }: Props) {
  const captures = useQuery({
    queryKey: ['history', 'captures'],
    queryFn: ({ signal }) => fetchJson<Capture[]>(apiUrl('history'), { signal }),
    refetchInterval: 60_000,
  });
  const [picked, setPicked] = useState<number | null>(at ? Date.parse(at) : null);
  const rows = captures.data ?? [];
  const first = rows[0]?.[0];
  const now = Date.now();
  const high = policy?.highUsage;
  const busy = high?.enabled ? rows.filter(([, usage]) => usage >= high.minCpuAllocation) : [];
  const index = picked === null ? rows.length : rows.findIndex(([ms]) => ms === picked);
  function choose(i: number) {
    setPicked(rows[i]?.[0] ?? null);
  }
  return <div className="space-y-3 text-sm" role="group" aria-label="Historical view">
    <div className="flex items-center gap-4">
      <strong>{at ? 'Snapshot · ' + new Date(at).toLocaleString() : 'Viewing live data'}</strong>
      {at && <button onClick={() => onChange(null)} className="underline">Back to live</button>}
    </div>
    {captures.isError ? <p>Snapshot history is unavailable.</p> : rows.length === 0 ?
      <p>{captures.isPending ? 'Loading history…' : 'No dashboard snapshots recorded yet.'}</p> :
      <>
        {showUsageChart && <SnapshotUsageChart times={rows.map(([ms]) => new Date(ms))}
          usage={rows.map(([, usage]) => usage)} value={index < 0 ? null : index}
          highUsageMin={policy?.highUsage.enabled ? policy.highUsage.minCpuAllocation : null}
          onChange={choose} />}
        {!showUsageChart && <input type="range" aria-label="Snapshot time" min={0} max={rows.length}
          value={index < 0 ? 0 : index} onChange={event => choose(Number(event.target.value))} />}
        <label className="mx-3">Go to time <input type="datetime-local" onChange={event => {
          const requested = new Date(event.target.value).getTime();
          const nearest = rows.findLast(([ms]) => ms <= requested);
          setPicked(nearest?.[0] ?? -1);
        }} /></label>
        {index < 0 && <p>No recording is available for that time.</p>}
        {busy.length > 0 && <label>High-usage snapshots <select defaultValue="" onChange={event => {
          if (event.target.value) setPicked(Number(event.target.value));
        }}>
          <option value="">Choose a recording</option>
          {busy.map(([ms]) => <option key={ms} value={ms}>{new Date(ms).toLocaleString()}</option>)}
        </select></label>}
        <div className="flex flex-wrap gap-3">
          {([1, 6, 24, 72, 168, 336, 720]).map(hours => {
            const target = now - hours * 3_600_000;
            if (first === undefined || target < first) return null;
            return <button key={hours} className="underline" onClick={() => {
              setPicked(rows.findLast(([ms]) => ms <= target)![0]);
            }}>{hours < 24 ? hours + 'h' : hours / 24 + 'd'} ago</button>;
          })}
        </div>
        <button className="underline" disabled={index < 0} onClick={() => onChange(picked === null ? null : new Date(picked).toISOString())}>
          {index < 0 ? 'Recording unavailable' : picked === null ? 'View live' : 'View ' + new Date(picked).toLocaleString()}
        </button>
      </>}
  </div>;
}
