"""Exercise both deployment modes with real RPC and Redis, using fixture Slurm commands."""
import concurrent.futures
import contextlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(port, route):
    url = f"http://127.0.0.1:{port}/api/v1/{route}"
    try:
        with HTTP.open(url, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def ready(process, port):
    for _ in range(200):
        if process.poll() is not None:
            raise RuntimeError(f"Process exited early: {process.args}")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"Port {port} never became ready")


def fixture_commands(directory):
    directory.mkdir()
    script = """const { formattedSqueue } = require('./tests/server/v1/formatted-squeue-fixture.ts');
const data = require('./tests/server/v1/fixtures/v45-jobs.json');
process.stdout.write(formattedSqueue(data.jobs));"""
    queue = subprocess.check_output(["node", "--require", "tsx/cjs", "-e", script], cwd=ROOT)
    (directory / "queue").write_bytes(queue)
    driver = directory / "fixture"
    driver.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
name = Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ["READ_LOG"], "a") as log:
    print(name, repr(args), file=log)
fixtures = Path("tests/server/v1/fixtures")
if args == ["--json=list"]: print("v0.0.45")
elif name == "squeue" and "--format=%T|%P" in args: print("RUNNING|debug")
elif name == "squeue" and "--noheader" in args: sys.stdout.buffer.write(Path(sys.argv[0]).with_name("queue").read_bytes())
elif name == "squeue" or "job" in args:
    if name == "squeue" and "--states=R,PD,CD" in args:
        for _ in range(65): sys.stdout.write(" " * (1 << 20))
    print((fixtures / "v45-jobs.json").read_text())
elif "node" in args: print((fixtures / "v45-nodes.json").read_text())
elif "partition" in args: print(json.dumps({"partitions": [{"name": "debug"}]}))
elif name == "seff": print("CPU Efficiency: 50.00% of 01:00:00 core-walltime")
else: sys.exit(1)
""")
    driver.chmod(0o755)
    for name in ["scontrol", "squeue", "seff", "sprio", "sacctmgr"]:
        (directory / name).symlink_to(driver.name)


def main():
    ports = set()
    while len(ports) < 5:
        ports.add(free_port())
    redis_port, rpc_port, local_port, first, second = sorted(ports)
    with tempfile.TemporaryDirectory() as temp, contextlib.ExitStack() as stack:
        temp = Path(temp)
        fixtures = temp / "bin"
        fixture_commands(fixtures)
        def start(cmd, port, **settings):
            env = {**os.environ, **settings}
            if "DATABASE_URL" not in settings:
                env.pop("DATABASE_URL", None)
            process = subprocess.Popen(cmd, env=env, cwd=ROOT)
            def stop():
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=10)
            stack.callback(stop)
            ready(process, port)
            return process

        base = {"PATH": f"{fixtures}:{os.environ['PATH']}"}
        start([shutil.which("redis-server"), "--bind", "127.0.0.1", "--port", str(redis_port),
               "--save", "", "--dir", str(temp)], redis_port)
        service = start([ROOT / "src/rpc/target/debug/rpc"], rpc_port, **base,
                        SLURMVIEW_SHARED_READS="1", SLURM_DATA_PARSER="v0.0.45",
                        REDIS_URL=f"redis://127.0.0.1:{redis_port}", RPC_ADDR=f"127.0.0.1:{rpc_port}",
                        READ_LOG=str(temp / "central"))
        start(["node", "app.js"], local_port, **base, READ_LOG=str(temp / "local"),
              SLURMVIEW_HTTP_PORT=str(local_port), SLURMVIEW_RPC_TARGET="")
        for port in (first, second):
            start(["node", "app.js"], port, **base, READ_LOG=str(temp / "unexpected"),
                  SLURMVIEW_HTTP_PORT=str(port), SLURMVIEW_RPC_TARGET=f"127.0.0.1:{rpc_port}")

        for route in ("jobs", "stats", "partitions"):
            with concurrent.futures.ThreadPoolExecutor(2) as pool:
                a, b = list(pool.map(lambda port: request(port, route), (first, second)))
            assert a == b and a[0] == 200, (route, a, b)
        reads = (temp / "central").read_text().splitlines()
        assert len(reads) == 3, reads
        for route, expected in [("jobs?pageSize=1", 200), ("jobs/101", 200), ("stats?partition=debug", 200),
                                ("partitions", 200), ("jobs/999999", 404), ("jobs/101/efficiency", 400),
                                ("jobs/103/efficiency", 200), ("jobs/101/pending-analysis", 409), ("jobs/100_2/pending-analysis", 200),
                                ("jobs?pageSize=0", 400)]:
            old, new = request(local_port, route), request(first, route)
            for status, body in (old, new):
                body.pop("updatedAt", None)
                assert status == expected, (route, status, body)
            assert old == new, (route, old, new)
        before = (temp / "central").read_text().count("squeue ['--noheader'")
        time.sleep(10.1)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            refreshed = list(pool.map(lambda port: request(port, "jobs"), (first, second)))
        assert refreshed[0] == refreshed[1] and refreshed[0][0] == 200
        after = (temp / "central").read_text().count("squeue ['--noheader'")
        assert after == before + 1, (before, after)
        service.terminate()
        service.wait(timeout=5)
        assert request(first, "jobs")[0] == 503
        assert not (temp / "unexpected").exists(), "An OOD process ran a Slurm command"
        db = os.environ.get("SLURMVIEW_TEST_DATABASE_URL")
        if db:
            recorder = start([ROOT / "src/rpc/target/debug/rpc"], rpc_port, **base,
                  SLURMVIEW_SHARED_READS="1", SLURM_DATA_PARSER="v0.0.45",
                  REDIS_URL=f"redis://127.0.0.1:{redis_port}", RPC_ADDR=f"127.0.0.1:{rpc_port}",
                  DATABASE_URL=db, READ_LOG=str(temp / "history"))
            for _ in range(100):
                status, rows = request(first, "history")
                if status == 200 and rows:
                    break
                time.sleep(0.1)
            assert status == 200 and rows, (status, rows)
            ms = rows[-1][0]
            subprocess.run(["node", "-e", """
const grpc = require('@grpc/grpc-js');
const loader = require('@grpc/proto-loader');
const { SlurmView } = grpc.loadPackageDefinition(loader.loadSync('proto/slurmview.proto', { longs: Number })).slurmview;
const client = new SlurmView('127.0.0.1:' + process.argv[1], grpc.credentials.createInsecure());
client.getStatsHistory({ end: Math.floor(Date.now()/1000) + 1, lookbackSeconds: 60 },
  (error, result) => {
    client.close();
    if (error) throw error;
    if (!result.points?.some(p => p.samples > 0 && p.cpuConfigured > 0)) {
      throw Error('Expected a recorded cluster aggregate');
    }
  });
""", str(rpc_port)], cwd=ROOT, check=True, timeout=10)
            (fixtures / "queue").write_text("")
            before_history = (temp / "history").read_text()
            for route in ("jobs", "stats", "partitions", "topology", "jobs/101"):
                frozen = request(first, f"history/{ms}/{route}")
                assert frozen[0] == 200 and frozen == request(second, f"history/{ms}/{route}"), (route, frozen)
            assert request(first, f"history/{ms}/jobs")[1]["jobs"], "Saved queue should still contain jobs"
            assert request(first, "history/1/jobs")[0] == 404
            assert before_history == (temp / "history").read_text()
            recorder.terminate()
            recorder.wait(timeout=5)
            log = temp / "bounded"
            start([ROOT / "src/rpc/target/debug/rpc"], rpc_port, **base,
                  SLURMVIEW_SHARED_READS="1", SLURM_DATA_PARSER="v0.0.45",
                  REDIS_URL=f"redis://127.0.0.1:{redis_port}", RPC_ADDR=f"127.0.0.1:{rpc_port}",
                  DATABASE_URL=db, READ_LOG=str(log), STATS_COMMAND_MAX_MIB="1", STATS_SAMPLE_INTERVAL_SECS="1")
            for _ in range(100):
                reads = log.read_text() if log.exists() else ""
                if reads.count("--format=%T|%P") >= 2:
                    break
                time.sleep(0.1)
            assert reads.count("--states=R,PD,CD") == 1 and reads.count("--format=%T|%P") >= 2, reads
            print("PASS: failed full capture returns to lightweight sampling")
            print("PASS: PostgreSQL capture and history replay across two clients")
        print("PASS: HTTP parity, shared capture times, concurrent cache misses, and RPC outage")


if __name__ == "__main__":
    main()
