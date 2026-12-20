#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/demo-identities.sh"

log() { printf '[demo03 check] %s\n' "$*"; }
die() { printf '[demo03 check] error: %s\n' "$*" >&2; exit 1; }

usage() {
  echo "Usage: check-demo03.sh [--app-dir DIR] [--completed-job ID] [--failed-job ID]"
  echo "Verify demo03 identity, home, Slurm/MUNGE access, and (with --app-dir) the"
  echo "built app's My Jobs, preset, and efficiency APIs. Stop slurm-view.service"
  echo "before --app-dir because the temporary app uses port 3000."
}

APP_DIR=""
COMPLETED_JOB_ID=""
FAILED_JOB_ID=""
while (( $# > 0 )); do
  case "$1" in
    --app-dir|--completed-job|--failed-job)
      [[ $# -ge 2 && -n "$2" ]] || die "$1 requires a value"
      case "$1" in
        --app-dir) APP_DIR="$2" ;;
        --completed-job) COMPLETED_JOB_ID="$2" ;;
        --failed-job) FAILED_JOB_ID="$2" ;;
      esac
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown argument: $1" ;;
  esac
done

[[ ${EUID} -eq 0 ]] || die "run as root (for example: sudo ./demo/scripts/check-demo03.sh)"
for command in awk cut getent grep id munge runuser scontrol sort squeue stat unmunge; do
  command -v "$command" >/dev/null 2>&1 || die "$command is required"
done

DEMO03_UID=""
for index in "${!DEMO_USERS[@]}"; do
  [[ "${DEMO_USERS[$index]}" == "demo03" ]] && DEMO03_UID="${DEMO_UIDS[$index]}"
done
[[ -n "$DEMO03_UID" ]] || die "demo03 is missing from demo-identities.sh"

log "checking demo03 identity and home"
[[ "$(id -u demo03)" == "$DEMO03_UID" && "$(id -g demo03)" == "$DEMO03_UID" ]] || \
  die "demo03 must use UID/GID ${DEMO03_UID}:${DEMO03_UID}"
[[ "$(getent group demo03 | cut -d: -f3)" == "$DEMO03_UID" ]] || die "demo03 group GID is wrong"
DEMO03_HOME="$(getent passwd demo03 | cut -d: -f6)"
[[ -n "$DEMO03_HOME" && -d "$DEMO03_HOME" ]] || die "demo03 home is missing"
[[ "$(stat -c '%u:%g' "$DEMO03_HOME")" == "${DEMO03_UID}:${DEMO03_UID}" ]] || die "demo03 home has wrong owner"

run_as_demo03() { runuser -u demo03 -- env HOME="$DEMO03_HOME" "$@"; }
run_as_demo03 test -r "$DEMO03_HOME" && run_as_demo03 test -x "$DEMO03_HOME" || \
  die "demo03 cannot access its home"

log "checking Slurm and MUNGE access as demo03"
run_as_demo03 scontrol ping | grep -q 'UP' || die "demo03 cannot reach slurmctld"
run_as_demo03 bash -c 'munge -n | unmunge' | grep -Eq '^STATUS: *Success' || die "demo03 MUNGE check failed"
DEMO03_SQUEUE_IDS="$(
  run_as_demo03 squeue -a -h --array -u demo03 -o '%i' | awk 'NF' | sort -u
)" || die "demo03 cannot list its Slurm jobs"
[[ -n "$DEMO03_SQUEUE_IDS" ]] || die "demo03 has no visible jobs; seed the demo workload first"

[[ -n "$APP_DIR" ]] || { log "demo03 checks passed"; exit 0; }

log "checking demo03 app API"
[[ -d "$APP_DIR" ]] || die "app directory is missing: $APP_DIR"
APP_DIR="$(cd -- "$APP_DIR" && pwd)"
run_as_demo03 test -r "${APP_DIR}/app.js" -a -r "${APP_DIR}/config.d/10-demo.yaml" \
  -a -d "${APP_DIR}/node_modules" || die "demo03 cannot read the built app in ${APP_DIR}"

NODE_BIN="${NODE_BIN:-node}"
NODE_BIN="$(command -v "$NODE_BIN" || true)"
[[ -n "$NODE_BIN" ]] || die "node is required for --app-dir checks"

if [[ -z "$COMPLETED_JOB_ID" || -z "$FAILED_JOB_ID" ]]; then
  while IFS='|' read -r id state; do
    [[ "$id" =~ ^[0-9]+(_[0-9]+)?$ ]] || continue
    if [[ -z "$COMPLETED_JOB_ID" && "$state" == COMPLETED* ]]; then
      COMPLETED_JOB_ID="$id"
    elif [[ -z "$FAILED_JOB_ID" && "$state" == FAILED* ]]; then
      FAILED_JOB_ID="$id"
    fi
  done < <(squeue -a -h --array -t COMPLETED,FAILED -o '%i|%T' 2>/dev/null || true)
fi
[[ "$COMPLETED_JOB_ID" =~ ^[0-9]+(_[0-9]+)?$ ]] || die "--completed-job must be a numeric job or array task ID: ${COMPLETED_JOB_ID:-unset}"
[[ "$FAILED_JOB_ID" =~ ^[0-9]+(_[0-9]+)?$ ]] || die "--failed-job must be a numeric job or array task ID: ${FAILED_JOB_ID:-unset}"

# The Node smoke wrapper runs as demo03 and owns the temporary app process, so
# cleanup requires no privileged PID handling.
run_as_demo03 "$NODE_BIN" - \
  "$APP_DIR" "$COMPLETED_JOB_ID" "$FAILED_JOB_ID" "$DEMO03_SQUEUE_IDS" <<'NODE'
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const base = 'http://127.0.0.1:3000';
const [appDir, completedId, failedId, squeueIds] = process.argv.slice(2);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let app;
let output = '';

async function request(pathname) {
  const response = await fetch(base + pathname, { signal: AbortSignal.timeout(20_000) });
  const text = await response.text();
  assert.ok(response.ok, `${pathname} returned HTTP ${response.status}: ${text}`);
  return JSON.parse(text);
}

async function stopApp() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  app.kill('SIGTERM');
  for (let i = 0; i < 50 && app.exitCode === null && app.signalCode === null; i += 1) await wait(100);
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
  if (app.exitCode === null && app.signalCode === null) {
    await new Promise((resolve) => app.once('exit', resolve));
  }
}

async function main() {
  assert.equal(os.userInfo().username, 'demo03');
  let busy = false;
  try {
    const response = await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(1000) });
    busy = true;
    await response.body?.cancel();
  } catch {}
  assert.equal(busy, false, 'port 3000 is in use; stop slurm-view.service before --app-dir');

  app = spawn(process.execPath, [path.join(appDir, 'app.js')], {
    cwd: appDir,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  app.stdout.on('data', (chunk) => { output += chunk; });
  app.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; ; attempt += 1) {
    if (app.exitCode !== null) throw new Error(`app exited with code ${app.exitCode}`);
    try { if ((await request('/api/v1/health')).status === 'ok') break; } catch {}
    assert.ok(attempt < 80, 'app did not become ready on port 3000');
    await wait(250);
  }

  const settings = await request('/api/v1/ui-settings');
  assert.equal(settings.filters.myJobs.available, true);
  assert.equal(settings.filters.presets.length, 5);
  for (const preset of settings.filters.presets) {
    const params = new URLSearchParams({ pageSize: '100' });
    for (const [field, values] of Object.entries(preset.filters)) {
      for (const value of values) params.append(field, value);
    }
    assert.ok(Array.isArray((await request(`/api/v1/jobs?${params}`)).jobs));
  }

  const mine = await request('/api/v1/jobs?myJobs=true&pageSize=100');
  assert.ok(mine.jobs.length > 0 && mine.jobs.every((job) => job.user === 'demo03'));
  assert.ok((await request('/api/v1/jobs?pageSize=100')).jobs.some((job) => job.user !== 'demo03'));
  const mineIds = new Set(mine.jobs.map((job) => job.id));
  for (const id of squeueIds.split('\n')) assert.ok(!id || mineIds.has(id), `My Jobs is missing job ${id}`);

  for (const [label, jobId] of [['completed', completedId], ['failed', failedId]]) {
    const body = await request(`/api/v1/jobs/${jobId}/efficiency`);
    assert.ok(body.cpu && body.memory, `${label} efficiency response shape is invalid`);
    const values = [...Object.values(body.cpu), ...Object.values(body.memory), body.wallClockSeconds];
    assert.ok(values.every((value) => value === null || (typeof value === 'number' && Number.isFinite(value))),
      `${label} efficiency contains invalid values`);
    assert.ok(values.some((value) => typeof value === 'number'), `${label} efficiency has no usable values`);
    assert.ok(Number.isFinite(Date.parse(body.updatedAt)), `${label} efficiency has invalid updatedAt`);
  }
}

(async () => {
  try {
    await main();
  } catch (error) {
    if (output.trim()) console.error(output.trim());
    console.error(error);
    process.exitCode = 1;
  } finally {
    await stopApp();
  }
})();
NODE

log "demo03 checks passed"
