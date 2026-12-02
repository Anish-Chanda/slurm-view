# Slurm sandbox

A real Slurm 25.05 cluster in one container (munge, slurmctld, and four
slurmd instances posing as nodes `c1`-`c4` in partitions `compute` and
`debug`), plus Redis, Postgres and the SlurmView RPC server, all in one podman
pod. Use it to demo or test the backend without cluster access.

```sh
src/rpc/build-static.sh          # once, and after changing the Rust code
demo/slurm-sandbox/up.sh         # first run compiles Slurm (a few minutes)
```

`up.sh` leaves you in a shell inside the cluster with `client`, `submit.sh`
and `cancel.sh` on the PATH:

```sh
client partitions
client nodes
submit.sh -m 5                   # worker load demo
client jobs --repeat 3 -q
client history --lookback 600 --bucket 30
```

Exiting the shell leaves the sandbox running; `up.sh` reattaches.
`demo/slurm-sandbox/down.sh` removes it. The RPC server log is `/tmp/rpc.log`
inside the container, and stats are sampled every 10s
(`STATS_SAMPLE_INTERVAL_SECS`).

Everything runs as root with a throwaway munge key, and the node hardware is
whatever `slurm.conf` says. Demo use only.

## Open the original dashboard against the sandbox

On a development machine with Podman, build the binaries and start a fresh
sandbox with its RPC port published on host loopback:

```sh
src/rpc/build-static.sh
SLURMVIEW_DEMO_PORT=50551 demo/slurm-sandbox/up.sh
```

Port publishing happens when the pod is created. If you have an existing
sandbox, finish using it before removing it with `demo/slurm-sandbox/down.sh`
and recreating it with the setting above. Removing it discards its demo data.

In a second terminal at the repository root:

```sh
npm ci
npm run build
SLURMVIEW_RPC_TARGET=127.0.0.1:50551 npm start
```

Visit `http://localhost:3000/`. Submit demo jobs from the sandbox shell to
populate the queue. The host Node process needs no Slurm installation.
