/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JOB_FILTER_MAX_VALUES } from '../../src/shared/api/v1/job-filters';
import { JobsFilters } from '../../src/client/features/jobs/JobsFilters';
import { EMPTY_FILTERS } from '../../src/client/features/jobs/filter-presets';
import type { JobsFilterValues } from '../../src/client/features/jobs/filter-presets';

function renderFilters(
  onFiltersChange: jest.Mock = jest.fn(),
  options: { filters?: JobsFilterValues; myJobsAvailable?: boolean } = {}
) {
  return {
    onFiltersChange,
    ...render(
      <JobsFilters
        filters={options.filters ?? EMPTY_FILTERS}
        partitions={['cluster-a', 'gpu']}
        partitionsUnavailable={false}
        partitionsStale={false}
        myJobsAvailable={options.myJobsAvailable ?? true}
        presets={[]}
        onPartitionsRetry={() => {}}
        onFiltersChange={onFiltersChange}
        onPresetSelect={() => {}}
        onPresetRemove={() => {}}
        onClear={() => {}}
      />
    ),
  };
}

describe('JobsFilters', () => {
  test('selector defaults to Job ID like the old UI', () => {
    renderFilters();
    expect((screen.getByLabelText('Filter field') as HTMLSelectElement).value).toBe('id');
  });

  test('My Jobs toggle is hidden when unavailable', () => {
    renderFilters(jest.fn(), { myJobsAvailable: false });
    expect(screen.queryByRole('button', { name: 'My Jobs' })).toBeNull();
  });

  test('My Jobs toggle exposes its pressed state and preserves other filters', async () => {
    const { onFiltersChange } = renderFilters(jest.fn(), {
      filters: { ...EMPTY_FILTERS, user: ['alice'] },
    });
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: 'My Jobs' });

    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await user.click(toggle);

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...EMPTY_FILTERS,
      user: ['alice'],
      myJobs: true,
    });
  });

  test('active My Jobs renders a removable chip even when the toggle is hidden', async () => {
    const { onFiltersChange } = renderFilters(jest.fn(), {
      filters: { ...EMPTY_FILTERS, myJobs: true },
      myJobsAvailable: false,
    });
    const user = userEvent.setup();

    expect(screen.queryByRole('button', { name: 'My Jobs' })).toBeNull();
    expect(screen.getByText('My Jobs')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove My Jobs filter' }));
    expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, myJobs: false });
  });

  test('compound input disables and dims the field selector', async () => {
    renderFilters();
    const user = userEvent.setup();
    const select = screen.getByLabelText('Filter field') as HTMLSelectElement;
    const input = screen.getByLabelText('Filter value') as HTMLInputElement;

    expect(select.disabled).toBe(false);
    await user.type(input, 'user:alice partition:cluster-a');
    await waitFor(() => expect(select.disabled).toBe(true));

    await user.clear(input);
    await waitFor(() => expect(select.disabled).toBe(false));
  });

  test('selector mode commits the chosen field on Enter', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText('Filter field'), 'user');
    await user.type(screen.getByLabelText('Filter value'), 'alice');
    expect(onFiltersChange).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, user: ['alice'] })
    );
  });

  test('accepting a suggestion edits the draft only; a second Enter commits', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();
    const input = screen.getByLabelText('Filter value') as HTMLInputElement;

    await user.selectOptions(screen.getByLabelText('Filter field'), 'state');
    await user.type(input, 'run');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());

    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    // The draft changed but has not been committed.
    await waitFor(() => expect(input.value).toBe('RUNNING'));
    expect(onFiltersChange).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, state: ['RUNNING'] })
    );
  });

  test('keyboard autocomplete completes a repeated field without changing earlier tokens', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();
    const input = screen.getByRole('combobox', { name: 'Filter value' }) as HTMLInputElement;

    await user.type(input, 'name:"training run" partition:cluster-a partition:gp');
    expect(screen.getByRole('option', { name: 'gpu (partition:gpu)' })).toBeTruthy();
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(input.value).toBe('name:"training run" partition:cluster-a partition:gpu'));
    expect(onFiltersChange).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, name: ['training run'], partition: ['cluster-a', 'gpu'] });
  });

  test('Escape dismisses suggestions without committing', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Filter value'), 'part');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  test('Apply button label reflects compound vs single input', async () => {
    renderFilters();
    const user = userEvent.setup();

    expect(screen.getByRole('button', { name: 'Add Filter' })).toBeTruthy();
    await user.type(screen.getByLabelText('Filter value'), 'user:alice');
    expect(screen.getByRole('button', { name: 'Add Filters' })).toBeTruthy();
  });

  test('successfully committed input clears the draft', async () => {
    renderFilters();
    const user = userEvent.setup();
    const input = screen.getByLabelText('Filter value') as HTMLInputElement;

    await user.type(input, 'user:alice');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(input.value).toBe(''));
  });

  test('id: spelling disables the selector like jobid:', async () => {
    renderFilters();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Filter value'), 'id:12345');
    await waitFor(() =>
      expect((screen.getByLabelText('Filter field') as HTMLSelectElement).disabled).toBe(true)
    );
    expect(screen.getByRole('button', { name: 'Add Filters' })).toBeTruthy();
  });

  test('selector State normalizes lowercase input to canonical form', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText('Filter field'), 'state');
    await user.type(screen.getByLabelText('Filter value'), 'running');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, state: ['RUNNING'] })
    );
  });

  test('selector State rejects unknown values with a hint and commits nothing', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText('Filter field'), 'state');
    await user.type(screen.getByLabelText('Filter value'), 'bananas');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByText(/Invalid State "bananas"/)).toBeTruthy());
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  test('compound state: values validate case-insensitively', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Filter value'), 'state:pending');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, state: ['PENDING'] })
    );
  });

  test('compound mode with an invalid state hints and commits nothing', async () => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Filter value'), 'user:alice state:bananas');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByText(/Invalid State "bananas"/)).toBeTruthy());
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  test.each([
    ['partition', 'gpu large', /Partition.*letters, numbers, underscores, or hyphens/],
    ['name', 'x'.repeat(201), /Name must be at most 200 characters/],
  ])('rejects an invalid %s from the field selector and preserves the draft', async (field, value, message) => {
    const { onFiltersChange } = renderFilters();
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Filter value' });
    await user.selectOptions(screen.getByLabelText('Filter field'), field);
    await user.click(input);
    await user.paste(value);
    await user.keyboard('{Enter}');

    const hint = screen.getByRole('status');
    expect(hint.textContent).toMatch(message);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(hint.id);
    expect(input.value).toBe(value);
    expect(onFiltersChange).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'gpu{Enter}');
    expect(screen.queryByRole('status')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, [field]: ['gpu'] });
  });

  test('counts distinct values against the limit and rejects an overflowing compound submission', async () => {
    const accounts = Array.from({ length: JOB_FILTER_MAX_VALUES - 1 }, (_, index) => `lab${index}`);
    const { onFiltersChange } = renderFilters(jest.fn(), { filters: { ...EMPTY_FILTERS, account: accounts } });
    const user = userEvent.setup();
    const input = screen.getByRole('combobox', { name: 'Filter value' });

    await user.type(input, 'account:LAB0 account:extra account:overflow user:alice{Enter}');
    expect(screen.getByRole('status').textContent).toContain(`Account supports up to ${JOB_FILTER_MAX_VALUES} values`);
    expect(onFiltersChange).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'account:LAB0 account:extra user:alice{Enter}');
    expect(onFiltersChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, account: [...accounts, 'extra'], user: ['alice'] });
  });
});
