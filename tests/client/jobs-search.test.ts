import { EMPTY_FILTERS } from '../../src/client/features/jobs/filter-presets';
import {
  dashboardSearchParams,
  parseDashboardSearch,
  readDashboardSearch,
} from '../../src/client/features/jobs/jobs-search';

describe('parseDashboardSearch', () => {
  test('parses a full dashboard URL state into canonical search', () => {
    expect(
      parseDashboardSearch({
        page: '2',
        pageSize: '50',
        id: '101',
        partition: 'gpu',
        name: 'train',
        user: 'alice',
        account: 'lab',
        state: 'RUNNING',
        stateReason: 'Resources',
        myJobs: 'true',
      })
    ).toEqual({
      page: 2,
      pageSize: 50,
      id: '101',
      partition: 'gpu',
      name: 'train',
      user: 'alice',
      account: 'lab',
      state: 'RUNNING',
      stateReason: 'Resources',
      myJobs: true,
    });
  });

  test('accepts My Jobs as router boolean state and omits inactive values', () => {
    expect(parseDashboardSearch({ myJobs: true })).toEqual({ page: 1, pageSize: 20, myJobs: true });
    expect(parseDashboardSearch({ myJobs: 'false' })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDashboardSearch({ myJobs: false })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDashboardSearch({ myJobs: '1' })).toEqual({ page: 1, pageSize: 20 });
  });

  test('drops invalid values and defaults the page', () => {
    expect(parseDashboardSearch({ page: 'abc', pageSize: '500', partition: 'a;b', state: 'BOGUS' })).toEqual({
      page: 1,
      pageSize: 20,
    });
  });

  test('drops partitions with pipes, spaces, or overlong input', () => {
    expect(parseDashboardSearch({ partition: 'compute|ls' })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDashboardSearch({ partition: 'compute partition' })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDashboardSearch({ user: 'a'.repeat(201) })).toEqual({ page: 1, pageSize: 20 });
  });

  test('accepts numeric values from router state', () => {
    expect(parseDashboardSearch({ page: 3, pageSize: 10 })).toEqual({ page: 3, pageSize: 10 });
  });

  test('is idempotent on canonical search', () => {
    const once = parseDashboardSearch({ page: '2', user: 'alice' });
    expect(parseDashboardSearch(once)).toEqual(once);
  });
});

describe('readDashboardSearch', () => {
  test('maps canonical search to filter state', () => {
    expect(readDashboardSearch({ page: 2, pageSize: 50, user: 'alice', state: 'RUNNING' })).toEqual({
      filters: { ...EMPTY_FILTERS, user: 'alice', state: 'RUNNING' },
      activePreset: undefined,
      page: 2,
      pageSize: 50,
    });
  });

  test('maps My Jobs into the filter state', () => {
    expect(readDashboardSearch({ page: 1, pageSize: 20, myJobs: true }).filters).toEqual({
      ...EMPTY_FILTERS,
      myJobs: true,
    });
  });
});

describe('dashboardSearchParams', () => {
  test('round-trips explicitly owned fields in canonical order', () => {
    const filters = { ...EMPTY_FILTERS, partition: 'gpu', account: 'lab', user: 'alice' };
    const params = dashboardSearchParams(filters, 2, 50, {
      id: 'lab-gpu', fields: ['account', 'partition', 'account', 'state'],
    });

    expect(params).toEqual({
      page: 2, pageSize: 50, partition: 'gpu', account: 'lab', user: 'alice',
      preset: 'lab-gpu', presetFields: 'partition,account',
    });
    expect(parseDashboardSearch(params)).toEqual(params);
    expect(readDashboardSearch(params)).toEqual({
      page: 2, pageSize: 50, filters, activePreset: { id: 'lab-gpu', fields: ['partition', 'account'] },
    });
  });

  test('round-trips through parseDashboardSearch', () => {
    const params = dashboardSearchParams(
      { ...EMPTY_FILTERS, user: 'alice', state: 'RUNNING', myJobs: true },
      2,
      50
    );
    expect(parseDashboardSearch(params)).toEqual(params);
  });

  test('omits empty filters', () => {
    expect(dashboardSearchParams({ ...EMPTY_FILTERS }, 1, 20)).toEqual({ page: 1, pageSize: 20 });
    expect(dashboardSearchParams({ ...EMPTY_FILTERS, myJobs: false }, 1, 20)).toEqual({
      page: 1,
      pageSize: 20,
    });
  });
});

test('ignores malformed or inapplicable ownership without losing effective filters', () => {
  const search = { partition: 'gpu', user: 'alice', myJobs: true };
  expect(parseDashboardSearch({
    ...search, preset: 'gpu', presetFields: 'user,partition,user,id,statereason,myJobs,unknown',
  })).toEqual({
    page: 1, pageSize: 20, ...search, preset: 'gpu', presetFields: 'partition,user',
  });
  for (const metadata of [
    { preset: 'invalid id', presetFields: 'partition' },
    { preset: ['gpu'], presetFields: 'partition' },
    { preset: 'gpu', presetFields: ['partition'] },
    { preset: 'gpu', presetFields: 'state,myJobs' },
    { presetFields: 'partition' },
  ]) {
    expect(parseDashboardSearch({ ...search, ...metadata })).toEqual({ page: 1, pageSize: 20, ...search });
  }
});
