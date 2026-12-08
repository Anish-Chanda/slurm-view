# Slurm View

[![CI](https://github.com/Anish-Chanda/slurm-view/actions/workflows/ci.yml/badge.svg)](https://github.com/Anish-Chanda/slurm-view/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/Anish-Chanda/slurm-view?include_prereleases)](https://github.com/Anish-Chanda/slurm-view/releases)
[![License](https://img.shields.io/github/license/Anish-Chanda/slurm-view)](LICENSE)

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

### Rack layout (optional)

Slurm does not record where nodes physically sit. To enable the rack view, describe your racks under a `topology` key; see `config.d/topology.yaml.example` for the format. Racks list boxes by their lowest rack unit, and a multi-node chassis is a single Slurm hostlist entry such as `node[01-04]`. Overlapping boxes, boxes taller than the rack, and nodes placed twice are rejected at startup. Nodes Slurm reports that the layout does not list are shown as unplaced.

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

### Centralized Slurm reads

An OOD app can use a shared Rust gRPC service and Redis for scheduler reads.
See the [shared service and history setup](docs/shared-service.md).

## ISU extensions documentation

This fork adds a 2-D/3-D rack view, per-user settings, a shared scheduler service
and dashboard history. Start with the [handoff overview](docs/HANDOFF.md), then:

- [Feature guide](docs/features.md): Node Status, History, Settings
- [Configuration reference](docs/configuration.md): every config key, the rack layout file, environment variables
- [Shared service and history](docs/shared-service.md): deployment
- [Apptainer image](docs/apptainer.md): run the RPC service, with its database and cache, from a single image
- [SBOMs](docs/sbom.md): what each release ships, and how to verify and scan it
- [Developer guide](docs/development.md): build, test, extend
