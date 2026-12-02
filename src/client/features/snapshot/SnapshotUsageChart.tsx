import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';

interface SnapshotUsageChartProps {
  // Regular snapshot instants, oldest first (snapshot-time.ts's
  // regularSnapshotTimes), and each one's cluster CPU allocation (0-1).
  times: Date[];
  usage: number[];
  // Position on the scrubber: an index into `times`, or `times.length` for
  // live. A high-usage snapshot older than the window has no position, so
  // it is passed as null and nothing is marked.
  value: number | null;
  // Bars at or above this are high-usage snapshots; null when the policy
  // has high-usage snapshots turned off.
  highUsageMin: number | null;
  // Called with an index into `times`, or `times.length` for live.
  onChange: (index: number) => void;
}

const CHART_HEIGHT_PX = 80;
const BAR_COLOR = '#64748b'; // slate-500
const HIGH_USAGE_COLOR = '#d97706'; // amber-600: >= 3:1 against the chart surface
const SELECTED_COLOR = '#111827'; // gray-900, same as the active preset button
const LIVE_COLOR = '#059669'; // emerald-600
const SNAPSHOTS_PER_DAY_FALLBACK = 96;

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatWhen(date: Date): string {
  return date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// Midnight boundaries inside the window, for the day labels under the bars.
function dayTicks(times: Date[]): { index: number; label: string }[] {
  const ticks: { index: number; label: string }[] = [];
  times.forEach((t, index) => {
    if (index > 0 && t.getDate() !== times[index - 1]!.getDate()) {
      ticks.push({ index, label: t.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) });
    }
  });
  return ticks;
}

// The history scrubber: one bar per snapshot in the retention window,
// height = how busy the cluster was when it was taken, so busy stretches
// are visible before you scrub to them. The last slot is "Live". Press and
// drag across it, or focus it and use the arrow keys (one snapshot),
// Page Up/Down (one day), Home (oldest) and End (live) — it is an ARIA
// slider, so it replaces the plain range input when shown.
//
// Bars are drawn in an SVG stretched to the container (one viewBox unit
// per slot, so no measuring is needed); text sits in HTML on top so it
// isn't stretched with it.
function SnapshotUsageChart({ times, usage, value, highUsageMin, onChange }: SnapshotUsageChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const count = times.length;
  const slots = count + 1; // + the live slot
  const liveIndex = count;

  if (count === 0) {
    return null;
  }

  const perDay =
    count > 1 ? Math.max(1, Math.round((24 * 60 * 60_000) / (times[1]!.getTime() - times[0]!.getTime()))) : SNAPSHOTS_PER_DAY_FALLBACK;

  function indexAt(clientX: number): number {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0) {
      return 0;
    }
    const fraction = (clientX - rect.left) / rect.width;
    if (!Number.isFinite(fraction)) {
      return 0;
    }
    return Math.min(liveIndex, Math.max(0, Math.floor(fraction * slots)));
  }

  const current = value ?? liveIndex;

  function move(index: number): void {
    const clamped = Math.min(liveIndex, Math.max(0, index));
    if (clamped !== value) {
      onChange(clamped);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    move(indexAt(event.clientX));
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const index = indexAt(event.clientX);
    setHoverIndex(index);
    if (draggingRef.current) {
      move(index);
    }
  }

  function endDrag(): void {
    draggingRef.current = false;
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const steps: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      PageDown: current - perDay,
      PageUp: current + perDay,
      Home: 0,
      End: liveIndex,
    };
    const next = steps[event.key];
    if (next !== undefined) {
      event.preventDefault();
      move(next);
    }
  }

  // Scrolling down rewinds into the past; scrolling up comes back toward
  // now. One tick is one snapshot.
  function handleWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    move(current + (event.deltaY > 0 ? -1 : 1));
  }

  const busiest = usage.reduce((best, v, index) => (v > (usage[best] ?? -1) ? index : best), 0);
  const highCount = highUsageMin === null ? 0 : usage.filter((v) => v >= highUsageMin).length;
  // Narrow bars get no gap: at hundreds of snapshots a gap would eat the bar.
  const gap = slots > 200 ? 0 : 0.2;
  const slotCenter = (index: number) => `${((index + 0.5) / slots) * 100}%`;
  const valueText =
    value === null
      ? 'Older high-usage snapshot'
      : value === liveIndex
        ? 'Live'
        : `${formatWhen(times[value]!)}, ${percent(usage[value]!)} CPU allocated`;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-xs text-gray-500">
        <span>Cluster CPU allocation per snapshot</span>
        <span className="tabular-nums">
          Peak {percent(usage[busiest] ?? 0)} · {formatWhen(times[busiest]!)}
          {highUsageMin !== null ? ` · ${highCount} high-usage` : ''}
        </span>
      </div>
      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label="Snapshot time"
        aria-valuemin={0}
        aria-valuemax={liveIndex}
        aria-valuenow={current}
        aria-valuetext={valueText}
        className="relative cursor-crosshair touch-none select-none rounded-md border border-gray-200 bg-gray-50 outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-1"
        style={{ height: CHART_HEIGHT_PX }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => setHoverIndex(null)}
        onKeyDown={handleKeyDown}
        onWheel={handleWheel}
      >
        <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${slots} 100`} preserveAspectRatio="none">
          {/* Recessive gridline at 50%. */}
          <line x1={0} x2={count} y1={50} y2={50} stroke="#e5e7eb" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {usage.map((v, index) => {
            const height = Math.max(1, v * 100);
            const isHigh = highUsageMin !== null && v >= highUsageMin;
            const fill = index === value ? SELECTED_COLOR : isHigh ? HIGH_USAGE_COLOR : BAR_COLOR;
            return (
              <rect
                key={times[index]!.getTime()}
                x={index + gap / 2}
                y={100 - height}
                width={1 - gap}
                height={height}
                fill={fill}
                opacity={hoverIndex !== null && hoverIndex !== index && index !== value ? 0.7 : 1}
              />
            );
          })}
          {highUsageMin !== null ? (
            <line
              x1={0}
              x2={count}
              y1={100 - highUsageMin * 100}
              y2={100 - highUsageMin * 100}
              stroke={HIGH_USAGE_COLOR}
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>

        {/* The live slot at the right edge. */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 flex items-end justify-center pb-1 ${current === liveIndex ? 'bg-emerald-50' : ''}`}
          style={{ width: `${100 / slots}%`, minWidth: 6 }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: LIVE_COLOR }} />
        </div>

        <span aria-hidden="true" className="pointer-events-none absolute left-1 top-0.5 text-[10px] text-gray-400">
          100%
        </span>
        <span aria-hidden="true" className="pointer-events-none absolute left-1 top-1/2 -translate-y-full text-[10px] text-gray-400">
          50%
        </span>
        {highUsageMin !== null ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 -translate-y-full text-[10px] font-medium text-amber-700"
            style={{ top: `${100 - highUsageMin * 100}%` }}
          >
            High usage ≥{percent(highUsageMin)}
          </span>
        ) : null}

        {value !== null && value < liveIndex ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-gray-900" style={{ left: slotCenter(value) }} />
        ) : null}

        {hoverIndex !== null ? (
          <div
            role="tooltip"
            className={`pointer-events-none absolute -top-1 z-10 -translate-y-full whitespace-nowrap rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 shadow-md ${
              hoverIndex / slots > 0.5 ? '-translate-x-full' : ''
            }`}
            style={{ left: slotCenter(hoverIndex) }}
          >
            {hoverIndex === liveIndex ? (
              <div className="font-medium text-emerald-700">Live data</div>
            ) : (
              <>
                <div className="font-medium text-gray-900">{formatWhen(times[hoverIndex]!)}</div>
                <div className="tabular-nums">
                  {percent(usage[hoverIndex]!)} CPU allocated
                  {highUsageMin !== null && usage[hoverIndex]! >= highUsageMin ? (
                    <span className="ml-1 font-medium text-amber-700">· high usage</span>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
      <div aria-hidden="true" className="relative h-4 text-[10px] text-gray-500">
        {dayTicks(times).map((tick) => (
          <span key={tick.index} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${(tick.index / slots) * 100}%` }}>
            {tick.label}
          </span>
        ))}
        <span className="absolute right-0 font-medium text-emerald-700">Live</span>
      </div>
    </div>
  );
}

export { SnapshotUsageChart };
