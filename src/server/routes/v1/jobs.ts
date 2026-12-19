import { Router } from 'express';
import type { ArrayTasksCache } from '../../cache/array-tasks-cache.js';
import type { JobsCache } from '../../cache/jobs-cache.js';
import type { SeffRunFn } from '../../adapters/slurm/seff.js';
import { createJobArrayHandler, createJobDetailsHandler, createJobsHandler } from '../../handlers/jobs.js';
import { createEfficiencyHandler } from '../../handlers/efficiency.js';
import { createPendingAnalysisHandler } from '../../handlers/pending-analysis.js';
import type { PendingAnalysisDeps } from '../../services/pending-analysis-service.js';
import type { SlurmContext } from '../../adapters/slurm/context.js';

function createJobsRouter(
  jobsCache: JobsCache | undefined,
  run?: SeffRunFn,
  pendingAnalysis?: PendingAnalysisDeps | undefined,
  slurmContext?: SlurmContext | undefined,
  arrayTasksCache?: ArrayTasksCache | undefined,
  myJobsUsername?: string | null
): Router {
  const router = Router();
  router.get('/', createJobsHandler(jobsCache, myJobsUsername));
  router.get('/:id/efficiency', createEfficiencyHandler(jobsCache, run, slurmContext));
  router.get('/:id/pending-analysis', createPendingAnalysisHandler(pendingAnalysis));
  router.get('/:id/array', createJobArrayHandler(jobsCache, arrayTasksCache));
  router.get('/:id', createJobDetailsHandler(slurmContext, jobsCache));
  return router;
}

export { createJobsRouter };
