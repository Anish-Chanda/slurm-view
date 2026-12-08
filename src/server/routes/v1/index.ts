import { Router, type NextFunction, type Request, type Response } from 'express';
import { ProblemCode } from '../../../shared/api/v1/common.js';
import type { HealthResponse } from '../../../shared/api/v1/health.js';
import type { ArrayTasksCache } from '../../cache/array-tasks-cache.js';
import type { JobsCache } from '../../cache/jobs-cache.js';
import type { NodesCache } from '../../cache/nodes-cache.js';
import type { PartitionsCache } from '../../cache/partitions-cache.js';
import type { SeffRunFn } from '../../adapters/slurm/seff.js';
import type { PendingAnalysisDeps } from '../../services/pending-analysis-service.js';
import type { SlurmContext } from '../../adapters/slurm/context.js';
import { HttpError, errorHandler } from '../../middleware/error-handler.js';
import { createJobsRouter } from './jobs.js';
import { createPartitionsRouter } from './partitions.js';
import { createStatsRouter } from './stats.js';
import { createTopologyRouter } from './topology.js';
import { createUiSettingsRouter } from './ui-settings.js';

import { createHistoryRouter } from './history.js';

interface V1RouterDeps {
  jobsCache?: JobsCache;
  arrayTasksCache?: ArrayTasksCache;
  nodesCache?: NodesCache;
  partitionsCache?: PartitionsCache;
  seffRun?: SeffRunFn;
  pendingAnalysis?: PendingAnalysisDeps;
  slurmContext?: SlurmContext;
}

function createV1Router(deps: V1RouterDeps = {}): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    const body: HealthResponse = {
      status: 'ok',
    };
    res.json(body);
  });

  router.use('/history', createHistoryRouter(deps.slurmContext));
  router.use('/jobs', createJobsRouter(deps.jobsCache, deps.seffRun, deps.pendingAnalysis, deps.slurmContext, deps.arrayTasksCache));
  router.use('/stats', createStatsRouter(deps.nodesCache));
  router.use('/topology', createTopologyRouter(deps.nodesCache));
  router.use('/ui-settings', createUiSettingsRouter());
  router.use('/partitions', createPartitionsRouter(deps.partitionsCache));

  router.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new HttpError(ProblemCode.NotFound));
  });

  router.use(errorHandler);

  return router;
}

export { createV1Router };
export type { V1RouterDeps };
