import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseJobsStdout } from '../../../src/server/adapters/slurm/jobs.js';
import type { QueueJob } from '../../../src/server/models/queue-job.js';
import type { JobSnapshot } from '../../../src/server/cache/jobs-cache.js';
import { JobsService, applyJobsFilter } from '../../../src/server/services/jobs-service.js';
import type { JobsFilter, JobsSource } from '../../../src/server/services/jobs-service.js';
import { formattedSqueue } from './formatted-squeue-fixture.js';

const FIXTURES = path.join(__dirname, 'fixtures');

function loadJobs(): QueueJob[] {
  const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'v45-jobs.json'), 'utf8')) as { jobs: Array<Record<string, unknown>> };
  return parseJobsStdout(formattedSqueue(fixture.jobs));
}

function serviceFor(jobs: QueueJob[]): JobsService {
  const snapshot: JobSnapshot = {
    jobs,
    byId: new Map(jobs.map((job) => [job.id, job])),
    capturedAt: new Date('2026-09-09T12:00:00.000Z'),
  };
  const source: JobsSource = { getOrLoad: () => Promise.resolve(snapshot) };
  return new JobsService(source);
}

function jobsForUsers(users: Array<string | null>): QueueJob[] {
  const base = loadJobs()[0]!;
  return users.map((user, index) => ({
    ...base,
    id: String(200 + index),
    jobId: String(200 + index),
    user,
  }));
}

const PAGE = { page: 1, pageSize: 20 };

describe('JobsService.listJobs', () => {
  test('returns the full snapshot with pagination metadata and timestamp', async () => {
    const result = await serviceFor(loadJobs()).listJobs({}, PAGE);
    expect(result.jobs).toHaveLength(3);
    expect(result.pagination).toEqual({ page: 1, pageSize: 20, totalItems: 3, totalPages: 1 });
    expect(result.updatedAt).toEqual(new Date('2026-09-09T12:00:00.000Z'));
  });

  test.each<[string, JobsFilter, string[]]>([
    ['id exact', { id: ['101'] }, ['101']],
    ['partition exact ci', { partition: ['COMPUTE'] }, ['100_2']],
    ['name substring', { name: ['train'] }, ['101']],
    ['user case-insensitive', { user: ['ALICE'] }, ['101']],
    ['account substring', { account: ['teach'] }, ['100_2']],
    ['account substring upper', { account: ['TEACH'] }, ['100_2']],
    ['state exact', { state: ['PENDING'] }, ['100_2']],
    ['stateReason substring', { stateReason: ['resour'] }, ['100_2']],
  ])('filters by %s', (_label, filter, expectedIds) => {
    return expect(
      serviceFor(loadJobs())
        .listJobs(filter, PAGE)
        .then((result) => result.jobs.map((job) => job.id))
    ).resolves.toEqual(expectedIds);
  });

  test.each<[string, JobsFilter, string[]]>([
    ['job ID', { id: ['10', '100_2', '101', '100_2'] }, ['101', '100_2']],
    ['partition', { partition: ['COMPUTE', 'debu', 'debug'] }, ['101', '100_2']],
    ['name', { name: ['array', '*MODEL'] }, ['101', '100_2']],
    ['user', { user: ['ALIC', 'bo'] }, ['101', '100_2']],
    ['account', { account: ['teach', 'organization'] }, ['101', '100_2']],
    ['state', { state: ['RUNNING', 'PENDING'] }, ['101', '100_2']],
    ['state reason', { stateReason: ['resour', 'QOSGrp*'] }, ['100_2', '103']],
  ])('matches alternatives within %s', async (_label, filter, expectedIds) => {
    const jobs = loadJobs().map((job) => job.id === '103' ? { ...job, stateReason: 'QOSGrpCpuLimit' } : job);
    const result = await serviceFor(jobs).listJobs(filter, PAGE);
    expect(result.jobs.map(({ id }) => id)).toEqual(expectedIds);
  });

  test('id is an exact string comparison, not a substring', async () => {
    const service = serviceFor(loadJobs());
    await expect(
      service.listJobs({ id: ['10'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual([]);
    await expect(
      service.listJobs({ id: ['100_2'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['100_2']);
  });

  test('wildcards work only for name and stateReason', async () => {
    const service = serviceFor(loadJobs());
    await expect(
      service.listJobs({ user: ['ali*'] }, PAGE).then((r) => r.jobs)
    ).resolves.toEqual([]);
    await expect(
      service.listJobs({ account: ['teach*'] }, PAGE).then((r) => r.jobs)
    ).resolves.toEqual([]);
    await expect(
      service.listJobs({ partition: ['comp*'] }, PAGE).then((r) => r.jobs)
    ).resolves.toEqual([]);
    await expect(
      service.listJobs({ id: ['10*'] }, PAGE).then((r) => r.jobs)
    ).resolves.toEqual([]);
  });

  test('partition uses exact match, not substring', async () => {
    const result = await serviceFor(loadJobs()).listJobs({ partition: ['comp'] }, PAGE);
    expect(result.jobs).toHaveLength(0);
  });

  test('supports * wildcards', async () => {
    const service = serviceFor(loadJobs());
    await expect(
      service.listJobs({ stateReason: ['Res*es'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['100_2']);
    await expect(
      service.listJobs({ name: ['*MODEL'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['101']);
    await expect(
      service.listJobs({ stateReason: ['Res*'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['100_2']);
    await expect(
      service.listJobs({ stateReason: ['res*es'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['100_2']);
  });

  test('compiles each distinct wildcard once per filter operation', () => {
    const [job] = loadJobs();
    const jobs = [
      { ...job, id: '1', name: 'Train.v2', stateReason: 'Resources' },
      { ...job, id: '2', name: 'trainXv2', stateReason: 'Resources' },
      { ...job, id: '3', name: 'other-task', stateReason: 'Priority' },
      { ...job, id: '4', name: 'other-task', stateReason: null },
    ];
    const regex = jest.spyOn(globalThis, 'RegExp');
    try {
      const result = applyJobsFilter(jobs, {
        name: ['train.*', 'TRAIN.*', 'other'],
        stateReason: ['Res*', 'Prio*'],
      });
      expect(regex.mock.calls).toEqual([['^train\\..*$', 'i'], ['^Res.*$', 'i'], ['^Prio.*$', 'i']]);
      expect(result.map(({ id }) => id)).toEqual(['1', '3']);
    } finally {
      regex.mockRestore();
    }
  });

  test('userExact matches the full username case-sensitively', async () => {
    const jobs = jobsForUsers(['alice', 'alice2', 'malice', 'ALICE']);
    const service = serviceFor(jobs);

    await expect(
      service.listJobs({ userExact: 'alice' }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['200']);
    await expect(
      service.listJobs({ userExact: 'ALICE' }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['203']);
    await expect(
      service.listJobs({ userExact: 'ali' }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual([]);
  });

  test('ordinary user filtering remains case-insensitive substring matching', async () => {
    const jobs = jobsForUsers(['alice', 'alice2', 'malice', 'ALICE']);

    await expect(
      serviceFor(jobs).listJobs({ user: ['alice'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['200', '201', '202', '203']);
    await expect(
      serviceFor(jobs).listJobs({ user: ['ALI'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['200', '201', '202', '203']);
  });

  test('null usernames do not match userExact or ordinary user filters', async () => {
    const jobs = jobsForUsers([null, 'alice']);

    await expect(
      serviceFor(jobs).listJobs({ userExact: 'alice' }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['201']);
    await expect(
      serviceFor(jobs).listJobs({ user: ['alice'] }, PAGE).then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['201']);
  });

  test('userExact combines with other filters using AND semantics', async () => {
    const jobs = jobsForUsers(['alice', 'alice2', 'ALICE', 'bob']);
    const service = serviceFor(jobs);

    await expect(
      service
        .listJobs({ userExact: 'alice', user: ['ALI', 'bob'], state: ['RUNNING', 'PENDING'] }, PAGE)
        .then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual(['200']);
    await expect(
      service
        .listJobs({ userExact: 'alice', user: ['bob', 'carol'] }, PAGE)
        .then((r) => r.jobs.map((j) => j.id))
    ).resolves.toEqual([]);
  });

  test('userExact filtering happens before pagination', async () => {
    const service = serviceFor(jobsForUsers(['alice', 'alice', 'bob']));

    const first = await service.listJobs({ userExact: 'alice' }, { page: 1, pageSize: 1 });
    expect(first.jobs.map((job) => job.id)).toEqual(['200']);
    expect(first.pagination).toEqual({ page: 1, pageSize: 1, totalItems: 2, totalPages: 2 });

    const second = await service.listJobs({ userExact: 'alice' }, { page: 2, pageSize: 1 });
    expect(second.jobs.map((job) => job.id)).toEqual(['201']);
  });

  test('null domain values never match', async () => {
    const result = await serviceFor(loadJobs()).listJobs({ partition: ['debug'] }, PAGE);
    expect(result.jobs.map((job) => job.id)).toEqual(['101']);
  });

  test('combines fields with AND and paginates the resulting snapshot in snapshot order', async () => {
    const service = serviceFor(loadJobs());
    const filters: JobsFilter = { state: ['PENDING', 'RUNNING'], user: ['bob', 'ali', '  '], partition: ['debug', 'compute'] };
    const first = await service.listJobs(filters, { page: 1, pageSize: 1 });
    expect(first.jobs.map((job) => job.id)).toEqual(['101']);
    expect(first.pagination).toEqual({ page: 1, pageSize: 1, totalItems: 2, totalPages: 2 });
    const second = await service.listJobs(filters, { page: 2, pageSize: 1 });
    expect(second.jobs.map((job) => job.id)).toEqual(['100_2']);
    const narrowed = await service.listJobs({ ...filters, account: ['teach', 'other'] }, PAGE);
    expect(narrowed.jobs.map((job) => job.id)).toEqual(['100_2']);
    const beyond = await service.listJobs(filters, { page: 9, pageSize: 1 });
    expect(beyond.jobs).toEqual([]);
    expect(beyond.pagination.totalItems).toBe(2);
  });

  test('empty snapshot yields an empty result, not an error', async () => {
    const result = await serviceFor([]).listJobs({}, PAGE);
    expect(result.jobs).toEqual([]);
    expect(result.pagination).toEqual({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
  });

  test('propagates snapshot load failures to the handler', async () => {
    const failing: JobsSource = {
      getOrLoad: () => Promise.reject(new Error('controller down')),
    };
    await expect(new JobsService(failing).listJobs({}, PAGE)).rejects.toThrow('controller down');
  });
});

describe('JobsService.findSnapshotJobById', () => {
  test('returns the indexed queue job', async () => {
    const result = await serviceFor(loadJobs()).findSnapshotJobById('101');
    expect(result?.id).toBe('101');
  });

  test('resolves composite array task IDs exactly', async () => {
    const service = serviceFor(loadJobs());
    await expect(service.findSnapshotJobById('100_2').then((r) => r?.id)).resolves.toBe('100_2');
    await expect(service.findSnapshotJobById('100')).resolves.toBeNull();
    await expect(service.findSnapshotJobById('10')).resolves.toBeNull();
  });

  test('unknown IDs resolve to null for the handler 404', async () => {
    await expect(serviceFor(loadJobs()).findSnapshotJobById('99999')).resolves.toBeNull();
    await expect(serviceFor([]).findSnapshotJobById('101')).resolves.toBeNull();
  });
});
