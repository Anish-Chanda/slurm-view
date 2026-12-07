# Feature guide

How to use what the ISU senior design team added to Slurm View. For upstream
features (cluster overview, job queue, job details, pending analysis) see the
[README](../README.md). To turn any of these on or off, see
[configuration.md](configuration.md).

The dashboard has these sections, top to bottom:

1. **History**: only when snapshot history is enabled.
2. **Resource Utilization**: upstream's CPU/memory/GPU sunbursts.
3. **Node Status**: the rack view.
4. **Job Queue**: upstream.

The navbar links jump to each section and to **Settings**.

---

## Node Status (rack view)

Shows every node in its physical rack position. It needs a rack layout
(`topology:` in config; see [configuration.md](configuration.md#rack-layout-topology)).
Without one, the section says no layout is configured. Live node state refreshes
every 15 seconds.

### Sections (tabs)

Above the canvas is one tab per **pod** (a named group of racks from the layout,
for example "GPU pod"), plus:

- **Unplaced**: nodes Slurm reports that the layout file doesn't list. If this tab
  appears, the layout is missing nodes.
- **Combined view**: every rack from every pod in one place. Handy with a filter
  turned on, to see matching nodes across the whole floor.

### Finding nodes (sidebar → *Find nodes*)

- **Search**: node name, for example `nova22-1`. Non-matching nodes are dimmed, and
  the match count appears next to the title.
- **Status**: All statuses, or one of Allocated, Mixed, Idle, Draining /
  restricted, Down, Not in Slurm. Non-matching nodes are dimmed, just as for
  search.
- **Partition**: limit the view to one partition's nodes.
- **Clear** resets all three.

### Display (sidebar → *Display*)

- **Color by**
  - **Status** (default): green for allocated (lighter green for mixed), gray for
    idle, amber for draining/restricted, red for down, and pale for nodes the layout
    lists but Slurm doesn't report. A legend sits underneath.
  - **CPU load**: a weather-radar gradient (green → yellow → orange → red →
    purple). Load is the node's OS load average divided by its allocated CPUs, so
    1.0 means "as busy as allocated", and above 1.0 means overloaded. The bands
    follow the site's `stats.cpuLoad.thresholds` (the same ones the CPU chart uses).
    The legend reads Idle (sky blue, nothing allocated), Low, Medium, High and
    Extreme load, and No load data (gray: down, or Slurm reports no load).
- **Rack scale**
  - **Compact** (default): shows only occupied rack units, collapsing gaps larger
    than 1U down to 1U.
  - **Full height**: all 42U to scale.

### Canvas header

- **2-D / 3-D** toggle (see below).
- **Fit to screen** (2-D, on by default) scales the whole layout so every rack fits
  without scrolling, and shows the zoom % when shrunk.
- **Fullscreen**.

### Node detail panel

Click any node, in 2-D or 3-D, to open its details beside the canvas: **state**,
Slurm **reason** (why it's down/drained), **partitions**, **CPUs** allocated/total,
**CPU load**, **memory** allocated/total and **GPUs** allocated/total. Close it with
the ✕.

### 2-D view

A rack elevation, with each rack drawn bottom (U1) to top. Multi-node chassis are
split into cells: a 2U box of four nodes is a **2U Quad** (2 × 2), and other
multi-node boxes sit side by side. The look depends on the user's **theme**
(Settings → Appearance):

- **Hardware** (default): a dark room with detailed server faces (vents, handles,
  status LED).
- **Flat**: a dark room with plain colored blocks.
- **Light**: the classic light canvas.

### 3-D view

A walk-through of the data-center floor, with racks at their real positions, sizes
and facings, plus fixtures (UPS, CRAC, PDU, pillars) for context. It loads only when
you choose 3-D, so the 2-D dashboard stays light. If the browser has no WebGL, the
section falls back to 2-D with a notice.

| Action | Control |
|---|---|
| Look around | Click the scene (captures the mouse), then move the mouse |
| Move | **W A S D** |
| Fly down / up | **Q** / **E** |
| Run | hold **Shift** |
| Select a node | click it (the crosshair shows what you're pointing at) |
| Release the mouse | **right-click** (or **Esc**; in fullscreen on Chrome, tap Esc to release and hold it to exit fullscreen) |
| Back to the starting camera | **Reset view** in the header |

Racks only appear on the real floor plan when **every** rack in the layout has a
position: an explicit `position:` or a floor-grid id like `BK31`. Otherwise 3-D
falls back to plain rows of racks, one row per pod, without fixtures.

---

## History (snapshot replay)

Lets anyone look at the dashboard as it was at an earlier time: resource charts,
node states and the job queue together.

**Requires:** the shared service running with PostgreSQL (see
[shared-service.md](shared-service.md)), the OOD app pointed at it
(`SLURMVIEW_RPC_TARGET`), and `features.snapshotHistory: true`. Without the service,
the panel says "No dashboard snapshots recorded yet".

The service records a full snapshot every `snapshots.intervalMinutes` (default 15).
Snapshots taken while the cluster is busy (CPU allocation at or above
`highUsage.minCpuAllocation`, default 85%) are kept longer than regular ones.

### Using the panel

- **Status pill**: "Viewing live data" (green) or "Snapshot · <time>" (dark), plus
  a **High usage** badge on a busy snapshot.
- **Usage chart** (the scrubber): one bar per recorded snapshot within regular
  retention. Bar height is cluster CPU allocation, amber bars are high-usage, and
  the dashed line marks the threshold. The rightmost slot is **Live**. Click or drag
  across it, or focus it and use the keyboard:
  - **← / →**: step one snapshot.
  - **Page Up / Page Down**: step one day.
  - **Home / End**: jump to the oldest snapshot / live.

  The dashboard updates a quarter-second after you stop moving. (If the user turns
  the chart off in Settings, a plain slider takes its place.)
- **Jump to**: Now, 1h, 6h, 1d, 3d, 7d, 14d or 30d ago. Each lands on the newest
  snapshot at or before that time. Buttons older than the first recording are hidden.
- **Exact time**: pick a date and time to get the newest snapshot at or before it.
  If nothing that old was recorded, the panel says so.
- **High-usage snapshots**: a list of busy periods (one entry per busy stretch, at
  its peak), including ones older than regular retention.
- **Back to live** returns to live data.

While viewing a snapshot, a blue banner shows on the affected sections and nothing
auto-refreshes. Clicking a job opens its **recorded** details. Live-only extras
(pending-reason analysis, array task map, efficiency) are hidden there, because they
can't be reconstructed from a snapshot. The selection is per browser tab, and a
new tab starts live.

**Note:** rack *placement* always follows the current layout file. Only node
*state* comes from the snapshot.

---

## Settings page

Open **Settings** in the navbar. Everything here is a **personal** preference,
stored in the user's own `~/.local/slurm-view/config.d/ui-overrides.yaml`. It affects
no one else and needs no admin rights. Changes apply when you click **Save**, and
**Discard** reverts them.

| Section | Setting | Effect |
|---|---|---|
| Dashboard | **Node Status section** | Show or hide the rack view. |
| Dashboard | **Snapshot usage chart** | Bar chart vs plain slider in History (shown only when history is enabled). |
| Appearance | **Rack theme** | Hardware / Flat / Light (see 2-D view above). |
| Rack layout | **Racks per row** | The most racks per row, 1–20 (the default is the site's `topology.maxRacksPerRow`, usually 6). Fewer are shown if they don't fit the screen. |
| Rack layout | **Rack order** | Move racks up or down to set the display order within each pod and in Combined view; **Reset to layout order** undoes it. |

Rack-layout settings are disabled while the Node Status section is off. Admin-only
settings (the rack layout itself, the snapshot policy, the navbar, whether history
exists at all) are not on this page. See [configuration.md](configuration.md).
