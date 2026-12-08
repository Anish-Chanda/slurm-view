import { NodeSlot } from './NodeSlot.tsx';
import type { ColorMode, LoadScale } from './rack-color.ts';
import { nodeMatches } from './rack-filters.ts';
import type { RackFilters } from './rack-filters.ts';
import type { TopologyBoxDto, TopologyNodeDto } from '../../../shared/api/v1/topology.ts';

interface RackBoxProps {
  box: TopologyBoxDto;
  colorMode: ColorMode;
  loadScale: LoadScale;
  search: string;
  filters: RackFilters;
  activeNode: TopologyNodeDto | null;
  onSelect: (node: TopologyNodeDto) => void;
  // Rendered size of one rack unit and of the rack's bay, so each node's
  // face knows how much room it has for detail (NodeSlot.tsx).
  unitHeightPx?: number;
  bayWidthPx?: number;
  // Draw node faces as hardware (RackThemeTokens.details).
  details?: boolean;
}

// One physical box (one line in topology.yaml): a single node, or several
// sharing the box when the layout entry is a hostlist. The box's face is
// split `columns` x `rows` (TopologyBoxDto): a 2U Quad is two 1U-tall rows,
// each cut in half, with nodes filling the bottom row first, left to
// right — the same order the 3-D view uses (layout-3d.ts's chassisSlot).
function RackBox({ box, colorMode, loadScale, search, filters, activeNode, onSelect, unitHeightPx = 0, bayWidthPx = 0, details = true }: RackBoxProps) {
  const searching = search.trim() !== '';
  const faceWidthPx = bayWidthPx / box.columns;
  const faceHeightPx = (box.height * unitHeightPx) / box.rows;
  return (
    <div
      className="grid h-full w-full gap-px"
      style={{
        gridTemplateColumns: `repeat(${box.columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${box.rows}, minmax(0, 1fr))`,
      }}
    >
      {box.nodes.map((node, index) => (
        <NodeSlot
          key={node.name}
          node={node}
          colorMode={colorMode}
          loadScale={loadScale}
          widthFraction={1}
          gridCell={{ column: (index % box.columns) + 1, row: box.rows - Math.floor(index / box.columns) }}
          faceWidthPx={faceWidthPx}
          faceHeightPx={faceHeightPx}
          details={details}
          matches={nodeMatches(node, search, filters)}
          highlighted={searching && nodeMatches(node, search, filters)}
          // Compared by name, not reference: a poll replaces the whole
          // response object, so the previously selected node is a new
          // object on every refresh even when nothing about it changed.
          active={node.name === activeNode?.name}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

export { RackBox };
