import { z } from 'zod';
import { JOB_FILTER_MAX_LENGTHS, JOB_FILTER_PARTITION_PATTERN } from '../../shared/api/v1/job-filters.js';
import { JOB_STATES } from '../../shared/api/v1/jobs.js';

function filterValues<T extends z.ZodType<string>>(valueSchema: T) {
  return z.preprocess(
    (input) => typeof input === 'string' ? [input] : input,
    z.array(valueSchema).min(1),
  ).optional();
}

const fieldSchemas = {
  id: z.string().max(JOB_FILTER_MAX_LENGTHS.id),
  partition: z.string().regex(JOB_FILTER_PARTITION_PATTERN),
  name: z.string().max(JOB_FILTER_MAX_LENGTHS.name),
  user: z.string().max(JOB_FILTER_MAX_LENGTHS.user),
  account: z.string().max(JOB_FILTER_MAX_LENGTHS.account),
  state: z.enum(JOB_STATES),
  stateReason: z.string().max(JOB_FILTER_MAX_LENGTHS.stateReason),
};

export const jobFilterCriteriaSchema = z.strictObject({
  id: fieldSchemas.id.optional(),
  partition: fieldSchemas.partition.optional(),
  name: fieldSchemas.name.optional(),
  user: fieldSchemas.user.optional(),
  account: fieldSchemas.account.optional(),
  state: fieldSchemas.state.optional(),
  stateReason: fieldSchemas.stateReason.optional(),
});

export const jobFilterQueryCriteriaSchema = z.strictObject({
  id: filterValues(fieldSchemas.id),
  partition: filterValues(fieldSchemas.partition),
  name: filterValues(fieldSchemas.name),
  user: filterValues(fieldSchemas.user),
  account: filterValues(fieldSchemas.account),
  state: filterValues(fieldSchemas.state),
  stateReason: filterValues(fieldSchemas.stateReason),
});
