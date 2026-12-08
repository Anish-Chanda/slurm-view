import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { errorMessage } from '../../api/client.ts';
import { fetchTopology } from '../../api/topology.ts';
import { fetchUiSettings, updateUiSettings } from '../../api/ui-settings.ts';
import { topologyKeys, uiSettingsKeys } from '../../api/query-keys.ts';
import { ErrorPanel } from '../../components/ErrorPanel.tsx';
import { Navbar } from '../../components/Navbar.tsx';
import { EMPTY_DASHBOARD_SEARCH } from '../jobs/jobs-search.ts';
import type { RackTheme, UiSettingsResponse } from '../../../shared/api/v1/ui-settings.ts';
import { DEFAULT_RACK_THEME, RACK_THEME_LABELS } from '../racks/rack-theme.ts';

// Same bounds as the server's userWritableConfigSchema, checked here so a
// bad value is caught inline instead of as a failed save.
const MIN_RACKS_PER_ROW = 1;
const MAX_RACKS_PER_ROW = 20;

// Rack reordering works off the ids currently in the layout; ids the user
// previously saved that no longer exist (retired/renamed racks) are just
// dropped silently when this list loads — same "stale ids are fine"
// tolerance as the server schema.
function moveRackId(order: string[], index: number, direction: -1 | 1): string[] {
  const target = index + direction;
  if (target < 0 || target >= order.length) {
    return order;
  }
  const next = [...order];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

// A saved order, completed with every rack it doesn't mention (in layout
// order) and stripped of racks that no longer exist.
function resolveRackOrder(saved: string[], known: string[]): string[] {
  return [...saved.filter((id) => known.includes(id)), ...known.filter((id) => !saved.includes(id))];
}

interface EditableSettings {
  rackTheme: RackTheme;
  rackTopologyView: boolean;
  snapshotUsageChart: boolean;
  maxRacksPerRow: string;
  rackOrder: string[];
}

function fromServer(settings: UiSettingsResponse): EditableSettings {
  return {
    rackTheme: settings.rackTheme ?? DEFAULT_RACK_THEME,
    rackTopologyView: settings.features.rackTopologyView,
    snapshotUsageChart: settings.features.snapshotUsageChart ?? true,
    maxRacksPerRow: String(settings.topology.maxRacksPerRow),
    rackOrder: settings.topology.rackOrder,
  };
}

// A settings section: its heading and description sit outside the card
// (a left column on wide screens, above the card on narrow ones), and the
// card holds only that section's setting rows. Sections are separated by
// a divider, so each reads as its own group rather than as one more row.
function SettingsSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid gap-4 border-t border-gray-200 py-8 first:border-t-0 first:pt-2 md:grid-cols-3 md:gap-8">
      <div>
        <h2 id={headingId} className="text-base font-semibold text-gray-900">
          {title}
        </h2>
        <p className="mt-1 text-sm text-gray-600">{description}</p>
      </div>
      <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white shadow-sm md:col-span-2">{children}</div>
    </section>
  );
}

function SettingRow({
  label,
  description,
  htmlFor,
  disabled = false,
  children,
}: {
  label: string;
  description: ReactNode;
  htmlFor?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between ${disabled ? 'opacity-60' : ''}`}>
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="text-sm font-medium text-gray-900">
          {label}
        </label>
        <div className="mt-0.5 text-sm text-gray-600">{description}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const RACK_THEME_ORDER: RackTheme[] = ['hardware', 'flat', 'light'];

// A tiny picture of one rack in a theme: three node faces in a cabinet,
// so the choice is visible rather than described.
function RackThemePreview({ theme }: { theme: RackTheme }) {
  const dark = theme !== 'light';
  const faces = ['bg-emerald-500', 'bg-emerald-300', 'bg-slate-300'];
  return (
    <div
      aria-hidden="true"
      className={`flex h-20 items-center justify-center rounded-md ${dark ? 'bg-slate-900' : 'bg-slate-50'}`}
    >
      <div
        className={
          theme === 'light'
            ? 'flex w-16 flex-col gap-0 rounded border-2 border-emerald-500 bg-emerald-800 p-1'
            : 'flex w-16 flex-col gap-px rounded border border-slate-950 border-t-4 border-t-emerald-500 bg-slate-800 p-1'
        }
      >
        {faces.map((face, index) => (
          <div key={index} className={`relative h-3 border border-slate-950/70 ${face}`}>
            {theme === 'hardware' ? (
              <>
                <span
                  className="absolute inset-y-[25%] left-[16%] right-[30%]"
                  style={{ backgroundImage: 'repeating-linear-gradient(90deg, rgba(15,23,42,0.45) 0 1px, transparent 1px 3px)' }}
                />
                <span className="absolute bottom-[2px] right-[3px] h-[3px] w-[3px] rounded-full bg-white" />
              </>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// An on/off switch: a real checkbox (so labels, keyboard and forms work
// natively) drawn as a track and thumb.
function Switch({ id, checked, onChange, disabled = false }: { id: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <span className="relative inline-flex h-6 w-11 items-center">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className="h-6 w-11 rounded-full bg-gray-300 transition-colors peer-checked:bg-sky-600 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-500 peer-focus-visible:ring-offset-2"
      />
      <span
        aria-hidden="true"
        className="absolute left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5"
      />
    </span>
  );
}

function SettingsPage() {
  const queryClient = useQueryClient();
  const ids = { rackTheme: useId(), rackView: useId(), usageChart: useId(), rowWidth: useId(), rowWidthError: useId() };

  const uiSettingsQuery = useQuery({
    queryKey: uiSettingsKeys.detail,
    queryFn: ({ signal }) => fetchUiSettings({ signal }),
    staleTime: Infinity,
  });
  const topologyQuery = useQuery({
    queryKey: topologyKeys.detail,
    queryFn: ({ signal }) => fetchTopology({ signal }),
    staleTime: 15_000,
  });

  const [draft, setDraft] = useState<EditableSettings | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Seed the editable copy once, when the current settings first arrive. A
  // later background refetch (e.g. another tab's save) must not clobber
  // what the user is editing here.
  const seededRef = useRef(false);
  useEffect(() => {
    if (uiSettingsQuery.data && !seededRef.current) {
      seededRef.current = true;
      setDraft(fromServer(uiSettingsQuery.data));
    }
  }, [uiSettingsQuery.data]);

  const racks =
    topologyQuery.data?.pods.flatMap((pod) => pod.racks.map((rack) => ({ id: rack.id, label: rack.label, pod: pod.name }))) ?? [];
  const knownRackIds = racks.map((rack) => rack.id);
  const rackById = new Map(racks.map((rack) => [rack.id, rack]));

  function update(patch: Partial<EditableSettings>): void {
    setDraft((previous) => (previous === null ? previous : { ...previous, ...patch }));
    if (saveState !== 'saving') {
      setSaveState('idle');
    }
  }

  const saved = uiSettingsQuery.data !== undefined ? fromServer(uiSettingsQuery.data) : null;
  const orderedRackIds = draft !== null ? resolveRackOrder(draft.rackOrder, knownRackIds) : [];
  const savedOrderedRackIds = saved !== null ? resolveRackOrder(saved.rackOrder, knownRackIds) : [];

  const rowWidth = draft !== null ? Number(draft.maxRacksPerRow) : NaN;
  const rowWidthValid = Number.isInteger(rowWidth) && rowWidth >= MIN_RACKS_PER_ROW && rowWidth <= MAX_RACKS_PER_ROW;

  const dirty =
    draft !== null &&
    saved !== null &&
    (draft.rackTheme !== saved.rackTheme ||
      draft.rackTopologyView !== saved.rackTopologyView ||
      draft.snapshotUsageChart !== saved.snapshotUsageChart ||
      Number(draft.maxRacksPerRow) !== Number(saved.maxRacksPerRow) ||
      orderedRackIds.join('\u0000') !== savedOrderedRackIds.join('\u0000'));

  async function handleSave() {
    if (draft === null || !rowWidthValid) {
      return;
    }
    setSaveState('saving');
    setSaveError(null);
    try {
      const response = await updateUiSettings({
        rackTheme: draft.rackTheme,
        // Rack preferences only mean something once the site has a layout.
        ...(racks.length > 0 ? { topology: { maxRacksPerRow: rowWidth, rackOrder: orderedRackIds } } : {}),
        features: { rackTopologyView: draft.rackTopologyView, snapshotUsageChart: draft.snapshotUsageChart },
      });
      queryClient.setQueryData(uiSettingsKeys.detail, response);
      setDraft(fromServer(response));
      setSaveState('saved');
    } catch (error) {
      setSaveState('error');
      setSaveError(errorMessage(error));
    }
  }

  function handleDiscard() {
    if (saved === null) return;
    setDraft(saved);
    setSaveState('idle');
    setSaveError(null);
  }

  const snapshotHistoryOn = uiSettingsQuery.data?.features.snapshotHistory ?? false;
  const rackSettingsDisabled = draft !== null && !draft.rackTopologyView;

  return (
    <div className="min-h-screen bg-gray-100 font-sans text-gray-900">
      <Navbar />
      <main className="mx-auto max-w-[1040px] px-5 pb-28 pt-6">
        <Link
          to="/"
          search={EMPTY_DASHBOARD_SEARCH}
          className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to dashboard
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Display settings</h1>
        <p className="mt-1 text-sm text-gray-600">
          Your own preferences. They don&apos;t change what other people see, and they can&apos;t change the site&apos;s
          rack layout.
        </p>

        {uiSettingsQuery.isPending || draft === null ? (
          uiSettingsQuery.isError ? (
            <div className="mt-8">
              <ErrorPanel message={errorMessage(uiSettingsQuery.error)} onRetry={() => void uiSettingsQuery.refetch()} />
            </div>
          ) : (
            <div className="mt-8 h-48 w-full animate-pulse rounded-lg bg-gray-200" aria-busy="true" />
          )
        ) : (
          <div className="mt-8 border-t border-gray-200 pt-6">
            <SettingsSection title="Dashboard" description="Choose which parts of the dashboard you see.">
              <SettingRow
                label="Node Status section"
                htmlFor={ids.rackView}
                description="Racks and nodes in their physical positions, in 2-D or 3-D, with a detail panel per node."
              >
                <Switch id={ids.rackView} checked={draft.rackTopologyView} onChange={(value) => update({ rackTopologyView: value })} />
              </SettingRow>
              {snapshotHistoryOn ? (
                <SettingRow
                  label="Snapshot usage chart"
                  htmlFor={ids.usageChart}
                  description="A bar per snapshot in the History panel, taller when the cluster was busier. Click, drag or use the arrow keys on it to move between snapshots. When it's off, a plain slider is shown instead."
                >
                  <Switch
                    id={ids.usageChart}
                    checked={draft.snapshotUsageChart}
                    onChange={(value) => update({ snapshotUsageChart: value })}
                  />
                </SettingRow>
              ) : null}
            </SettingsSection>

            <SettingsSection title="Appearance" description="How racks and nodes are drawn in the Node Status section.">
              <div className={`px-5 py-4 ${rackSettingsDisabled ? 'opacity-60' : ''}`}>
                <p id={ids.rackTheme} className="text-sm font-medium text-gray-900">
                  Node style
                </p>
                <p className="mt-0.5 text-sm text-gray-600">
                  Applies to the 2-D view. The 3-D view is always a dark room; Hardware adds LED strips, vents and a
                  slight metallic finish there.
                </p>
                <div role="radiogroup" aria-labelledby={ids.rackTheme} className="mt-3 grid gap-3 sm:grid-cols-3">
                  {RACK_THEME_ORDER.map((theme) => {
                    const selected = draft.rackTheme === theme;
                    return (
                      <label
                        key={theme}
                        className={`cursor-pointer rounded-lg border p-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500 ${
                          selected ? 'border-sky-600 ring-1 ring-sky-600' : 'border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="rack-theme"
                          value={theme}
                          checked={selected}
                          disabled={rackSettingsDisabled}
                          onChange={() => update({ rackTheme: theme })}
                          className="sr-only"
                        />
                        <RackThemePreview theme={theme} />
                        <span className="mt-2 block text-sm font-medium text-gray-900">{RACK_THEME_LABELS[theme].label}</span>
                        <span className="mt-0.5 block text-xs text-gray-600">{RACK_THEME_LABELS[theme].description}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </SettingsSection>

            <SettingsSection
              title="Rack layout"
              description={
                rackSettingsDisabled
                  ? 'These apply to the Node Status section, which is turned off above.'
                  : 'How racks are arranged in the 2-D Node Status view.'
              }
            >
              <SettingRow
                label="Racks per row"
                htmlFor={ids.rowWidth}
                disabled={rackSettingsDisabled}
                description={
                  <>
                    Racks shown side by side before wrapping to a new row ({MIN_RACKS_PER_ROW}–{MAX_RACKS_PER_ROW}).
                    {!rowWidthValid ? (
                      <span id={ids.rowWidthError} className="mt-1 block font-medium text-red-700">
                        Enter a whole number from {MIN_RACKS_PER_ROW} to {MAX_RACKS_PER_ROW}.
                      </span>
                    ) : null}
                  </>
                }
              >
                <input
                  id={ids.rowWidth}
                  type="number"
                  inputMode="numeric"
                  min={MIN_RACKS_PER_ROW}
                  max={MAX_RACKS_PER_ROW}
                  value={draft.maxRacksPerRow}
                  disabled={rackSettingsDisabled}
                  aria-invalid={!rowWidthValid}
                  aria-describedby={!rowWidthValid ? ids.rowWidthError : undefined}
                  onChange={(event) => update({ maxRacksPerRow: event.target.value })}
                  className={`w-20 rounded-md border px-2 py-1 text-sm ${rowWidthValid ? 'border-gray-300' : 'border-red-500'}`}
                />
              </SettingRow>

              <div className={`px-5 py-4 ${rackSettingsDisabled ? 'opacity-60' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-gray-900">Rack order</p>
                    <p className="mt-0.5 text-sm text-gray-600">The order racks appear in, within each pod and in the combined view.</p>
                  </div>
                  {draft.rackOrder.length > 0 ? (
                    <button
                      type="button"
                      disabled={rackSettingsDisabled}
                      onClick={() => update({ rackOrder: [] })}
                      className="rounded-md border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed"
                    >
                      Reset to layout order
                    </button>
                  ) : null}
                </div>
                {topologyQuery.isPending ? (
                  <div className="mt-3 h-24 w-full animate-pulse rounded bg-gray-100" aria-busy="true" />
                ) : topologyQuery.isError ? (
                  <p className="mt-3 text-sm text-red-700">Couldn&apos;t load the rack layout, so racks can&apos;t be reordered right now.</p>
                ) : orderedRackIds.length === 0 ? (
                  <p className="mt-3 text-sm text-gray-500">This site has no rack layout configured.</p>
                ) : (
                  <ol className="mt-3 max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-200">
                    {orderedRackIds.map((rackId, index) => {
                      const rack = rackById.get(rackId);
                      const name = rack?.label ?? rackId;
                      return (
                        <li key={rackId} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                          <span className="w-6 text-right tabular-nums text-gray-400">{index + 1}</span>
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-mono font-medium text-gray-900">{name}</span>
                            {rack !== undefined ? <span className="ml-2 text-xs text-gray-500">{rack.pod} pod</span> : null}
                          </span>
                          <span className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => update({ rackOrder: moveRackId(orderedRackIds, index, -1) })}
                              disabled={rackSettingsDisabled || index === 0}
                              aria-label={`Move ${name} up`}
                              className="rounded p-1 text-gray-600 hover:bg-gray-100 disabled:opacity-30"
                            >
                              <ChevronUp className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => update({ rackOrder: moveRackId(orderedRackIds, index, 1) })}
                              disabled={rackSettingsDisabled || index === orderedRackIds.length - 1}
                              aria-label={`Move ${name} down`}
                              className="rounded p-1 text-gray-600 hover:bg-gray-100 disabled:opacity-30"
                            >
                              <ChevronDown className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </SettingsSection>
          </div>
        )}
      </main>

      {draft !== null ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-3 px-5 py-3">
            <p className="text-sm" role="status" aria-live="polite">
              {saveState === 'error' ? (
                <span className="text-red-700">Couldn&apos;t save: {saveError}</span>
              ) : saveState === 'saving' ? (
                <span className="text-gray-600">Saving…</span>
              ) : dirty ? (
                <span className="font-medium text-amber-700">You have unsaved changes</span>
              ) : saveState === 'saved' ? (
                <span className="text-emerald-700">All changes saved</span>
              ) : (
                <span className="text-gray-500">No changes</span>
              )}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDiscard}
                disabled={!dirty || saveState === 'saving'}
                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Discard changes
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!dirty || !rowWidthValid || saveState === 'saving'}
                className="rounded-md bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saveState === 'saving' ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export { SettingsPage };
