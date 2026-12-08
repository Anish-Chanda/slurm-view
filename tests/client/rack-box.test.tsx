/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { RackBox } from '../../src/client/features/racks/RackBox';
import { DEFAULT_RACK_FILTERS } from '../../src/client/features/racks/rack-filters';
import type { TopologyBoxDto, TopologyNodeDto } from '../../src/shared/api/v1/topology';

function node(name: string): TopologyNodeDto {
  return {
    name,
    inSlurm: true,
    state: 'IDLE',
    stateFlags: [],
    availability: 'available',
    reason: null,
    partitions: [],
    cpus: 64,
    allocCpus: 0,
    cpuLoadRatio: null,
    totalMemoryMiB: 256000,
    allocMemoryMiB: 0,
    gpus: 0,
    allocGpus: 0,
  };
}

function renderBox(box: TopologyBoxDto, details = true) {
  return render(
    <RackBox
      box={box}
      colorMode="status"
      loadScale={{ thresholds: { lowMax: 0.33, mediumMax: 0.66 }, steps: 16 }}
      search=""
      filters={DEFAULT_RACK_FILTERS}
      activeNode={null}
      onSelect={() => {}}
      unitHeightPx={18}
      bayWidthPx={120}
      details={details}
    />,
  );
}

describe('RackBox', () => {
  test('a 2U Quad lays out 2 x 2, filling the bottom row first', () => {
    const nodes = ['q1', 'q2', 'q3', 'q4'].map(node);
    renderBox({ u: 1, height: 2, label: 'q[1-4]', columns: 2, rows: 2, nodes });
    const cell = (name: string) => {
      const style = (screen.getByLabelText(new RegExp(`^${name}:`)) as HTMLElement).style;
      return [style.gridColumn, style.gridRow].map((v) => v.split(' ')[0]);
    };
    expect(cell('q1')).toEqual(['1', '2']);
    expect(cell('q2')).toEqual(['2', '2']);
    expect(cell('q3')).toEqual(['1', '1']);
    expect(cell('q4')).toEqual(['2', '1']);
  });

  test('side-by-side nodes share one row', () => {
    const { container } = renderBox({ u: 1, height: 2, label: 'n[1-3]', columns: 3, rows: 1, nodes: ['n1', 'n2', 'n3'].map(node) });
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))');
    expect(grid.style.gridTemplateRows).toBe('repeat(1, minmax(0, 1fr))');
  });

  test('hardware faces carry details; plain faces are just the color', () => {
    const box: TopologyBoxDto = { u: 1, height: 2, label: 'n1', columns: 1, rows: 1, nodes: [node('n1')] };
    const { unmount } = renderBox(box, true);
    expect(screen.getByLabelText(/^n1:/).querySelectorAll('span').length).toBeGreaterThan(0);
    unmount();
    renderBox(box, false);
    expect(screen.getByLabelText(/^n1:/).querySelectorAll('span')).toHaveLength(0);
  });
});
