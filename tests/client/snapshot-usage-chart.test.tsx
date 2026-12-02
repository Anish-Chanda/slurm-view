/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { SnapshotUsageChart } from '../../src/client/features/snapshot/SnapshotUsageChart';

// jsdom has no PointerEvent, so fireEvent.pointer* would drop clientX;
// a MouseEvent subclass carries it through.
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}
window.PointerEvent ??= TestPointerEvent as unknown as typeof PointerEvent;

const START = new Date('2026-11-18T00:00:00.000Z').getTime();
const TIMES = Array.from({ length: 10 }, (_, i) => new Date(START + i * 15 * 60_000));
const USAGE = [0.1, 0.2, 0.3, 0.9, 0.95, 0.4, 0.2, 0.1, 0.1, 0.5];

function renderChart(overrides: Partial<Parameters<typeof SnapshotUsageChart>[0]> = {}) {
  const onChange = jest.fn();
  const { container } = render(
    <SnapshotUsageChart times={TIMES} usage={USAGE} value={TIMES.length} highUsageMin={0.85} onChange={onChange} {...overrides} />,
  );
  const plot = screen.getByRole('slider', { name: 'Snapshot time' });
  // jsdom has no layout: an 11-slot (10 snapshots + live) plot 110px wide,
  // so each slot is 10px.
  plot.getBoundingClientRect = () => ({ left: 0, width: 110, top: 0, height: 80, right: 110, bottom: 80, x: 0, y: 0, toJSON: () => ({}) });
  return { onChange, plot, container };
}

describe('SnapshotUsageChart', () => {
  test('one bar per snapshot, taller for higher usage', () => {
    const { container } = renderChart();
    const bars = Array.from(container.querySelectorAll('rect'));
    expect(bars).toHaveLength(10);
    const heights = bars.map((bar) => Number(bar.getAttribute('height')));
    expect(heights[4]).toBeGreaterThan(heights[0]!);
    expect(heights[4]).toBeCloseTo(95);
  });

  test('high-usage bars stand out, and the threshold is labeled', () => {
    const { container } = renderChart();
    const fills = Array.from(container.querySelectorAll('rect')).map((bar) => bar.getAttribute('fill'));
    expect(fills[3]).toBe(fills[4]);
    expect(fills[3]).not.toBe(fills[0]);
    expect(screen.getByText('High usage ≥85%')).toBeTruthy();
    expect(screen.getByText(/2 high-usage/)).toBeTruthy();
  });

  test('pressing and dragging across the bars scrubs, and the far right is live', () => {
    const { onChange, plot } = renderChart({ value: 9 });
    fireEvent.pointerDown(plot, { clientX: 5, pointerId: 1 });
    fireEvent.pointerMove(plot, { clientX: 45, pointerId: 1 });
    fireEvent.pointerMove(plot, { clientX: 105, pointerId: 1 });
    fireEvent.pointerUp(plot, { pointerId: 1 });
    fireEvent.pointerMove(plot, { clientX: 15, pointerId: 1 });
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([0, 4, 10]);
  });

  test('is keyboard-operable as a slider', () => {
    const { onChange, plot } = renderChart({ value: 5 });
    expect(plot.getAttribute('aria-valuenow')).toBe('5');
    expect(plot.getAttribute('aria-valuemax')).toBe('10');
    fireEvent.keyDown(plot, { key: 'ArrowLeft' });
    fireEvent.keyDown(plot, { key: 'ArrowRight' });
    fireEvent.keyDown(plot, { key: 'Home' });
    fireEvent.keyDown(plot, { key: 'End' });
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([4, 6, 0, 10]);
  });

  test('live reads as live to assistive tech', () => {
    const { plot } = renderChart();
    expect(plot.getAttribute('aria-valuetext')).toBe('Live');
  });

  test('hovering shows the snapshot time and usage', () => {
    const { plot } = renderChart();
    fireEvent.pointerMove(plot, { clientX: 35 });
    expect(screen.getByRole('tooltip').textContent).toMatch(/90% CPU allocated/);
    expect(screen.getByRole('tooltip').textContent).toMatch(/high usage/);
    fireEvent.pointerMove(plot, { clientX: 105 });
    expect(screen.getByRole('tooltip').textContent).toMatch(/Live data/);
  });

  test('the selected snapshot is marked', () => {
    const { container } = renderChart({ value: 2 });
    const fills = Array.from(container.querySelectorAll('rect')).map((bar) => bar.getAttribute('fill'));
    expect(fills[2]).not.toBe(fills[1]);
  });

  test('no threshold line when high-usage snapshots are off', () => {
    renderChart({ highUsageMin: null });
    expect(screen.queryByText(/High usage ≥/)).toBeNull();
  });
});
