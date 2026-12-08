//! Stats history in Postgres.
//!
//! A background [`Sampler`] snapshots Slurm on an interval and writes one
//! [`StatsSample`] per scope (the cluster plus each partition) into
//! `stats_samples`. [`StatsHistory::query`] averages samples into
//! fixed-width time buckets for the `GetStatsHistory` RPC.

use std::collections::BTreeSet;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sqlx::postgres::{PgPool, PgPoolOptions};
use sqlx::{Postgres, QueryBuilder};

use crate::slurm::Slurm;
use crate::slurmview::StatsPoint;
use crate::stats::{StatsSample, job_in_partition, summarize};

/// The `partition` value that stands for the whole cluster.
const CLUSTER_SCOPE: &str = "";

#[derive(Clone)]
pub struct StatsHistory {
    pool: PgPool,
}

impl StatsHistory {
    /// Connect and apply pending migrations.
    pub async fn connect(database_url: &str) -> Result<Self, sqlx::Error> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .acquire_timeout(Duration::from_secs(5))
            .connect(database_url)
            .await?;
        sqlx::migrate!("./migrations").run(&pool).await?;
        Ok(Self { pool })
    }

    pub async fn snapshot_index(&self) -> Result<String, sqlx::Error> {
        let rows: Vec<(i64, f64)> = sqlx::query_as(
            "SELECT captured_ms, cpu_usage FROM dashboard_snapshots ORDER BY captured_ms",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(serde_json::to_string(&rows).expect("finite CPU ratios"))
    }

    pub async fn snapshot_read(
        &self,
        ms: i64,
        op: &str,
        target: &str,
    ) -> Result<Option<String>, sqlx::Error> {
        let sql = match op {
            "nodes" => "SELECT nodes FROM dashboard_snapshots WHERE captured_ms=$1",
            "jobs" => "SELECT queue FROM dashboard_snapshots WHERE captured_ms=$1",
            "partitions" => "SELECT partitions FROM dashboard_snapshots WHERE captured_ms=$1",
            "job" => return sqlx::query_scalar("SELECT jsonb_build_object('jobs', CASE WHEN details ? $2 THEN jsonb_build_array(details -> $2) WHEN details ? split_part($2, '_', 1) THEN jsonb_build_array(details -> split_part($2, '_', 1)) ELSE '[]'::jsonb END)::text FROM dashboard_snapshots WHERE captured_ms=$1")
                .bind(ms).bind(target).fetch_optional(&self.pool).await,
            _ => return Ok(None),
        };
        sqlx::query_scalar(sql)
            .bind(ms)
            .fetch_optional(&self.pool)
            .await
    }

    /// Insert one sample per scope, all stamped with the same time.
    pub async fn record(
        &self,
        sampled_at: SystemTime,
        samples: &[(String, StatsSample)],
    ) -> Result<(), sqlx::Error> {
        if samples.is_empty() {
            return Ok(());
        }
        let at = unix_seconds_f64(sampled_at);

        let mut query = QueryBuilder::<Postgres>::new(
            "INSERT INTO stats_samples (sampled_at, partition, \
             cpu_configured, cpu_allocated, cpu_available, cpu_unavailable, \
             memory_total_mib, memory_allocated_mib, memory_unallocated_mib, memory_unavailable_mib, \
             gpu_total, gpu_allocated, gpu_available, gpu_unavailable, \
             nodes_total, nodes_down, nodes_restricted, jobs_running, jobs_pending) ",
        );
        query.push_values(samples, |mut row, (partition, s)| {
            row.push("to_timestamp(")
                .push_bind_unseparated(at)
                .push_unseparated(")")
                .push_bind(partition)
                .push_bind(s.cpu_configured)
                .push_bind(s.cpu_allocated)
                .push_bind(s.cpu_available)
                .push_bind(s.cpu_unavailable)
                .push_bind(s.memory_total_mib)
                .push_bind(s.memory_allocated_mib)
                .push_bind(s.memory_unallocated_mib)
                .push_bind(s.memory_unavailable_mib)
                .push_bind(s.gpu_total)
                .push_bind(s.gpu_allocated)
                .push_bind(s.gpu_available)
                .push_bind(s.gpu_unavailable)
                .push_bind(s.nodes_total)
                .push_bind(s.nodes_down)
                .push_bind(s.nodes_restricted)
                .push_bind(s.jobs_running)
                .push_bind(s.jobs_pending);
        });
        query.push(" ON CONFLICT (partition, sampled_at) DO NOTHING");
        query.build().execute(&self.pool).await?;
        Ok(())
    }

    /// Delete samples older than `retention`. Returns the number removed.
    pub async fn prune(&self, retention: Duration) -> Result<u64, sqlx::Error> {
        let result = sqlx::query(
            "DELETE FROM stats_samples WHERE sampled_at < now() - make_interval(secs => $1)",
        )
        .bind(retention.as_secs_f64())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected())
    }

    /// Average samples in `[start, end)` into `bucket_secs`-wide buckets
    /// aligned to the unix epoch. Empty buckets are omitted.
    pub async fn query(
        &self,
        partition: Option<&str>,
        start: i64,
        end: i64,
        bucket_secs: i64,
    ) -> Result<Vec<StatsPoint>, sqlx::Error> {
        let rows: Vec<BucketRow> = sqlx::query_as(
            "SELECT \
                 (floor(extract(epoch FROM sampled_at) / $4) * $4)::bigint AS time, \
                 count(*)::bigint AS samples, \
                 avg(cpu_configured)::float8 AS cpu_configured, \
                 avg(cpu_allocated)::float8 AS cpu_allocated, \
                 avg(cpu_available)::float8 AS cpu_available, \
                 avg(cpu_unavailable)::float8 AS cpu_unavailable, \
                 avg(memory_total_mib)::float8 AS memory_total_mib, \
                 avg(memory_allocated_mib)::float8 AS memory_allocated_mib, \
                 avg(memory_unallocated_mib)::float8 AS memory_unallocated_mib, \
                 avg(memory_unavailable_mib)::float8 AS memory_unavailable_mib, \
                 avg(gpu_total)::float8 AS gpu_total, \
                 avg(gpu_allocated)::float8 AS gpu_allocated, \
                 avg(gpu_available)::float8 AS gpu_available, \
                 avg(gpu_unavailable)::float8 AS gpu_unavailable, \
                 avg(nodes_total)::float8 AS nodes_total, \
                 avg(nodes_down)::float8 AS nodes_down, \
                 avg(nodes_restricted)::float8 AS nodes_restricted, \
                 avg(jobs_running)::float8 AS jobs_running, \
                 avg(jobs_pending)::float8 AS jobs_pending \
             FROM stats_samples \
             WHERE partition = $1 \
               AND sampled_at >= to_timestamp($2) \
               AND sampled_at < to_timestamp($3) \
             GROUP BY 1 \
             ORDER BY 1",
        )
        .bind(partition.unwrap_or(CLUSTER_SCOPE))
        .bind(start as f64)
        .bind(end as f64)
        .bind(bucket_secs)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(BucketRow::into_point).collect())
    }
}

#[derive(sqlx::FromRow)]
struct BucketRow {
    time: i64,
    samples: i64,
    cpu_configured: f64,
    cpu_allocated: f64,
    cpu_available: f64,
    cpu_unavailable: f64,
    memory_total_mib: f64,
    memory_allocated_mib: f64,
    memory_unallocated_mib: f64,
    memory_unavailable_mib: f64,
    gpu_total: f64,
    gpu_allocated: f64,
    gpu_available: f64,
    gpu_unavailable: f64,
    nodes_total: f64,
    nodes_down: f64,
    nodes_restricted: f64,
    jobs_running: f64,
    jobs_pending: f64,
}

impl BucketRow {
    fn into_point(self) -> StatsPoint {
        StatsPoint {
            time: self.time,
            samples: u32::try_from(self.samples).unwrap_or(u32::MAX),
            cpu_configured: self.cpu_configured,
            cpu_allocated: self.cpu_allocated,
            cpu_available: self.cpu_available,
            cpu_unavailable: self.cpu_unavailable,
            memory_total_mib: self.memory_total_mib,
            memory_allocated_mib: self.memory_allocated_mib,
            memory_unallocated_mib: self.memory_unallocated_mib,
            memory_unavailable_mib: self.memory_unavailable_mib,
            gpu_total: self.gpu_total,
            gpu_allocated: self.gpu_allocated,
            gpu_available: self.gpu_available,
            gpu_unavailable: self.gpu_unavailable,
            nodes_total: self.nodes_total,
            nodes_down: self.nodes_down,
            nodes_restricted: self.nodes_restricted,
            jobs_running: self.jobs_running,
            jobs_pending: self.jobs_pending,
        }
    }
}

/// Periodically snapshots Slurm into [`StatsHistory`].
pub struct Sampler {
    pub slurm: Slurm,
    pub history: StatsHistory,
    pub interval: Duration,
    pub retention: Duration,
    pub stdout_limit: u64,
    pub policy: crate::snapshot_policy::Policy,
}

impl Sampler {
    /// Run forever. A failed tick is logged and skipped; the next one retries.
    pub async fn run(self) {
        let mut ticker = tokio::time::interval(self.interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut next_capture = tokio::time::Instant::now();
        loop {
            ticker.tick().await;
            let capture = tokio::time::Instant::now() >= next_capture;
            if capture {
                next_capture = tokio::time::Instant::now()
                    + Duration::from_secs(60 * u64::from(self.policy.interval_minutes));
            }
            if let Err(e) = self.tick(capture).await {
                eprintln!("[stats] sample failed: {e}");
            }
        }
    }

    async fn tick(&self, capture: bool) -> Result<(), Box<dyn std::error::Error>> {
        let sampled_at = SystemTime::now();
        let collect = |operation: &'static str| async move {
            let req = crate::slurmview::SchedulerReadRequest {
                operation: operation.into(),
                ..Default::default()
            };
            let result = crate::scheduler_read::collect_with_limit(
                self.slurm.parser(),
                &req,
                self.stdout_limit,
            )
            .await?;
            if result.exit_code != 0 {
                return Err(tonic::Status::unavailable(operation));
            }
            Ok(result.stdout)
        };
        let (node_json, job_output) = tokio::try_join!(
            collect("nodes"),
            collect(if capture {
                "jobRecords"
            } else {
                "activeJobRecords"
            })
        )?;
        let nodes = crate::slurm::parse_nodes(&node_json)?;
        let (records, jobs) = if capture {
            let records = crate::slurm::parse_job_records(&job_output)?;
            let jobs = records
                .iter()
                .map(crate::slurm::normalize_job)
                .collect::<Result<Vec<_>, _>>()?;
            (records, jobs)
        } else {
            let mut jobs = Vec::new();
            for row in job_output.lines().filter(|line| !line.trim().is_empty()) {
                let (state, partition) = row
                    .trim()
                    .split_once('|')
                    .ok_or("invalid squeue state/partition row")?;
                jobs.push(crate::slurmview::Job {
                    states: vec![state.trim().to_owned()],
                    partition: partition.trim().to_owned(),
                    ..Default::default()
                });
            }
            (Vec::new(), jobs)
        };
        drop(job_output);
        let partitions: BTreeSet<&str> = nodes
            .iter()
            .flat_map(|n| n.partitions.iter().map(String::as_str))
            .collect();

        let mut samples = vec![(CLUSTER_SCOPE.to_owned(), summarize(&nodes, &jobs))];
        for partition in partitions {
            let sample = summarize(
                nodes
                    .iter()
                    .filter(|n| n.partitions.iter().any(|p| p == partition)),
                jobs.iter().filter(|j| job_in_partition(j, partition)),
            );
            samples.push((partition.to_owned(), sample));
        }

        self.history.record(sampled_at, &samples).await?;
        let pruned = self.history.prune(self.retention).await?;
        if pruned > 0 {
            println!("[stats] pruned {pruned} samples past retention");
        }

        if capture {
            let (queue, partition_json) = tokio::try_join!(collect("jobs"), collect("partitions"))?;
            crate::slurm::parse_partitions(&partition_json)?;
            let mut details = serde_json::Map::new();
            for (job, mut raw) in jobs.iter().zip(records) {
                if let Some(fields) = raw.as_object_mut() {
                    fields.retain(|key, _| {
                        matches!(
                            key.as_str(),
                            "job_id"
                                | "array_job_id"
                                | "array_task_id"
                                | "partition"
                                | "name"
                                | "user_name"
                                | "qos"
                                | "account"
                                | "job_state"
                                | "state_reason"
                                | "time_limit"
                                | "submit_time"
                                | "eligible_time"
                                | "start_time"
                                | "end_time"
                                | "priority"
                                | "tasks"
                                | "cpus_per_task"
                                | "features"
                                | "resv_name"
                                | "wckey"
                                | "batch_host"
                                | "node_count"
                                | "nodes"
                                | "tres_req_str"
                                | "tres_alloc_str"
                                | "gres_detail"
                                | "command"
                                | "current_working_directory"
                                | "standard_output"
                                | "standard_error"
                                | "dependency"
                                | "exit_code"
                                | "derived_exit_code"
                                | "flags"
                                | "sched_nodes"
                                | "sched_nodelist"
                                | "req_nodes"
                                | "req_nodelist"
                                | "array_throttle"
                                | "min_memory_node"
                                | "min_memory_cpu"
                                | "min_memory_per_cpu"
                                | "min_memory_per_gpu"
                                | "num_nodes"
                                | "user_id"
                                | "begin_time"
                        )
                    });
                }
                details.insert(job.id.clone(), raw);
            }
            let summary = &samples[0].1;
            let usage = summary.cpu_allocated as f64 / summary.cpu_configured.max(1) as f64;
            let ms = sampled_at.duration_since(UNIX_EPOCH)?.as_millis() as i64;
            let mut tx = self.history.pool.begin().await?;
            sqlx::query("INSERT INTO dashboard_snapshots VALUES ($1,$2,$3,$4,$5::text::jsonb,$6)")
                .bind(ms)
                .bind(node_json)
                .bind(queue)
                .bind(partition_json)
                .bind(serde_json::to_string(&details)?)
                .bind(usage)
                .execute(&mut *tx)
                .await?;
            let day = 86_400_000_i64;
            let cutoff = ms - day * i64::from(self.policy.retention.days);
            let high = &self.policy.high_usage;
            sqlx::query("DELETE FROM dashboard_snapshots WHERE captured_ms < $1 AND (NOT $2 OR cpu_usage < $3 OR captured_ms < $4)")
            .bind(cutoff).bind(high.enabled).bind(high.min_cpu_allocation)
            .bind(ms - day * i64::from(high.retention_days)).execute(&mut *tx).await?;
            sqlx::query("DELETE FROM dashboard_snapshots WHERE captured_ms IN (
            SELECT captured_ms FROM (SELECT captured_ms, sum(pg_column_size(nodes)::bigint + pg_column_size(queue)
            + pg_column_size(partitions) + pg_column_size(details)) OVER (ORDER BY
            ($1 AND cpu_usage >= $2) DESC, captured_ms DESC) AS bytes FROM dashboard_snapshots) sized WHERE bytes > $3::bigint)")
            .bind(high.enabled).bind(high.min_cpu_allocation).bind(i64::from(self.policy.retention.max_storage_mi_b) << 20)
            .execute(&mut *tx).await?;
            tx.commit().await?;
        }
        Ok(())
    }
}

pub fn unix_now() -> i64 {
    unix_seconds_f64(SystemTime::now()) as i64
}

fn unix_seconds_f64(t: SystemTime) -> f64 {
    t.duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64())
}
