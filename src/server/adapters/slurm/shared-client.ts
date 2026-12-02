import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { CommandError } from './command-runner.js';
import type { RunCommandOptions } from './command-runner.js';

export type ReadOperation = 'arrayTasks' | 'parser' | 'nodes' | 'jobs' | 'partitions' | 'partition' | 'job' |
  'reservation' | 'reservationText' | 'clusterName' | 'associations' | 'qos' | 'weights' |
  'priority' | 'normalizedPriority' | 'efficiency';

interface ReadResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  capturedAtMs: number;
}

interface ReadRequest {
  operation: ReadOperation;
  target: string;
  cacheParams?: { bypassCache: boolean };
}

interface SchedulerClient extends grpc.Client {
  readScheduler(request: ReadRequest, options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, result: ReadResult) => void): grpc.ClientUnaryCall;
}

export class SharedScheduler {
  private readonly client: SchedulerClient;

  constructor(address: string) {
    const definition = loadSync(path.resolve(__dirname, '../../../../proto/slurmview.proto'), {
      longs: Number, defaults: true,
    });
    const pkg = grpc.loadPackageDefinition(definition).slurmview as grpc.GrpcObject;
    const Service = pkg.SlurmView as grpc.ServiceClientConstructor;
    this.client = new Service(address, grpc.credentials.createInsecure(), {
      'grpc.max_receive_message_length': 66 * 1024 * 1024,
    }) as unknown as SchedulerClient;
  }

  close(): void {
    this.client.close();
  }

  read(operation: ReadOperation, target = '', options: RunCommandOptions = {}, bypass = false): Promise<ReadResult> {
    return new Promise((resolve, reject) => {
      let call: grpc.ClientUnaryCall;
      const abort = () => call.cancel();
      call = this.client.readScheduler(
        { operation, target, ...(bypass && { cacheParams: { bypassCache: true } }) },
        { deadline: Date.now() + (options.timeoutMs ?? 30_000) },
        (error, result) => {
          options.signal?.removeEventListener('abort', abort);
          if (error) {
            const kind = error.code === grpc.status.UNIMPLEMENTED ? 'executable-not-found'
              : error.code === grpc.status.DEADLINE_EXCEEDED ? 'timeout'
              : error.code === grpc.status.CANCELLED ? 'aborted' : 'spawn-failed';
            reject(new CommandError({ kind, executable: operation, args: [], message: error.details }));
          } else if (options.maxBufferBytes && Buffer.byteLength(result.stdout) > options.maxBufferBytes) {
            reject(new CommandError({ kind: 'output-too-large', executable: operation, args: [], message: 'Scheduler output exceeds limit' }));
          } else if (result.exitCode !== 0 && operation !== 'efficiency') {
            reject(new CommandError({ kind: 'non-zero-exit', executable: operation, args: [],
              exitCode: result.exitCode, stderrSnippet: result.stderr.slice(0, 500), message: 'Scheduler read failed' }));
          } else {
            resolve(result);
          }
        }
      );
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
    });
  }
}
