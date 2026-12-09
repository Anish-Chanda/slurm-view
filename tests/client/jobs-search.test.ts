import { EMPTY_FILTERS } from '../../src/client/features/jobs/JobsFilters';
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
