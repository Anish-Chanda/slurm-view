import type { CSSProperties } from 'react';
import { RackBox } from './RackBox.tsx';
import { RACK_HARDWARE_BG_CLASSES, RACK_HARDWARE_BORDER_CLASSES, rackHardwareKind } from './rack-color.ts';
import type { ColorMode, LoadScale } from './rack-color.ts';
import type { RackDensity } from './rack-density.ts';
import { RACK_WIDTH_PX, UNIT_HEIGHT_PX } from './rack-density.ts';
import { buildRackSegments, compactSegments, occupiedRange } from './rack-layout.ts';
import type { RackFilters } from './rack-filters.ts';
import type { RackThemeTokens } from './rack-theme.ts';
import type { TopologyNodeDto, TopologyRackDto } from '../../../shared/api/v1/topology.ts';

interface RackColumnProps {
  rack: TopologyRackDto;
  rackHeight: number;
  density: RackDensity;
  colorMode: ColorMode;
  loadScale: LoadScale;
  search: string;
  filters: RackFilters;
  activeNode: TopologyNodeDto | null;
  onSelect: (node: TopologyNodeDto) => void;
  // Set only in the combined view, where racks from several pods sit side
  // by side and the pod name disambiguates them (the single-pod view's own
  // tab/heading already does this, so it's redundant there).
  podName?: string;
  theme: RackThemeTokens;
}

// One physical rack: boxes stacked bottom-up by unit position, with empty
// runs filled in as single merged blocks so it reads as a continuous
// enclosure. "full" density draws every rack to the full rackHeight, so
// racks in a pod share one scale; "compact" trims to just the occupied
// span (see rack-layout.ts's occupiedRange), draws at a smaller unit
// size (rack-density.ts), and collapses any internal empty run taller
// than 1U down to 1U while leaving existing 1U gaps alone (Meeting 5's
// compaction rule — see rack-layout.ts's compactSegments). Drawn as flat
// hardware, to match the 3-D view: a solid cabinet with a GPU/CPU-tinted
// top strip, rails with a mounting hole per unit, blanking panels in empty
// units, and server faces (NodeSlot.tsx) in the occupied ones. `shrink-0` so it
// holds its width in the pod's horizontal-scrolling strip (see
// RacksGrid.tsx) — deliberately no scroll-snap there, since mandatory
// snapping across many wide racks fights scroll momentum and feels laggy
// rather than smooth.
// Top accent strip by hardware kind, the same tint as the 3-D frames.
const KIND_ACCENT_CLASSES: Record<ReturnType<typeof rackHardwareKind>, string> = {
  gpu: 'border-t-emerald-500',
  cpu: 'border-t-sky-500',
};

function railStyle(unitHeightPx: number): CSSProperties {
  // One mounting hole per rack unit, centered in the rail.
  return {
    backgroundImage: 'radial-gradient(circle, rgba(148,163,184,0.55) 1px, transparent 1.4px)',
    backgroundSize: `100% ${unitHeightPx}px`,
    backgroundPosition: 'center',
  };
}

function blankingPanelStyle(unitHeightPx: number): CSSProperties {
  // A faint seam between blanking plates, one per unit.
  return {
    backgroundImage: 'linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)',
    backgroundSize: `100% ${unitHeightPx}px`,
  };
}

function RackColumn({ rack, rackHeight, density, colorMode, loadScale, search, filters, activeNode, onSelect, podName, theme }: RackColumnProps) {
  const range = density === 'compact' ? occupiedRange(rack.boxes) ?? { start: 1, end: rackHeight } : { start: 1, end: rackHeight };
  // Segments come back bottom-up (unit 1 first); the rack's physical top is
  // its highest unit, so render in reverse for a top-down DOM order.
  const rawSegments = buildRackSegments(rack.boxes, range);
  const segments = [...(density === 'compact' ? compactSegments(rawSegments) : rawSegments)].reverse();
  const unitHeightPx = UNIT_HEIGHT_PX[density];
  const bayWidthPx = RACK_WIDTH_PX[density];
  const kind = rackHardwareKind(rack);
  // The "classic" cabinet is the original look (Light theme): a kind-tinted
  // border and fill, thin rails, dashed empty units. "hardware" and "flat"
  // share a solid dark cabinet with a kind-tinted top strip; only
  // "hardware" adds rail holes and blanking-panel seams.
  const classic = theme.cabinet === 'classic';
  const detailed = theme.cabinet === 'hardware';
  const cabinetClass = classic
    ? `rounded-md border-2 p-1 ${RACK_HARDWARE_BORDER_CLASSES[kind]}`
    : `rounded-md border border-slate-950 border-t-4 bg-slate-800 p-1.5 ${KIND_ACCENT_CLASSES[kind]}`;
  const railClass = classic ? 'w-1 shrink-0 bg-slate-950' : 'w-2 shrink-0 rounded-sm bg-slate-950';
  const rail = detailed ? railStyle(unitHeightPx) : undefined;
  return (
    <figure className="flex shrink-0 flex-col items-center gap-0">
      {podName !== undefined ? (
        <span className={`mb-1 text-[11px] font-medium uppercase tracking-wide ${theme.muted}`}>{podName}</span>
      ) : null}
      <figcaption className="mb-1.5 flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-3 py-0.5 text-xs font-semibold tracking-wide text-slate-100 shadow">
        {rack.label}
        {density === 'compact' ? (
          <span className="font-normal text-slate-400">
            U{range.start}–U{range.end}
          </span>
        ) : null}
      </figcaption>
      <div
        className={`flex gap-1 ${cabinetClass}`}
        role="list"
        aria-label={`Rack ${rack.label}`}
      >
        <div className={railClass} style={rail} aria-hidden="true" />
        <div
          className={`flex flex-col ${classic ? '' : 'gap-px rounded-sm bg-slate-950 p-px'}`}
          style={{ width: bayWidthPx }}
        >
          {segments.map((segment) =>
            segment.kind === 'box' ? (
              <div key={segment.box.u} role="listitem" style={{ height: segment.box.height * unitHeightPx }}>
                <RackBox
                  box={segment.box}
                  colorMode={colorMode}
                  loadScale={loadScale}
                  search={search}
                  filters={filters}
                  activeNode={activeNode}
                  onSelect={onSelect}
                  unitHeightPx={unitHeightPx}
                  bayWidthPx={bayWidthPx}
                  details={theme.details}
                />
              </div>
            ) : (
              <div
                key={`empty-${segment.u}`}
                aria-hidden="true"
                className={
                  classic ? `border border-dashed border-slate-700/60 ${RACK_HARDWARE_BG_CLASSES[kind]}` : 'rounded-[1px] bg-slate-800/90'
                }
                style={{ height: segment.height * unitHeightPx, ...(detailed ? blankingPanelStyle(unitHeightPx) : {}) }}
              />
            ),
          )}
        </div>
        <div className={railClass} style={rail} aria-hidden="true" />
      </div>
    </figure>
  );
}

export { RackColumn };
