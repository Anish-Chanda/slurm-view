# Configuration reference

Everything a site admin can change, and how. The source of truth is the Zod schema in
`src/server/config/runtime-config.ts`. If this page and the code ever disagree,
trust the code and fix this page.

## How config is loaded

Config is plain YAML, read once **at startup**, so restart the app after editing.
In Open OnDemand, each user's app process picks up changes the next time it starts:
**Help → Restart Web Server** in the OOD dashboard restarts your own. Other users
pick them up as Passenger recycles their idle processes.

| Location | Who edits it | Notes |
|---|---|---|
| `<app>/config.d/*.yaml` | Site admin | Required. Ships `default.yaml`. Put site files beside it (for example `topology.yaml`). |
| `~/.local/slurm-view/config.d/*.yaml` | Each user | Optional. The Settings page writes `ui-overrides.yaml` here. |

Rules:

- **User files win over site files.** Files are read user directory first, then site
  directory, each directory in alphabetical order. **The first file to set a key
  wins**, and a later duplicate logs `[Config] WARN Duplicate key …` and is ignored.
  Lists (such as `topology.pods`) are taken whole from the first file that sets them,
  never merged.
- **Validation is strict.** A misspelled or unknown key, a wrong type or an
  out-of-range value stops the app at startup with
  `Configuration validation failed for <file>: <path>: <problem>`. In OOD, that
  shows as the app failing to start, so check the Passenger log.
- **Edit `default.yaml` sparingly.** It's overwritten on upgrade. Prefer a separate
  site file (for example `config.d/site.yaml`) holding only the keys you change. But
  because duplicates resolve alphabetically (and `default.yaml` sorts early), a key
  already set in `default.yaml` can't be overridden by a later-sorting site file.
  Either edit the value in `default.yaml` and keep a note for upgrades, or name your
  file so it sorts first (for example `00-site.yaml`).
- **Users can override admin keys too.** A user's own `~/.local/slurm-view/config.d`
  file accepts the same keys as a site file, so a user can change *their own view's*
  layout or snapshot policy. This doesn't affect anyone else, or what the shared
  service records.

## All keys

"User" marks keys that the Settings page can change per user (the user-writable
subset). All other keys are admin keys.

### `stats`

| Key | Type / range | Default | Effect |
|---|---|---|---|
| `stats.cpuLoad.thresholds.lowMax` | number, 0–1 (exclusive) | `0.33` | Load ratio below this is "low" in the CPU chart and the rack view's CPU-load colors. |
| `stats.cpuLoad.thresholds.mediumMax` | number, 0–1 (exclusive), must be > `lowMax` | `0.66` | Upper bound of "medium"; above it is "high". |

### `ui`

| Key | Type / range | Default | User | Effect |
|---|---|---|---|---|
| `ui.charts.cpu.showSecondaryLayer` | boolean | `false` | ✓ | Outer ring (load breakdown) on the CPU sunburst. |
| `ui.charts.memory.showSecondaryLayer` | boolean | `false` | ✓ | Outer ring on the memory sunburst. |
| `ui.charts.gpu.showSecondaryLayer` | boolean | `true` | ✓ | Outer ring (per GPU type) on the GPU sunburst. |
| `ui.navbar.enabled` | boolean | `true` | | Show the top navbar. |
| `ui.navbar.title` | string | `Slurm View` | | Navbar title. |
| `ui.navbar.color` | hex color (`#rgb` or `#rrggbb`) | `#e7000b` | | Navbar background. |
| `ui.rackTheme` | `hardware` \| `flat` \| `light` | `hardware` | ✓ | Rack view look (see [features.md](features.md#2-d-view)). |

### `features`

| Key | Default | User | Effect |
|---|---|---|---|
| `features.snapshotHistory` | `false` in code, **`true` in `default.yaml`** | | Show the History panel. Without the shared service and PostgreSQL, the panel just says nothing is recorded, so set this to `false` on sites without them. |
| `features.rackTopologyView` | `true` | ✓ | Show the Node Status (rack) section. |
| `features.snapshotUsageChart` | `true` | ✓ | Usage bar chart vs plain slider in History. |

### `snapshots` (history recording policy)

The OOD app uses these to **draw** the History panel. The shared service uses them
to **record**. The service reads its own copy (see
[Keeping the snapshot policy in sync](#keeping-the-snapshot-policy-in-sync)).

| Key | Type / range | Default | Effect |
|---|---|---|---|
| `snapshots.intervalMinutes` | int, 1–1440 | `15` | How often a full snapshot is recorded. |
| `snapshots.retention.days` | int, 1–366 | `7` | How long regular snapshots are kept; also the width of the usage chart. |
| `snapshots.retention.maxStorageMiB` | int, 1–1048576 | `1024` | Size cap on stored snapshot payloads; the oldest regular snapshots go first. Database indexes and aggregate samples use extra space. |
| `snapshots.highUsage.enabled` | boolean | `true` | Keep busy snapshots longer, and list them in the High-usage picker. |
| `snapshots.highUsage.minCpuAllocation` | number, >0–1 | `0.85` | Cluster CPU allocation fraction that counts as "high usage". |
| `snapshots.highUsage.retentionDays` | int, 1–3660, must be ≥ `retention.days` | `30` | How long high-usage snapshots are kept. |

### `topology` (rack layout)

See [Rack layout](#rack-layout-topology) below for the full format.

| Key | Type / range | Default | User | Effect |
|---|---|---|---|---|
| `topology.rackHeight` | int, 1–64 | `42` | | Rack height in U, for every rack. |
| `topology.maxRacksPerRow` | int, 1–20 | `6` | ✓ | The most racks per row in 2-D. |
| `topology.rackOrder` | list of rack ids (≤ 200) | layout order | ✓ | Display order (the Settings page writes this). Unknown ids are ignored. |
| `topology.load.gradientSteps` | int, 2–64 | `16` | | How many color steps the CPU-load gradient uses. |
| `topology.floor.tileMeters` | number, >0–5 | `0.6096` (2 ft) | | Floor-grid cell size, used to place racks with grid ids like `BK31`. |
| `topology.rackDefaults.dimensions` | `{ width, depth, height }` in meters (each >0–20) | `0.6 × 1.07 × 2.0` | | Default cabinet size for the 3-D view. |
| `topology.rackDefaults.facing` | `north` \| `east` \| `south` \| `west` | `east` | | Default direction the rack front points. |
| `topology.pods` | list | — (required if `topology` is set) | | Pods → racks → boxes. See below. |
| `topology.fixtures` | list | `[]` | | Non-compute floor equipment for the 3-D view. |

---

## Rack layout (`topology`)

Slurm doesn't know where nodes physically live, so this file is the only source of
that information. Put it in `config.d/topology.yaml` (a site file, not committed
upstream). A complete, commented example is in `config.d/topology.yaml.example`.

```yaml
topology:
  rackHeight: 42
  floor:
    tileMeters: 0.6096
  rackDefaults:
    dimensions: { width: 0.6, depth: 1.07, height: 2.0 }
    facing: east
  pods:
    - name: GPU                        # shown as the "GPU pod" tab
      racks:
        - id: AD46                     # floor-grid id: row AD, column 46 → placed automatically
          facing: east
          nodes:                       # one line per physical box, any order
            - { name: nova21-gpu-1, u: 3, height: 4 }
            - { name: "nova22-[1-4]", u: 9, height: 2 }             # 2U Quad, 2 × 2 by default
            - { name: "nova18-wide-[55-57]", u: 11, height: 2,
                chassis: { columns: 3, rows: 1 } }                  # three across
        - id: lab-rack                 # not a grid id → needs an explicit position for 3-D
          label: "Lab rack"
          position: { x: 4.0, y: 2.5 }  # meters; center of the footprint
          dimensions: { depth: 1.2 }    # overrides rackDefaults key by key
          nodes:
            - { name: test01, u: 1, verify: "confirm U on next walk-through" }
  fixtures:
    - { id: CRAC-1, kind: crac, cell: BA30, dimensions: { width: 1.8, depth: 1.0, height: 2.0 } }
    - { id: P1, kind: pillar, position: { x: 10, y: 3 }, dimensions: { width: 0.5, depth: 0.5, height: 3 } }
```

### Box (node) entries

| Key | Required | Meaning |
|---|---|---|
| `name` | ✓ | Slurm node name, or a **hostlist** for a multi-node chassis (`nova22-[1-4]`), so one line per physical box. |
| `u` | ✓ | **Lowest** rack unit the box occupies (U1 = bottom). |
| `height` | | Box height in U (default 1). |
| `chassis` | | `{ columns, rows }` (each 1–8): how a multi-node box splits its face. Defaults: a box of exactly 4 nodes that's 2U or taller is 2 × 2, and anything else sits side by side. Nodes fill the bottom row first, left to right as seen from the front. |
| `verify` | | Free-text "needs checking" note. Ignored by the app, so delete it once confirmed. |

### Rack entries

| Key | Required | Meaning |
|---|---|---|
| `id` | ✓ | 1–32 letters, digits, `_`, `-`. An id shaped like a floor-grid cell (`BK31` = row BK, column 31) places the rack at that cell automatically. |
| `label` | | Display name (default: the id). |
| `position` | | `{ x, y }` in meters. x grows **east** (right on the floor plan), y grows **south** (down). Overrides the grid id. |
| `facing` | | Direction the rack **front** (cold aisle) points. Default `rackDefaults.facing`. |
| `dimensions` | | Any of `width`, `depth`, `height` in meters. |
| `nodes` | ✓ | At least one box. |

### Fixtures

`id`, `kind` (`ups` \| `crac` \| `pdu` \| `pillar` \| `other`), `dimensions` (all
three), exactly **one** of `position` or `cell`, plus optional `label` and `facing`.
Fixtures are drawn only in the 3-D floor view, for orientation.

### What validation catches

The app refuses to start, naming the problem, if:

- a box runs above `rackHeight`, or two boxes overlap (`X overlaps Y at U12 in rack Z`);
- a node is placed twice, or a rack id or fixture id is repeated;
- a `chassis` has fewer cells than the box has nodes, or more rows than the box has U;
- a fixture sets both or neither of `position` and `cell`.

Nodes Slurm reports that the layout doesn't list appear under the **Unplaced** tab.
Nodes the layout lists that Slurm doesn't report show as **Not in Slurm**. Both are
warnings, not errors.

### Common layout tasks

- **A node moved:** change its `u` (and its rack, if it moved racks). If it moved
  racks, delete the old line, or validation will report it as placed twice.
- **New rack:** add a rack entry under the right pod. A grid-style id places it
  automatically; otherwise give it a `position`.
- **New pod (tab):** add an entry under `pods` with a `name` and its racks.
- **3-D shows plain rows, not the floor plan:** at least one rack has no position
  and no grid id. Give every rack one or the other.
- **A chassis draws wrong** (for example a triple-wide 2U): add
  `chassis: { columns: 3, rows: 1 }` to that box.

---

## Environment variables

### OOD app

Set these in Passenger's environment, or in an `app.env` file next to `app.js`
(loaded automatically at startup).

| Variable | Default | Effect |
|---|---|---|
| `SLURMVIEW_RPC_TARGET` | unset | `host:port` of the shared service. **Unset or empty = direct mode** (the app runs Slurm commands itself, as each user). Set = shared mode (no local poller; all reads go through the service). If the service is unreachable at startup, the app logs a warning and falls back to direct mode instead of failing to start. |
| `SLURMVIEW_HTTP_PORT` | `3000` | HTTP port when run outside Passenger. |
| `PASSENGER_BASE_URI` | set by Passenger | URL prefix the app is mounted under. |

### Shared service (`src/rpc/target/release/rpc`)

| Variable | Default | Effect |
|---|---|---|
| `RPC_ADDR` | `127.0.0.1:50051` | Listen address. Use a non-loopback interface only behind a firewall; there's no TLS yet. |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis for the shared live cache. If Redis is down, the service still answers (uncached) and retries in the background. |
| `DATABASE_URL` | unset | PostgreSQL for history. **Unset = live-only, no history.** Migrations run on startup. |
| `SLURMVIEW_SHARED_READS` | unset | **Must be `1`** for the OOD app to use the service. Otherwise every app request is refused with "shared OOD reads are disabled". |
| `SLURMVIEW_CONFIG` | bundled `config.d/default.yaml` | YAML file the service reads its `snapshots` policy from. |
| `SLURM_DATA_PARSER` | auto-detected | Skip negotiating the Slurm JSON `data_parser` version and use this one. |
| `STATS_SAMPLE_INTERVAL_SECS` / `STATS_RETENTION_SECS` | `60` / `2592000` (30 days) | Aggregate stats sampling interval and retention (separate from the dashboard snapshots). |
| `STATS_COMMAND_MAX_MIB` | `256` | Max stdout per history capture command. |

### Keeping the snapshot policy in sync

The OOD app reads `snapshots` from its `config.d/`, but the service reads it from
`SLURMVIEW_CONFIG`, or the copy of `default.yaml` built into the binary. **If you
change the policy, change both:** point `SLURMVIEW_CONFIG` at a YAML file containing
the complete `snapshots:` section, identical to the app's, and restart both.

---

## Recipes

**Turn off history on a site without the shared service**

```yaml
# config.d/00-site.yaml
features:
  snapshotHistory: false
```

**Rebrand the navbar**

```yaml
ui:
  navbar:
    title: Nova Cluster
    color: "#c8102e"
```

(`ui.navbar` is already set in `default.yaml`. Edit it there, or use a file that
sorts first; see [How config is loaded](#how-config-is-loaded).)

**Record a snapshot every 5 minutes and keep 14 days**

```yaml
snapshots:
  intervalMinutes: 5
  retention: { days: 14, maxStorageMiB: 4096 }
  highUsage: { enabled: true, minCpuAllocation: 0.85, retentionDays: 30 }
```

Make the same change in the service's `SLURMVIEW_CONFIG` file. Raise `maxStorageMiB`
along with the interval and retention: 5-minute snapshots for 14 days is about 4,000
snapshots.

**Change what counts as high CPU load**

```yaml
stats:
  cpuLoad:
    thresholds: { lowMax: 0.5, mediumMax: 0.9 }
```

This moves both the CPU chart buckets and the rack view's load colors.

**Reset one user's personal settings:** delete
`~/.local/slurm-view/config.d/ui-overrides.yaml` for that user and restart their app.

**A user's app won't start after an upgrade:** an old or invalid key in their
`~/.local/slurm-view/config.d/` is the usual cause. The Passenger log names the file
and key. Remove that key, or delete the file.
