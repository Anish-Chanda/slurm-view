# Slurm View

[![GitHub Release](https://img.shields.io/github/v/release/Anish-Chanda/slurm-view?include_prereleases)](https://github.com/Anish-Chanda/slurm-view/releases)
[![License](https://img.shields.io/github/license/Anish-Chanda/slurm-view)](LICENSE)

[![CI](https://github.com/Anish-Chanda/slurm-view/actions/workflows/ci.yml/badge.svg)](https://github.com/Anish-Chanda/slurm-view/actions/workflows/ci.yml)
[![Coverage Status](https://coveralls.io/repos/github/Anish-Chanda/slurm-view/badge.svg?branch=main)](https://coveralls.io/github/Anish-Chanda/slurm-view?branch=main)

Slurm View is an Open OnDemand application for exploring a Slurm cluster without having to piece everything together from command-line tools.

It gives users a quick view of cluster utilization and the job queue, while still making the details available when something needs a closer look. That includes requested resources, job timing, efficiency information, and analysis of why a pending job is waiting.

> [!TIP]
> ### Try it live
>
> There’s always a bunch of cool stuff to check out at HPC conferences, and never enough time to actually try all of it. So I keep a public Slurm View demo running with the latest version and some synthetic workloads if you want to poke around.
>
> **[Open the demo →](https://slurm-view.anishchanda.dev)**


## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/aa6930f5-0ff7-4ecd-b71c-6e42f6083a00" alt="Slurm View dashboard">
      <br>
      <sub>Cluster overview</sub>
    </td>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/d03638ac-3217-4a6a-a621-a3abd02222b0" alt="Slurm View job details">
      <br>
      <sub>Job details</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/d668d58f-b3a2-47fa-b025-3a863636f197" alt="Pending reason: resources">
      <br>
      <sub>Pending reason: resources</sub>
    </td>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/71460813-c767-4bcd-9cbc-7a9555f5078f" alt="Pending reason: association limits">
      <br>
      <sub>Pending reason: association limits</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/dade98b1-45f0-4952-ab3c-29535d5b21a4" alt="Pending reason: priority">
      <br>
      <sub>Pending reason: priority</sub>
    </td>
    <td width="50%" align="center">
      <img width="100%" src="https://github.com/user-attachments/assets/7066e1f0-e487-45c3-aa63-c3bfc3b0ab4b" alt="Array task map">
      <br>
      <sub>Array task map</sub>
    </td>
  </tr>
</table>

## What it does

### Cluster overview

See CPU, memory, and GPU utilization across the cluster, with the option to narrow the view to a specific partition.

### Job queue

Browse the live queue in a sortable and searchable table. Jobs can be filtered by fields such as user, partition, state, job ID, and name.

### Job details

Open a job to inspect its state, timing, requested resources, allocation, execution details, and other Slurm metadata in one place.

### Pending reason analysis

Slurm's pending reason is useful, but it often does not tell the whole story.

For supported reasons, Slurm View looks at the surrounding scheduler state and presents the information that helps explain why the job is waiting. This includes resource constraints, priority, dependencies, association and QOS limits, required nodes, partitions, reservations, and array throttling.

For association limits, Slurm View shows CPU, memory, and GPU constraints across the association hierarchy, even when Slurm reports only one of them. It also highlights requests that exceed configured limits and provides estimated CPU-, memory-, and GPU-minute budget usage.

### Job efficiency

Completed jobs can include CPU and memory efficiency information from `seff`, making it easier to spot jobs that requested substantially more resources than they used.

Unsuccessful jobs that ran, such as failed, timed-out, cancelled, out-of-memory, node-failed, or preempted jobs, also show available efficiency data with a note that accounting may be incomplete. Boot failures, active or requeuing jobs, and jobs that never started do not request efficiency reports.

### Job arrays

When accounting data is available, array jobs include a task map showing completed, running, pending, and failed tasks at a glance.

Select a task to inspect its state, runtime, node, and exit code. Larger arrays are grouped automatically to keep the map usable.

## Requirements

Slurm View currently runs alongside Open OnDemand and talks directly to the Slurm command-line tools available in the user's environment.

You will need:

- Open OnDemand
- Slurm
- Node.js 22 or newer
- npm
- Slurm CLI tools available from the Open OnDemand environment

`seff` is optional, but is required for job efficiency reports.

## Installation

Prebuilt releases are available on the [Releases page](https://github.com/Anish-Chanda/slurm-view/releases).

Release archives contain both the compiled server and web client, so installing Slurm View does not require building the React or TypeScript application on the cluster.

Installation and upgrade instructions are included with each release.

## Configuration

Slurm View ships with a default configuration in:

```text
config.d/default.yaml
```

Users can override those defaults without modifying the application itself by placing YAML files in:

```text
~/.local/slurm-view/config.d/
```
User configuration is loaded before the bundled defaults, so values defined there take precedence.

### Job queue filters

Add multiple values to any queue filter. A job must match **one value within each field** and **every field you have added**. Each field appears as one chip, and you can remove its values individually. Adding a value you already selected leaves the filter unchanged.

Each field supports up to 10 values in the queue, jobs API, and presets. Bookmarks keep the first 10 distinct valid values per field.

You can also enter several filters together using `field:value` syntax. Repeat a field to add alternatives, and quote values that contain spaces, such as `name:"training run"`.

```text
partition:gpu partition:gpu-large state:RUNNING state:PENDING
```

This matches running or pending jobs in either GPU partition. The jobs API accepts the same filters as repeated query parameters, for example `?partition=gpu&partition=gpu-large&state=RUNNING&state=PENDING`. A single query parameter still works for each field.

### My Jobs filter

Slurm View enables the **My Jobs** queue filter by default because it primarily targets Open OnDemand deployments, where the application process runs as the signed-in user. The filter matches jobs whose Slurm username exactly matches the operating system username resolved.

When My Jobs is active, a job must also satisfy any User values and other queue filters you selected.

For My Jobs to behave as intended, the username of the process running Slurm View must correspond to the visitor's Slurm username. Standalone deployments that run under a shared service account should explicitly disable the feature:

```yaml
ui:
  filters:
    myJobs:
      enabled: false
```

When disabled, the My Jobs button is hidden and My Jobs requests are rejected.

### Job filter presets

Job filter presets are named collections of filters that provide quick access to commonly used job queue views. No presets are configured by default. Administrators can define site-wide presets in the installation's config.d/ directory, while users can define their own in ~/.local/slurm-view/config.d/.

Each preset field accepts a single value or a YAML list. Adding or removing a value in a preset field makes that field independent. Removing the preset clears only the fields it still controls.

```yaml
ui:
  filters:
    presets:
      - id: engineering
        label: College of Engineering
        filters:
          account: engineering

      - id: gpu-jobs
        label: GPU Jobs
        filters:
          partition:
            - gpu
            - gpu-large
          state:
            - RUNNING
            - PENDING

      - id: pending-resources
        label: Waiting for Resources
        filters:
          state: PENDING
          stateReason: Resources

      - id: association-limits
        label: Association Limits
        filters:
          state: PENDING
          stateReason: AssocGrp*
```

| Field | Matching |
| --- | --- |
| `id` | Exact job ID |
| `partition` | Case-insensitive exact match |
| `name` | Case-insensitive substring or `*` wildcard |
| `user` | Case-insensitive substring |
| `account` | Case-insensitive substring |
| `state` | Exact job state, such as `PENDING` |
| `stateReason` | Case-insensitive substring or `*` wildcard |

## Compatibility

Slurm View is currently designed for Open OnDemand installations where the application can invoke the local Slurm command-line tools.

It has been tested against multiple production Slurm environments, but clusters differ considerably in scheduler configuration and available Slurm versions. Reports from other sites are welcome, especially when something behaves differently from your existing Slurm tools.

## Contributing

First, thank you for considering contributing to Slurm View. Bug reports, ideas, compatibility feedback, documentation improvements, and code contributions are all greatly appreciated.

Bug reports, feature requests, compatibility reports, and pull requests are welcome.

If you are reporting cluster-specific behavior, please include the relevant Slurm version and command output where possible. Remove usernames, account names, node names, paths, and other site-specific information before posting anything sensitive.

See the issue tracker to report a problem or suggest an improvement.

## License

Slurm View is available under the MIT License.
