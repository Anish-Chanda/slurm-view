import * as fs from 'node:fs';
import * as path from 'node:path';
import request from 'supertest';
import { CommandError } from '../../../src/server/adapters/slurm/command-runner.js';
import { createApp } from '../../../src/server/app.js';
import { JobsCache } from '../../../src/server/cache/jobs-cache.js';
import type { SlurmRunFn } from '../../../src/server/adapters/slurm/context.js';
import type { SeffRunFn } from '../../../src/server/adapters/slurm/seff.js';
import { formattedSqueue } from './formatted-squeue-fixture.js';

const FIXTURES = path.join(__dirname, 'fixtures');
const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(FIXTURES, 'v45-jobs.json'), 'utf8')
) as { jobs: Array<Record<string, unknown>> };

const COMPLETED_SEFF = `Job ID: 103
Cluster: mycluster
User/Group: carol/organization-a
State: COMPLETED (exit code 0)
Cores: 1
CPU Utilized: 00:59:10
CPU Efficiency: 98.61% of 01:00:00 core-walltime
Job Wall-clock time: 01:00:00
Memory Utilized: 512.00 MB
Memory Efficiency: 25.00% of 2.00 GB (2.00 GB/core)
`;

const FAILED_SEFF = `Job ID: 200
Cluster: mycluster
User/Group: carol/organization-a
State: FAILED (exit code 1)
Cores: 1
CPU Utilized: 00:10:00
CPU Efficiency: 16.67% of 01:00:00 core-walltime
Job Wall-clock time: 01:00:00
Memory Utilized: 512.00 MB
Memory Efficiency: 25.00% of 2.00 GB (1.00 GB/node)
`;

const INCOMPLETE_FAILED_SEFF = `Job ID: 200
Cluster: mycluster
User/Group: carol/organization-a
State: FAILED (exit code 1)
Cores: 1
CPU Utilized: 00:10:00
CPU Efficiency: 0.00% of 00:00:00 core-walltime
Job Wall-clock time: 00:00:00
Memory Utilized: 0.00 MB
Memory Efficiency: 0.00% of 0.00 MB (0.00 MB/node)
`;

const EMPTY_TERMINAL_SEFF = `Job ID: 200
State: FAILED (exit code 1)
`;

function slurmTime(seconds: number): Record<string, unknown> {
  return { number: seconds, set: true, infinite: false };
}

function okRun(stdout: string): SlurmRunFn {
  return jest.fn().mockResolvedValue({ stdout, stderr: '' });
}

function fixtureSqueueRun(): SlurmRunFn {
  return okRun(formattedSqueue(FIXTURE.jobs));
}

function targetedRunFor(jobs: readonly Record<string, unknown>[]): SlurmRunFn {
  return okRun(JSON.stringify({ errors: [], warnings: [], jobs }));
}

function targetJob(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    job_id: 200,
    user_name: 'carol',
    job_state: 'FAILED',
    start_time: slurmTime(1725798100),
    end_time: slurmTime(1725799000),
    tres_alloc_str: 'cpu=1,mem=512M,node=1',
    ...overrides,
  };
}

function seffRunFor(stdout: string, exitCode = 0): SeffRunFn {
  return jest.fn().mockResolvedValue({ stdout, stderr: '', exitCode });
}

function appWith(
  seffRun: SeffRunFn,
  options: { targetRun?: SlurmRunFn; squeueRun?: SlurmRunFn } = {}
) {
  const targetRun = options.targetRun ?? targetedRunFor(FIXTURE.jobs);
  const squeueRun = options.squeueRun ?? fixtureSqueueRun();
  return createApp({
    jobsCache: new JobsCache({ parser: 'v0.0.45', run: squeueRun }),
    slurmContext: { parser: 'v0.0.45', run: targetRun },
    seffRun,
  });
}

describe('GET /api/v1/jobs/:id/efficiency', () => {
  test('returns typed numerics for a completed job', async () => {
    const targetRun = targetedRunFor(FIXTURE.jobs);
    const app = appWith(seffRunFor(COMPLETED_SEFF), { targetRun });
    const res = await request(app).get('/api/v1/jobs/103/efficiency');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      cpu: { efficiencyPercent: 98.61, utilizedSeconds: 3550, allocatedCoreSeconds: 3600 },
      memory: { efficiencyPercent: 25, utilizedMiB: 512, allocatedMiB: 2048 },
      wallClockSeconds: 3600,
      updatedAt: expect.any(String),
    });
    expect(res.body).not.toHaveProperty('CPU Efficiency');
    expect(targetRun).toHaveBeenCalledWith(
      'scontrol',
      ['--json=v0.0.45', 'show', 'job', '103'],
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    );
  });

  test.each([
    'FAILED',
    'TIMEOUT',
    'CANCELLED',
    'OUT_OF_MEMORY',
    'NODE_FAIL',
    'PREEMPTED',
    'DEADLINE',
  ])('reports efficiency for a started %s job', async (state) => {
    const seffRun = seffRunFor(FAILED_SEFF);
    const app = appWith(seffRun, {
      targetRun: targetedRunFor([targetJob({ job_state: state })]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(200);
    expect(res.body.cpu.efficiencyPercent).toBe(16.67);
    expect(res.body.memory.efficiencyPercent).toBe(25);
    expect(seffRun).toHaveBeenCalledWith('seff', ['200'], expect.anything());
  });

  test('preserves available measurements when unsuccessful accounting is incomplete', async () => {
    const app = appWith(seffRunFor(INCOMPLETE_FAILED_SEFF), {
      targetRun: targetedRunFor([targetJob()]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      cpu: { efficiencyPercent: null, utilizedSeconds: 600, allocatedCoreSeconds: null },
      memory: { efficiencyPercent: null, utilizedMiB: 0, allocatedMiB: null },
      wallClockSeconds: 0,
      updatedAt: expect.any(String),
    });
  });

  test('finds a job through targeted lookup when the queue snapshot has no record', async () => {
    const app = appWith(seffRunFor(FAILED_SEFF), {
      targetRun: targetedRunFor([targetJob({ job_id: 300 })]),
    });
    const res = await request(app).get('/api/v1/jobs/300/efficiency');

    expect(res.status).toBe(200);
    expect(res.body.cpu.efficiencyPercent).toBe(16.67);
  });

  test('uses the targeted job state when the queue snapshot is stale', async () => {
    const staleQueue = okRun(
      formattedSqueue([
        { job_id: 205, job_state: 'FAILED', start_time: 1725798100 },
      ])
    );
    const jobsCache = new JobsCache({ parser: 'v0.0.45', run: staleQueue });
    await jobsCache.refresh();
    const seffRun = seffRunFor(FAILED_SEFF);
    const app = createApp({
      jobsCache,
      slurmContext: {
        parser: 'v0.0.45',
        run: targetedRunFor([
          targetJob({
            job_id: 205,
            job_state: 'PENDING',
            start_time: null,
            end_time: null,
            tres_alloc_str: '',
          }),
        ]),
      },
      seffRun,
    });
    const res = await request(app).get('/api/v1/jobs/205/efficiency');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(seffRun).not.toHaveBeenCalled();
  });

  test.each([
    ['running', FIXTURE.jobs, '101'],
    ['pending array task', FIXTURE.jobs, '100_2'],
  ])('does not spawn seff for a %s job', async (_label, jobs, id) => {
    const seffRun = seffRunFor(COMPLETED_SEFF);
    const targetRun = targetedRunFor(jobs);
    const app = appWith(seffRun, { targetRun });
    const res = await request(app).get(`/api/v1/jobs/${id}/efficiency`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(seffRun).not.toHaveBeenCalled();
  });

  test.each([
    ['requeuing', { job_state: ['FAILED', 'REQUEUED'] }],
    ['requeue-fed flag', { flags: ['REQUEUE_FED'] }],
    ['completing flag', { job_state: ['FAILED', 'COMPLETING'] }],
    ['completed while completing', { job_state: ['COMPLETED', 'COMPLETING'] }],
    ['completed while requeuing', { job_state: ['COMPLETED', 'REQUEUED'] }],
    ['boot failure', { job_state: 'BOOT_FAIL' }],
    ['never-started', { start_time: null, end_time: null, tres_alloc_str: '' }],
    [
      'cancelled before start',
      {
        job_state: 'CANCELLED',
        start_time: slurmTime(1725798100),
        end_time: slurmTime(1725798100),
        tres_alloc_str: '',
      },
    ],
  ])('does not spawn seff for a %s job', async (_label, overrides) => {
    const seffRun = seffRunFor(COMPLETED_SEFF);
    const app = appWith(seffRun, {
      targetRun: targetedRunFor([targetJob(overrides)]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(seffRun).not.toHaveBeenCalled();
  });

  test('accepts a genuinely short-lived job when an allocation was recorded', async () => {
    const timestamp = slurmTime(1725798100);
    const seffRun = seffRunFor(FAILED_SEFF);
    const app = appWith(seffRun, {
      targetRun: targetedRunFor([
        targetJob({ start_time: timestamp, end_time: timestamp }),
      ]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(200);
    expect(seffRun).toHaveBeenCalledWith('seff', ['200'], expect.anything());
  });

  test('accepts a nonzero recorded duration without allocation data', async () => {
    const seffRun = seffRunFor(FAILED_SEFF);
    const app = appWith(seffRun, {
      targetRun: targetedRunFor([targetJob({ tres_alloc_str: '' })]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(200);
    expect(seffRun).toHaveBeenCalledWith('seff', ['200'], expect.anything());
  });

  test('accepts seff stdout from a non-zero exit', async () => {
    const app = appWith(seffRunFor(COMPLETED_SEFF, 139));
    const res = await request(app).get('/api/v1/jobs/103/efficiency');
    expect(res.status).toBe(200);
    expect(res.body.cpu.efficiencyPercent).toBe(98.61);
  });

  test('unknown job follows live not-found behavior', async () => {
    const seffRun = seffRunFor(COMPLETED_SEFF);
    const targetRun = targetedRunFor([]);
    const app = appWith(seffRun, { targetRun });
    const res = await request(app).get('/api/v1/jobs/99999/efficiency');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(seffRun).not.toHaveBeenCalled();
  });

  test('a Slurm missing-job signal becomes 404 without spawning seff', async () => {
    const seffRun = seffRunFor(COMPLETED_SEFF);
    const targetRun: SlurmRunFn = jest.fn().mockRejectedValue(
      new CommandError({
        kind: 'non-zero-exit',
        executable: 'scontrol',
        args: [],
        exitCode: 1,
        stderrSnippet: 'slurm_load_jobs error: Invalid job id specified',
        message: 'Command exited with code 1: scontrol',
      })
    );
    const app = appWith(seffRun, { targetRun });
    const res = await request(app).get('/api/v1/jobs/103/efficiency');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(seffRun).not.toHaveBeenCalled();
  });

  test.each([['step suffix', '123.batch'], ['injection', '1;rm']])(
    'invalid ID (%s) becomes 400 without spawning seff',
    async (_label, id) => {
      const seffRun = seffRunFor(COMPLETED_SEFF);
      const targetRun = targetedRunFor(FIXTURE.jobs);
      const app = appWith(seffRun, { targetRun });
      const res = await request(app).get(`/api/v1/jobs/${encodeURIComponent(id)}/efficiency`);

      expect(res.status).toBe(400);
      expect(seffRun).not.toHaveBeenCalled();
      expect(targetRun).not.toHaveBeenCalled();
    }
  );

  test('missing seff executable becomes a capability-style 503', async () => {
    const seffRun: SeffRunFn = jest.fn().mockRejectedValue(
      new CommandError({
        kind: 'executable-not-found',
        executable: 'seff',
        args: ['103'],
        message: 'Executable not found: seff',
      })
    );
    const app = appWith(seffRun);
    const res = await request(app).get('/api/v1/jobs/103/efficiency');

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SLURM_UNAVAILABLE');
    expect(res.body.detail).toMatch(/isn't available on this cluster/);
  });

  test('unusable seff output becomes 502 without leaking stdout', async () => {
    const app = appWith(seffRunFor('Job not found.\n', 2));
    const res = await request(app).get('/api/v1/jobs/103/efficiency');

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('UPSTREAM_INVALID_RESPONSE');
    expect(JSON.stringify(res.body)).not.toContain('Job not found');
  });

  test('a terminal record without usable measurements remains a 502', async () => {
    const app = appWith(seffRunFor(EMPTY_TERMINAL_SEFF), {
      targetRun: targetedRunFor([targetJob()]),
    });
    const res = await request(app).get('/api/v1/jobs/200/efficiency');

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('UPSTREAM_INVALID_RESPONSE');
  });

  test('missing cache wiring becomes 503, not a crash', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/jobs/103/efficiency');
    expect(res.status).toBe(503);
  });

  test('works under PASSENGER_BASE_URI', async () => {
    const saved = process.env.PASSENGER_BASE_URI;
    process.env.PASSENGER_BASE_URI = '/pun/dev/slurm-view';
    try {
      const app = appWith(seffRunFor(COMPLETED_SEFF));
      const res = await request(app).get('/pun/dev/slurm-view/api/v1/jobs/103/efficiency');
      expect(res.status).toBe(200);
    } finally {
      if (saved === undefined) {
        delete process.env.PASSENGER_BASE_URI;
      } else {
        process.env.PASSENGER_BASE_URI = saved;
      }
    }
  });
});
