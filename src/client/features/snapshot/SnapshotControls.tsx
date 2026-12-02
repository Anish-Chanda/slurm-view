import { useMemo, useState } from 'react';
import type { WheelEvent as ReactWheelEvent } from 'react';
import type { SnapshotsViewPolicy } from '../../../shared/api/v1/ui-settings.ts';
import {
  DEFAULT_SNAPSHOT_POLICY,
  floorToInterval,
  highUsageSnapshotTimes,
  regularSnapshotCount,
  regularSnapshotTimes,
  snapshotUsage,
} from './snapshot-time.ts';
import { SnapshotUsageChart } from './SnapshotUsageChart.tsx';

interface SnapshotPreset {
  label: string;
  offsetMinutes: number;
}

// Quick-jump cards. "Now" (offset 0) is the live end of the range and maps
// back to `at: null`, same as dragging the slider all the way to its "Now"
// end. Cards past the configured retention are hidden.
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
// timezone) and the ISO instant used elsewhere. `datetime-local` has no
// timezone concept, so round-tripping through `Date` (which interprets the
// bare string as local time) is the standard trick.
function isoToLocalInputValue(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function localInputValueToIso(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

function formatRelative(target: Date, now: Date): string {
  const diffMs = now.getTime() - target.getTime();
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
// configurable snapshot policy). Owned by DashboardPage.tsx; drives both
// Resource Utilization and Node Status. Every way of picking a time lands
// on an actual snapshot instant — the wall-clock grid every
// `intervalMinutes` within `retentionDays`, plus the longer-kept
// high-usage snapshots — rather than an arbitrary minute, since that's all
// a real store would have. Only rendered when `features.snapshotHistory`
// is on; see DashboardPage.tsx.
function SnapshotControls({ at, onChange, policy = DEFAULT_SNAPSHOT_POLICY, showUsageChart = true }: SnapshotControlsProps) {
  // Captured once so the window and its "Now" anchor stay fixed for the
  // life of this control. The sections re-render every ~15s with fresh
  // live data; a drifting "now" would make the scrubber and presets jitter
  // under the viewer's cursor mid-interaction.
  const [now] = useState(() => new Date());
  const regular = useMemo(() => regularSnapshotTimes(now, policy), [now, policy]);
  const highUsage = useMemo(() => highUsageSnapshotTimes(now, policy), [now, policy]);
  const usage = useMemo(() => regular.map(snapshotUsage), [regular]);
  const earliest = regular[0] ?? now;

  // Scrubber position is an index into `regular`; one past the last
  // snapshot is "live". There is no separate off/on toggle, just where you
  // are on the line.
  const liveIndex = regular.length;
  const atTime = at === null ? null : new Date(at).getTime();
  const isSnapshot = at !== null;
  // A high-usage snapshot older than regular retention has no position.
  const outsideWindow = atTime !== null && atTime < earliest.getTime();
  const position =
    atTime === null
      ? liveIndex
      : Math.min(liveIndex - 1, Math.max(0, Math.round((atTime - earliest.getTime()) / (policy.intervalMinutes * 60_000))));
  const selectedAt = at === null ? now : new Date(at);
  const highUsageKeys = useMemo(() => new Set(highUsage.map((t) => t.getTime())), [highUsage]);
  const viewingHighUsage = atTime !== null && highUsageKeys.has(atTime);

  function goToIndex(index: number): void {
    const clamped = Math.min(liveIndex, Math.max(0, index));
    const target = regular[clamped];
    onChange(clamped >= liveIndex || target === undefined ? null : target.toISOString());
  }

  // Snaps an arbitrary instant to the regular snapshot at or before it.
  function goToInstant(target: Date): void {
    const snapped = floorToInterval(target, policy.intervalMinutes);
    if (snapped.getTime() > (regular[liveIndex - 1]?.getTime() ?? now.getTime())) {
      onChange(null);
      return;
    }
    onChange((snapped.getTime() < earliest.getTime() ? earliest : snapped).toISOString());
  }

  function presetIndex(offsetMinutes: number): number {
    if (offsetMinutes === 0) {
      return liveIndex;
    }
    const target = floorToInterval(new Date(now.getTime() - offsetMinutes * 60_000), policy.intervalMinutes);
    return Math.max(0, Math.round((target.getTime() - earliest.getTime()) / (policy.intervalMinutes * 60_000)));
  }

  // Plain range input, used only when the usage chart is turned off.
  function handleRangeWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    goToIndex(position + (event.deltaY > 0 ? -1 : 1));
  }

  const retentionMinutes = policy.retentionDays * 24 * 60;
  const presets = SNAPSHOT_PRESETS.filter((preset) => preset.offsetMinutes <= retentionMinutes);
  const rangeTicks = highUsage.filter((t) => t.getTime() >= earliest.getTime());
  const rangeSpanMs = Math.max(1, now.getTime() - earliest.getTime());

  return (
    <div className="flex flex-col gap-3 text-sm" role="group" aria-label="Historical view">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-gray-900">History</h2>
          {isSnapshot ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 px-2.5 py-0.5 text-xs font-medium text-white" role="status">
              Snapshot · {selectedAt.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              <span className="text-gray-300">({formatRelative(selectedAt, now)})</span>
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
            onClick={() => onChange(null)}
            className="rounded-md border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Back to live
          </button>
        ) : null}
      </div>

      {showUsageChart ? (
        <SnapshotUsageChart
          times={regular}
          usage={usage}
          value={outsideWindow ? null : position}
          highUsageMin={policy.highUsage.enabled ? policy.highUsage.minCpuAllocation : null}
          onChange={goToIndex}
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
              onChange={(event) => goToIndex(Number(event.target.value))}
              aria-label="Snapshot time"
              aria-valuetext={isSnapshot ? selectedAt.toLocaleString() : 'Live'}
              className="w-full accent-gray-900"
            />
            {rangeTicks.length > 0 ? (
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-1.5 h-1.5">
                {rangeTicks.map((tick) => (
                  <span
                    key={tick.getTime()}
                    className="absolute h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-amber-600"
                    style={{ left: `${((tick.getTime() - earliest.getTime()) / rangeSpanMs) * 100}%` }}
                  />
                ))}
              </div>
            ) : null}
          </div>
          <span className="text-xs text-gray-500">Now</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="inline-flex overflow-x-auto rounded-md border border-gray-300 bg-white" role="group" aria-label="Jump to">
          {presets.map((preset, index) => {
            const active = !viewingHighUsage && !outsideWindow && position === presetIndex(preset.offsetMinutes);
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => goToIndex(presetIndex(preset.offsetMinutes))}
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
            value={isoToLocalInputValue(selectedAt.toISOString())}
            min={isoToLocalInputValue(earliest.toISOString())}
            max={isoToLocalInputValue(now.toISOString())}
            step={policy.intervalMinutes * 60}
            onChange={(event) => {
              const iso = localInputValueToIso(event.target.value);
              if (iso !== null) {
                goToInstant(new Date(iso));
              }
            }}
            className="rounded-md border border-gray-300 px-2 py-1 text-sm"
          />
        </label>

        {policy.highUsage.enabled ? (
          <label className="flex items-center gap-2 text-xs text-gray-600">
            High-usage snapshots
            <select
              value={viewingHighUsage ? String(atTime) : ''}
              onChange={(event) => {
                const value = event.target.value;
                if (value !== '') {
                  onChange(new Date(Number(value)).toISOString());
                }
              }}
              className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm"
            >
              <option value="">{highUsage.length === 0 ? 'None recorded' : `Choose one of ${highUsage.length}…`}</option>
              {highUsage.map((t) => (
                <option key={t.getTime()} value={String(t.getTime())}>
                  {t.toLocaleString()} ({formatRelative(t, now)})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <p className="text-xs text-gray-500">
        A snapshot every {formatInterval(policy.intervalMinutes)}, kept {policy.retentionDays} day
        {policy.retentionDays === 1 ? '' : 's'} (about {regularSnapshotCount(policy).toLocaleString()} snapshots, up to{' '}
        {policy.maxStorageMiB.toLocaleString()} MiB)
        {policy.highUsage.enabled
          ? `. Snapshots at ${Math.round(policy.highUsage.minCpuAllocation * 100)}% CPU allocation or more are kept ${policy.highUsage.retentionDays} days.`
          : '.'}
      </p>
    </div>
  );
}

export { SnapshotControls };
