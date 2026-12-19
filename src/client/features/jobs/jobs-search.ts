import { JOB_STATES, JOBS_PAGE_DEFAULT, JOBS_PAGE_SIZE_DEFAULT } from '../../../shared/api/v1/jobs.ts';
import type { JobState } from '../../../shared/api/v1/jobs.ts';
import {
  JOB_FILTER_FIELDS,
  JOB_FILTER_MAX_LENGTHS,
  JOB_FILTER_PARTITION_PATTERN,
  uniqueFilterValues,
} from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterCriteria, JobFilterField } from '../../../shared/api/v1/job-filters.ts';
import { JOB_FILTER_PRESET_ID_PATTERN } from '../../../shared/api/v1/ui-settings.ts';
import { EMPTY_FILTERS } from './filter-presets.ts';
import type { ActivePreset, JobsFilterValues } from './filter-presets.ts';
import { PAGE_SIZE_OPTIONS } from './JobsPagination.tsx';

// Canonical dashboard search uses numeric page values and non-empty filters.
// Idempotent parsing prevents route revalidation loops.
interface DashboardSearch extends JobFilterCriteria {
  page: number;
  pageSize: number;
  myJobs?: true;
  preset?: string;
  presetFields?: string;
}

function readPresetOwnership(
  preset: unknown,
  presetFields: unknown,
  criteria: JobFilterCriteria,
): ActivePreset | undefined {
  if (typeof preset !== 'string' || !JOB_FILTER_PRESET_ID_PATTERN.test(preset) ||
      typeof presetFields !== 'string') return undefined;
  const entries = new Set(presetFields.split(','));
  const fields = JOB_FILTER_FIELDS.filter((field) => criteria[field]?.length && entries.has(field));
  return fields.length > 0 ? { id: preset, fields } : undefined;
}

function readPositiveInt(value: unknown, fallback: number): number {
  const parsed =
    typeof value === 'number' ? value : Number.parseInt(typeof value === 'string' ? value : '', 10);
  return Number.isInteger(parsed) && (parsed as number) >= 1 ? (parsed as number) : fallback;
}

function isJobState(value: string): value is JobState {
  return (JOB_STATES as readonly string[]).includes(value);
}

function readFilterValues(raw: unknown): string[] {
  const values: unknown[] = Array.isArray(raw) ? raw : [raw];
  return values.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean);
}

function readTextFilter(field: Exclude<JobFilterField, 'state'>, values: string[]): string[] {
  const valid = values.filter((value) => field === 'partition'
    ? JOB_FILTER_PARTITION_PATTERN.test(value)
    : value.length <= JOB_FILTER_MAX_LENGTHS[field]);
  return uniqueFilterValues(field, valid);
}

function parseDashboardSearch(search: Record<string, unknown>): DashboardSearch {
  const pageSize = readPositiveInt(search.pageSize, JOBS_PAGE_SIZE_DEFAULT);
  const params: DashboardSearch = {
    page: readPositiveInt(search.page, JOBS_PAGE_DEFAULT),
    pageSize: PAGE_SIZE_OPTIONS.includes(pageSize) ? pageSize : JOBS_PAGE_SIZE_DEFAULT,
  };
  for (const field of JOB_FILTER_FIELDS) {
    const values = readFilterValues(search[field]);
    if (field === 'state') {
      const states = uniqueFilterValues(field, values.filter(isJobState));
      if (states.length) params.state = states;
    } else {
      const texts = readTextFilter(field, values);
      if (texts.length) params[field] = texts;
    }
  }
  if (search.myJobs === true || search.myJobs === 'true') params.myJobs = true;
  const activePreset = readPresetOwnership(search.preset, search.presetFields, params);
  if (activePreset) {
    params.preset = activePreset.id;
    params.presetFields = activePreset.fields.join(',');
  }
  return params;
}

function readDashboardSearch(search: DashboardSearch): {
  filters: JobsFilterValues;
  activePreset: ActivePreset | undefined;
  page: number;
  pageSize: number;
} {
  const { page, pageSize, myJobs, preset, presetFields, ...criteria } = search;
  return {
    filters: { ...EMPTY_FILTERS, ...criteria, myJobs: myJobs === true },
    activePreset: readPresetOwnership(preset, presetFields, criteria),
    page,
    pageSize,
  };
}

function dashboardSearchParams(
  filters: JobsFilterValues,
  page: number,
  pageSize: number,
  activePreset?: ActivePreset,
): DashboardSearch {
  return parseDashboardSearch({
    ...filters,
    page,
    pageSize,
    preset: activePreset?.id,
    presetFields: activePreset?.fields.join(','),
  });
}

export { dashboardSearchParams, parseDashboardSearch, readDashboardSearch };
export type { DashboardSearch };

const EMPTY_DASHBOARD_SEARCH: DashboardSearch = {
  page: JOBS_PAGE_DEFAULT,
  pageSize: JOBS_PAGE_SIZE_DEFAULT,
};

export { EMPTY_DASHBOARD_SEARCH };
