use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub interval_minutes: u32,
    pub retention: Retention,
    pub high_usage: HighUsage,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Retention {
    pub days: u32,
    #[serde(rename = "maxStorageMiB")]
    pub max_storage_mi_b: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HighUsage {
    pub enabled: bool,
    pub min_cpu_allocation: f64,
    pub retention_days: u32,
}

impl Policy {
    pub fn load() -> anyhow::Result<Self> {
        #[derive(Deserialize)]
        struct Config {
            snapshots: Policy,
        }
        let contents = match std::env::var_os("SLURMVIEW_CONFIG") {
            Some(path) => std::fs::read_to_string(path)?,
            None => include_str!("../../../config.d/default.yaml").to_owned(),
        };
        let policy = serde_yaml::from_str::<Config>(&contents)?.snapshots;
        anyhow::ensure!(
            policy.interval_minutes > 0
                && policy.retention.days > 0
                && policy.retention.max_storage_mi_b > 0
                && (0.0..=1.0).contains(&policy.high_usage.min_cpu_allocation),
            "invalid snapshots policy"
        );
        Ok(policy)
    }
}
