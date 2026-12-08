CREATE TABLE dashboard_snapshots (
    captured_ms bigint PRIMARY KEY,
    nodes text NOT NULL,
    queue text NOT NULL,
    partitions text NOT NULL,
    details jsonb NOT NULL,
    cpu_usage double precision NOT NULL
);
