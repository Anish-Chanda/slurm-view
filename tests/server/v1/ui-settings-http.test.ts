import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import YAML from 'yaml';
import { createApp } from '../../../src/server/app.js';
import {
  initializeRuntimeConfig,
  resetRuntimeConfigForTests,
} from '../../../src/server/config/runtime-config.js';

const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../../../config.d/default.yaml');

describe('GET /api/v1/ui-settings', () => {
  afterEach(() => {
    resetRuntimeConfigForTests();
  });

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
    expect(res.body.filters).toEqual({
      myJobs: { available: false },
    });
    // The response omits thresholds, file paths, and config merge details.
    expect(JSON.stringify(res.body)).not.toContain('threshold');
    expect(JSON.stringify(res.body)).not.toContain('config.d');
  });

  test('reports My Jobs available when enabled and a username is resolved', async () => {
    const app = createApp({ myJobsUsername: 'alice' });
    const res = await request(app).get('/api/v1/ui-settings');

    expect(res.status).toBe(200);
    expect(res.body.filters).toEqual({
      myJobs: { available: true },
    });
  });

  test('reports My Jobs unavailable when the feature is disabled', async () => {
    const tempConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slurm-view-ui-settings-'));
    try {
      const config = YAML.parse(fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8')) as Record<string, any>;
      config.ui.filters = { myJobs: { enabled: false } };
      fs.writeFileSync(path.join(tempConfigDir, 'default.yaml'), YAML.stringify(config), 'utf8');

      resetRuntimeConfigForTests();
      initializeRuntimeConfig(tempConfigDir);

      const app = createApp({ myJobsUsername: 'alice' });
      const res = await request(app).get('/api/v1/ui-settings');

      expect(res.status).toBe(200);
      expect(res.body.filters).toEqual({
        myJobs: { available: false },
      });
    } finally {
      resetRuntimeConfigForTests();
      fs.rmSync(tempConfigDir, { recursive: true, force: true });
    }
  });

  test('unknown query parameters become RFC 9457 Bad Request', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/ui-settings').query({ verbose: '1' });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
});
