import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../api/client.ts';
import { fetchUiSettings } from '../../api/ui-settings.ts';
import { uiSettingsKeys } from '../../api/query-keys.ts';
import { ErrorPanel } from '../../components/ErrorPanel.tsx';
import { RefreshWarning } from '../../components/RefreshWarning.tsx';
import { SnapshotBanner } from '../snapshot/SnapshotBanner.tsx';
import { useTopologyData } from '../snapshot/use-topology-data.ts';
import { PodView } from './PodView.tsx';

function RacksSkeleton() {
  return (
    <div className="flex items-center justify-center p-8" aria-busy="true" aria-label="Loading rack layout">
      <div className="h-48 w-full max-w-3xl animate-pulse rounded-lg bg-gray-200" />
    </div>
  );
}

interface RacksSectionProps {
  // Dashboard-wide selection from DashboardPage.tsx's SnapshotControls —
  // null is live. This component doesn't fetch or synthesize anything
  // itself; useTopologyData() (the data layer) resolves what `at` means
  // and hands back a plain query-shaped result to render.
  snapshotAt: string | null;
}

// Data-fetching shell: holds the topology and ui-settings queries and the
// page-level header (title, last-updated, error/warning banners). All of
// the view's own interaction state (search, filters, color mode, density,
// tabs, combined view, fullscreen) lives in PodView.tsx instead — this
// component doesn't need to know about any of it.
function RacksSection({ snapshotAt }: RacksSectionProps) {
  // Per-user row-width and rack-order preferences, set on the Settings page
  // (client/features/settings/SettingsPage.tsx). Same query key and query
  // client as that page and the Navbar, so a save there is reflected here
  // immediately via the shared React Query cache — no refetch needed.
  const uiSettingsQuery = useQuery({
    queryKey: uiSettingsKeys.detail,
    queryFn: ({ signal }) => fetchUiSettings({ signal }),
    staleTime: Infinity,
  });
  const maxRacksPerRow = uiSettingsQuery.data?.topology?.maxRacksPerRow;
  const rackOrder = uiSettingsQuery.data?.topology?.rackOrder;
  // Default to shown while settings are still loading (matches the config
  // default of `true`), so a normal page load doesn't flash the section
  // and then hide it.
  const rackTopologyViewEnabled = uiSettingsQuery.data?.features?.rackTopologyView ?? true;

  const topology = useTopologyData(snapshotAt, { enabled: rackTopologyViewEnabled });

  if (!rackTopologyViewEnabled) {
    return null;
  }

  if (topology.data === undefined) {
    if (topology.isPending) {
      return (
        <div id="node-status" className="mb-12 scroll-mt-24">
          <h2 className="mb-6 text-2xl font-semibold">Node Status</h2>
          <RacksSkeleton />
        </div>
      );
    }
    return (
      <div id="node-status" className="mb-12 scroll-mt-24">
        <h2 className="mb-6 text-2xl font-semibold">Node Status</h2>
        <ErrorPanel message={errorMessage(topology.error)} onRetry={topology.refetch} />
      </div>
    );
  }

  const isSnapshot = snapshotAt !== null;

  return (
    <div id="node-status" className="mb-12 scroll-mt-24">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-semibold">Node Status</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
          {topology.isFetching ? <span aria-live="polite">Refreshing…</span> : null}
          <span>
            {isSnapshot ? 'Snapshot of' : 'Last updated:'}{' '}
            {isSnapshot
              ? new Date(topology.data.updatedAt).toLocaleString()
              : new Date(topology.data.updatedAt).toLocaleTimeString()}
          </span>
        </div>
      </div>

      {isSnapshot ? <SnapshotBanner /> : null}

      {topology.isError ? (
        <div className="mb-4">
          <RefreshWarning
            message="Showing the previous node layout because the latest refresh failed."
            onRetry={topology.refetch}
          />
        </div>
      ) : null}

      {!topology.data.configured ? (
        <p className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" role="status">
          No rack layout is configured for this site, so nodes are shown as a flat list
          rather than their physical positions.
        </p>
      ) : null}

      <PodView
        topology={topology.data}
        maxRacksPerRow={maxRacksPerRow}
        rackOrder={rackOrder}
        rackTheme={uiSettingsQuery.data?.rackTheme}
      />
    </div>
  );
}

export { RacksSection };
