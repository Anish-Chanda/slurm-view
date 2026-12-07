# Developer guide

How to build, test and extend the fork. Read [HANDOFF.md](HANDOFF.md) first for
the big picture.

## Setup

Requires Node.js ≥ 22 and npm. Building the shared service also needs Rust and
`protoc`.

```sh
npm install
npm run dev:isolated   # server (tsx watch, :3000) + Vite dev server (proxies /api/v1)
npm test               # jest --coverage (server + client)
npm run typecheck      # server + client
npm run build          # tsc → dist/server, vite → dist/client
npm start              # node app.js (after a build)

cargo build --release --locked --manifest-path src/rpc/Cargo.toml   # shared service
python3 tests/integration/shared-cache.py                           # see shared-service.md
```

> **Always use `npm run dev:isolated` on a machine whose `$HOME` is shared with the
> OOD portal** (true for ISU's NFS home directories). The per-user config directory
> is `~/.local/slurm-view/config.d`, with no dev/prod split. A plain `npm run dev`
> that saves a setting writes `ui-overrides.yaml` to the *same* file the deployed app
> reads for your account. If the two versions disagree on the schema, the deployed
> app exits on its next start. This took Nova down once (2026-10-26).
> `dev:isolated` sets `HOME=/tmp/slurm-view-dev` for the dev processes.

For a full scheduler without a real cluster, `demo/slurm-sandbox/` brings up a
containerized Slurm, and `demo/worker-load/` submits synthetic load.

## Architecture in one page

```
browser (React SPA)  ──/api/v1──▶  Express app (one per user, under Passenger)
                                      │ caches (TTL, in-flight de-dup)
                                      ▼
                          direct mode: Slurm CLI as the user   (SLURMVIEW_RPC_TARGET unset)
                          shared mode: gRPC → rpc service ──▶ Slurm CLI as service account
                                                   ├─ Redis (live cache)
                                                   └─ PostgreSQL (snapshots)
```

| Layer | Where |
|---|---|
| Slurm adapters (all Slurm I/O) | `src/server/adapters/slurm/*.ts`, one module per command, run through `command-runner.ts` (argv array, no shell, bounded timeout and buffer). JSON is validated with Zod in `adapters/slurm/schemas/`. In shared mode the same adapters get their stdout from `shared-client.ts` instead. |
| Caches | `src/server/cache/*.ts`. Nodes 15 s (lazy), jobs 60 s (polled every 30 s in direct mode), partitions/associations/QoS/sprio 10 min. |
| Services + handlers | `src/server/services/`, `src/server/handlers/`, routes in `src/server/routes/v1/`. |
| Shared API types | `src/shared/api/v1/*.ts`, imported by both server and client. |
| Client | `src/client/` (React 19, TanStack Router/Query/Table, Tailwind 4, D3 sunbursts, `three` + `@react-three/fiber` for the lazy-loaded 3-D view). |
| Config | `src/server/config/runtime-config.ts` (see [configuration.md](configuration.md)). |
| Shared service | `src/rpc/` (Rust, tonic). Contract in `proto/slurmview.proto`. |

API routes (all under `/api/v1`): `health`, `jobs`, `jobs/:id`,
`jobs/:id/efficiency`, `jobs/:id/pending-analysis`, `stats`, `partitions`,
`topology`, `ui-settings` (GET/PATCH), `history`, and
`history/:ms/{stats,topology,partitions,jobs,jobs/:id}`.

### Rack view files (`src/client/features/racks/`)

| File | Role |
|---|---|
| `RacksSection.tsx` | Section shell; fetches topology (through `snapshot/use-topology-data.ts`). |
| `PodView.tsx` | Pod / Unplaced / Combined tabs; holds filter and view state. |
| `RacksGrid.tsx` | 2-D canvas, sidebar, fit-to-screen (`rack-fit.ts`). |
| `RackColumn.tsx`, `RackBox.tsx`, `NodeSlot.tsx` | One rack, one box (chassis grid), one node. |
| `RackScene3D.tsx`, `layout-3d.ts`, `rack-scene-model.ts` | 3-D scene, geometry, scene model. |
| `rack-color.ts`, `rack-status.ts`, `Legend.tsx` | Color modes, palettes, legend. |
| `rack-filters.ts`, `RacksFilters.tsx` | Search, status and partition filters. |
| `rack-theme.ts` | Hardware / Flat / Light theme tokens. |
| `NodeDetailPanel.tsx` | Per-node details. |

Server side: `src/server/services/topology-service.ts` joins the layout config with
the nodes cache into a `TopologyResponse`.

### History files

- `src/client/api/base.ts`: `apiUrl()` rewrites `jobs|stats|partitions|topology`
  to `history/:ms/...` while a snapshot is selected. `selectSnapshot()` stores the
  selection in sessionStorage and notifies `useSelectedSnapshot()`.
- `src/client/app/DashboardPage.tsx`: owns the selection, and resets cached queries
  on change.
- `src/client/features/snapshot/`: `SnapshotControls.tsx` (panel),
  `SnapshotUsageChart.tsx` (bar scrubber), and the `use-*-data.ts` hooks.
- `src/server/routes/v1/history.ts`: replays a snapshot through the normal handlers.
- `src/rpc/src/history.rs`: capture, storage and pruning.

## Conventions

- **New Slurm reads go in a new adapter + cache**, never inline in a handler. Shell out
  only through `runCommand`/`runCommandCapture`, and validate IDs first
  (`src/server/validation/job-id.ts`).
- **Don't add query amplification.** A page load must read caches, never run a fresh
  `squeue`.
- **Stay unprivileged.** Slurm commands run as the user (or the service account), with
  no REST tokens.
- Imports use explicit `.js` suffixes (Node16 resolution), even for `.ts` files.
- `src/client/routeTree.gen.ts` is generated; don't edit it.
- Tests: server tests use captured Slurm JSON per `data_parser` version
  (`tests/server/v1/fixtures/v4{3,4,5}-*.json`) plus `supertest`. Add fixtures rather
  than depending on a live cluster. The 3-D scene can't run in jsdom, so check it by
  hand in a browser.
- Keep changes rebase-friendly against `upstream/main`.

## Adding a config key

1. Add it to **both** schemas in `runtime-config.ts`: the full schema
   (`runtimeConfigSchema`, with a default) and the partial schema
   (`runtimeConfigPartialSchema`, all optional). Both are `.strict()`, so a key
   missing from either is a startup failure.
2. If users should change it from Settings, also add it to `userWritableConfigSchema`,
   expose it in `src/server/handlers/ui-settings.ts`, and add it to the types in
   `src/shared/api/v1/ui-settings.ts`.
3. Document it in `config.d/default.yaml` (if it has a site default) and in
   [configuration.md](configuration.md).
4. Tests: `tests/server/config/runtime-config*.test.js`, and the ui-settings HTTP
   tests if it's exposed.

**Deploy order matters for user-writable keys.** Deploy the server that knows the key
*before* anyone saves it. An older server that finds an unknown key in a user's
`ui-overrides.yaml` refuses to start for that user.

## Worked example: adding a color-by metric (power)

Meeting 5 asked for a maintenance guide using "add power as a metric" as the
example. The same steps work for memory or GPU allocation, which are simpler because
the data is already in the DTO.

**0. Find an unprivileged data source.** Power only exists if Slurm's
`AcctGatherEnergyType` is configured. Check with
`scontrol --json show node <name>` on the cluster. Recent Slurm versions include an
`energy` object per node (for example `current_watts`). If it's absent, stop here:
there's nothing to show without a new data source.

**1. Parse it** (`src/server/adapters/slurm/schemas/nodes.ts`, `nodes.ts`). Add the
field to `rawNodeSchema` (optional/nullish, since many sites don't have it). Then map
it onto `ClusterNode` in `src/server/models/node.ts` (for example
`powerWatts: number | null`). Add a captured node fixture that includes `energy` under
`tests/server/v1/fixtures/`, and an adapter test.

*No new Slurm command is needed:* the nodes cache already runs `scontrol show node`.
In shared mode the service passes the same JSON through, and history snapshots store
it raw, so replayed snapshots get the field automatically.

**2. Expose it** (`src/shared/api/v1/topology.ts`, `topology-service.ts`). Add
`powerWatts: number | null` to `TopologyNodeDto`. Set it in `toTopologyNode()` and to
`null` in `missingTopologyNode()`. If the color scale needs a site-defined range (say
a "max watts"), add a config key (see above) and return it on `TopologyResponse`, the
way `loadThresholds` is returned.

**3. Color by it** (`src/client/features/racks/rack-color.ts`). Extend
`type ColorMode = 'status' | 'load'` with `'power'`. Then handle the new mode in
`nodeColorClass`, `nodeColorStyle`, `nodeColorLabel` and `nodeColor3D`. These four
functions are the only places 2-D and 3-D decide a node's color, so both views
follow. Reuse the existing gradient helpers, or add a palette.

**4. Let users pick it.** Add `<option value="power">Power</option>` to the Color by
select in `RacksFilters.tsx`. Add a legend for the mode in `Legend.tsx`. Show the
value in `NodeDetailPanel.tsx` (`<DetailRow label="Power" … />`).

**5. Test it.** `tests/client/rack-color.test.ts` (the mode's colors and labels),
`racks-grid.test.tsx` (the option appears and recolors), server topology tests (the
DTO field), and a manual look at the 3-D view.

## Releasing / deploying to Nova

1. `npm ci && npm run build` on a build host (Node ≥ 22).
2. Copy the app (`app.js`, `package.json`, `node_modules/` from `npm ci --omit=dev`,
   `dist/`, `config.d/`, `proto/`) into the OOD app directory. Add Nova's
   `config.d/topology.yaml` and, for shared mode, an `app.env` with
   `SLURMVIEW_RPC_TARGET`.
3. If the release adds a user-writable config key, deploy before announcing it (see
   above).
4. Restart: users get the new version as their app processes restart.

Upstream publishes prebuilt release archives (`.github/workflows/release.yaml`). If
this fork's work goes upstream, Nova can go back to installing those.
