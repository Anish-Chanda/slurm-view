import { asyncHandler } from '../middleware/async-handler.js';
import { HttpError } from '../middleware/error-handler.js';
import { ProblemCode } from '../../shared/api/v1/common.js';
import { isEfficiencyEligibleJob } from '../../shared/api/v1/efficiency.js';
import type { EfficiencyResponse } from '../../shared/api/v1/efficiency.js';
import type { JobsCache } from '../cache/jobs-cache.js';
import type { Efficiency } from '../models/efficiency.js';
import { SeffNotAvailableError, fetchEfficiency } from '../adapters/slurm/seff.js';
import type { SeffRunFn } from '../adapters/slurm/seff.js';
import type { SlurmContext } from '../adapters/slurm/context.js';
import { fetchTargetedJob } from '../adapters/slurm/targeted-job.js';
import { canonicalJobIdSchema } from '../validation/job-id.js';
import { toHttpError } from './errors.js';
import { isMissingTargetedJob } from './jobs.js';

function toEfficiencyResponse(efficiency: Efficiency, updatedAt: Date): EfficiencyResponse {
  return {
    cpu: { ...efficiency.cpu },
    memory: { ...efficiency.memory },
    wallClockSeconds: efficiency.wallClockSeconds,
    updatedAt: updatedAt.toISOString(),
  };
}

function missingJobError(jobId: string): HttpError {
  return new HttpError(
    ProblemCode.NotFound,
    `Job ${jobId} is no longer available in the live scheduler data. Historical accounting is not queried.`
  );
}

// Run seff only for live terminal jobs that either completed or started before
// ending unsuccessfully; active, requeuing, and never-started jobs never invoke it.
function createEfficiencyHandler(
  jobsCache: JobsCache | undefined,
  run?: SeffRunFn,
  slurmContext?: SlurmContext
) {
  return asyncHandler(async (req, res) => {
    if (!slurmContext) {
      throw new HttpError(
        ProblemCode.SlurmUnavailable,
        'Slurm job lookup is not initialized.'
      );
    }
    const parsed = canonicalJobIdSchema.safeParse(req.params.id);
    if (!parsed.success) {
      throw new HttpError(ProblemCode.BadRequest, `Invalid job ID: ${req.params.id}`);
    }
    try {
      // The queue snapshot may lag behind the scheduler, so ask Slurm for the
      // job each time and use the shared eligibility rule on that record.
      const liveJob = jobsCache?.peek()?.byId.get(parsed.data) ?? null;
      const targeted = await fetchTargetedJob(slurmContext, parsed.data, { liveJob });
      if (targeted === null) {
        throw missingJobError(parsed.data);
      }
      if (!isEfficiencyEligibleJob(targeted.job)) {
        throw new HttpError(
          ProblemCode.BadRequest,
          'Efficiency data is only available for completed or unsuccessful jobs that have started.'
        );
      }
      const efficiency = await fetchEfficiency(parsed.data, run ? { run } : {});
      res.json(toEfficiencyResponse(efficiency, new Date()));
    } catch (error) {
      if (isMissingTargetedJob(error, parsed.data)) {
        throw missingJobError(parsed.data);
      }
      if (error instanceof SeffNotAvailableError) {
        throw new HttpError(
          ProblemCode.SlurmUnavailable,
          "Efficiency data isn't available on this cluster."
        );
      }
      throw toHttpError(error);
    }
  });
}

export { createEfficiencyHandler, toEfficiencyResponse };
