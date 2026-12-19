import type { JobState } from './jobs.js';

export const JOB_FILTER_FIELDS = ['id', 'partition', 'name', 'user', 'account', 'state', 'stateReason'] as const;
export const JOB_FILTER_MAX_VALUES = 10;
export const JOB_FILTER_MAX_LENGTHS = { id: 64, partition: 64, name: 200, user: 64, account: 64, stateReason: 128 };
export const JOB_FILTER_PARTITION_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type JobFilterField = (typeof JOB_FILTER_FIELDS)[number];
export type JobFilterCriteria = Partial<Record<Exclude<JobFilterField, 'state'>, string[]> & {
  state: JobState[];
}>;

export function isJobFilterTextValue(field: Exclude<JobFilterField, 'state'>, value: string): boolean {
  if (field === 'partition') return JOB_FILTER_PARTITION_PATTERN.test(value);
  return value.length > 0 && value.length <= JOB_FILTER_MAX_LENGTHS[field];
}

function filterValueKey(field: JobFilterField, value: string): string {
  const trimmed = value.trim();
  if (field === 'id' || field === 'state') return trimmed;
  if ((field === 'name' || field === 'stateReason') && trimmed.includes('*')) {
    // Match non-Unicode RegExp ignoreCase, including its exceptions for case folding.
    return trimmed.replace(/[^*]/g, (character) => {
      const upper = character.toUpperCase();
      if (upper.length !== 1 || (character.charCodeAt(0) > 127 && upper.charCodeAt(0) <= 127)) {
        return character;
      }
      return upper;
    });
  }
  return trimmed.toLowerCase();
}

export function sortedFilterValueKeys(field: JobFilterField, values: readonly string[] = []): string[] {
  return [...new Set(values.map((value) => filterValueKey(field, value)).filter(Boolean))].sort();
}

export function uniqueFilterValues<T extends string>(field: JobFilterField, values: readonly T[]): T[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = filterValueKey(field, value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
