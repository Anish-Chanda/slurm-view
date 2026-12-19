import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import YAML from 'yaml';
import { CommandError } from '../../../src/server/adapters/slurm/command-runner.js';
import { createApp } from '../../../src/server/app.js';
import { JobsCache } from '../../../src/server/cache/jobs-cache.js';
import {
  initializeRuntimeConfig,
  resetRuntimeConfigForTests,
} from '../../../src/server/config/runtime-config.js';
import type { SlurmRunFn } from '../../../src/server/adapters/slurm/context.js';
import { JOB_FILTER_MAX_VALUES } from '../../../src/shared/api/v1/job-filters.js';
import { formattedSqueue } from './formatted-squeue-fixture.js';

const FIXTURES = path.join(__dirname, 'fixtures');
const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../../../config.d/default.yaml');

function fixtureRun(): SlurmRunFn {
  const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'v45-jobs.json'), 'utf8')) as { jobs: Array<Record<string, unknown>> };
  const stdout = formattedSqueue(fixture.jobs);
  return jest.fn().mockResolvedValue({ stdout, stderr: '' });
}

function failingRun(): SlurmRunFn {
  return jest.fn().mockRejectedValue(
    new CommandError({
      kind: 'non-zero-exit',
      executable: 'squeue',
      args: [],
      exitCode: 1,
      stderrSnippet: 'slurmdbd: Access denied for secret-internals',
      message: 'Command exited with code 1: squeue',
    })
  );
}

describe('GET /api/v1/jobs', () => {
  test('returns the direct semantic contract without envelopes', async () => {
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }) });
    const res = await request(app).get('/api/v1/jobs');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.data).toBeUndefined();
    expect(res.body.success).toBeUndefined();
    expect(res.body.fromCache).toBeUndefined();
    expect(res.body.jobs).toHaveLength(3);
    expect(res.body.pagination).toEqual({ page: 1, pageSize: 20, totalItems: 3, totalPages: 1 });
    expect(typeof res.body.updatedAt).toBe('string');

    const [first] = res.body.jobs as Array<Record<string, unknown>>;
    expect(first).toMatchObject({
      id: '101',
      state: 'RUNNING',
      timeLimit: { kind: 'finite', seconds: 7200 },
    });
    expect(Object.keys(first).sort()).toEqual([
      'account', 'endTime', 'id', 'name', 'nodeCount', 'nodeExpression',
      'partition', 'startTime', 'state', 'submitTime', 'timeLimit', 'user',
    ]);
    expect(first).not.toHaveProperty('job_state');
    expect(first).not.toHaveProperty('N/A');
  });

  test('filters by My Jobs using the resolved username', async () => {
    const app = createApp({
      jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }),
      myJobsUsername: 'alice',
    });

    const res = await request(app).get('/api/v1/jobs').query({ myJobs: 'true' });

    expect(res.status).toBe(200);
    expect(res.body.jobs.map((job: { id: string }) => job.id)).toEqual(['101']);
    expect(res.body.pagination).toMatchObject({ page: 1, pageSize: 20, totalItems: 1, totalPages: 1 });
  });

  test('My Jobs composes with existing filters', async () => {
    const app = createApp({
      jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }),
      myJobsUsername: 'alice',
    });

    const matching = await request(app)
      .get('/api/v1/jobs')
      .query('myJobs=true&state=RUNNING&partition=debug&user=bob&user=ALI');
    expect(matching.status).toBe(200);
    expect(matching.body.jobs.map((job: { id: string }) => job.id)).toEqual(['101']);

    const excludedByUser = await request(app)
      .get('/api/v1/jobs')
      .query('myJobs=true&user=bob&user=carol');
    expect(excludedByUser.status).toBe(200);
    expect(excludedByUser.body.jobs).toEqual([]);
  });

  test('myJobs=false leaves the queue unfiltered', async () => {
    const app = createApp({
      jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }),
    });
    const res = await request(app).get('/api/v1/jobs').query({ myJobs: 'false' });

    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(3);
  });

  test('myJobs=true is rejected when My Jobs is unavailable', async () => {
    const app = createApp({
      jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }),
    });
    const res = await request(app).get('/api/v1/jobs').query({ myJobs: 'true' });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      detail: expect.stringContaining('My Jobs'),
    });
    expect(res.body.jobs).toBeUndefined();
  });

  test('myJobs=true is rejected when the feature is disabled even with a resolved username', async () => {
    const tempConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slurm-view-jobs-'));
    try {
      const config = YAML.parse(fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8')) as Record<string, any>;
      config.ui.filters = { myJobs: { enabled: false } };
      fs.writeFileSync(path.join(tempConfigDir, 'default.yaml'), YAML.stringify(config), 'utf8');

      resetRuntimeConfigForTests();
      initializeRuntimeConfig(tempConfigDir);

      const app = createApp({
        jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }),
        myJobsUsername: 'alice',
      });
      const res = await request(app).get('/api/v1/jobs').query({ myJobs: 'true' });

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(res.body.detail).toContain('My Jobs');
    } finally {
      resetRuntimeConfigForTests();
      fs.rmSync(tempConfigDir, { recursive: true, force: true });
    }
  });

  test('filters and pagination work over the snapshot', async () => {
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }) });

    const filtered = await request(app).get('/api/v1/jobs').query({ user: 'bob' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.jobs.map((job: { id: string }) => job.id)).toEqual(['100_2']);

    const byId = await request(app).get('/api/v1/jobs').query({ id: '100_2' });
    expect(byId.status).toBe(200);
    expect(byId.body.jobs.map((job: { id: string }) => job.id)).toEqual(['100_2']);

    const paged = await request(app).get('/api/v1/jobs').query({ page: '2', pageSize: '2' });
    expect(paged.status).toBe(200);
    expect(paged.body.jobs.map((job: { id: string }) => job.id)).toEqual(['103']);
    expect(paged.body.pagination).toMatchObject({ page: 2, pageSize: 2, totalItems: 3, totalPages: 2 });
  });

  test.each([
    ['bad state', { state: 'BOGUS' }],
    ['invalid repeated state', 'state=RUNNING&state=running'],
    ['invalid repeated partition', 'partition=debug&partition=a%3Bb'],
    ['overlong repeated name', 'name=train&name=' + 'a'.repeat(201)],
    ['object in repeated account', 'account=lab&account[match]=teach'],
    ['repeated myJobs', 'myJobs=true&myJobs=false'],
    ['oversized page', { pageSize: '500' }],
    ['non-numeric page', { page: 'abc' }],
    ['unknown parameter', { frobnicate: '1' }],
    ['bad partition chars', { partition: 'a;b' }],
    ['invalid myJobs', { myJobs: 'yes' }],
    ['numeric myJobs', { myJobs: '1' }],
    ['uppercase myJobs', { myJobs: 'TRUE' }],
    ['empty myJobs', { myJobs: '' }],
  ])('invalid query (%s) becomes RFC 9457 Bad Request', async (_label, query) => {
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }) });
    const res = await request(app).get('/api/v1/jobs').query(query);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });
  });

  test('repeated query parameters filter before pagination using the same cached snapshot', async () => {
    const run = fixtureRun();
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run }) });
    const query = 'partition=debug&partition=COMPUTE&partition=debug&state=RUNNING&state=PENDING&pageSize=1';

    const first = await request(app).get('/api/v1/jobs').query(query);
    const second = await request(app).get('/api/v1/jobs').query(query + '&page=2');
    expect(first.status).toBe(200);
    expect(first.body.jobs.map((job: { id: string }) => job.id)).toEqual(['101']);
    expect(second.status).toBe(200);
    expect(second.body.jobs.map((job: { id: string }) => job.id)).toEqual(['100_2']);
    expect(second.body.pagination).toEqual({ page: 2, pageSize: 1, totalItems: 2, totalPages: 2 });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('accepts the per-field value limit and rejects longer query lists', async () => {
    const run = fixtureRun();
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run }) });
    const query = Array.from({ length: JOB_FILTER_MAX_VALUES }, (_, index) => `id=${101 + index}`).join('&');

    const rejected = await request(app).get('/api/v1/jobs').query(query + '&id=999');
    expect(rejected.status).toBe(400);
    expect(rejected.body.detail).toContain('id:');
    expect(rejected.body.detail).toContain(String(JOB_FILTER_MAX_VALUES));
    expect(run).not.toHaveBeenCalled();

    const accepted = await request(app).get('/api/v1/jobs').query(query);
    expect(accepted.status).toBe(200);
    expect(accepted.body.jobs.map((job: { id: string }) => job.id)).toEqual(['101', '103']);
  });

  test('Slurm failure becomes 503 without leaking internals', async () => {
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run: failingRun() }) });
    const res = await request(app).get('/api/v1/jobs');

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.code).toBe('SLURM_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('secret-internals');
    expect(JSON.stringify(res.body)).not.toContain('slurmdbd');
  });

  test('malformed Slurm payload becomes 502 without leaking the payload', async () => {
    const run: SlurmRunFn = jest.fn().mockResolvedValue({ stdout: 'malformed output', stderr: '' });
    const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run }) });
    const res = await request(app).get('/api/v1/jobs');

    expect(res.status).toBe(502);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.code).toBe('UPSTREAM_INVALID_RESPONSE');
    expect(JSON.stringify(res.body)).not.toContain('malformed output');
  });

  test('missing cache wiring becomes 503, not a crash', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/jobs');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SLURM_UNAVAILABLE');
  });

  test('works under PASSENGER_BASE_URI', async () => {
    const saved = process.env.PASSENGER_BASE_URI;
    process.env.PASSENGER_BASE_URI = '/pun/dev/slurm-view';
    try {
      const app = createApp({ jobsCache: new JobsCache({ parser: 'v0.0.45', run: fixtureRun() }) });
      const res = await request(app).get('/pun/dev/slurm-view/api/v1/jobs');
      expect(res.status).toBe(200);
      expect(res.body.jobs).toHaveLength(3);
    } finally {
      if (saved === undefined) {
        delete process.env.PASSENGER_BASE_URI;
      } else {
        process.env.PASSENGER_BASE_URI = saved;
      }
    }
  });
});
