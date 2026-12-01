import { useMemo, useState } from 'react';
import type { WheelEvent as ReactWheelEvent } from 'react';
import type { SnapshotsViewPolicy } from '../../../shared/api/v1/ui-settings.ts';
import {
  DEFAULT_SNAPSHOT_POLICY,
  floorToInterval,
  highUsageSnapshotTimes,
  regularSnapshotCount,
  regularSnapshotTimes,
} from './snapshot-time.ts';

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
}

// The historical-view control (docs/meeting5.md, shaped by Meeting 6's
// configurable snapshot policy). Owned by DashboardPage.tsx; drives both
// Resource Utilization and Node Status. Every way of picking a time lands
// on an actual snapshot instant — the wall-clock grid every
// `intervalMinutes` within `retentionDays`, plus the longer-kept
// high-usage snapshots — rather than an arbitrary minute, since that's all
// a real store would have. Only rendered when `features.snapshotHistory`
// is on; see DashboardPage.tsx.
function SnapshotControls({ at, onChange, policy = DEFAULT_SNAPSHOT_POLICY }: SnapshotControlsProps) {
  // Captured once so the window and its "Now" anchor stay fixed for the
  // life of this control. The sections re-render every ~15s with fresh
  // live data; a drifting "now" would make the slider and cards jitter
  // under the viewer's cursor mid-interaction.
  const [now] = useState(() => new Date());
  const regular = useMemo(() => regularSnapshotTimes(now, policy), [now, policy]);
  const highUsage = useMemo(() => highUsageSnapshotTimes(now, policy), [now, policy]);
  const earliest = regular[0] ?? now;

  // Slider position is an index into `regular`; one past the last
  // snapshot is "live". There is no separate off/on toggle, just where you
  // are on the line.
  const liveIndex = regular.length;
  const atTime = at === null ? null : new Date(at).getTime();
  const sliderValue =
    atTime === null
      ? liveIndex
      : Math.min(liveIndex - 1, Math.max(0, Math.round((atTime - earliest.getTime()) / (policy.intervalMinutes * 60_000))));
  const isSnapshot = at !== null;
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

  function handleWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    // Scrolling down rewinds further into the past, like scrolling down
    // through older history; scrolling up comes back toward now. One tick
    // is one snapshot.
    const direction = event.deltaY > 0 ? -1 : 1;
    goToIndex(sliderValue + direction);
  }

  const retentionMinutes = policy.retentionDays * 24 * 60;
  const presets = SNAPSHOT_PRESETS.filter((preset) => preset.offsetMinutes <= retentionMinutes);
  // High-usage snapshots inside the slider's window get a tick above it.
  const sliderTicks = highUsage.filter((t) => t.getTime() >= earliest.getTime());
  const sliderSpanMs = Math.max(1, now.getTime() - earliest.getTime());

  return (
    <div className="flex flex-col gap-2 text-sm" role="group" aria-label="Historical view">
      <div className="flex gap-1.5 overflow-x-auto" role="group" aria-label="Quick snapshot times">
        {presets.map((preset) => {
          const presetIndex =
            preset.offsetMinutes === 0
              ? liveIndex
              : Math.max(
                  0,
                  Math.round(
                    (floorToInterval(new Date(now.getTime() - preset.offsetMinutes * 60_000), policy.intervalMinutes).getTime() -
                      earliest.getTime()) /
                      (policy.intervalMinutes * 60_000),
                  ),
                );
          const active = sliderValue === presetIndex && !viewingHighUsage;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => goToIndex(presetIndex)}
              aria-pressed={active}
              className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2" onWheel={handleWheel} role="group" aria-label="Scrub through time">
          <span className="text-xs text-gray-500">{policy.retentionDays}d ago</span>
          <div className="relative">
            <input
              type="range"
              min={0}
              max={liveIndex}
              step={1}
              value={sliderValue}
              onChange={(event) => goToIndex(Number(event.target.value))}
              aria-label="Snapshot time slider"
              aria-valuetext={isSnapshot ? selectedAt.toLocaleString() : 'Live'}
              className="w-48 accent-gray-900"
            />
            {sliderTicks.length > 0 ? (
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-1.5 h-1.5">
                {sliderTicks.map((tick) => (
                  <span
                    key={tick.getTime()}
                    className="absolute h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-amber-500"
                    style={{ left: `${((tick.getTime() - earliest.getTime()) / sliderSpanMs) * 100}%` }}
                  />
                ))}
              </div>
            ) : null}
          </div>
          <span className="text-xs text-gray-500">Now</span>
        </div>

        <label className="flex items-center gap-2 text-gray-600">
          <span className="sr-only">Snapshot time</span>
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
            className="rounded border border-gray-300 px-2 py-1"
          />
        </label>

        {policy.highUsage.enabled ? (
          <label className="flex items-center gap-2 text-gray-600">
            <span className="text-xs font-medium text-amber-700">High usage</span>
            <select
              value={viewingHighUsage ? String(atTime) : ''}
              onChange={(event) => {
                const value = event.target.value;
                if (value !== '') {
                  onChange(new Date(Number(value)).toISOString());
                }
              }}
              aria-label="High-usage snapshots"
              className="rounded border border-amber-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">
                {highUsage.length === 0 ? 'None recorded' : `${highUsage.length} snapshot${highUsage.length === 1 ? '' : 's'}…`}
              </option>
              {highUsage.map((t) => (
                <option key={t.getTime()} value={String(t.getTime())}>
                  {t.toLocaleString()} ({formatRelative(t, now)})
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <span className="text-xs text-gray-500">
          {isSnapshot
            ? `Viewing ${viewingHighUsage ? 'high-usage snapshot, ' : ''}${formatRelative(selectedAt, now)}`
            : 'Viewing live data'}
        </span>
      </div>

      <p className="text-xs text-gray-500">
        Snapshot every {formatInterval(policy.intervalMinutes)}, kept {policy.retentionDays} day
        {policy.retentionDays === 1 ? '' : 's'} (~{regularSnapshotCount(policy).toLocaleString()} snapshots, capped at{' '}
        {policy.maxStorageMiB.toLocaleString()} MiB)
        {policy.highUsage.enabled
          ? `. Snapshots at ≥${Math.round(policy.highUsage.minCpuAllocation * 100)}% CPU allocation kept ${policy.highUsage.retentionDays} days.`
          : '.'}
      </p>
    </div>
  );
}

export { SnapshotControls };
