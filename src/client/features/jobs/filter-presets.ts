import { JOB_FILTER_FIELDS, sortedFilterValueKeys, uniqueFilterValues } from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterCriteria, JobFilterField } from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterPreset } from '../../../shared/api/v1/ui-settings.ts';

interface JobsFilterValues extends Required<JobFilterCriteria> {
  myJobs: boolean;
}

interface ActivePreset {
  id: string;
  fields: JobFilterField[];
}

const EMPTY_FILTERS: JobsFilterValues = {
  id: [],
  partition: [],
  name: [],
  user: [],
  account: [],
  state: [],
  stateReason: [],
  myJobs: false,
};

function appendFilterValues(current: JobsFilterValues, additions: JobFilterCriteria): JobsFilterValues {
  const next = { ...current };
  for (const field of JOB_FILTER_FIELDS) {
    const values = additions[field];
    if (values?.length) {
      Object.assign(next, { [field]: uniqueFilterValues(field, [...current[field], ...values]) });
    }
  }
  return next;
}

function fieldValuesEqual(field: JobFilterField, left: JobFilterCriteria, right: JobFilterCriteria): boolean {
  if (left[field] === right[field]) return true;
  const leftKeys = sortedFilterValueKeys(field, left[field]);
  const rightKeys = sortedFilterValueKeys(field, right[field]);
  return leftKeys.length === rightKeys.length && leftKeys.every((value, index) => value === rightKeys[index]);
}

function filtersEqual(left: JobsFilterValues, right: JobsFilterValues): boolean {
  return left.myJobs === right.myJobs &&
    JOB_FILTER_FIELDS.every((field) => fieldValuesEqual(field, left, right));
}

function applyPreset(preset: JobFilterPreset) {
  return {
    filters: { ...EMPTY_FILTERS, ...preset.filters },
    activePreset: {
      id: preset.id,
      fields: JOB_FILTER_FIELDS.filter((field) => preset.filters[field]?.length),
    },
  };
}

function removePreset(filters: JobsFilterValues, activePreset: ActivePreset): JobsFilterValues {
  const remaining = { ...filters };
  for (const field of activePreset.fields) remaining[field] = [];
  return remaining;
}

function retainOwnedFields(
  activePreset: ActivePreset | undefined,
  shouldKeep: (field: JobFilterField) => boolean,
): ActivePreset | undefined {
  if (!activePreset) return undefined;
  const fields = activePreset.fields.filter(shouldKeep);
  if (fields.length === 0) return undefined;
  if (fields.length === activePreset.fields.length) return activePreset;
  return { ...activePreset, fields };
}

function updatePresetOwnership(
  activePreset: ActivePreset | undefined,
  current: JobsFilterValues,
  next: JobsFilterValues,
): ActivePreset | undefined {
  return retainOwnedFields(activePreset, (field) => fieldValuesEqual(field, current, next));
}

function reconcilePreset(
  activePreset: ActivePreset | undefined,
  filters: JobsFilterValues,
  presets: JobFilterPreset[] | undefined,
): ActivePreset | undefined {
  if (presets === undefined || activePreset === undefined) return activePreset;
  const preset = presets.find(({ id }) => id === activePreset.id);
  return retainOwnedFields(activePreset, (field) => preset !== undefined && fieldValuesEqual(field, filters, preset.filters));
}

export { EMPTY_FILTERS, appendFilterValues, applyPreset, filtersEqual, reconcilePreset, removePreset, updatePresetOwnership };
export type { ActivePreset, JobsFilterValues };
