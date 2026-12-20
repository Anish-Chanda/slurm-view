import assert from 'node:assert/strict';
import path from 'node:path';
import { loadRuntimeConfig } from '../../src/server/config/runtime-config.js';

const repoRoot = path.resolve(__dirname, '..', '..');
const config = loadRuntimeConfig({
  systemConfigDir: path.join(repoRoot, 'config.d'),
  userConfigDir: path.join(repoRoot, 'demo', 'config.d'),
});

assert.equal(config.ui.filters.myJobs.enabled, true);
assert.equal(config.ui.filters.presets.length, 5);

console.log('[demo config] schema validation passed');
