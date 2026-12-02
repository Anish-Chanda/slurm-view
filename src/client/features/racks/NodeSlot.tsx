import type { CSSProperties } from 'react';
import { nodeColorClass, nodeColorLabel, nodeColorStyle } from './rack-color.ts';
import type { ColorMode, LoadScale } from './rack-color.ts';
import { rackNodeStatus } from './rack-status.ts';
import type { TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

interface NodeSlotProps {
  node: TopologyNodeDto;
  colorMode: ColorMode;
  loadScale: LoadScale;
  // False when the node is excluded by the current search/filter.
  matches: boolean;
  // True when a search is active and this node matches it.
  highlighted: boolean;
  // True when this node is the one currently shown in the detail panel.
  active: boolean;
  // Fraction of the box's width this node occupies (1 inside a chassis
  // grid, where RackBox's CSS grid sizes the cell).
  widthFraction: number;
  // 1-based CSS grid cell inside a split chassis (RackBox.tsx); omitted
  // outside a grid.
  gridCell?: { column: number; row: number };
  // Rendered size of this node's face, so detail (vents, handles) is only
  // drawn where it has room to read as hardware instead of noise.
  faceWidthPx?: number;
  faceHeightPx?: number;
  // Hardware details (vents, handles, LED); off draws a plain block.
  details?: boolean;
  onSelect: (node: TopologyNodeDto) => void;
}

// Bezel vent slots: thin dark vertical slits.
const VENT_STYLE: CSSProperties = {
  backgroundImage: 'repeating-linear-gradient(90deg, rgba(15,23,42,0.45) 0 1px, transparent 1px 3px)',
};

// One rack bay: a physical node, clickable (or Enter/Space when focused)
// to open the fixed detail panel. Drawn as a flat server face, to match the
// 3-D view's hardware details without a metallic sheen: the solid
// status/load color is the casing, with vent slots, handles and a status
// LED. Every detail layer is
// `aria-hidden` and ignores the pointer; the button is the hit target.
function NodeSlot({
  node,
  colorMode,
  loadScale,
  matches,
  highlighted,
  active,
  widthFraction,
  gridCell,
  faceWidthPx = 0,
  faceHeightPx = 0,
  details = true,
  onSelect,
}: NodeSlotProps) {
  const powered = node.inSlurm && node.availability !== 'down';
  const showVents = details && faceHeightPx >= 9 && faceWidthPx >= 28;
  const showHandles = details && faceWidthPx >= 48;

  return (
    <button
      type="button"
      aria-label={`${node.name}: ${nodeColorLabel(node, colorMode, loadScale)}`}
      aria-pressed={active}
      data-status={rackNodeStatus(node)}
      style={{
        width: `${widthFraction * 100}%`,
        ...(gridCell ? { gridColumn: gridCell.column, gridRow: gridCell.row } : {}),
        ...nodeColorStyle(node, colorMode, loadScale),
      }}
      onClick={() => onSelect(node)}
      className={`relative block h-full overflow-hidden rounded-[2px] border border-slate-950/80 outline-none transition-[filter,opacity] hover:z-10 hover:brightness-110 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-900 ${nodeColorClass(node, colorMode)} ${matches ? '' : 'opacity-20 saturate-50'} ${highlighted ? 'ring-2 ring-sky-400 ring-offset-1 ring-offset-slate-900' : ''} ${active ? 'ring-2 ring-offset-1 ring-offset-slate-900 ring-white' : ''}`}
    >
      {showHandles ? (
        <>
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-[18%] left-[3px] w-[3px] rounded-full bg-black/25" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-[18%] right-[3px] w-[3px] rounded-full bg-black/25" />
        </>
      ) : null}

      {showVents ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-[24%] left-[16%] right-[30%] rounded-[1px]" style={VENT_STYLE} />
      ) : null}

      {/* Status LED: lit while the node is up, dark when down or not in Slurm. */}
      {details ? (
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[3px] right-[6px] h-[4px] w-[4px] rounded-full ${
          powered ? 'bg-white shadow-[0_0_4px_1px_rgba(255,255,255,0.85)]' : 'bg-slate-950/50'
        }`}
      />
      ) : null}
    </button>
  );
}

export { NodeSlot };
