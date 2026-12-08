// Shown by any section rendering historical data (Node Status, Resource
// Utilization) while the dashboard-wide History control
// (SnapshotControls.tsx, owned by DashboardPage.tsx) points at a recorded
// capture. One copy of the wording so the two sections don't drift.
function SnapshotBanner() {
  return (
    <p className="mb-4 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" role="status">
      Showing a historical snapshot, not live data.
    </p>
  );
}

export { SnapshotBanner };
