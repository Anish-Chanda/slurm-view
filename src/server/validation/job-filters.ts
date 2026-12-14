import { z } from 'zod';
import { JOB_STATES } from '../../shared/api/v1/jobs.js';

export const jobFilterCriteriaSchema = z.strictObject({
  id: z.string().max(64).optional(),
  partition: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  name: z.string().max(200).optional(),
  user: z.string().max(64).optional(),
  account: z.string().max(64).optional(),
  state: z.enum(JOB_STATES).optional(),
  stateReason: z.string().max(128).optional(),
});
