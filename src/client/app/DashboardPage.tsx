import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { selectSnapshot } from '../api/base.ts';
import { useSelectedSnapshot } from '../api/use-selected-snapshot.ts';
import { fetchUiSettings } from '../api/ui-settings.ts';
import { uiSettingsKeys } from '../api/query-keys.ts';
import { JobsSection } from '../features/jobs/JobsSection.tsx';
import { RacksSection } from '../features/racks/RacksSection.tsx';
import { SnapshotControls } from '../features/snapshot/SnapshotControls.tsx';
import { StatsDashboard } from '../features/stats/StatsDashboard.tsx';
import { Navbar } from '../components/Navbar.tsx';

function DashboardPage() {
  // Dashboard-wide: null is live, an ISO timestamp is a recorded capture
  // that every section (Resource Utilization, Node Status, Job Queue) shows
  // together. apiUrl() routes their fetches to /api/v1/history/:ms/...
  const snapshotAt = useSelectedSnapshot();
  const queryClient = useQueryClient();
  // Stats and topology key on the instant; jobs and partitions do not, so
  // drop their cached data rather than show live rows under a snapshot.
  function changeSnapshot(at: string | null): void {
    selectSnapshot(at);
    void queryClient.resetQueries({
      predicate: (query) => query.queryKey[0] !== 'ui-settings' && query.queryKey[0] !== 'history',
    });
  }
  const uiSettingsQuery = useQuery({
    queryKey: uiSettingsKeys.detail,
    queryFn: ({ signal }) => fetchUiSettings({ signal }),
    staleTime: Infinity,
  });
  const snapshotHistoryEnabled = uiSettingsQuery.data?.features?.snapshotHistory ?? false;

  return (
    <div className="min-h-screen bg-gray-100 font-sans text-gray-900">
      <Navbar
        actions={
          <div className="flex items-center gap-5 text-sm">
            <a href="#resource-utilization" className="transition hover:opacity-80">
              Resources
            </a>
            <a href="#node-status" className="transition hover:opacity-80">
              Nodes
            </a>
            <a href="#job-queue" className="transition hover:opacity-80">
              Queue
            </a>
            <Link to="/settings" className="transition hover:opacity-80">
              Settings
            </Link>
          </div>
        }
      />
      <main className="mx-auto max-w-[1800px] px-5 py-5">
        {snapshotHistoryEnabled || snapshotAt ? (
          <section className="mb-8 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <SnapshotControls
              at={snapshotAt}
              onChange={changeSnapshot}
              policy={uiSettingsQuery.data?.snapshots}
              showUsageChart={uiSettingsQuery.data?.features?.snapshotUsageChart ?? true}
            />
          </section>
        ) : null}
        <StatsDashboard snapshotAt={snapshotAt} />
        <RacksSection snapshotAt={snapshotAt} />
        <JobsSection />
      </main>
    </div>
  );
}

export { DashboardPage };
