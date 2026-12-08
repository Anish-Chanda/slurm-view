pub mod slurmview {
    tonic::include_proto!("slurmview");
}

pub mod cache;
pub mod history;
pub mod service;
pub mod slurm;
pub mod stats;
pub mod scheduler_read;
pub mod snapshot_policy;
