import type { ReadOperation, SharedScheduler } from './shared-client.js';
import { runCommand } from './command-runner.js';
import type { RunCommandOptions, RunCommandResult } from './command-runner.js';
import type { SupportedDataParser } from './parser-version.js';

type SlurmRunFn = (
  executable: string,
  args: readonly string[],
  options?: RunCommandOptions
) => Promise<RunCommandResult>;

interface SlurmContext {
  parser: SupportedDataParser;
  shared?: SharedScheduler;
  snapshotMs?: number;
  bypassCache?: boolean;
  run?: SlurmRunFn;
}

export type { SlurmContext, SlurmRunFn };

export function schedulerRunner(context: SlurmContext, operation: ReadOperation, target = ''): SlurmRunFn {
  const shared = context.shared;
  if (!shared) return context.run ?? runCommand;
  return (_executable, _args, options) => shared.read(operation, target, options, context.bypassCache, context.snapshotMs);
}
