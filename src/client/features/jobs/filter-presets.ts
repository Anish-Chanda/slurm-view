import type { JobState } from '../../../shared/api/v1/jobs.ts';
import { JOB_FILTER_FIELDS } from '../../../shared/api/v1/ui-settings.ts';
import type { JobFilterField, JobFilterPreset } from '../../../shared/api/v1/ui-settings.ts';

type JobsFilterValues = Record<Exclude<JobFilterField, 'state'>, string> & {
  state: '' | JobState;
  myJobs: boolean;
};

interface ActivePreset {
  id: string;
  fields: JobFilterField[];
}

const EMPTY_FILTERS: JobsFilterValues = {
  id: '',
  partition: '',
  name: '',
  user: '',
  account: '',
  state: '',
  stateReason: '',
  myJobs: false,
};

function filtersEqual(left: JobsFilterValues, right: JobsFilterValues): boolean {
  return left.myJobs === right.myJobs &&
    JOB_FILTER_FIELDS.every((field) => left[field] === right[field].trim());
}

function applyPreset(preset: JobFilterPreset) {
  return {
    filters: { ...EMPTY_FILTERS, ...preset.filters },
    activePreset: {
      id: preset.id,
      fields: JOB_FILTER_FIELDS.filter((field) => preset.filters[field] !== undefined),
    },
  };
}

function removePreset(filters: JobsFilterValues, activePreset: ActivePreset): JobsFilterValues {
  const remaining = { ...filters };
  for (const field of activePreset.fields) remaining[field] = '';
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
  return retainOwnedFields(activePreset, (field) => current[field] === next[field].trim());
}

function reconcilePreset(
  activePreset: ActivePreset | undefined,
  filters: JobsFilterValues,
  presets: JobFilterPreset[] | undefined,
): ActivePreset | undefined {
  if (presets === undefined || activePreset === undefined) return activePreset;
  const preset = presets.find(({ id }) => id === activePreset.id);
  return retainOwnedFields(activePreset, (field) => filters[field] === preset?.filters[field]);
}

export { EMPTY_FILTERS, applyPreset, filtersEqual, reconcilePreset, removePreset, updatePresetOwnership };
export type { ActivePreset, JobsFilterValues };
