# Handoff: ISU Senior Design extensions (Fall 2026)

This is the starting point for whoever maintains this fork after the Iowa State
University CS 4020 senior design team. It covers what we added to Slurm View, where
it lives, how to run it, and what is still unfinished.

- **Client / advisor:** Robert Grandin, ISU Research IT
- **Upstream:** <https://github.com/Anish-Chanda/slurm-view> (Anish Chanda)
- **Our fork:** <https://github.com/BradyBangasser/slurm-view>
- **Deployed:** Nova OnDemand, `nova-ondemand.its.iastate.edu/pun/sys/dashboard`

We **extended** Slurm View; we did not replace it. Upstream features (cluster
overview, job queue, job details, pending-reason analysis, `seff` efficiency, array
task map) are unchanged and documented in the [README](../README.md).

## Documents

| Doc | Read it when you want to… |
|---|---|
| **This file** | Get the big picture, the branch map and the open items. |
| [features.md](features.md) | Learn how to use what we added: Node Status (2-D/3-D racks), History, Settings. |
| [configuration.md](configuration.md) | Change any setting: every config key, the rack layout file, environment variables, per-user overrides. |
| [shared-service.md](shared-service.md) | Deploy the shared scheduler service (gRPC + Redis + PostgreSQL) and history. |
| [development.md](development.md) | Build, test and extend the code, including a worked "add a new metric" example. |

## What we built

The team agreed on three milestones in September 2026.

| Milestone | Status | Summary |
|---|---|---|
| **3. Rack / node view** (2-D + 3-D) | **Done**, in daily use on Nova | Every node drawn in its physical rack, colored by status or CPU load, with a per-node detail panel. 2-D elevation by default; an optional 3-D walk-through of the data-center floor. Driven by a site rack-layout file. |
| **2. Shared server cache** + snapshot history | **Done**, not yet deployed on Nova | An optional Rust gRPC service that runs Slurm reads once for all users (Redis cache) and records dashboard snapshots (PostgreSQL). A History panel lets users scrub back through recorded snapshots. |
| **1. Per-GPU view** | **Not started** | Design only (see [Open items](#open-items-and-next-steps)). Today the node detail panel shows each node's GPU count and allocated GPUs, but not which device index belongs to which job. |

Along the way we also added:

- A **Settings page** (`/settings`) where each user can turn sections on and off,
  pick a rack theme, set racks per row and reorder racks. Choices are saved per user in
  `~/.local/slurm-view/config.d/ui-overrides.yaml`. No admin rights are needed.
- **Admin config** for the rack layout (`topology`), the snapshot policy
  (`snapshots`) and feature flags (`features`). All of it is plain YAML in `config.d/`
  with strict validation. See [configuration.md](configuration.md).

### Where the code lives

All paths are relative to the repository root.

| Area | Server | Client |
|---|---|---|
| Rack layout + live node state | `src/server/services/topology-service.ts`, `src/server/handlers/topology.ts` → `GET /api/v1/topology` | `src/client/features/racks/` |
| Per-user settings | `src/server/handlers/ui-settings.ts` → `GET`/`PATCH /api/v1/ui-settings` | `src/client/features/settings/SettingsPage.tsx` |
| Config schema (every key) | `src/server/config/runtime-config.ts` | — |
| Shared service | `src/rpc/` (Rust), `proto/slurmview.proto`, `src/server/adapters/slurm/shared-client.ts` | — |
| History | `src/server/routes/v1/history.ts` → `GET /api/v1/history[/:ms/...]`; capture store in `src/rpc/src/history.rs` | `src/client/features/snapshot/` |
| Shared API types | `src/shared/api/v1/topology.ts`, `ui-settings.ts` | (same files) |

## Branch map

As of 2026-12-07, everything is consolidated on **`feat/history-ui`**. It contains:

| Branch | Author(s) | What it adds | Merged into `feat/history-ui`? |
|---|---|---|---|
| `main` (= `feat/3d-rack-view`) | Jack | 2-D/3-D rack view, Settings page, snapshot policy, Meeting 4–6 items, merge of upstream v1.1.0 | yes |
| `origin/api-dev` | Brady | gRPC contract and the Rust service with a Redis cache | yes |
| `origin/feature/shared-cache-and-history` | Andrew | Wires the OOD app to the service; PostgreSQL snapshot capture and replay | yes |
| `feat/history-ui` | Jack | Drives the History panel from real captures (no page reload) | — |
| `feat/rack-topology`, `feat/meeting5-rack-polish` | Jack | Earlier rack work | yes (old, can be deleted) |
| `node-visualization` | team | First 2-D prototype on dummy data | **no**, superseded; safe to delete |

**Recommended next step:** merge `feat/history-ui` (plus this docs branch) into
`main`. Then keep `main` rebased on `upstream/main` so the work can be offered
upstream.

## Quick start

### Run what Nova runs today (direct mode, no shared service)

```sh
npm ci
npm run build
npm start          # node app.js, port 3000 (or SLURMVIEW_HTTP_PORT)
```

In Open OnDemand the app is served by Passenger. `app.js` loads an optional `app.env`
file next to it before starting. To enable the rack view on a new site, write a rack
layout (see [configuration.md → Rack layout](configuration.md#rack-layout-topology)).

### Turn on the shared service and history

1. Run Redis and (for history) PostgreSQL, then start `src/rpc/target/release/rpc`
   with `REDIS_URL`, `DATABASE_URL` and `RPC_ADDR`.
2. Put `SLURMVIEW_RPC_TARGET=host:port` in the OOD app's `app.env` and restart the app.
3. Keep `features.snapshotHistory: true` (the default in `config.d/default.yaml`).

Full steps, security notes and an integration test are in
[shared-service.md](shared-service.md).

### Develop locally

```sh
npm install
npm run dev:isolated   # NOT `npm run dev` on a machine that shares $HOME with OOD
npm test
npm run typecheck
```

See [development.md](development.md) for why `dev:isolated` matters. (A plain
`npm run dev` once took the live Nova site down.)

## Nova-specific files that are *not* in the repo

- **Nova's rack layout** (`config.d/topology.yaml`, about 300 lines: every Durham
  DC HPC rack, its nodes, facings and floor fixtures). It's a site file, kept out of
  git on purpose so the fork stays upstream-friendly. Today the only copies are on the
  deployment host and in the team's project notes. **Keep a copy somewhere Research IT
  controls** (an internal repo or config management). Its header comment explains how
  to edit it.
- **The team's design notes and meeting minutes** (`docs/meeting1-6.md`,
  `milestone-*.md`, in our project folder outside the repo). This handoff covers
  everything you need from them; ask the team if you want the originals.

## Open items and next steps

Roughly ordered by importance.

### Must check before relying on it

1. **Rack facings and 2U Quad sled order were inferred, not measured.** In Nova's
   layout, the 31/46 columns face east and the 36/49 columns face west. That was read
   from the floor plan's airflow arrows. Inside a 2U Quad, nodes are assumed to fill
   bottom-left, bottom-right, top-left, top-right. Confirm both on a data-center
   walk-through, then fix with `facing:` and `chassis:` in the layout file.
2. **Layout entries marked `verify:`** (for example AF49's `nova26-gpu-1/2`, which
   aren't in DCIM) use placeholder rack units. Confirm them and delete the `verify`
   note.
3. **BF36 rendering.** Meeting 5 reported BF36 (2U, triple-wide) drawing wrong. Its
   boxes are now 4-node 2U chassis and draw as 2 × 2 quads. If the real hardware is
   3 across, set `chassis: { columns: 3, rows: 1 }` (or 4 × 1) on those entries.
4. **The shared service has not run against Nova's real Slurm and PostgreSQL** yet.
   It was tested in the Slurm sandbox (`demo/slurm-sandbox/`) and the integration
   test (`tests/integration/shared-cache.py`).

### Security (before a production shared-service rollout)

5. **TLS/mTLS on the gRPC endpoint is not implemented.** It's plaintext with no
   per-user authorization. Meeting 5 asked for TLS/mTLS with cert-bot/ACME renewal.
   Until then, bind `RPC_ADDR` to loopback or a firewalled interface.
6. **Visibility.** In shared mode, every viewer sees what the *service account* can
   see in Slurm (including job commands and paths), not what they personally can.
   Where Slurm visibility must follow the individual user (for example
   `PrivateData`), keep that cluster in direct mode, or run one service per
   visibility group.

### Unfinished features

7. **Per-GPU view (Milestone 1).** Slurm already reports device indices in each
   job's `gres_detail` (for example `gpu:a100:2(IDX:2-3)`). `src/server/adapters/slurm/tres.ts`
   strips them. The plan: keep the indices, join jobs to nodes, add a per-node GPU
   list (index → job/user) to the topology DTO, and show it in the node detail panel.
8. **Snapshot storage cap.** Check that `retention.maxStorageMiB` pruning in
   `src/rpc/src/history.rs` follows the intended rules: oldest regular snapshots
   go first, and high-usage snapshots are exempt until `highUsage.retentionDays`.
9. **"My job → my node."** Meeting 6 observed that users think in terms of their job,
   not the rack. A "show my jobs' nodes" filter or fly-to in Node Status is the natural
   next feature. There was also a concern about showing ordinary users "too much".
10. **Front-end performance.** Meeting 5 reported lag. The 3-D mouse-look lag was
    fixed. Any remaining slowness with the full Nova node count is undiagnosed.
11. **More color-by metrics** (memory, GPU allocation, power). Meeting 5 asked for a
    guide. See [development.md → Adding a metric](development.md#worked-example-adding-a-color-by-metric-power).
    Power needs a data source readable without privileges (for example Slurm
    `AcctGatherEnergy`), and whether Nova has one is an open question.

### Questions for Research IT

- Is there a machine-readable rack inventory (DCIM export, NetBox, spreadsheet)? A
  hand-maintained YAML that drifts is the biggest long-term risk of the rack view.
  Generating `topology.yaml` from DCIM, or recording rack/U in Slurm node
  `Features`, would remove that risk.
- Should the 3-D view stay opt-in, with 2-D as the default? That's the current
  behavior.
