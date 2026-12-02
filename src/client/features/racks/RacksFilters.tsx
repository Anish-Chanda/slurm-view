import { useId } from 'react';
import type { ColorMode } from './rack-color.ts';
import type { RackDensity } from './rack-density.ts';
import { RACK_NODE_STATUSES, RACK_NODE_STATUS_LABELS } from './rack-status.ts';
import { DEFAULT_RACK_FILTERS } from './rack-filters.ts';
import type { RackFilters, StatusFilter } from './rack-filters.ts';

interface RacksFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  filters: RackFilters;
  onFiltersChange: (filters: RackFilters) => void;
  partitions: string[];
  colorMode: ColorMode;
  onColorModeChange: (mode: ColorMode) => void;
  density: RackDensity;
  onDensityChange: (density: RackDensity) => void;
}

// A vertical stack for the rack view's sidebar (RacksGrid.tsx and the 3-D
// scene's floating panel), in two groups: "Find nodes" narrows what is
// highlighted, "Display" changes how the racks are drawn. There's only one
// caller, so this doesn't take an orientation prop; if a horizontal layout
// is ever needed elsewhere, that's a reason to add one back, not to guess at
// it now.
//
// Search dims non-matching nodes rather than removing them, so rack
// positions stay put (decision recorded in milestone-3d-view.md).
const FIELD_CLASS = 'mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900';
const LABEL_CLASS = 'flex flex-col text-xs font-medium text-gray-600';
const GROUP_HEADING_CLASS = 'text-[11px] font-semibold uppercase tracking-wide text-gray-500';

function RacksFilters({
  search,
  onSearchChange,
  filters,
  onFiltersChange,
  partitions,
  colorMode,
  onColorModeChange,
  density,
  onDensityChange,
}: RacksFiltersProps) {
  const filtering = search.trim() !== '' || filters.status !== 'all' || filters.partition !== 'all';
  const findId = useId();
  const displayId = useId();
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-labelledby={findId} className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h4 id={findId} className={GROUP_HEADING_CLASS}>
            Find nodes
          </h4>
          {filtering ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                onFiltersChange(DEFAULT_RACK_FILTERS);
              }}
              className="text-xs font-medium text-sky-700 hover:underline"
            >
              Clear
            </button>
          ) : null}
        </div>
        <label className={LABEL_CLASS}>
          Search node
          <input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="e.g. nova22-1"
            className={FIELD_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Status
          <select
            value={filters.status}
            onChange={(event) => onFiltersChange({ ...filters, status: event.target.value as StatusFilter })}
            className={FIELD_CLASS}
          >
            <option value="all">All statuses</option>
            {RACK_NODE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {RACK_NODE_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL_CLASS}>
          Partition
          <select
            value={filters.partition}
            onChange={(event) => onFiltersChange({ ...filters, partition: event.target.value })}
            className={FIELD_CLASS}
          >
            <option value="all">All partitions</option>
            {partitions.map((partition) => (
              <option key={partition} value={partition}>
                {partition}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div role="group" aria-labelledby={displayId} className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
        <h4 id={displayId} className={GROUP_HEADING_CLASS}>
          Display
        </h4>
        <label className={LABEL_CLASS}>
          Color by
          <select
            value={colorMode}
            onChange={(event) => onColorModeChange(event.target.value as ColorMode)}
            className={FIELD_CLASS}
          >
            <option value="status">Status</option>
            <option value="load">CPU load</option>
          </select>
        </label>
        <label className={LABEL_CLASS}>
          Rack scale
          <select
            value={density}
            onChange={(event) => onDensityChange(event.target.value as RackDensity)}
            className={FIELD_CLASS}
          >
            <option value="compact">Compact (occupied units only)</option>
            <option value="full">Full height</option>
          </select>
        </label>
      </div>
    </div>
  );
}

export { RacksFilters };
