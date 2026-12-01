/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { SnapshotControls } from '../../src/client/features/snapshot/SnapshotControls';
import { DEFAULT_SNAPSHOT_POLICY } from '../../src/client/features/snapshot/snapshot-time';
import type { SnapshotsViewPolicy } from '../../src/shared/api/v1/ui-settings';

function renderControls(policy: SnapshotsViewPolicy, at: string | null = null) {
  const onChange = jest.fn();
  render(<SnapshotControls at={at} onChange={onChange} policy={policy} />);
  return onChange;
}

describe('SnapshotControls', () => {
  test('the slider has one stop per snapshot in retention, plus live', () => {
    renderControls({ ...DEFAULT_SNAPSHOT_POLICY, intervalMinutes: 60, retentionDays: 2 });
    const slider = screen.getByLabelText('Snapshot time slider') as HTMLInputElement;
    expect(Number(slider.max)).toBe(48);
    expect(Number(slider.value)).toBe(48);
  });

  test('moving the slider picks a snapshot on the interval grid', () => {
    const onChange = renderControls({ ...DEFAULT_SNAPSHOT_POLICY, intervalMinutes: 30, retentionDays: 1 });
    fireEvent.change(screen.getByLabelText('Snapshot time slider'), { target: { value: '3' } });
    const picked = new Date(onChange.mock.calls[0][0] as string);
    expect(picked.getTime() % (30 * 60_000)).toBe(0);
  });

  test('presets past retention are hidden', () => {
    renderControls({ ...DEFAULT_SNAPSHOT_POLICY, retentionDays: 3 });
    expect(screen.getByRole('button', { name: '3d ago' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '7d ago' })).toBeNull();
  });

  test('high-usage snapshots are listed and selectable, and hidden when disabled', () => {
    const onChange = renderControls(DEFAULT_SNAPSHOT_POLICY);
    const select = screen.getByLabelText('High-usage snapshots') as HTMLSelectElement;
    expect(select.options.length).toBeGreaterThan(1);
    fireEvent.change(select, { target: { value: select.options[1]!.value } });
    expect(onChange).toHaveBeenCalledWith(new Date(Number(select.options[1]!.value)).toISOString());
  });

  test('no high-usage picker when the policy turns it off', () => {
    renderControls({ ...DEFAULT_SNAPSHOT_POLICY, highUsage: { ...DEFAULT_SNAPSHOT_POLICY.highUsage, enabled: false } });
    expect(screen.queryByLabelText('High-usage snapshots')).toBeNull();
  });

  test('states the configured policy', () => {
    renderControls({ ...DEFAULT_SNAPSHOT_POLICY, intervalMinutes: 5, retentionDays: 3, maxStorageMiB: 256 });
    expect(screen.getByText(/Snapshot every 5 min, kept 3 days/)).toBeTruthy();
    expect(screen.getByText(/256 MiB/)).toBeTruthy();
  });
});
