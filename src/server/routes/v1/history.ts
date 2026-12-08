import { Router } from 'express';
import type { SlurmContext } from '../../adapters/slurm/context.js';
import { JobsCache } from '../../cache/jobs-cache.js';
import { NodesCache } from '../../cache/nodes-cache.js';
import { PartitionsCache } from '../../cache/partitions-cache.js';
import { createJobDetailsHandler, createJobsHandler } from '../../handlers/jobs.js';
import { createStatsHandler } from '../../handlers/stats.js';
import { createTopologyHandler } from '../../handlers/topology.js';
import { createPartitionsHandler } from '../../handlers/partitions.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { toHttpError } from '../../handlers/errors.js';

export function createHistoryRouter(live?: SlurmContext): Router {
  const router = Router();
  router.get('/', asyncHandler(async (_req, res) => {
    try {
      const result = await live?.shared?.read('snapshots');
      res.json(result ? JSON.parse(result.stdout) : []);
    } catch (error) { throw toHttpError(error); }
  }));
  router.use('/:ms', (req, res, next) => {
    const ms = Number(req.params.ms);
    if (!live?.shared || !Number.isSafeInteger(ms) || ms <= 0) {
      res.sendStatus(404);
      return;
    }
    const context: SlurmContext = { ...live, snapshotMs: ms };
    const nodes = new NodesCache(context);
    const jobs = new JobsCache(context);
    const snapshot = Router();
    snapshot.get('/stats', createStatsHandler(nodes));
    snapshot.get('/topology', createTopologyHandler(nodes));
    snapshot.get('/partitions', createPartitionsHandler(new PartitionsCache(context)));
    snapshot.get('/jobs', createJobsHandler(jobs));
    snapshot.get('/jobs/:id', createJobDetailsHandler(context, jobs));
    snapshot(req, res, next);
  });
  return router;
}
