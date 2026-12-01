// Shown by any section rendering synthesized historical data (Node Status,
// Resource Utilization) while the dashboard-wide snapshot selector
// (SnapshotControls.tsx, owned by DashboardPage.tsx) points at a past
// instant. One copy of the wording so the two sections don't drift.
function SnapshotBanner() {
  return (
    <p className="mb-4 rounded border border-sky-300 bg-sky-50 p-3 text-sm text-sky-800" role="status">
      Showing a historical snapshot, not live data. There is no snapshot history store yet — this is
      dummy data synthesized in the browser for demo purposes. See docs/meeting5.md.
    </p>
  );
}

export { SnapshotBanner };
