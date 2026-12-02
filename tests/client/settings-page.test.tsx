/** @jest-environment jsdom */
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createTestQueryClient } from './test-query-client';
import { routeTree } from '../../src/client/routeTree.gen';

const UI_SETTINGS = {
  charts: {
    cpu: { showSecondaryLayer: true },
    memory: { showSecondaryLayer: true },
    gpu: { showSecondaryLayer: true },
  },
  navbar: { enabled: true, title: 'Slurm View', color: '#1f2937' },
  rackTheme: 'hardware',
  topology: { maxRacksPerRow: 6, rackOrder: [] as string[] },
  features: { snapshotHistory: true, rackTopologyView: true, snapshotUsageChart: true },
  snapshots: {
    intervalMinutes: 15,
    retentionDays: 7,
    maxStorageMiB: 1024,
    highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 },
  },
};

function rack(id: string) {
  return { id, label: id, grid: null, position: null, facing: 'east', dimensions: { width: 0.6, depth: 1.07, height: 2 }, boxes: [] };
}

const TOPOLOGY = {
  configured: true,
  rackHeight: 42,
  loadThresholds: { lowMax: 0.33, mediumMax: 0.66 },
  loadGradientSteps: 16,
  floorTileMeters: 0.6096,
  fixtures: [],
  pods: [{ name: 'Compute', racks: [rack('BD31'), rack('BE31')] }],
  unplaced: [],
  updatedAt: '2026-11-18T12:00:00.000Z',
};

function okJson(body: unknown) {
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: () => Promise.resolve(body) } as unknown as Response;
}

function renderSettings() {
  const patches: unknown[] = [];
  global.fetch = jest.fn((url: string, init?: RequestInit) => {
    if (url.includes('/api/v1/ui-settings')) {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          rackTheme: string;
          topology: { maxRacksPerRow: number; rackOrder: string[] };
          features: Record<string, boolean>;
        };
        patches.push(body);
        return Promise.resolve(
          okJson({
            ...UI_SETTINGS,
            rackTheme: body.rackTheme,
            topology: body.topology,
            features: { ...UI_SETTINGS.features, ...body.features },
          }),
        );
      }
      return Promise.resolve(okJson(UI_SETTINGS));
    }
    if (url.includes('/api/v1/topology')) return Promise.resolve(okJson(TOPOLOGY));
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  }) as unknown as typeof fetch;
  const queryClient = createTestQueryClient({ retry: false });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/settings'] }), context: { queryClient } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { patches };
}

const originalFetch = global.fetch;
beforeAll(() => {
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => {
  global.fetch = originalFetch;
});

describe('SettingsPage', () => {
  test('save is only offered once something changed, and saving clears the unsaved state', async () => {
    const { patches } = renderSettings();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText('No changes')).toBeTruthy());
    const save = screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await user.click(screen.getByRole('switch', { name: 'Snapshot usage chart' }));
    expect(screen.getByText('You have unsaved changes')).toBeTruthy();
    expect(save.disabled).toBe(false);

    await user.click(save);
    await waitFor(() => expect(screen.getByText('All changes saved')).toBeTruthy());
    expect(patches).toEqual([
      {
        rackTheme: 'hardware',
        topology: { maxRacksPerRow: 6, rackOrder: ['BD31', 'BE31'] },
        features: { rackTopologyView: true, snapshotUsageChart: false },
      },
    ]);
  });

  test('the node style is chosen from three previews and saved', async () => {
    const { patches } = renderSettings();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole('radio', { name: /Flat/ })).toBeTruthy());
    expect((screen.getByRole('radio', { name: /Hardware/ }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole('radio', { name: /Flat/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByText('All changes saved')).toBeTruthy());
    expect((patches[0] as { rackTheme: string }).rackTheme).toBe('flat');
  });

  test('discard puts every setting back', async () => {
    renderSettings();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move BD31 down' })).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Move BD31 down' }));
    expect(screen.getByText('You have unsaved changes')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByText('No changes')).toBeTruthy();
  });

  test('an out-of-range row width is flagged inline and blocks saving', async () => {
    renderSettings();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByLabelText('Racks per row')).toBeTruthy());
    const input = screen.getByLabelText('Racks per row');
    await user.clear(input);
    await user.type(input, '42');
    expect(screen.getByText(/Enter a whole number from 1 to 20/)).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('rack settings are disabled while the Node Status section is off', async () => {
    renderSettings();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Node Status section' })).toBeTruthy());
    await user.click(screen.getByRole('switch', { name: 'Node Status section' }));
    expect((screen.getByLabelText('Racks per row') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move BD31 down' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('links back to the dashboard', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeTruthy());
  });
});
