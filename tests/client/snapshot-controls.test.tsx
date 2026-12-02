/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SnapshotControls } from '../../src/client/features/snapshot/SnapshotControls';

const ms = Date.UTC(2026, 11, 1);
function controls(rows: number[][], at: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['history', 'captures'], rows);
  const change = jest.fn();
  render(<QueryClientProvider client={client}>
    <SnapshotControls at={at} onChange={change} showUsageChart={false} />
  </QueryClientProvider>);
  return change;
}

test('opens the exact recorded instant selected on the slider', () => {
  const change = controls([[ms, 0.2], [ms + 13741, 0.9]]);
  fireEvent.change(screen.getByRole('slider'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /^View / }));
  expect(change).toHaveBeenCalledWith(new Date(ms + 13741).toISOString());
});

test('an expired recording still offers a way back to live', () => {
  const change = controls([], new Date(ms).toISOString());
  expect(screen.getByText(/No dashboard snapshots/)).toBeTruthy();
  fireEvent.click(screen.getByText('Back to live'));
  expect(change).toHaveBeenCalledWith(null);
});

test('a requested time before the first capture cannot be applied', () => {
  controls([[ms, 0.25]]);
  fireEvent.change(screen.getByLabelText('Go to time'), { target: { value: '2020-01-01T12:00' } });
  expect(screen.getByRole('button', { name: 'Recording unavailable' }).hasAttribute('disabled')).toBe(true);
});
