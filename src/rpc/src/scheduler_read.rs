//! Fixed read operations used by the OOD adapters.
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use tonic::Status;

use crate::slurmview::{SchedulerReadRequest, SchedulerReadResponse};

const ASSOC_FORMAT: &str = "format=ID,ParentID,Cluster,Account,User,Partition,ParentName,GrpTRES,GrpTRESRunMins,GrpJobs,MaxJobs";
const QOS_FORMAT: &str = "format=Name,Priority,GrpCPUs,GrpMem,GrpNodes,GrpJobs,GrpTRES,GrpTRESRunMins,MaxTRESPU,MaxJobsPU,LimitFactor,UsageFactor,Flags";

pub fn ttl(op: &str) -> u64 {
    match op {
        "partitions" | "clusterName" | "associations" | "qos" | "weights" => 300,
        "nodes" => 15,
        _ => 10,
    }
}

/// Slurm can return exit status zero with an error in the JSON envelope.
pub fn cacheable(op: &str, response: &SchedulerReadResponse) -> bool {
    if response.exit_code != 0 {
        return false;
    }
    let field = match op {
        "nodes" => "nodes",
        "job" => "jobs",
        "partitions" | "partition" => "partitions",
        "reservation" => "reservations",
        _ => return true,
    };
    let Ok(envelope) = serde_json::from_str::<serde_json::Value>(&response.stdout) else {
        return false;
    };
    envelope.get(field).is_some_and(|value| value.is_array())
        && envelope
            .get("errors")
            .is_none_or(|errors| errors.is_null() || errors.as_array().is_some_and(Vec::is_empty))
}

async fn read_pipe(
    pipe: impl AsyncRead + Unpin,
    limit: u64,
    operation: &str,
    stream: &str,
) -> Result<String, Status> {
    let mut bytes = Vec::new();
    pipe.take(limit + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| Status::unavailable("read failed"))?;
    if bytes.len() as u64 > limit {
        return Err(Status::resource_exhausted(format!(
            "{operation}: {stream} exceeded {} MiB",
            limit >> 20
        )));
    }
    Ok(String::from_utf8(bytes)
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
}

pub async fn collect(
    parser: &str,
    req: &SchedulerReadRequest,
) -> Result<SchedulerReadResponse, Status> {
    collect_with_limit(parser, req, 64 << 20).await
}

pub(crate) async fn collect_with_limit(
    parser: &str,
    req: &SchedulerReadRequest,
    stdout_limit: u64,
) -> Result<SchedulerReadResponse, Status> {
    let op = req.operation.as_str();
    let t = req.target.as_str();
    let id = !t.is_empty()
        && t.len() <= 64
        && t.split('_').count() <= 2
        && t.split('_')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
    let name = !t.is_empty()
        && t.len() <= 64
        && !t.starts_with('-')
        && t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    let json = format!("--json={parser}");
    let queue_format = "--Format=JobID:0\x1f,ArrayJobID:0\x1f,ArrayTaskID:0\x1f,Partition:0\x1f,Name:0\x1f,UserName:0\x1f,Account:0\x1f,QOS:0\x1f,State:0\x1f,Reason:0\x1f,TimeLimit:0\x1f,SubmitTime:0\x1f,StartTime:0\x1f,EndTime:0\x1f,PriorityLong:0\x1f,NumNodes:0\x1f,NodeList:0\x1f,tres-alloc:0\x1f,exit_code:0\x1e";
    let array_id = format!("--jobs={t}");
    let cluster = format!("Cluster={t}");
    let (program, args): (&str, Vec<&str>) = match op {
        "parser" if t.is_empty() => {
            return Ok(SchedulerReadResponse {
                stdout: parser.to_string(),
                ..Default::default()
            });
        }
        "jobs" if t.is_empty() => (
            "squeue",
            vec!["--noheader", "--array", "--states=R,PD,CD", queue_format],
        ),
        "activeJobRecords" if t.is_empty() => (
            "squeue",
            vec!["--noheader", "--states=R,PD", "--format=%T|%P"],
        ),
        "jobRecords" if t.is_empty() => ("squeue", vec![&json, "--states=R,PD,CD"]),
        "nodes" if t.is_empty() => ("scontrol", vec![&json, "show", "node"]),
        "partitions" if t.is_empty() => ("scontrol", vec![&json, "show", "partition"]),
        "partition" if name => ("scontrol", vec![&json, "show", "partition", t]),
        "job" if id => ("scontrol", vec![&json, "show", "job", t]),
        "reservation" if name => ("scontrol", vec![&json, "show", "reservation", t]),
        "reservationText" if name => ("scontrol", vec!["show", "reservation", t]),
        "clusterName" if t.is_empty() => ("scontrol", vec!["show", "config"]),
        "associations" if name => (
            "sacctmgr",
            vec!["list", "assoc", &cluster, ASSOC_FORMAT, "-p"],
        ),
        "qos" if t.is_empty() => ("sacctmgr", vec!["-n", "-P", "show", "qos", QOS_FORMAT]),
        "weights" if t.is_empty() => ("sprio", vec!["-w"]),
        "priority" if id => ("sprio", vec!["-j", t]),
        "normalizedPriority" if id => ("sprio", vec!["-n", "-j", t]),
        "arrayTasks" if id => (
            "sacct",
            vec![
                &array_id,
                "--array",
                "--allocations",
                "--allusers",
                "--local",
                "--noheader",
                "--parsable2",
                "--format=JobID,State,ExitCode,ElapsedRaw,NodeList",
            ],
        ),
        "efficiency" if id => ("seff", vec![t]),
        _ => {
            return Err(Status::invalid_argument(
                "unknown scheduler read or invalid target",
            ));
        }
    };
    let mut child = Command::new(program)
        .args(args)
        .env("SLURM_JSON", "compact")
        .env("SLURM_TIME_FORMAT", "%s")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                Status::unimplemented("Slurm executable unavailable")
            } else {
                Status::unavailable("Slurm command failed to start")
            }
        })?;
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    let (mut stdout, stderr, status) = tokio::time::timeout(Duration::from_secs(30), async {
        tokio::try_join!(
            read_pipe(out, stdout_limit, op, "stdout"),
            read_pipe(err, 1 << 20, op, "stderr"),
            async {
                child
                    .wait()
                    .await
                    .map_err(|_| Status::unavailable("Slurm command failed"))
            }
        )
    })
    .await
    .map_err(|_| Status::deadline_exceeded("Slurm read timed out"))??;
    if op == "clusterName" {
        stdout = stdout
            .lines()
            .find(|line| {
                line.split_once('=')
                    .is_some_and(|(k, _)| k.trim() == "ClusterName")
            })
            .unwrap_or("")
            .to_string();
    }
    Ok(SchedulerReadResponse {
        stdout,
        stderr,
        exit_code: status.code().unwrap_or(-1),
        captured_at_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64,
    })
}
