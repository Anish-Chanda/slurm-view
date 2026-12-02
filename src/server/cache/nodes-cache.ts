import { NODES_COMMAND_MAX_BUFFER_BYTES, NODES_COMMAND_TIMEOUT_MS, fetchNodes, parseNodesStdout } from '../adapters/slurm/nodes.js';
import type { SlurmContext } from '../adapters/slurm/context.js';
import type { ClusterNode } from '../models/node.js';
import { TtlDataCache } from './ttl-data-cache.js';

interface NodeSnapshot {
  nodes: readonly ClusterNode[];
  capturedAt: Date;
}

// Refresh on demand with a lazy TTL because fetching node JSON is Slurm's
// heaviest call.
const NODES_TTL_MS = 15_000;

function createNodeSnapshot(nodes: ClusterNode[], capturedAt: Date = new Date()): NodeSnapshot {
  return { nodes: [...nodes], capturedAt };
}

interface NodesCacheOptions {
  ttlMs?: number;
}

class NodesCache {
  private readonly snapshots: TtlDataCache<NodeSnapshot>;

  constructor(
    private readonly context: SlurmContext,
    options: NodesCacheOptions = {}
  ) {
    this.snapshots = new TtlDataCache<NodeSnapshot>(
      options.ttlMs ?? NODES_TTL_MS,
      (signal, refresh) => this.load(signal, refresh),
      !context.shared
    );
  }

  getOrLoad(options: { signal?: AbortSignal } = {}): Promise<NodeSnapshot> {
    return this.snapshots.getOrLoad(options);
  }

  peek(): NodeSnapshot | undefined {
    return this.snapshots.peek();
  }

  invalidate(): void {
    this.snapshots.invalidate();
  }

  private async load(signal?: AbortSignal, refresh = false): Promise<NodeSnapshot> {
    if (this.context.shared) {
      const result = await this.context.shared.read('nodes', '', {
        signal,
        timeoutMs: NODES_COMMAND_TIMEOUT_MS,
        maxBufferBytes: NODES_COMMAND_MAX_BUFFER_BYTES,
      }, refresh, this.context.snapshotMs);
      return createNodeSnapshot(parseNodesStdout(this.context.parser, result.stdout), new Date(result.capturedAtMs));
    }
    const nodes = await fetchNodes(this.context, { signal });
    return createNodeSnapshot(nodes);
  }
}

export { NODES_TTL_MS, NodesCache, createNodeSnapshot };
export type { NodeSnapshot, NodesCacheOptions };
