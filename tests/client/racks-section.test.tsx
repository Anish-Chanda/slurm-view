/** @jest-environment jsdom */
import { QueryClientProvider } from '@tanstack/react-query';
import { createTestQueryClient } from './test-query-client';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RacksSection } from '../../src/client/features/racks/RacksSection';
import type { TopologyNodeDto, TopologyResponse } from '../../src/shared/api/v1/topology';

// jsdom has no WebGL (milestone-3d-view.md's "Testing" section); without
// this, RackViewToggle's isWebGLAvailable() check logs a noisy "not
// implemented" error from jsdom on every render in this suite. This suite
// isn't testing the 2-D/3-D toggle itself (see rack-view-toggle.test.tsx).
jest.mock('../../src/client/features/racks/webgl-support', () => ({
  isWebGLAvailable: () => false,
}));

function okJson(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function node(overrides: Partial<TopologyNodeDto> = {}): TopologyNodeDto {
  return {
    name: 'nova1-1',
    inSlurm: true,
    state: 'IDLE',
    stateFlags: [],
    availability: 'available',
    reason: null,
    partitions: ['nova'],
    cpus: 64,
    allocCpus: 0,
    cpuLoadRatio: null,
    totalMemoryMiB: 256000,
    allocMemoryMiB: 0,
    gpus: 0,
    allocGpus: 0,
    ...overrides,
  };
}

const TOPOLOGY_BODY: TopologyResponse = {
  configured: true,
  rackHeight: 42,
  loadThresholds: { lowMax: 0.33, mediumMax: 0.66 },
  loadGradientSteps: 16,
  floorTileMeters: 0.6096,
  fixtures: [],
  pods: [
    {
      name: 'Compute',
      racks: [
        {
          id: 'BD31',
          label: 'BD31', position: null, facing: 'east', dimensions: { width: 0.6, depth: 1.07, height: 2 },
          grid: { row: 'BD', column: 31 },
          boxes: [
            {
              u: 1,
              height: 1,
              label: 'nova1-1',
              columns: 1,
              rows: 1,
              // ratio 1.0 against mediumMax 0.66 (extremeMax 1.32): grades
              // to step 12 of 16 (fraction 12/15 ≈ 0.8) → "High load".
              nodes: [node({ name: 'nova1-1', state: 'ALLOCATED', allocCpus: 64, cpuLoadRatio: 1.0 })],
            },
            {
              u: 3,
              height: 1,
              label: 'nova1-2',
              columns: 1,
              rows: 1,
              nodes: [node({ name: 'nova1-2', inSlurm: false, state: null, availability: null })],
            },
          ],
        },
      ],
    },
    {
      name: 'GPU',
      racks: [
        {
          id: 'AD46',
          label: 'AD46', position: null, facing: 'east', dimensions: { width: 0.6, depth: 1.07, height: 2 },
          grid: { row: 'AD', column: 46 },
          boxes: [
            {
              u: 3,
              height: 4,
              label: 'nova2-gpu-1',
              columns: 1,
              rows: 1,
              nodes: [node({ name: 'nova2-gpu-1', state: 'MIXED' })],
            },
          ],
        },
      ],
    },
  ],
  unplaced: [node({ name: 'nova1-99' })],
  updatedAt: '2026-10-07T12:00:00.000Z',
};

function setupFetch(overrides: { handler?: () => unknown; fail?: boolean } = {}) {
  const fetchMock = jest.fn(() => {
    if (overrides.fail) {
      return Promise.reject(new TypeError('fetch failed'));
    }
    return Promise.resolve(okJson(overrides.handler ? overrides.handler() : TOPOLOGY_BODY));
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

// Routes by URL, unlike setupFetch() above, which returns the same topology
// body no matter what's requested. Needed to test the ui-settings-driven
// preferences (maxRacksPerRow, rackOrder), since RacksSection now fetches
// both /topology and /ui-settings.
function setupFetchByUrl(uiSettingsTopology: { maxRacksPerRow: number; rackOrder: string[] }) {
  const fetchMock = jest.fn((url: string) => {
    if (url.includes('ui-settings')) {
      return Promise.resolve(
        okJson({
          charts: {
            cpu: { showSecondaryLayer: true },
            memory: { showSecondaryLayer: true },
            gpu: { showSecondaryLayer: true },
          },
          navbar: { enabled: true, title: 'Slurm View', color: '#0f766e' },
          topology: uiSettingsTopology,
        }),
      );
    }
    return Promise.resolve(okJson(TOPOLOGY_BODY));
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function renderSection(snapshotAt: string | null = null) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <RacksSection snapshotAt={snapshotAt} />
    </QueryClientProvider>,
  );
}

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('RacksSection', () => {
  test('renders racked nodes on the pod tab and the unplaced group on its own tab', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.getByLabelText('nova1-1: Allocated')).toBeTruthy();
    expect(screen.getByLabelText('nova1-2: Not in Slurm')).toBeTruthy();
    // Unplaced lives on its own tab, not stacked under the pod.
    expect(screen.queryByText(/Unplaced nodes/)).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Unplaced' }));
    expect(screen.getByText(/Unplaced nodes/)).toBeTruthy();
    expect(screen.getByLabelText('nova1-99: Idle')).toBeTruthy();
    expect(screen.queryByText('BD31')).toBeNull();
  });

  test('legend shows a live count per status', async () => {
    setupFetch();
    renderSection();

    await waitFor(() => expect(screen.getByLabelText('Status legend')).toBeTruthy());
    const legend = screen.getByLabelText('Status legend');
    expect(legend.textContent).toContain('Allocated(1)');
    expect(legend.textContent).toContain('Idle(1)');
    expect(legend.textContent).toContain('Not in Slurm(1)');
  });

  test('clicking a node opens the fixed detail panel with its data', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByLabelText('nova1-1: Allocated')).toBeTruthy());
    await user.click(screen.getByLabelText('nova1-1: Allocated'));

    await waitFor(() => expect(screen.getByRole('region', { name: 'Details for nova1-1' })).toBeTruthy());
    expect(screen.getByText('64 / 64')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
  });

  test('not-in-Slurm node shows the retired/typo note instead of live fields', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByLabelText('nova1-2: Not in Slurm')).toBeTruthy());
    await user.click(screen.getByLabelText('nova1-2: Not in Slurm'));

    await waitFor(() =>
      expect(screen.getByText(/not reported by Slurm/)).toBeTruthy(),
    );
  });

  test('searching dims non-matching nodes rather than removing them', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByLabelText('nova1-1: Allocated')).toBeTruthy());
    await user.type(screen.getByLabelText('Search node'), 'nova1-1');

    // Still present, not removed from the DOM.
    expect(screen.getByLabelText('nova1-2: Not in Slurm')).toBeTruthy();
    expect(screen.getByLabelText('nova1-2: Not in Slurm').className).toContain('opacity-20');
    expect(screen.getByLabelText('nova1-1: Allocated').className).not.toContain('opacity-20');
    expect(screen.getByText('1 of 4 nodes match')).toBeTruthy();
  });

  test('switching to CPU-load coloring relabels and recolors every node', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByLabelText('nova1-1: Allocated')).toBeTruthy());
    await user.selectOptions(screen.getByLabelText('Color by'), 'load');

    // Same nodes, relabeled by load instead of status. nova1-2 isn't
    // reported by Slurm at all, so it has no load data; nova1-99 (and the
    // GPU pod's node, both idle with nothing allocated) grade as idle, not
    // "no data" — idle is a normal state, not a gap in reporting.
    expect(screen.getByLabelText('nova1-1: High load')).toBeTruthy();
    expect(screen.getByLabelText('nova1-2: No load data')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Unplaced' }));
    expect(screen.getByLabelText('nova1-99: Idle')).toBeTruthy();

    // Legend counts are global, independent of which tab is active.
    const legend = screen.getByLabelText('Status legend');
    expect(legend.textContent).toContain('High load(1)');
    expect(legend.textContent).toContain('Idle(2)');
    expect(legend.textContent).toContain('No load data(1)');
    // The status-specific entries are gone, not just re-counted.
    expect(legend.textContent).not.toContain('Allocated');
  });

  test('pods render as tabs: only one pod is shown at a time', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.queryByText('AD46')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Compute pod' }).getAttribute('aria-selected')).toBe('true');

    await user.click(screen.getByRole('tab', { name: 'GPU pod' }));
    expect(screen.getByText('AD46')).toBeTruthy();
    expect(screen.queryByText('BD31')).toBeNull();
    expect(screen.getByRole('tab', { name: 'GPU pod' }).getAttribute('aria-selected')).toBe('true');
  });

  test('rack scale switches between compact (default) and full height', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    // Compact is the default: the occupied-span label is visible.
    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.getByText('U1–U3')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Rack scale'), 'full');
    expect(screen.queryByText('U1–U3')).toBeNull();

    await user.selectOptions(screen.getByLabelText('Rack scale'), 'compact');
    expect(screen.getByText('U1–U3')).toBeTruthy();
  });

  test('no layout configured falls back to a flat list of every node', async () => {
    setupFetch({
      handler: () => ({
        configured: false,
        rackHeight: 42,
        loadThresholds: { lowMax: 0.33, mediumMax: 0.66 },
        loadGradientSteps: 16,
        pods: [],
        unplaced: [node({ name: 'nova1-1' }), node({ name: 'nova1-2' })],
        updatedAt: '2026-10-07T12:00:00.000Z',
      }),
    });
    renderSection();

    await waitFor(() => expect(screen.getByText(/No rack layout is configured/)).toBeTruthy());
    expect(screen.getByText(/Unplaced nodes/)).toBeTruthy();
    expect(screen.queryByText('BD31')).toBeNull();
  });

  test("combined view pulls every pod's racks into one view, as a tab alongside the pods", async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    // Single-pod tabs are the default; the other pod's rack isn't shown.
    expect(screen.queryByText('AD46')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Combined view' }));

    // Both pods' racks now render together, and the pod/combined/unplaced
    // tabs are all still there to switch back out.
    expect(screen.getByText('BD31')).toBeTruthy();
    expect(screen.getByText('AD46')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Compute pod' })).toBeTruthy();
    // Each rack is labeled with its pod name, since there's no tab heading
    // to disambiguate them anymore.
    expect(screen.getByText('Compute')).toBeTruthy();
    expect(screen.getByText('GPU')).toBeTruthy();
    // Unplaced nodes still show, now inline rather than on their own tab.
    expect(screen.getByText(/Unplaced nodes/)).toBeTruthy();
    expect(screen.getByLabelText('nova1-99: Idle')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Compute pod' }));
    expect(screen.queryByText('AD46')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Compute pod' }).getAttribute('aria-selected')).toBe('true');
  });

  test("combined view applies the user's saved rack order from ui-settings", async () => {
    setupFetchByUrl({ maxRacksPerRow: 6, rackOrder: ['AD46', 'BD31'] });
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    await user.click(screen.getByRole('tab', { name: 'Combined view' }));
    await waitFor(() => expect(screen.getByText('AD46')).toBeTruthy());

    // Default order is Compute (BD31) before GPU (AD46), alphabetically by
    // pod name; the saved rackOrder puts AD46 first instead.
    const rackLabels = screen.getAllByLabelText(/^Rack [A-Z0-9]+$/).map((element) => element.getAttribute('aria-label'));
    expect(rackLabels).toEqual(['Rack AD46', 'Rack BD31']);
  });

  test('combined view tab is hidden when there is only one pod', async () => {
    setupFetch({
      handler: () => ({
        ...TOPOLOGY_BODY,
        pods: [TOPOLOGY_BODY.pods[0]],
      }),
    });
    renderSection();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.queryByRole('tab', { name: 'Combined view' })).toBeNull();
  });

  test('fullscreen button toggles a viewport-filling layout (jsdom has no real Fullscreen API)', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());

    const button = screen.getByRole('button', { name: 'Fullscreen' });
    expect(button.getAttribute('aria-pressed')).toBe('false');

    // jsdom doesn't implement Element.requestFullscreen, so this exercises
    // the CSS-fallback path (see PodView.tsx's toggleFullscreen) rather than
    // the real Fullscreen API — the fallback exists for exactly
    // environments where that API is unavailable or refused.
    await user.click(button);
    expect(screen.getByRole('button', { name: 'Exit fullscreen' }).getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
    expect(screen.getByRole('button', { name: 'Fullscreen' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('Escape exits the CSS-fallback fullscreen mode', async () => {
    setupFetch();
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeTruthy();
  });

  test('whole Node Status section is hidden when features.rackTopologyView is off', async () => {
    const fetchMock = jest.fn((url: string) => {
      if (url.includes('ui-settings')) {
        return Promise.resolve(
          okJson({
            charts: {
              cpu: { showSecondaryLayer: true },
              memory: { showSecondaryLayer: true },
              gpu: { showSecondaryLayer: true },
            },
            navbar: { enabled: true, title: 'Slurm View', color: '#0f766e' },
            topology: { maxRacksPerRow: 6, rackOrder: [] },
            features: { snapshotHistory: false, rackTopologyView: false },
          }),
        );
      }
      return Promise.resolve(okJson(TOPOLOGY_BODY));
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = renderSection();

    await waitFor(() => expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('ui-settings'))).toBe(true));
    await waitFor(() => expect(container.querySelector('#node-status')).toBeNull());
    expect(screen.queryByText('BD31')).toBeNull();
  });

  // The Current/Snapshot selector itself is no longer owned by this
  // component — it moved to DashboardPage.tsx so it can drive Resource
  // Utilization too (see dashboard-page.test.tsx). RacksSection just reacts
  // to the `snapshotAt` prop it's given.
  test('snapshotAt null (the default) renders the live view with no snapshot banner', async () => {
    setupFetch();
    renderSection(null);

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.queryByText(/Showing a historical snapshot/)).toBeNull();
    expect(screen.getByText(/Last updated:/)).toBeTruthy();
  });

  test('a non-null snapshotAt shows the dummy-data banner and synthesized nodes, without a second fetch', async () => {
    const fetchMock = setupFetch();
    renderSection('2026-11-10T15:00:00.000Z');

    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
    expect(screen.getByText(/Showing a historical snapshot/)).toBeTruthy();
    expect(screen.getByText(/^Snapshot of /)).toBeTruthy();
    // Still the same nodes/racks — the snapshot is a client-side transform
    // of the live response, not a different dataset or a second fetch.
    expect(screen.getByLabelText(/^nova1-1:/)).toBeTruthy();
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes('topology'))).toHaveLength(1);
  });

  test('fetch failure surfaces a retryable panel', async () => {
    let shouldFail = true;
    global.fetch = jest.fn(() =>
      shouldFail ? Promise.reject(new TypeError('fetch failed')) : Promise.resolve(okJson(TOPOLOGY_BODY)),
    ) as unknown as typeof fetch;
    renderSection();
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy(), { timeout: 8000 });
    shouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('BD31')).toBeTruthy());
  });
});
