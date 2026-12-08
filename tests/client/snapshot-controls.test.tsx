/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SnapshotControls } from '../../src/client/features/snapshot/SnapshotControls';
import type { SnapshotsViewPolicy } from '../../src/shared/api/v1/ui-settings';

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 6, 18);
const POLICY: SnapshotsViewPolicy = {
  intervalMinutes: 60,
  retentionDays: 2,
  maxStorageMiB: 256,
  highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 },
};

// Hourly captures over the last day, oldest first, plus one busy capture
// from ten days ago that only high-usage retention would keep.
function hourly(): [number, number][] {
  const rows: [number, number][] = [[NOW - 10 * 24 * HOUR, 0.95]];
  for (let h = 24; h >= 1; h -= 1) rows.push([NOW - h * HOUR, h === 3 ? 0.9 : h === 4 ? 0.88 : 0.3]);
  return rows;
}

function renderControls(rows: [number, number][], options: { at?: string | null; policy?: SnapshotsViewPolicy; chart?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['history', 'captures'], rows, { updatedAt: NOW });
  const onChange = jest.fn();
  render(
    <QueryClientProvider client={client}>
      <SnapshotControls at={options.at ?? null} onChange={onChange} policy={options.policy ?? POLICY} showUsageChart={options.chart ?? false} />
    </QueryClientProvider>
  );
  return onChange;
}

describe('SnapshotControls', () => {
  afterEach(() => jest.useRealTimers());

  test('the scrubber has one stop per capture in retention, plus live', () => {
    renderControls(hourly());
    const range = screen.getByRole('slider', { name: 'Snapshot time' }) as HTMLInputElement;
    expect(Number(range.max)).toBe(24);
    expect(Number(range.value)).toBe(24);
    expect(screen.getByText('Viewing live data')).toBeTruthy();
  });

  test('scrubbing commits the exact recorded instant once it settles', () => {
    jest.useFakeTimers();
    const onChange = renderControls(hourly());
    const range = screen.getByRole('slider', { name: 'Snapshot time' });
    fireEvent.change(range, { target: { value: '5' } });
    fireEvent.change(range, { target: { value: '6' } });
    expect(onChange).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(300));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(new Date(NOW - 18 * HOUR).toISOString());
  });

  test('the usage chart scrubber reaches the same captures', () => {
    jest.useFakeTimers();
    const onChange = renderControls(hourly(), { chart: true });
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowLeft' });
    act(() => jest.advanceTimersByTime(300));
    expect(onChange).toHaveBeenCalledWith(new Date(NOW - HOUR).toISOString());
  });

  test('presets land on the newest capture at or before the offset, and hide past the first capture', () => {
    const onChange = renderControls(hourly().slice(1));
    expect(screen.queryByRole('button', { name: '3d ago' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '6h ago' }));
    expect(onChange).toHaveBeenCalledWith(new Date(NOW - 6 * HOUR).toISOString());
  });

  test('high-usage picker lists one peak per busy stretch, newest first', () => {
    const onChange = renderControls(hourly());
    const select = screen.getByLabelText('High-usage snapshots') as HTMLSelectElement;
    const values = Array.from(select.options).slice(1).map((option) => Number(option.value));
    expect(values).toEqual([NOW - 3 * HOUR, NOW - 10 * 24 * HOUR]);
    fireEvent.change(select, { target: { value: String(values[1]) } });
    expect(onChange).toHaveBeenCalledWith(new Date(values[1]!).toISOString());
  });

  test('no high-usage picker when the policy turns it off', () => {
    renderControls(hourly(), { policy: { ...POLICY, highUsage: { ...POLICY.highUsage, enabled: false } } });
    expect(screen.queryByLabelText('High-usage snapshots')).toBeNull();
  });

  test('an exact time before the first capture is refused', () => {
    const onChange = renderControls(hourly());
    fireEvent.change(screen.getByLabelText('Exact time'), { target: { value: '2020-01-01T12:00' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/No snapshot was recorded/);
  });

  test('in a snapshot, the status says so and Back to live returns to live', () => {
    const onChange = renderControls(hourly(), { at: new Date(NOW - 3 * HOUR).toISOString() });
    expect(screen.getByText(/^Snapshot ·/)).toBeTruthy();
    expect(screen.getByText('High usage')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to live' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test('an expired recording still offers a way back to live', () => {
    const onChange = renderControls([], { at: new Date(NOW).toISOString() });
    expect(screen.getByText(/No dashboard snapshots recorded yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to live' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test('states the configured policy', () => {
    renderControls(hourly(), { policy: { ...POLICY, intervalMinutes: 5, retentionDays: 3 } });
    expect(screen.getByText(/A snapshot every 5 min, kept 3 days/)).toBeTruthy();
    expect(screen.getByText(/256 MiB/)).toBeTruthy();
  });
});
