/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { createTestQueryClient } from './test-query-client';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JobsSection } from '../../src/client/features/jobs/JobsSection';
import { parseDashboardSearch } from '../../src/client/features/jobs/jobs-search';
import { jobsKeys, uiSettingsKeys } from '../../src/client/api/query-keys';
import type { JobFilterPreset } from '../../src/shared/api/v1/ui-settings';

interface JobOverrides {
  id?: string;
  partition?: string | null;
  name?: string | null;
  user?: string | null;
  account?: string | null;
  state?: string;
  stateReason?: string | null;
  nodeCount?: number | null;
}

function makeJob(overrides: JobOverrides = {}): Record<string, unknown> {
  return {
    id: '101',
    jobId: '101',
    arrayJobId: null,
    arrayTaskId: null,
    partition: 'gpu',
    name: 'train-model',
    user: 'alice',
    account: 'lab',
    qos: null,
    state: 'RUNNING',
    stateFlags: [],
    stateReason: null,
    timeLimit: { kind: 'finite', seconds: 7200 },
    submitTime: '2026-09-09T10:00:00.000Z',
    startTime: '2026-09-09T10:05:00.000Z',
    endTime: null,
    nodeCount: 2,
    nodeExpression: 'gpu[01-02]',
    requested: { cpus: 8, memoryMiB: 32768, gpus: { total: 2, byType: { a100: 2 } } },
    allocated: { cpus: 8, memoryMiB: 32768, nodes: 2, gpus: { total: 2, byType: { a100: 2 } } },
    workdir: null,
    command: null,
    stdoutPath: null,
    dependency: null,
    exitCode: null,
    derivedExitCode: null,
    flags: [],
    ...overrides,
  };
}

function jobsPage(ids: string[], page: number, pageSize: number, totalItems: number) {
  const totalPages = Math.ceil(totalItems / pageSize);
  return {
    jobs: ids.map((id, index) =>
      makeJob({ id, jobId: id, name: `job-${id}`, user: index % 2 === 0 ? 'alice' : 'bob' })
    ),
    pagination: { page, pageSize, totalItems, totalPages },
    updatedAt: '2026-09-09T12:00:00.000Z',
  };
}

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

const PARTITIONS_BODY = { partitions: ['gpu'], updatedAt: '2026-09-09T12:00:00.000Z' };
const UI_SETTINGS_BODY = {
  charts: {
    cpu: { showSecondaryLayer: true },
    memory: { showSecondaryLayer: true },
    gpu: { showSecondaryLayer: true },
  },
  navbar: { enabled: true, title: 'Slurm View', color: '#e7000b' },
  filters: { myJobs: { available: true }, presets: [] },
};
const UI_SETTINGS_UNAVAILABLE_BODY = {
  ...UI_SETTINGS_BODY,
  filters: { myJobs: { available: false }, presets: [] },
};
const GPU_PRESET: JobFilterPreset = { id: 'lab-gpu', label: 'Lab GPU Jobs', filters: { partition: ['gpu'], account: ['lab'] } };
const PENDING_PRESET: JobFilterPreset = { id: 'pending', label: 'Pending Jobs', filters: { state: ['PENDING'] } };

function settingsWithPresets(presets: JobFilterPreset[], myJobsAvailable = true) {
  return okJson({ ...UI_SETTINGS_BODY, filters: { myJobs: { available: myJobsAvailable }, presets } });
}

function setupFetch(
  jobsHandler: (url: string) => Promise<Response> | Response,
  uiSettingsHandler: () => Promise<Response> | Response = () => okJson(UI_SETTINGS_BODY)
) {
  const fetchMock = jest.fn((url: string) => {
    if (url.includes('/api/v1/ui-settings')) {
      return Promise.resolve(uiSettingsHandler());
    }
    if (url.includes('/api/v1/partitions')) {
      return Promise.resolve(okJson(PARTITIONS_BODY));
    }
    return Promise.resolve(jobsHandler(url));
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function renderSection(initialUrl: string, options: { client?: QueryClient } = {}) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    validateSearch: (search: Record<string, unknown>) => parseDashboardSearch(search),
    component: JobsSection,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });
  const client = options.client ?? createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return { ...view, router, client };
}

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
  jest.restoreAllMocks();
});

describe('JobsSection', () => {
  test('selecting, refining, reapplying, and switching presets updates ownership and the queue atomically', async () => {
    const fetchMock = setupFetch(
      () => okJson(jobsPage(['101'], 1, 50, 250)),
      () => settingsWithPresets([GPU_PRESET, PENDING_PRESET]),
    );
    const { router } = renderSection('/?page=3&pageSize=50&myJobs=true&user=bob');
    const user = userEvent.setup();
    const gpu = await screen.findByRole('button', { name: 'Lab GPU Jobs' });
    const pending = screen.getByRole('button', { name: 'Pending Jobs' });
    expect(screen.getAllByRole('button').filter((button) => button.hasAttribute('aria-pressed')))
      .toEqual([screen.getByRole('button', { name: 'My Jobs' }), gpu, pending]);

    await user.click(gpu);
    let group = await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    expect(gpu.getAttribute('aria-pressed')).toBe('true');
    expect(router.state.location.search).toEqual({
      page: 1, pageSize: 50, preset: 'lab-gpu', presetFields: 'partition,account',
      partition: ['gpu'], account: ['lab'],
    });

    let input = screen.getByRole('combobox', { name: 'Filter value' });
    await user.type(input, 'user:xyz{Enter}');
    const manualChip = await screen.findByRole('button', { name: 'Remove User filter' });
    expect(group.contains(manualChip)).toBe(false);
    expect(manualChip.parentElement?.className)
      .toBe(within(group).getByRole('button', { name: 'Remove Account filter' }).parentElement?.className);

    await user.type(input, 'partition:gpu name:train');
    await user.click(screen.getByRole('button', { name: 'Add Filters' }));
    await screen.findByTitle('Name: train');
    expect(within(group).getByTitle('Partition: gpu')).toBeTruthy();
    expect(within(group).queryByText('Edited')).toBeNull();

    await user.type(input, 'partition:compute{Enter}');
    await screen.findByTitle('Partition: compute');
    expect(within(group).queryByTitle('Partition: compute')).toBeNull();
    expect(within(group).getByText('Edited')).toBeTruthy();
    expect(gpu.getAttribute('aria-pressed')).toBe('true');
    expect(router.state.location.search).toMatchObject({ presetFields: 'account', partition: ['gpu', 'compute'] });

    const myJobs = screen.getByRole('button', { name: 'My Jobs' });
    await user.click(myJobs);
    expect(myJobs.getAttribute('aria-pressed')).toBe('true');
    await user.click(within(group).getByRole('button', { name: 'Remove Lab GPU Jobs preset' }));
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('listbox', { name: 'Filter suggestions' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Lab GPU Jobs preset' })).toBeNull();
    expect(router.state.location.search).toEqual({
      page: 1, pageSize: 50, myJobs: true, user: ['xyz'], name: ['train'], partition: ['gpu', 'compute'],
    });

    await user.click(gpu);
    group = await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    await user.click(within(group).getByRole('button', { name: 'Remove Partition filter' }));
    expect(within(group).getByText('Edited')).toBeTruthy();
    input = screen.getByRole('combobox', { name: 'Filter value' });
    await user.type(input, 'partition:gpu{Enter}');
    await screen.findByTitle('Partition: gpu');
    expect(within(group).queryByTitle('Partition: gpu')).toBeNull();
    await user.click(gpu);
    expect(within(group).getByTitle('Partition: gpu')).toBeTruthy();
    expect(within(group).queryByText('Edited')).toBeNull();
    expect(myJobs.getAttribute('aria-pressed')).toBe('false');

    await user.click(pending);
    const pendingGroup = await screen.findByRole('group', { name: 'Pending Jobs preset' });
    expect(gpu.getAttribute('aria-pressed')).toBe('false');
    expect(router.state.location.search).toEqual({
      page: 1, pageSize: 50, state: ['PENDING'], preset: 'pending', presetFields: 'state',
    });
    await user.click(within(pendingGroup).getByRole('button', { name: 'Remove State filter' }));
    expect(screen.queryByRole('group', { name: 'Pending Jobs preset' })).toBeNull();
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 50 });

    await user.click(gpu);
    await user.click(myJobs);
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 50 });
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/jobs'))
      .every(([url]) => !new URL(url).searchParams.has('preset') && !new URL(url).searchParams.has('presetFields')))
      .toBe(true);
  });

  test('applying an equivalent multi-value preset keeps the page and reuses the query', async () => {
    const presetDefinition = { ...GPU_PRESET, filters: { partition: ['gpu', 'gpu-large'], account: ['lab'] } };
    const fetchMock = setupFetch(
      () => okJson(jobsPage(['101'], 2, 20, 80)),
      () => settingsWithPresets([presetDefinition], false),
    );
    const { client, router } = renderSection('/?page=2&partition=GPU-large&partition=gpu&account=lab');
    await screen.findByText('job-101');
    const preset = await screen.findByRole('button', { name: 'Lab GPU Jobs' });
    expect(screen.queryByRole('button', { name: 'My Jobs' })).toBeNull();
    expect(preset.getAttribute('aria-pressed')).toBe('false');
    const queries = client.getQueryCache().findAll({ queryKey: jobsKeys.all });
    fetchMock.mockClear();

    await userEvent.setup().click(preset);

    await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    expect(router.state.location.search).toMatchObject({ page: 2, partition: ['gpu', 'gpu-large'] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getQueryCache().findAll({ queryKey: jobsKeys.all })).toEqual(queries);
  });

  test('removing one preset value detaches the entire field and leaves its remaining values after removing the preset', async () => {
    const preset = { ...GPU_PRESET, filters: { partition: ['gpu', 'gpu-large'], account: ['lab'] } };
    setupFetch(() => okJson(jobsPage(['101'], 1, 20, 1)), () => settingsWithPresets([preset]));
    const { router } = renderSection('/');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Lab GPU Jobs' }));
    const group = await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    await user.click(within(group).getByRole('button', { name: 'Remove Partition filter value gpu-large' }));
    expect(within(group).queryByTitle('Partition: gpu')).toBeNull();
    expect(within(group).getByText('Edited')).toBeTruthy();
    expect(router.state.location.search).toMatchObject({ presetFields: 'account', partition: ['gpu'] });

    await user.click(within(group).getByRole('button', { name: 'Remove Lab GPU Jobs preset' }));
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 20, partition: ['gpu'] });
    expect(screen.getByRole('button', { name: 'Remove Partition filter' })).toBeTruthy();
  });

  test('requests bookmarked values immediately and restores grouping when settings arrive', async () => {
    let resolveSettings!: (response: Response) => void;
    const settings = new Promise<Response>((resolve) => { resolveSettings = resolve; });
    const fetchMock = setupFetch(() => okJson(jobsPage(['101'], 2, 20, 80)), () => settings);
    const { router } = renderSection('/?page=2&preset=lab-gpu&presetFields=account,partition&partition=gpu&account=lab');
    await screen.findByText('job-101');
    expect(screen.queryByRole('group', { name: 'Lab GPU Jobs preset' })).toBeNull();
    expect(router.state.location.search).toMatchObject({ preset: 'lab-gpu', presetFields: 'partition,account' });
    expect(fetchMock.mock.calls.map(([url]) => new URL(url))
      .find((url) => url.pathname.endsWith('/jobs'))?.searchParams.get('partition')).toBe('gpu');
    fetchMock.mockClear();

    await act(async () => resolveSettings(settingsWithPresets([{ ...GPU_PRESET, label: 'Renamed GPU Jobs' }])));
    const group = await screen.findByRole('group', { name: 'Renamed GPU Jobs preset' });
    expect(within(group).getByTitle('Account: lab')).toBeTruthy();
    expect(within(group).getByTitle('Partition: gpu')).toBeTruthy();
    expect(within(group).queryByText('Edited')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('reconciles changed, added, and removed criteria while preserving bookmark values', async () => {
    const fetchMock = setupFetch(
      () => okJson(jobsPage(['101'], 2, 20, 80)),
      () => settingsWithPresets([{ ...GPU_PRESET, filters: { partition: ['compute'], account: ['lab'], state: ['RUNNING'] } }]),
    );
    const { router } = renderSection('/?page=2&preset=lab-gpu&presetFields=name,account,partition&partition=gpu&account=lab&name=train');
    const group = await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    expect(within(group).getByTitle('Account: lab')).toBeTruthy();
    expect(within(group).getByText('Edited')).toBeTruthy();
    expect(within(group).queryByTitle('Partition: gpu')).toBeNull();
    expect(within(group).queryByTitle('Name: train')).toBeNull();
    expect(screen.getByTitle('Partition: gpu')).toBeTruthy();
    expect(screen.getByTitle('Name: train')).toBeTruthy();
    expect(screen.queryByTitle('State: RUNNING')).toBeNull();
    await waitFor(() => expect(router.state.location.search).toMatchObject({
      page: 2, preset: 'lab-gpu', presetFields: 'account', partition: ['gpu'], account: ['lab'], name: ['train'],
    }));
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/jobs'))).toHaveLength(1);
  });

  test.each([
    ['deleted', []],
    ['no matching owned criteria', [{ ...GPU_PRESET, filters: { partition: ['compute'] } }]],
  ])('preserves bookmarked values when the preset has %s', async (_, presets) => {
    setupFetch(() => okJson(jobsPage(['101'], 1, 20, 1)), () => settingsWithPresets(presets));
    const { router } = renderSection('/?preset=lab-gpu&presetFields=partition&partition=gpu&account=lab');
    await waitFor(() => expect(router.state.location.search).toEqual({
      page: 1, pageSize: 20, partition: ['gpu'], account: ['lab'],
    }));
    expect(screen.queryByRole('group', { name: 'Lab GPU Jobs preset' })).toBeNull();
    expect(screen.getByTitle('Partition: gpu')).toBeTruthy();
    expect(screen.getByTitle('Account: lab')).toBeTruthy();
  });

  test('explicit filter edits during loading and after settings failure preserve unaffected ownership', async () => {
    let rejectSettings!: (error: Error) => void;
    const settings = new Promise<Response>((_, reject) => { rejectSettings = reject; });
    setupFetch(() => okJson(jobsPage(['101'], 1, 20, 1)), () => settings);
    const { client, router } = renderSection(
      '/?preset=lab-gpu&presetFields=partition,account&partition=gpu&account=lab',
      { client: createTestQueryClient({ retry: false }) },
    );
    await screen.findByText('job-101');
    const user = userEvent.setup();
    const input = screen.getByRole('combobox', { name: 'Filter value' });
    await user.type(input, 'partition:compute{Enter}');
    expect(router.state.location.search).toMatchObject({
      preset: 'lab-gpu', presetFields: 'account', partition: ['gpu', 'compute'], account: ['lab'],
    });

    await act(async () => rejectSettings(new Error('UI settings unavailable')));
    await waitFor(() => expect(client.getQueryState(uiSettingsKeys.detail)?.status).toBe('error'));
    await user.type(input, 'user:alice{Enter}');
    expect(router.state.location.search).toMatchObject({ preset: 'lab-gpu', presetFields: 'account', user: ['alice'] });
    expect(screen.queryByRole('group', { name: 'Lab GPU Jobs preset' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove Account filter' }));
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 20, partition: ['gpu', 'compute'], user: ['alice'] });
  });

  test('long job names truncate visually with the full value in title', async () => {
    const longName = `train-model-with-an-excessively-long-descriptive-name-${'x'.repeat(80)}`;
    setupFetch(() =>
      okJson({
        ...jobsPage(['101'], 1, 20, 1),
        jobs: [makeJob({ id: '101', name: longName })],
      })
    );
    renderSection('/');

    await waitFor(() => expect(screen.getByTitle(longName)).toBeTruthy());
    const cell = screen.getByTitle(longName);
    expect(cell.textContent).toBe(longName);
    expect(cell.className).toContain('truncate');
  });

  test('renders DTO rows with nulls as em dashes, never N/A', async () => {
    setupFetch(() =>
      okJson({
        ...jobsPage(['101'], 1, 20, 1),
        jobs: [makeJob({ id: '101', name: null, account: null, stateReason: null })],
      })
    );
    renderSection('/');

    await waitFor(() => expect(screen.getByText('101')).toBeTruthy());
    expect(screen.queryByText('N/A')).toBeNull();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  test('page change requests the correct page', async () => {
    const pageOne = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const pageTwo = Array.from({ length: 5 }, (_, i) => String(i + 11));
    const fetchMock = setupFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return okJson(page === 1 ? jobsPage(pageOne, 1, 10, 15) : jobsPage(pageTwo, 2, 10, 15));
    });
    renderSection('/?page=1&pageSize=10');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => (url as string).includes('page=2'))).toBe(true)
    );
    await waitFor(() => expect(screen.getByText('job-11')).toBeTruthy());
  });

  test('single filter commits on Enter with page reset, not while typing', async () => {
    const fetchMock = setupFetch(() => okJson(jobsPage(['9'], 1, 20, 1)));
    renderSection('/?page=2');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-9')).toBeTruthy());
    // The fixture reports one page while the URL asks for page 2; wait for
    // the clamp refetch to settle before asserting typing fires nothing.
    await waitFor(() => expect(screen.getByText('Showing 1 to 1 of 1 jobs')).toBeTruthy());
    fetchMock.mockClear();
    await user.selectOptions(screen.getByLabelText('Filter field'), 'user');
    await user.type(screen.getByLabelText('Filter value'), 'bob');

    expect(fetchMock).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');

    await waitFor(
      () =>
        expect(
          fetchMock.mock.calls.some(
            ([url]) =>
              (url as string).includes('user=bob') && (url as string).includes('page=1')
          )
        ).toBe(true),
      { timeout: 5000 }
    );
    await waitFor(() => expect(screen.getByTitle('User: bob')).toBeTruthy());
  });

  test('compound filters commit every pair at once as repeated API parameters', async () => {
    const fetchMock = setupFetch(() => okJson(jobsPage(['9'], 1, 20, 1)));
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-9')).toBeTruthy());
    fetchMock.mockClear();
    await user.type(screen.getByLabelText('Filter value'), 'user:alice user:bob state:RUNNING state:PENDING name:"train + test"');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(params.getAll('user')).toEqual(['alice', 'bob']);
    expect(params.getAll('state')).toEqual(['RUNNING', 'PENDING']);
    expect(params.getAll('name')).toEqual(['train + test']);
    expect(params.get('page')).toBe('1');
  });

  test('duplicates preserve pagination, while adding and removing individual values resets it', async () => {
    const fetchMock = setupFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return okJson(jobsPage([String(page)], page, 20, 80));
    });
    const { router } = renderSection('/?page=2&user=alice');
    await screen.findByText('job-2');
    const user = userEvent.setup();
    const input = screen.getByRole('combobox', { name: 'Filter value' });
    await user.selectOptions(screen.getByLabelText('Filter field'), 'user');
    fetchMock.mockClear();

    await user.type(input, 'ALICE{Enter}');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(router.state.location.search.page).toBe(2);

    await user.type(input, 'bob{Enter}');
    await screen.findByText('job-1');
    expect(router.state.location.search).toMatchObject({ page: 1, user: ['alice', 'bob'] });
    const chip = screen.getByRole('group', { name: 'User filter' });
    expect(within(chip).getByRole('button', { name: 'Remove User filter value alice' })).toBeTruthy();
    const second = within(chip).getByRole('button', { name: 'Remove User filter value bob' });
    expect(within(chip).getAllByText('User:')).toHaveLength(1);
    expect(within(chip).getByText('OR')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('job-2');
    expect(router.state.location.search).toMatchObject({ page: 2, user: ['alice', 'bob'] });
    expect(new URL(fetchMock.mock.calls.at(-1)![0]).searchParams.getAll('user')).toEqual(['alice', 'bob']);

    second.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    expect(router.state.location.search).toMatchObject({ page: 1, user: ['alice'] });
    expect(screen.queryByRole('group', { name: 'User filter' })).toBeNull();
    expect(screen.queryByText('OR')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove User filter' }));
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 20 });
    expect(screen.queryByTitle('User: alice')).toBeNull();
  });

  test('invalid values in compound input leave filters, preset ownership, and page untouched', async () => {
    const fetchMock = setupFetch(
      () => okJson(jobsPage(['101'], 2, 20, 80)),
      () => settingsWithPresets([GPU_PRESET]),
    );
    const { router } = renderSection('/?page=2&preset=lab-gpu&presetFields=partition&partition=gpu');
    const preset = await screen.findByRole('group', { name: 'Lab GPU Jobs preset' });
    await screen.findByText('job-101');
    const initialSearch = router.state.location.href;
    const input = screen.getByRole('combobox', { name: 'Filter value' });
    fetchMock.mockClear();

    await userEvent.setup().type(input, 'partition:gpu-large partition:invalid* user:bob{Enter}');

    expect(screen.getByRole('status').textContent).toMatch(/Partition.*only letters/);
    expect(router.state.location.href).toBe(initialSearch);
    expect(within(preset).getByTitle('Partition: gpu')).toBeTruthy();
    expect(screen.queryByTitle('Partition: gpu-large')).toBeNull();
    expect(screen.queryByTitle('User: bob')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('invalid colon input shows a hint and commits nothing', async () => {
    const fetchMock = setupFetch(() => okJson(jobsPage(['9'], 1, 20, 1)));
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-9')).toBeTruthy());
    fetchMock.mockClear();
    await user.type(screen.getByLabelText('Filter value'), 'bogus:');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(screen.getByText('Invalid format! Use: key1:value1 key2:value2')).toBeTruthy()
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('columns follow the agreed order without State reason', async () => {
    setupFetch(() => okJson(jobsPage(['1'], 1, 20, 1)));
    renderSection('/');

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual([
      'Job ID',
      'Partition',
      'Name',
      'User',
      'State',
      'Time limit',
      'Time left',
      'Nodes',
      'Account',
      'Submitted',
      'Open',
    ]);
  });

  test('error state offers retry, empty state offers clear filters', async () => {    let shouldFail = true;
    setupFetch(() => {
      if (shouldFail) {
        return Promise.reject(new TypeError('fetch failed'));
      }
      return okJson(jobsPage([], 1, 20, 0));
    });
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy(), { timeout: 8000 });
    shouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByText('No jobs match the current filters.')).toBeTruthy()
    );
  });

  test('My Jobs toggle activates the filter, resets pagination, and keeps other filters', async () => {
    const fetchMock = setupFetch((url) => {
      const params = new URL(url).searchParams;
      const page = Number(params.get('page'));
      return params.get('myJobs') === 'true'
        ? okJson(jobsPage(['9'], page, 10, 1))
        : okJson(jobsPage(['1'], page, 10, 25));
    });
    renderSection('/?user=alice&page=2&pageSize=10');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    const toggle = screen.getByRole('button', { name: 'My Jobs' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fetchMock.mockClear();
    await user.click(toggle);

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const params = new URL(url as string).searchParams;
          return (
            params.get('myJobs') === 'true' &&
            params.get('page') === '1' &&
            params.get('user') === 'alice'
          );
        })
      ).toBe(true)
    );
    await waitFor(() => expect(screen.getByText('job-9')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'My Jobs' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.getByRole('button', { name: 'Remove My Jobs filter' })).toBeTruthy();
    expect(screen.getByTitle('User: alice')).toBeTruthy();

    fetchMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'My Jobs' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const params = new URL(url as string).searchParams;
          return (
            !params.has('myJobs') &&
            params.get('page') === '1' &&
            params.get('user') === 'alice'
          );
        })
      ).toBe(true)
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'My Jobs' }).getAttribute('aria-pressed')).toBe(
        'false'
      )
    );
    expect(screen.queryByRole('button', { name: 'Remove My Jobs filter' })).toBeNull();
  });

  test('removing the My Jobs chip deactivates the filter and resets pagination', async () => {
    const fetchMock = setupFetch((url) => {
      const params = new URL(url).searchParams;
      const page = Number(params.get('page'));
      return params.get('myJobs') === 'true'
        ? okJson(jobsPage(['9'], page, 10, 15))
        : okJson(jobsPage(['1'], page, 10, 15));
    });
    renderSection('/?myJobs=true&user=alice&page=2&pageSize=10');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-9')).toBeTruthy());
    fetchMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'Remove My Jobs filter' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const params = new URL(url as string).searchParams;
          return (
            !params.has('myJobs') &&
            params.get('page') === '1' &&
            params.get('user') === 'alice'
          );
        })
      ).toBe(true)
    );
    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Remove My Jobs filter' })).toBeNull();
  });

  test('pagination and page-size changes preserve preset ownership and My Jobs', async () => {
    const fetchMock = setupFetch((url) => {
      const params = new URL(url).searchParams;
      const page = Number(params.get('page'));
      return okJson(jobsPage(page === 2 ? ['11'] : ['1'], page, Number(params.get('pageSize')), 15));
    }, () => settingsWithPresets([GPU_PRESET]));
    const { router } = renderSection('/?myJobs=true&user=alice&page=1&pageSize=10&preset=lab-gpu&presetFields=partition&partition=gpu');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    fetchMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(screen.getByText('job-11')).toBeTruthy());
    expect(
      fetchMock.mock.calls.some(([url]) => {
        const params = new URL(url as string).searchParams;
        return (
          params.get('myJobs') === 'true' &&
          params.get('page') === '2' &&
          params.get('user') === 'alice'
        );
      })
    ).toBe(true);
    expect(router.state.location.href).toContain('myJobs=true');
    expect(router.state.location.search).toMatchObject({
      page: 2,
      myJobs: true,
      user: ['alice'],
      preset: 'lab-gpu',
      presetFields: 'partition',
      partition: ['gpu'],
    });
    await user.selectOptions(screen.getByLabelText('Jobs per page:'), '50');
    await waitFor(() => expect(router.state.location.search).toMatchObject({
      page: 1, pageSize: 50, preset: 'lab-gpu', presetFields: 'partition', partition: ['gpu'], myJobs: true,
    }));
    expect(screen.getByRole('group', { name: 'Lab GPU Jobs preset' })).toBeTruthy();
  });

  test('clearing from the empty results state removes filters and ownership', async () => {
    const fetchMock = setupFetch((url) => {
      const params = new URL(url).searchParams;
      return params.get('myJobs') === 'true'
        ? okJson(jobsPage([], 1, 20, 0))
        : okJson(jobsPage(['1'], 1, 20, 1));
    }, () => settingsWithPresets([GPU_PRESET]));
    const { router } = renderSection('/?myJobs=true&preset=lab-gpu&presetFields=partition&partition=gpu');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('No jobs match the current filters.')).toBeTruthy());
    fetchMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(
      fetchMock.mock.calls.some(([url]) => !new URL(url as string).searchParams.has('myJobs'))
    ).toBe(true);
    expect(screen.queryByRole('button', { name: 'Remove My Jobs filter' })).toBeNull();
    expect(router.state.location.search).toEqual({ page: 1, pageSize: 20 });
  });

  test('My Jobs transitions suppress previous placeholder rows', async () => {
    let resolveMyJobs!: (response: Response) => void;
    const myJobsGate = new Promise<Response>((resolve) => {
      resolveMyJobs = resolve;
    });
    const fetchMock = setupFetch((url) =>
      new URL(url).searchParams.get('myJobs') === 'true'
        ? myJobsGate
        : okJson(jobsPage(['1'], 1, 20, 1))
    );
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'My Jobs' }));

    await waitFor(() => expect(screen.getByLabelText('Loading jobs')).toBeTruthy());
    expect(screen.queryByText('job-1')).toBeNull();
    expect(screen.queryByText('Updating results…')).toBeNull();

    resolveMyJobs(okJson(jobsPage(['2'], 1, 20, 1)));
    await waitFor(() => expect(screen.getByText('job-2')).toBeTruthy());
    expect(screen.queryByText('job-1')).toBeNull();
  });

  test('page clamping ignores placeholder pagination metadata', async () => {
    let resolvePageThree!: (response: Response) => void;
    const pageThreeGate = new Promise<Response>((resolve) => {
      resolvePageThree = resolve;
    });
    setupFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      if (page === 3) return pageThreeGate;
      return okJson(jobsPage(['1'], 1, 10, 10));
    });
    const { router } = renderSection('/?page=1&pageSize=10');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    const navigation = router.navigate({ to: '/', search: { page: 3, pageSize: 10 } });
    await waitFor(() => expect(screen.getByText('Updating results…')).toBeTruthy());
    expect(router.state.location.search).toMatchObject({ page: 3 });

    resolvePageThree(okJson(jobsPage(['21'], 3, 10, 30)));
    await navigation;
    await waitFor(() => expect(screen.getByText('job-21')).toBeTruthy());
    expect(router.state.location.search).toMatchObject({ page: 3 });
  });

  test('queue remains usable when UI settings cannot be loaded', async () => {
    setupFetch(
      () => okJson(jobsPage(['1'], 1, 20, 1)),
      () => Promise.reject(new TypeError('fetch failed'))
    );
    renderSection('/');

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'My Jobs' })).toBeNull();
    expect(screen.getByLabelText('Filter value')).toBeTruthy();
  });

  test('bookmarked My Jobs on an unavailable deployment offers a way to remove it', async () => {
    setupFetch(
      (url) =>
        new URL(url).searchParams.get('myJobs') === 'true'
          ? Promise.resolve({
              ok: false,
              status: 400,
              headers: {
                get: (name: string) =>
                  name.toLowerCase() === 'content-type' ? 'application/problem+json' : null,
              },
              json: () =>
                Promise.resolve({
                  code: 'BAD_REQUEST',
                  status: 400,
                  detail: 'My Jobs is not available on this deployment.',
                }),
            } as unknown as Response)
          : okJson(jobsPage(['1'], 1, 20, 1)),
      () => okJson(UI_SETTINGS_UNAVAILABLE_BODY)
    );
    renderSection('/?myJobs=true');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('My Jobs is unavailable')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'My Jobs' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear My Jobs filter' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear My Jobs filter' }));
    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(screen.queryByText('My Jobs is unavailable')).toBeNull();
  });

  test('page transition keeps previous rows without claiming the new page', async () => {
    const pageOne = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const pageTwoIds = Array.from({ length: 5 }, (_, i) => String(i + 11));
    let pageTwoGate: Promise<Response> | null = null;
    const fetchMock = setupFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      if (page === 1) return okJson(jobsPage(pageOne, 1, 10, 15));
      if (pageTwoGate !== null) return pageTwoGate;
      return okJson(jobsPage(pageTwoIds, 2, 10, 15));
    });
    renderSection('/?page=1&pageSize=10');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    let resolvePageTwo!: (response: Response) => void;
    pageTwoGate = new Promise<Response>((resolve) => {
      resolvePageTwo = resolve;
    });
    fetchMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(screen.getByText('Updating results…')).toBeTruthy());
    expect(screen.getByText('job-1')).toBeTruthy();
    expect(screen.getByText('Showing 1 to 10 of 15 jobs')).toBeTruthy();
    expect(screen.queryByText('Showing 11 to 15 of 15 jobs')).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled
    ).toBe(true);

    resolvePageTwo(okJson(jobsPage(pageTwoIds, 2, 10, 15)));
    await waitFor(() => expect(screen.getByText('job-11')).toBeTruthy());
    expect(screen.getByText('Showing 11 to 15 of 15 jobs')).toBeTruthy();
    expect(screen.queryByText('Updating results…')).toBeNull();
  });

  test('ordinary background refresh says Refreshing… and keeps rows', async () => {
    const fetchMock = setupFetch(() => okJson(jobsPage(['1'], 1, 20, 1)));
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    let resolveRefresh!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });
    fetchMock.mockImplementation((url: string) =>
      (url as string).includes('/api/v1/partitions')
        ? Promise.resolve(okJson(PARTITIONS_BODY))
        : gate
    );
    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(screen.getByText('Refreshing…')).toBeTruthy());
    expect(screen.getByText('job-1')).toBeTruthy();

    resolveRefresh(okJson(jobsPage(['1'], 1, 20, 1)));
    await waitFor(() => expect(screen.queryByText('Refreshing…')).toBeNull());
    expect(screen.getByText('job-1')).toBeTruthy();
  });

  test('background refresh failure keeps rows with a warning', async () => {
    let shouldFail = false;
    setupFetch(() => {
      if (shouldFail) {
        return Promise.reject(new TypeError('fetch failed'));
      }
      return okJson(jobsPage(['1'], 1, 20, 1));
    });
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    shouldFail = true;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(
      () =>
        expect(
          screen.getByText('Showing previous results because the latest request failed.')
        ).toBeTruthy(),
      { timeout: 8000 }
    );
    expect(screen.getByText('job-1')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  test('partition list failure leaves cluster-wide jobs usable with retry', async () => {
    let partitionsFail = true;
    global.fetch = jest.fn((url: string) =>
      (url as string).includes('/api/v1/partitions')
        ? partitionsFail
          ? Promise.reject(new TypeError('fetch failed'))
          : Promise.resolve(okJson(PARTITIONS_BODY))
        : Promise.resolve(okJson(jobsPage(['1'], 1, 20, 1)))
    ) as unknown as typeof fetch;
    renderSection('/');
    const user = userEvent.setup();

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('Partition list unavailable.')).toBeTruthy(), {
      timeout: 8000,
    });
    expect(screen.getByLabelText('Filter value')).toBeTruthy();
    expect(screen.getByLabelText('Filter field')).toBeTruthy();

    partitionsFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Partition list unavailable.')).toBeNull());
    await user.type(screen.getByLabelText('Filter value'), 'partition:g');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    expect(screen.getByRole('option', { name: /gpu/ })).toBeTruthy();
  });

  test('stale queue refreshes on remount but ignores focus and reconnect', async () => {
    const fetchMock = setupFetch(() => okJson(jobsPage(['1'], 1, 20, 1)));
    const client = createTestQueryClient();
    const jobsCalls = () =>
      fetchMock.mock.calls.filter(([url]) => (url as string).includes('/api/v1/jobs?')).length;
    const first = renderSection('/', { client });

    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(jobsCalls()).toBe(1);
    first.unmount();

    // Remounting after the stale time refreshes the live queue.
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
    renderSection('/', { client });
    await waitFor(() => expect(screen.getByText('job-1')).toBeTruthy());
    expect(jobsCalls()).toBe(2);

    focusManager.setFocused(false);
    await act(async () => {
      focusManager.setFocused(true);
    });
    onlineManager.setOnline(false);
    await act(async () => {
      onlineManager.setOnline(true);
    });
    expect(jobsCalls()).toBe(2);
  });
});
