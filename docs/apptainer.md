# RPC service as an Apptainer image

The shared RPC service ships as one Apptainer image, `slurm-view-rpc.sif`, plus a small launcher script, `slurm-view-rpc`. The image holds the static `rpc` and `client` binaries, a bundled [Valkey](https://valkey.io) cache and a bundled PostgreSQL 18 for dashboard history. Each bundled service starts only when you don't provide your own. It has no Slurm and no operating system userland of its own: at run time the launcher binds in the host's `/usr`, Slurm installation, Slurm configuration and munge socket, so `squeue`, `scontrol`, `sacctmgr`, `sprio` and `seff` run exactly as they do on the host.

This page covers getting and running the image. For what the service does and how the OOD app connects to it, see [shared-service.md](shared-service.md).

## Requirements

- x86_64 Linux with Apptainer 1.x (or SingularityCE) on the service host.
- A working Slurm client on that host: `squeue` must work in your shell, as the account that will run the service.
- Time zone data in `/usr/share/zoneinfo` (the `tzdata` package), which the bundled PostgreSQL reads from the host.
- A merged-`/usr` host (`/bin`, `/lib64` are symlinks into `/usr`), which covers EL 8 and later, and current Debian and Ubuntu.

## Get the image

Each tagged release attaches the image, its checksum and the launcher:

```sh
VERSION=v1.2.0
BASE="https://github.com/Anish-Chanda/slurm-view/releases/download/${VERSION}"
wget "${BASE}/slurm-view-rpc.sif" "${BASE}/slurm-view-rpc.sif.sha256" "${BASE}/slurm-view-rpc"
sha256sum -c slurm-view-rpc.sif.sha256
chmod +x slurm-view-rpc
```

The same image is in the GitHub Container Registry:

```sh
apptainer pull slurm-view-rpc.sif oras://ghcr.io/anish-chanda/slurm-view-rpc:v1.2.0
```

The launcher is also inside the image:

```sh
apptainer exec -B /usr:/usr:ro slurm-view-rpc.sif cat /opt/slurm-view/share/slurm-view-rpc > slurm-view-rpc
chmod +x slurm-view-rpc
```

To build the image yourself, from the repository root:

```sh
sudo apptainer build --build-arg VERSION=dev slurm-view-rpc.sif src/rpc/apptainer/slurm-view-rpc.def
```

## Run it

Keep the image beside the launcher, or point `SLURMVIEW_SIF` or `--image` at it. The service takes its usual settings from the environment, which Apptainer passes through:

```sh
export RPC_ADDR=0.0.0.0:50551          # reachable from the OOD nodes
export SLURMVIEW_SHARED_READS=1
./slurm-view-rpc start
```

| Command | Does |
|---|---|
| `start` | Start a background instance named `slurm-view-rpc` (`SLURMVIEW_INSTANCE` to change). |
| `stop` | Stop the instance. |
| `status` | List the instance and the paths of its log files. |
| `run` | Run in the foreground, for systemd or another supervisor. |
| `exec CMD...` | Run a command in the image, e.g. `exec client --addr http://127.0.0.1:50551 jobs`. |
| `binds` | Print the bind list, for your own `apptainer` command line. |

Point Passenger at the service as described in [shared-service.md](shared-service.md#connect-passenger).

### Bundled database and cache

| Service | Starts when | Turn off with | Use your own with |
|---|---|---|---|
| PostgreSQL 18 (history) | `DATABASE_URL` is unset | `SLURMVIEW_BUNDLED_DB=0` (history disabled) | `DATABASE_URL` |
| Valkey (live cache) | `REDIS_URL` is unset | `SLURMVIEW_BUNDLED_CACHE=0` (no cache) | `REDIS_URL` |

Both listen only on Unix sockets in a private (`0700`) directory under `$TMPDIR` or `/tmp`, created at startup and removed at shutdown. Nothing on the network can reach them.

Each also requires a password, randomly generated at every start (192 bits). The passwords never appear on a command line or in a file outside that private directory. Only the RPC process receives them, inside the `DATABASE_URL` and `REDIS_URL` it is given. PostgreSQL stores only a SCRAM hash of its password. The service sets a new password in single-user mode before PostgreSQL accepts connections, so a stopped service leaves no usable password behind. Its `pg_hba.conf` is rewritten at every start to allow password logins over the socket only.

**PostgreSQL** keeps its data in `$SLURMVIEW_DATA_DIR/postgresql`. The default is `~/.local/share/slurm-view` for the account running the service. The first start creates the database; later starts reuse it. Put the data directory on local disk, not NFS or a parallel filesystem. To back it up, stop the service and copy the directory.

A future image may bundle a newer PostgreSQL major version. It will refuse to open a data directory from the old one. To keep the history, dump it with the old image and restore it into a fresh directory with the new one, or keep running the old image. To start over, move the old directory aside.

**Valkey** keeps nothing on disk. It evicts the least recently used entries past `SLURMVIEW_CACHE_MAXMEMORY` (default `512mb`).

### What gets bound

The launcher finds `squeue` on your `PATH` and binds, read-only unless noted:

- `/usr`, and the Slurm installation prefix when it is outside `/usr` (for example `/opt/slurm`)
- `/etc/slurm`, the directory of `$SLURM_CONF` if set, and `/run/slurm` (configless clients)
- `/run/munge` (read-write, for the socket)
- `/etc/passwd`, `/etc/group`, `/etc/nsswitch.conf`, `/var/lib/sss` (read-write) for user names
- `/etc/ld.so.cache`, `/etc/alternatives`, `/etc/pki`, `/etc/ssl`, `/etc/crypto-policies`

Paths that do not exist are skipped. Add anything else, such as a munge socket configured elsewhere or libraries outside `/usr`, with `SLURMVIEW_EXTRA_BINDS=src[:dst[:opts]],...`.

## Permanent deployment

`apptainer instance` processes can be stopped when their owner logs out. For a long-running service, run the launcher in the foreground under systemd as the service account:

```ini
# /etc/systemd/system/slurm-view-rpc.service
[Unit]
Description=SlurmView RPC service
After=network-online.target munge.service
Wants=network-online.target

[Service]
User=slurmview
Environment=PATH=/usr/bin:/opt/slurm/bin
Environment=SLURMVIEW_SIF=/opt/slurm-view/slurm-view-rpc.sif
Environment=RPC_ADDR=0.0.0.0:50551
Environment=SLURMVIEW_SHARED_READS=1
Environment=SLURMVIEW_DATA_DIR=/var/lib/slurm-view
ExecStart=/opt/slurm-view/slurm-view-rpc run
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Put `PATH` on the line where your site's `squeue` lives. Create `/var/lib/slurm-view` owned by the service account on local disk. If you use external services instead, keep secrets such as `DATABASE_URL` in an `EnvironmentFile=` readable only by root and the service account.

## Security

The image carries its SBOM at `/opt/slurm-view/share/sbom.cdx.json`; see [sbom.md](sbom.md).


The RPC port carries plaintext gRPC with no client authentication, and every caller sees the scheduler with the service account's visibility. Until the service supports mTLS, restrict the port with a host firewall to the OOD nodes that need it.
