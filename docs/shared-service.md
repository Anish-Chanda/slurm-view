# Shared scheduler and dashboard history

Run one RPC service per cluster and visibility group. It executes the Slurm reads for every connected OOD app. Redis shares short-lived live responses between clients. PostgreSQL records dashboard captures even when nobody has the dashboard open.

## Build

From the repository root, build the OOD app with Node.js 22 or newer. Build the service with Rust and the Protocol Buffers compiler (`protoc`).

```sh
npm ci
npm run build
cargo build --release --locked --manifest-path src/rpc/Cargo.toml
```

Deploy the built app with its `dist/`, dependencies, `proto/`, configuration and `app.js`. To run the service from a prebuilt Apptainer image instead of building it, see [apptainer.md](apptainer.md). Otherwise the service executable is `src/rpc/target/release/rpc`. It can run on any host where its Unix account can run the cluster's Slurm commands.

## Start the service

Provide a Redis database for the live cache. To enable history, create a PostgreSQL database owned by the service's database role. The service applies migrations when it starts. Give each cluster and visibility group separate databases. Set the connection URLs in the service environment using your site's credentials.

```sh
export REDIS_URL='redis://127.0.0.1:6379'
export DATABASE_URL='postgresql://slurmview@127.0.0.1/slurmview'
export SLURMVIEW_SHARED_READS=1
export RPC_ADDR='127.0.0.1:50551'
./src/rpc/target/release/rpc
```

These addresses assume the services and Passenger share a host. For a split deployment, set `RPC_ADDR` to the **service host's** reachable interface or hostname plus port. Redis and PostgreSQL can stay on loopback if they run alongside RPC. Keep the RPC process running while using OOD. A permanent deployment should supervise it under a service account.

All viewers receive the scheduler visibility of that service account, including job commands and paths. The RPC endpoint uses plaintext gRPC without per-user authorization. Limit network and local access to authorized callers. Use direct mode wherever Slurm visibility must depend on the individual OOD user.

## Connect Passenger

Create a file named `app.env` alongside `app.js`, or set the variable directly in Passenger's process environment.

```dotenv
SLURMVIEW_RPC_TARGET=127.0.0.1:50551
```

On separate hosts, put the service hostname and port reachable **from Passenger** here. Restart the OOD app after changing the target. An empty target selects the direct Slurm connector. RPC logs its listening address and parser at startup. If Passenger reports a refused connection, compare its target with the listening interface and port on the service host.

## Use and verify history

The dashboard opens live in a fresh tab. With PostgreSQL enabled, the service attempts its first capture at startup. In the History panel, scrub the usage chart or use Jump to, Exact time or the high-usage list; the dashboard switches to that recording as soon as you pick it. Every control lands on the latest recording at or before the requested instant. See [features.md](features.md#history-snapshot-replay) for the controls. Jobs, job details, partition summaries and node states come from that capture. Rack placement follows the site's current layout. Live-only diagnostics such as pending analysis, array accounting and efficiency are omitted during replay. Choose **Back to live** to resume.

From the app's mounted URL, open `api/v1/history` to see recorded pairs of Unix milliseconds and CPU allocation fraction. For a listed timestamp, open `api/v1/history/<milliseconds>/jobs` and compare its capture time to the selected instant. Previously recorded aggregate samples alone cannot reconstruct earlier queues or node states.

The service samples aggregate stats every 60 seconds by default and attempts a dashboard capture every 15 minutes on a sampling tick. Configure aggregate sampling and retention with `STATS_SAMPLE_INTERVAL_SECS` and `STATS_RETENTION_SECS`. Dashboard retention defaults to seven days, or thirty days at 85% CPU allocation and above. The 1024 MiB limit applies to stored snapshot payloads. PostgreSQL tables, indexes and aggregate samples use additional space. To customize the dashboard policy, point the RPC variable `SLURMVIEW_CONFIG` at a YAML file containing the complete `snapshots` section from `config.d/default.yaml`. Use matching site settings in the OOD app.

Between full captures the sampler requests only job state and partition. Each history command can return up to 256 MiB of stdout by default. Set `STATS_COMMAND_MAX_MIB` in the RPC environment to change this limit. Allow additional process memory for parsing. A failed full capture is attempted again at the next capture interval.

Omit `DATABASE_URL` for live-only operation. If Redis is unavailable at startup, RPC serves fresh reads and retries Redis in the background. An unavailable RPC target fails the OOD compatibility check at startup or returns an error to an already running app.

## Repeatable integration check

With Python 3, a local `redis-server`, and the build dependencies installed, run these commands from the repository root. For the history check, set `SLURMVIEW_TEST_DATABASE_URL` to a fresh, disposable PostgreSQL database. The test applies migrations and writes samples.

```sh
npm ci
npm run build
cargo build --locked --manifest-path src/rpc/Cargo.toml
python3 tests/integration/shared-cache.py
```

The check uses fixture Slurm commands, a temporary Redis server and two independent shared OOD servers. It checks HTTP parity against direct mode, concurrent reads, cache expiry and an RPC outage. With the test database configured it also checks capture and replay without contacting Slurm.
