import * as fs from 'node:fs';
import * as path from 'node:path';
import request from 'supertest';
import { createApp } from '../../../src/server/app.js';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');
const CLIENT_DIR = path.join(PROJECT_ROOT, 'dist', 'client');
const CLIENT_INDEX = path.join(CLIENT_DIR, 'index.html');
const FIXTURE_ASSET_NAME = 'app-fallback-test-fixture.js';
const FIXTURE_ASSET = path.join(CLIENT_DIR, 'assets', FIXTURE_ASSET_NAME);
const FIXTURE_ASSET_BODY = '/* slurm-view fallback test asset */\n';
const MARKER_INDEX = [
  '<!doctype html>',
  '<html><head><meta charset="utf-8"><title>Slurm View</title></head>',
  '<body><div id="root"></div>',
  `<script type="module" src="./assets/${FIXTURE_ASSET_NAME}"></script>`,
  '</body></html>',
  '',
].join('\n');
// The build writes the client SBOM here for release tooling, not for browsers.
const CLIENT_SBOM = path.join(CLIENT_DIR, '.sbom', 'client.cdx.json');
const FIXTURE_SBOM_BODY = '{"bomFormat":"CycloneDX","components":[]}\n';

let createdIndex = false;
let createdAsset = false;
let createdSbom = false;

beforeAll(() => {
  if (!fs.existsSync(CLIENT_INDEX)) {
    fs.mkdirSync(path.dirname(CLIENT_INDEX), { recursive: true });
    fs.writeFileSync(CLIENT_INDEX, MARKER_INDEX);
    createdIndex = true;
  }
  if (!fs.existsSync(FIXTURE_ASSET)) {
    fs.mkdirSync(path.dirname(FIXTURE_ASSET), { recursive: true });
    fs.writeFileSync(FIXTURE_ASSET, FIXTURE_ASSET_BODY);
    createdAsset = true;
  }
  if (!fs.existsSync(CLIENT_SBOM)) {
    fs.mkdirSync(path.dirname(CLIENT_SBOM), { recursive: true });
    fs.writeFileSync(CLIENT_SBOM, FIXTURE_SBOM_BODY);
    createdSbom = true;
  }
});

afterAll(() => {
  if (createdSbom && fs.existsSync(CLIENT_SBOM)) {
    fs.rmSync(CLIENT_SBOM);
  }
  if (createdAsset && fs.existsSync(FIXTURE_ASSET)) {
    fs.rmSync(FIXTURE_ASSET);
  }
  if (createdIndex && fs.existsSync(CLIENT_INDEX)) {
    fs.rmSync(CLIENT_INDEX);
  }
});

describe('React application served from the application root', () => {
  test('the application root serves the shell with a root base', async () => {
    const app = createApp();
    const res = await request(app).get('/');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('id="root"');
    expect(res.text).toContain('<base href="/">');
  });

  test('direct navigation to /jobs/123 returns shell HTML with a root base', async () => {
    const app = createApp();
    const res = await request(app).get('/jobs/123');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('id="root"');
    expect(res.text).toContain('<base href="/">');
  });

  test('malformed job deep links receive the shell for GlobalNotFound', async () => {
    const app = createApp();
    const res = await request(app).get('/jobs/123.batch');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<base href="/">');
    expect(res.text).toContain('id="root"');
  });

  test('array task deep links also return the shell with a root base', async () => {
    const app = createApp();
    const res = await request(app).get('/jobs/100_2');

    expect(res.status).toBe(200);
    expect(res.text).toContain('<base href="/">');
  });

  test('relative assets resolve under the root, not the deep-link path', async () => {
    const app = createApp();
    const res = await request(app).get(`/assets/${FIXTURE_ASSET_NAME}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.text).toBe(FIXTURE_ASSET_BODY);
  });

  test('files under dot directories in the client build are not served', async () => {
    expect(fs.existsSync(CLIENT_SBOM)).toBe(true);
    const sbom = fs.readFileSync(CLIENT_SBOM, 'utf8');

    const app = createApp();
    const res = await request(app).get('/.sbom/client.cdx.json');

    expect(res.status).toBe(404);
    expect(res.text).not.toContain('CycloneDX');
    expect(res.text).not.toBe(sbom);
  });

  test('file-like segments still fall through instead of serving HTML', async () => {
    const app = createApp();
    const res = await request(app).get('/assets/app-DUMMY1234.js');

    expect(res.status).toBe(404);
    expect(res.text).not.toContain('id="root"');
  });

  test('API paths are not swallowed by the fallback', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ status: 'ok' });
  });

  test('unwired jobs API stays problem+json, not HTML', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/jobs');

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  });

  test('unknown browser paths receive the shell for GlobalNotFound', async () => {
    const app = createApp();
    const res = await request(app).get('/nope');

    expect(res.status).toBe(200);
    expect(res.text).toContain('id="root"');
  });

  test('removed legacy API paths are real 404s, not the shell', async () => {
    const app = createApp();

    for (const legacyPath of ['/api/stats/', '/api/jobs/123/pending-reason']) {
      const res = await request(app).get(legacyPath);

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('id="root"');
    }
  });

  test('removed legacy partial paths are real 404s, not the shell', async () => {
    const app = createApp();

    for (const legacyPath of ['/partials/jobs-table', '/partials/seff-report/123']) {
      const res = await request(app).get(legacyPath);

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('id="root"');
    }
  });

  test('the temporary /react mount is gone', async () => {
    const app = createApp();

    for (const legacyPath of ['/react', '/react/', '/react/jobs/123']) {
      const res = await request(app).get(legacyPath);

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('id="root"');
    }
  });

  test('application root and deep links work under PASSENGER_BASE_URI', async () => {
    const saved = process.env.PASSENGER_BASE_URI;
    process.env.PASSENGER_BASE_URI = '/pun/dev/slurm-view';
    try {
      const app = createApp();

      const root = await request(app).get('/pun/dev/slurm-view/');

      expect(root.status).toBe(200);
      expect(root.text).toContain('<base href="/pun/dev/slurm-view/">');
      expect(root.text).toContain('id="root"');

      const deepLink = await request(app).get('/pun/dev/slurm-view/jobs/123');

      expect(deepLink.status).toBe(200);
      expect(deepLink.text).toContain('<base href="/pun/dev/slurm-view/">');

      const malformed = await request(app).get('/pun/dev/slurm-view/jobs/123.batch');

      expect(malformed.status).toBe(200);
      expect(malformed.text).toContain('id="root"');

      const asset = await request(app).get(
        `/pun/dev/slurm-view/assets/${FIXTURE_ASSET_NAME}`
      );

      expect(asset.status).toBe(200);
      expect(asset.headers['content-type']).toMatch(/javascript/);
      expect(asset.text).toBe(FIXTURE_ASSET_BODY);

      const unprefixed = await request(app).get('/api/v1/health');

      expect(unprefixed.status).toBe(404);
    } finally {
      if (saved === undefined) {
        delete process.env.PASSENGER_BASE_URI;
      } else {
        process.env.PASSENGER_BASE_URI = saved;
      }
    }
  });

  test('slashless OOD base prefix redirects to the trailing-slash root', async () => {
    const saved = process.env.PASSENGER_BASE_URI;
    process.env.PASSENGER_BASE_URI = '/pun/dev/slurm-view';
    try {
      const app = createApp();
      const res = await request(app).get('/pun/dev/slurm-view');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/pun/dev/slurm-view/');
      expect(res.text).not.toContain('id="root"');
    } finally {
      if (saved === undefined) {
        delete process.env.PASSENGER_BASE_URI;
      } else {
        process.env.PASSENGER_BASE_URI = saved;
      }
    }
  });

  test('a missing client shell falls through to a real 404', async () => {
    expect(fs.existsSync(CLIENT_INDEX)).toBe(true);
    const stashPath = `${CLIENT_INDEX}.test-stash`;
    fs.renameSync(CLIENT_INDEX, stashPath);
    try {
      // The shell is cached per app instance, so the app must be created
      // after the shell is removed to exercise the missing-shell path.
      const app = createApp();
      const res = await request(app).get('/');

      expect(res.status).toBe(404);
      expect(res.text).not.toContain('id="root"');
    } finally {
      fs.renameSync(stashPath, CLIENT_INDEX);
    }
  });

  test('removed legacy paths under PASSENGER_BASE_URI are real 404s', async () => {
    const saved = process.env.PASSENGER_BASE_URI;
    process.env.PASSENGER_BASE_URI = '/pun/dev/slurm-view';
    try {
      const app = createApp();

      for (const legacyPath of [
        '/pun/dev/slurm-view/api/stats/',
        '/pun/dev/slurm-view/partials/jobs-table',
        '/pun/dev/slurm-view/react',
        '/pun/dev/slurm-view/react/jobs/123',
      ]) {
        const res = await request(app).get(legacyPath);

        expect(res.status).toBe(404);
        expect(res.text).not.toContain('id="root"');
      }
    } finally {
      if (saved === undefined) {
        delete process.env.PASSENGER_BASE_URI;
      } else {
        process.env.PASSENGER_BASE_URI = saved;
      }
    }
  });
});
