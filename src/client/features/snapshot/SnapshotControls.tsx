import { useEffect, useMemo, useRef, useState } from 'react';
import type { WheelEvent as ReactWheelEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiUrl } from '../../api/base.ts';
import { fetchJson } from '../../api/client.ts';
import type { SnapshotsViewPolicy } from '../../../shared/api/v1/ui-settings.ts';
import { SnapshotUsageChart } from './SnapshotUsageChart.tsx';

// One recorded dashboard capture from GET /api/v1/history: when it was
// taken (epoch ms) and the cluster CPU allocation (0-1) at that moment.
// Oldest first. Includes high-usage captures kept past regular retention.
type Capture = [number, number];

const DAY_MS = 24 * 60 * 60 * 1000;

// Scrubbing fires a history fetch per section; wait for the pointer or
// arrow keys to settle before committing a position.
const SCRUB_COMMIT_DELAY_MS = 250;

// What the client assumes before the server's `snapshots` policy loads —
// the same values as runtime-config.ts's DEFAULT_SNAPSHOTS.
const DEFAULT_SNAPSHOT_POLICY: SnapshotsViewPolicy = {
  intervalMinutes: 15,
  retentionDays: 7,
  maxStorageMiB: 1024,
  highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 },
};

interface SnapshotPreset {
  label: string;
  offsetMinutes: number;
}

// Quick-jump cards. "Now" (offset 0) maps back to `at: null`. Each other
// card lands on the newest capture at or before that offset, and is hidden
// when nothing that old has been recorded.
const SNAPSHOT_PRESETS: SnapshotPreset[] = [
  { label: 'Now', offsetMinutes: 0 },
  { label: '1h ago', offsetMinutes: 60 },
  { label: '6h ago', offsetMinutes: 6 * 60 },
  { label: '1d ago', offsetMinutes: 24 * 60 },
  { label: '3d ago', offsetMinutes: 3 * 24 * 60 },
  { label: '7d ago', offsetMinutes: 7 * 24 * 60 },
  { label: '14d ago', offsetMinutes: 14 * 24 * 60 },
  { label: '30d ago', offsetMinutes: 30 * 24 * 60 },
];

// Converts between the `datetime-local` input's value (local time, no
// timezone) and epoch ms. `datetime-local` has no timezone concept, so
// round-tripping through `Date` (which interprets the bare string as local
// time) is the standard trick.
function msToLocalInputValue(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatRelative(target: number, now: number): string {
  const diffMs = now - target;
  if (diffMs < 60_000) {
    return 'now';
  }
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  }
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function formatInterval(minutes: number): string {
  if (minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} hr${hours === 1 ? '' : 's'}`;
  }
  return `${minutes} min`;
}

// The newest capture at or before `ms`, or undefined if none is that old.
function captureAtOrBefore(captures: Capture[], ms: number): Capture | undefined {
  return captures.findLast(([capturedMs]) => capturedMs <= ms);
}

// One entry per busy stretch — a run of consecutive captures at or above
// `minCpuAllocation` — at that stretch's peak, newest first. Keeps the
// picker short when a busy afternoon produced dozens of qualifying captures.
function highUsagePeaks(captures: Capture[], minCpuAllocation: number): Capture[] {
  const peaks: Capture[] = [];
  let runPeak: Capture | null = null;
  for (const capture of captures) {
    if (capture[1] >= minCpuAllocation) {
      if (runPeak === null || capture[1] > runPeak[1]) {
        runPeak = capture;
      }
    } else if (runPeak !== null) {
      peaks.push(runPeak);
      runPeak = null;
    }
  }
  if (runPeak !== null) {
    peaks.push(runPeak);
  }
  return peaks.reverse();
}

interface SnapshotControlsProps {
  at: string | null;
  onChange: (at: string | null) => void;
  // The site's `snapshots` config (GET /api/v1/ui-settings). Omitted while
  // settings load; the defaults match the server's.
  policy?: SnapshotsViewPolicy;
  // The viewer's `features.snapshotUsageChart` setting.
  showUsageChart?: boolean;
}

// The historical-view control (docs/meeting5.md, shaped by Meeting 6's
// configurable snapshot policy). Owned by DashboardPage.tsx; drives every
// dashboard section. Every way of picking a time lands on a capture the
// history service actually recorded (GET /api/v1/history), never an
// arbitrary minute. The scrubber covers captures inside regular retention;
// older high-usage captures are reachable from their own picker.
function SnapshotControls({ at, onChange, policy = DEFAULT_SNAPSHOT_POLICY, showUsageChart = true }: SnapshotControlsProps) {
  const captures = useQuery({
    queryKey: ['history', 'captures'],
    queryFn: ({ signal }) => fetchJson<Capture[]>(apiUrl('history'), { signal }),
    refetchInterval: 60_000,
  });
  const all = useMemo(() => captures.data ?? [], [captures.data]);
  // Anchored to the last capture-list fetch, not each render, so the window
  // and presets don't drift under the viewer's cursor between refreshes.
  const now = captures.dataUpdatedAt || Date.now();

  const regular = useMemo(
    () => all.filter(([ms]) => ms >= now - policy.retentionDays * DAY_MS),
    [all, now, policy.retentionDays]
  );
  const highUsage = useMemo(
    () => (policy.highUsage.enabled ? highUsagePeaks(all, policy.highUsage.minCpuAllocation) : []),
    [all, policy.highUsage.enabled, policy.highUsage.minCpuAllocation]
  );
  const regularTimes = useMemo(() => regular.map(([ms]) => new Date(ms)), [regular]);
  const regularUsage = useMemo(() => regular.map(([, usage]) => usage), [regular]);

  // Where the scrubber sits. Follows `at`, but moves ahead of it while the
  // viewer is mid-scrub so the thumb tracks the pointer before the commit.
  const atMs = at === null ? null : Date.parse(at);
  const [pickedMs, setPickedMs] = useState<number | null>(atMs);
  useEffect(() => setPickedMs(atMs), [atMs]);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (commitTimer.current !== null) clearTimeout(commitTimer.current);
  }, []);

  function commit(ms: number | null): void {
    if (commitTimer.current !== null) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
    setPickedMs(ms);
    onChange(ms === null ? null : new Date(ms).toISOString());
  }

  // Scrubber position is an index into `regular`; one past the last
  // capture is "live".
  const liveIndex = regular.length;
  const foundIndex = pickedMs === null ? liveIndex : regular.findIndex(([ms]) => ms === pickedMs);
  // A high-usage capture older than regular retention has no position.
  const outsideWindow = foundIndex < 0;
  const position = outsideWindow ? liveIndex : foundIndex;

  function scrubTo(index: number): void {
    const clamped = Math.min(liveIndex, Math.max(0, index));
    const ms = regular[clamped]?.[0] ?? null;
    setPickedMs(ms);
    if (commitTimer.current !== null) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => commit(ms), SCRUB_COMMIT_DELAY_MS);
  }

  // Plain range input, used only when the usage chart is turned off.
  function handleRangeWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    scrubTo(position + (event.deltaY > 0 ? -1 : 1));
  }

  const [missedRequest, setMissedRequest] = useState(false);
  function goToInstant(ms: number): void {
    const capture = captureAtOrBefore(all, ms);
    setMissedRequest(capture === undefined);
    if (capture !== undefined) {
      commit(capture[0]);
    }
  }

  const isSnapshot = at !== null;
  const shownMs = pickedMs ?? now;
  const viewingHighUsage = pickedMs !== null && highUsage.some(([ms]) => ms === pickedMs);
  const first = all[0]?.[0];
  const presets = SNAPSHOT_PRESETS.filter(
    (preset) => preset.offsetMinutes === 0 || (first !== undefined && now - preset.offsetMinutes * 60_000 >= first)
  );

  function presetMs(offsetMinutes: number): number | null {
    return offsetMinutes === 0 ? null : (captureAtOrBefore(all, now - offsetMinutes * 60_000)?.[0] ?? null);
  }

  return (
    <div className="flex flex-col gap-3 text-sm" role="group" aria-label="Historical view">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-gray-900">History</h2>
          {isSnapshot ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 px-2.5 py-0.5 text-xs font-medium text-white" role="status">
              Snapshot · {new Date(shownMs).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              <span className="text-gray-300">({formatRelative(shownMs, Date.now())})</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800" role="status">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
              Viewing live data
            </span>
          )}
          {viewingHighUsage ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">High usage</span>
          ) : null}
        </div>
        {isSnapshot ? (
          <button
            type="button"
            onClick={() => commit(null)}
            className="rounded-md border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Back to live
          </button>
        ) : null}
      </div>

      {captures.isError ? (
        <p className="text-gray-600">Snapshot history is unavailable right now.</p>
      ) : all.length === 0 ? (
        <p className="text-gray-600">{captures.isPending ? 'Loading history…' : 'No dashboard snapshots recorded yet.'}</p>
      ) : (
        <>
          {showUsageChart ? (
            <SnapshotUsageChart
              times={regularTimes}
              usage={regularUsage}
              value={outsideWindow ? null : position}
              highUsageMin={policy.highUsage.enabled ? policy.highUsage.minCpuAllocation : null}
              onChange={scrubTo}
            />
          ) : (
            <div className="flex items-center gap-2" onWheel={handleRangeWheel}>
              <span className="text-xs text-gray-500">{policy.retentionDays}d ago</span>
              <div className="relative flex-1">
                <input
                  type="range"
                  min={0}
                  max={liveIndex}
                  step={1}
                  value={position}
                  onChange={(event) => scrubTo(Number(event.target.value))}
                  aria-label="Snapshot time"
                  aria-valuetext={pickedMs === null ? 'Live' : new Date(pickedMs).toLocaleString()}
                  className="w-full accent-gray-900"
                />
              </div>
              <span className="text-xs text-gray-500">Now</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="inline-flex overflow-x-auto rounded-md border border-gray-300 bg-white" role="group" aria-label="Jump to">
              {presets.map((preset, index) => {
                const target = presetMs(preset.offsetMinutes);
                const active = !viewingHighUsage && pickedMs === target;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => commit(target)}
                    aria-pressed={active}
                    className={`shrink-0 px-2.5 py-1 text-xs font-medium transition-colors ${index > 0 ? 'border-l border-gray-300' : ''} ${
                      active ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <label className="flex items-center gap-2 text-xs text-gray-600">
              Exact time
              <input
                type="datetime-local"
                value={msToLocalInputValue(shownMs)}
                min={first === undefined ? undefined : msToLocalInputValue(first)}
                max={msToLocalInputValue(now)}
                onChange={(event) => {
                  const ms = new Date(event.target.value).getTime();
                  if (!Number.isNaN(ms)) {
                    goToInstant(ms);
                  }
                }}
                className="rounded-md border border-gray-300 px-2 py-1 text-sm"
              />
            </label>

            {policy.highUsage.enabled ? (
              <label className="flex items-center gap-2 text-xs text-gray-600">
                High-usage snapshots
                <select
                  value={viewingHighUsage ? String(pickedMs) : ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value !== '') {
                      commit(Number(value));
                    }
                  }}
                  className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm"
                >
                  <option value="">{highUsage.length === 0 ? 'None recorded' : `Choose one of ${highUsage.length}…`}</option>
                  {highUsage.map(([ms, usage]) => (
                    <option key={ms} value={String(ms)}>
                      {new Date(ms).toLocaleString()} · {Math.round(usage * 100)}% ({formatRelative(ms, now)})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {missedRequest ? (
            <p className="text-xs text-amber-800" role="alert">
              No snapshot was recorded at or before that time.
            </p>
          ) : null}
        </>
      )}

      <p className="text-xs text-gray-500">
        A snapshot every {formatInterval(policy.intervalMinutes)}, kept {policy.retentionDays} day
        {policy.retentionDays === 1 ? '' : 's'} (up to {policy.maxStorageMiB.toLocaleString()} MiB)
        {policy.highUsage.enabled
          ? `. Snapshots at ${Math.round(policy.highUsage.minCpuAllocation * 100)}% CPU allocation or more are kept ${policy.highUsage.retentionDays} days.`
          : '.'}
        {first !== undefined ? ` ${all.length.toLocaleString()} recorded since ${new Date(first).toLocaleString()}.` : ''}
      </p>
    </div>
  );
}

export { SnapshotControls };
