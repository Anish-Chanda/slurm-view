import request from 'supertest';
import { createApp } from '../../../src/server/app.js';

describe('GET /api/v1/ui-settings', () => {
  test('returns the resolved presentation policy without backend internals', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/ui-settings');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.charts).toEqual({
      cpu: { showSecondaryLayer: expect.any(Boolean) },
      memory: { showSecondaryLayer: expect.any(Boolean) },
      gpu: { showSecondaryLayer: expect.any(Boolean) },
    });
    expect(res.body.navbar).toEqual({
      enabled: expect.any(Boolean),
      title: expect.any(String),
      color: expect.any(String),
    });
    expect(['hardware', 'flat', 'light']).toContain(res.body.rackTheme);
    expect(res.body.topology).toEqual({
      maxRacksPerRow: expect.any(Number),
      rackOrder: expect.any(Array),
    });
    expect(res.body.features).toEqual({
      snapshotHistory: expect.any(Boolean),
      rackTopologyView: expect.any(Boolean),
      snapshotUsageChart: expect.any(Boolean),
    });
    expect(res.body.snapshots).toEqual({
      intervalMinutes: expect.any(Number),
      retentionDays: expect.any(Number),
      maxStorageMiB: expect.any(Number),
      highUsage: {
        enabled: expect.any(Boolean),
        minCpuAllocation: expect.any(Number),
        retentionDays: expect.any(Number),
      },
    });
    // The response omits thresholds, file paths, and config merge details.
    expect(JSON.stringify(res.body)).not.toContain('threshold');
    expect(JSON.stringify(res.body)).not.toContain('config.d');
  });

  test('unknown query parameters become RFC 9457 Bad Request', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/ui-settings').query({ verbose: '1' });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
});
