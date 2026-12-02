import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { selectSnapshot, selectedSnapshot } from '../api/base.ts';
import { fetchUiSettings } from '../api/ui-settings.ts';
import { uiSettingsKeys } from '../api/query-keys.ts';
import { JobsSection } from '../features/jobs/JobsSection.tsx';
import { RacksSection } from '../features/racks/RacksSection.tsx';
import { SnapshotControls } from '../features/snapshot/SnapshotControls.tsx';
import { StatsDashboard } from '../features/stats/StatsDashboard.tsx';
import { Navbar } from '../components/Navbar.tsx';

function DashboardPage() {
  const snapshotAt = selectedSnapshot();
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
              onChange={selectSnapshot}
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
