import { PARTITIONS_COMMAND_MAX_BUFFER_BYTES, PARTITIONS_COMMAND_TIMEOUT_MS, fetchPartitions, parsePartitionsStdout } from '../adapters/slurm/partitions.js';
import type { SlurmContext } from '../adapters/slurm/context.js';
import { TtlDataCache } from './ttl-data-cache.js';

interface PartitionSnapshot {
  partitions: readonly string[];
  capturedAt: Date;
}

// Partitions change infrequently, and scontrol show partition calls slurmctld
// over RPC. Cache lazily for about 10 minutes without a polling loop.
const PARTITIONS_TTL_MS = 600_000;

function createPartitionSnapshot(partitions: string[], capturedAt: Date = new Date()): PartitionSnapshot {
  return { partitions: [...partitions], capturedAt };
}

interface PartitionsCacheOptions {
  ttlMs?: number;
}

class PartitionsCache {
  private readonly snapshots: TtlDataCache<PartitionSnapshot>;

  constructor(
    private readonly context: SlurmContext,
    options: PartitionsCacheOptions = {}
  ) {
    this.snapshots = new TtlDataCache<PartitionSnapshot>(
      options.ttlMs ?? PARTITIONS_TTL_MS,
      (signal, refresh) => this.load(signal, refresh),
      !context.shared
    );
  }

  getOrLoad(options: { signal?: AbortSignal } = {}): Promise<PartitionSnapshot> {
    return this.snapshots.getOrLoad(options);
  }

  refresh(options: { signal?: AbortSignal } = {}): Promise<PartitionSnapshot> {
    return this.snapshots.refresh(options);
  }

  peek(): PartitionSnapshot | undefined {
    return this.snapshots.peek();
  }

  invalidate(): void {
    this.snapshots.invalidate();
  }

  private async load(signal?: AbortSignal, refresh = false): Promise<PartitionSnapshot> {
    if (this.context.shared) {
      const result = await this.context.shared.read('partitions', '', {
        signal,
        timeoutMs: PARTITIONS_COMMAND_TIMEOUT_MS,
        maxBufferBytes: PARTITIONS_COMMAND_MAX_BUFFER_BYTES,
      }, refresh, this.context.snapshotMs);
      return createPartitionSnapshot(parsePartitionsStdout(this.context.parser, result.stdout), new Date(result.capturedAtMs));
    }
    const partitions = await fetchPartitions(this.context, { signal });
    return createPartitionSnapshot(partitions);
  }
}

export { PARTITIONS_TTL_MS, PartitionsCache, createPartitionSnapshot };
export type { PartitionSnapshot, PartitionsCacheOptions };
