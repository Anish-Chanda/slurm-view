import { SharedScheduler } from './adapters/slurm/shared-client.js';
import type { Express } from 'express';
import type { Server } from 'http';
import { createApp } from './app.js';
import { negotiateDataParser, SlurmCompatibilityError } from './adapters/slurm/parser-version.js';
import { selectDataParser, type SupportedDataParser } from './adapters/slurm/parser-version.js';
import { JobsCache, JOBS_POLL_INTERVAL_MS } from './cache/jobs-cache.js';
import { ArrayTasksCache } from './cache/array-tasks-cache.js';
import { NodesCache } from './cache/nodes-cache.js';
import { PartitionsCache } from './cache/partitions-cache.js';
import { AssocCache } from './cache/assoc-cache.js';
import { QosCache } from './cache/qos-cache.js';
import { SprioWeightsCache } from './cache/sprio-weights-cache.js';
import { PollingService } from './services/polling-service.js';
import {
  initializeRuntimeConfig,
  SYSTEM_CONFIG_DIR_PATH,
  USER_CONFIG_DIR_PATH
} from './config/runtime-config.js';

const port = Number(process.env.SLURMVIEW_HTTP_PORT ?? 3000);

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ServerRuntime {
  app: Express;
  server: Server;
  jobsCache: JobsCache;
  arrayTasksCache: ArrayTasksCache;
  nodesCache: NodesCache;
  partitionsCache: PartitionsCache;
  assocCache: AssocCache;
  qosCache: QosCache;
  sprioWeightsCache: SprioWeightsCache;
  jobsPoller: PollingService;
}

async function initializeSlurm(shared?: SharedScheduler): Promise<SupportedDataParser> {
  const parser = shared ? selectDataParser((await shared.read('parser')).stdout) : await negotiateDataParser();
  if (!parser) throw new Error('RPC returned an unsupported Slurm parser');
  console.log(`[Slurm] Using data_parser ${parser}`);
  return parser;
}

async function startServer(): Promise<ServerRuntime> {
  try {
    initializeRuntimeConfig();
    console.log(`[Config] Runtime configuration loaded from ${SYSTEM_CONFIG_DIR_PATH} with optional user overrides from ${USER_CONFIG_DIR_PATH}`);
  } catch (error) {
    console.error(`[Config] Failed to load runtime configuration: ${getErrorMessage(error)}`);
    process.exit(1);
  }

  // Startup exits non-zero below on permanent Slurm incompatibility.
  // Later transient controller failures surface as 503s, never exits.
  // An unreachable shared service falls back to direct mode rather than taking
  // the app down; only a direct-mode failure is fatal.
  const address = process.env.SLURMVIEW_RPC_TARGET;
  let rpc = address ? new SharedScheduler(address) : undefined;
  const parser = await initializeSlurm(rpc).catch((error: unknown): Promise<SupportedDataParser> => {
    if (!rpc) throw error;
    console.warn(`[Slurm] RPC ${address}: ${getErrorMessage(error)}; falling back to direct mode`);
    rpc.close();
    rpc = undefined;
    return initializeSlurm();
  }).catch((error: unknown): SupportedDataParser => {
    const detail = error instanceof SlurmCompatibilityError
      ? error.message
      : getErrorMessage(error);
    console.error(`[Slurm] ${detail}`);
    process.exit(1);
  });
  const shared = rpc;

  const context = { parser, shared };
  const arrayTasksCache = new ArrayTasksCache(context);
  const jobsCache = new JobsCache(context);
  const nodesCache = new NodesCache(context);
  const partitionsCache = new PartitionsCache(context);
  const assocCache = new AssocCache(context);
  const qosCache = new QosCache(context);
  const sprioWeightsCache = new SprioWeightsCache(context);

  const jobsPoller = new PollingService(
    (signal) => jobsCache.refresh({ signal }),
    JOBS_POLL_INTERVAL_MS
  );
  if (!shared) jobsPoller.start();

  const app = createApp({
    jobsCache,
    arrayTasksCache,
    slurmContext: context,
    nodesCache,
    partitionsCache,
    seffRun: shared ? (_exe, args, options) => shared.read('efficiency', args[0], options) : undefined,
    pendingAnalysis: {
      slurmContext: context,
      jobsCache,
      nodesCache,
      assocCache,
      qosCache,
      sprioWeightsCache,
    },
  });

  const server: Server = app.listen(port, () => {
    console.log(`[Main Worker] App listening on port ${port}`);
  });

  function gracefulShutdown(): void {
    console.log('[Main Worker] Graceful shutdown initiated...');

    jobsPoller.stop();
    shared?.close();

    server.close(() => {
      console.log('Express server closed.');
      process.exit(0);
    });

    // Bound the time spent waiting for open connections during shutdown.
    setTimeout(() => {
      console.error('Could not close connections in time, forcefully shutting down');
      process.exit(1);
    }, 10000);
  }

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);

  return { app, server, jobsCache, arrayTasksCache, nodesCache, partitionsCache, assocCache, qosCache, sprioWeightsCache, jobsPoller };
}

export { startServer };
export type { ServerRuntime };

if (require.main === module) {
  startServer().catch((error) => {
    console.error(`[Startup] Failed to start server: ${getErrorMessage(error)}`);
    process.exit(1);
  });
}
