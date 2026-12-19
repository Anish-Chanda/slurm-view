import { z } from 'zod';
import { JOB_FILTER_MAX_LENGTHS, JOB_FILTER_MAX_VALUES, JOB_FILTER_PARTITION_PATTERN } from '../../shared/api/v1/job-filters.js';
import { JOB_STATES } from '../../shared/api/v1/jobs.js';

function filterValues<T extends z.ZodType<string>>(valueSchema: T) {
  return z.preprocess(
    (input) => typeof input === 'string' ? [input] : input,
    z.array(valueSchema).min(1).max(JOB_FILTER_MAX_VALUES),
  ).optional();
}

export const jobFilterCriteriaSchema = z.strictObject({
  id: filterValues(z.string().max(JOB_FILTER_MAX_LENGTHS.id)),
  partition: filterValues(z.string().regex(JOB_FILTER_PARTITION_PATTERN)),
  name: filterValues(z.string().max(JOB_FILTER_MAX_LENGTHS.name)),
  user: filterValues(z.string().max(JOB_FILTER_MAX_LENGTHS.user)),
  account: filterValues(z.string().max(JOB_FILTER_MAX_LENGTHS.account)),
  state: filterValues(z.enum(JOB_STATES)),
  stateReason: filterValues(z.string().max(JOB_FILTER_MAX_LENGTHS.stateReason)),
});
