import { Maximize2, Minimize2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitLayout } from './rack-fit.ts';
import type { RackThemeTokens } from './rack-theme.ts';
import type { FitResult } from './rack-fit.ts';
import type { ReactNode } from 'react';
import { Legend } from './Legend.tsx';
import { NodeDetailPanel } from './NodeDetailPanel.tsx';
import { RackColumn } from './RackColumn.tsx';
import type { ColorMode, LoadScale } from './rack-color.ts';
import { nodeColorClass, nodeColorLabel, nodeColorStyle } from './rack-color.ts';
import type { RackDensity } from './rack-density.ts';
import { RacksFilters } from './RacksFilters.tsx';
import { nodeMatches } from './rack-filters.ts';
import type { RackFilters } from './rack-filters.ts';
import type { TopologyNodeDto, TopologyRackDto } from '../../../shared/api/v1/topology.ts';

interface RacksGridRack {
  rack: TopologyRackDto;
  // Shown as a small badge above the rack id. Set in the combined view,
  // where racks from several pods sit side by side; omitted in a
  // single-pod view, where this component's own `title` already names the
  // pod.
  podName?: string;
}

// The 2-D canvas is the same dark "room" as the 3-D scene, with a faint
// dotted floor grid — a cue that this area is a spatial layout, not a
// list. A 20px pitch roughly matches RackColumn's node-box grain.
const DOTTED_GRID_STYLE = {
  backgroundImage: 'radial-gradient(circle, rgba(148,163,184,0.16) 1.5px, transparent 1.5px)',
  backgroundSize: '20px 20px',
};

const RACK_GAP_PX = 16; // the layout's `gap-4`
// Space kept free below the layout when fitting to the screen (the
// canvas's own bottom padding plus a little air).
const FIT_BOTTOM_MARGIN_PX = 32;

// Measures the racks as rendered (all share one width; heights vary) and
// the space they have, then lets rack-fit.ts pick racks per row and a
// scale. With `fitToScreen`, the height available is what's left of the
// viewport (or of the fullscreen canvas) below the canvas header, as if
// the canvas were scrolled to the top of the screen, which is where it is
// when you look at it, so every rack is visible without scrolling; without it, only the width constrains and nothing is
// scaled. Re-measured on resize. Null until measured (and in jsdom, which
// has no layout), meaning "use the racks-per-row setting as is".
function useRackFit(
  layoutRef: { current: HTMLDivElement | null },
  canvasRef: { current: HTMLDivElement | null },
  options: { maxColumns: number | undefined; fitToScreen: boolean; isFullscreen: boolean },
  deps: unknown[],
): FitResult | null {
  const { maxColumns, fitToScreen, isFullscreen } = options;
  const [fit, setFit] = useState<FitResult | null>(null);
  useLayoutEffect(() => {
    const layout = layoutRef.current;
    const area = layout?.parentElement?.parentElement;
    if (!layout || !area || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    function measure() {
      const racks = Array.from(layout!.children) as HTMLElement[];
      const rackWidth = racks[0]?.offsetWidth ?? 0;
      const availableWidth = area!.clientWidth;
      if (rackWidth <= 0 || availableWidth <= 0) {
        setFit(null);
        return;
      }
      let availableHeight: number | null = null;
      const canvas = canvasRef.current;
      if (fitToScreen && canvas) {
        const headerHeight = area!.getBoundingClientRect().top - canvas.getBoundingClientRect().top;
        const screenHeight = isFullscreen ? canvas.clientHeight : window.innerHeight;
        availableHeight = Math.max(160, screenHeight - headerHeight - FIT_BOTTOM_MARGIN_PX);
      }
      const next = fitLayout({
          rackWidth,
          rackHeights: racks.map((rack) => rack.offsetHeight),
          gap: RACK_GAP_PX,
          availableWidth,
          availableHeight,
          maxColumns,
        });
      setFit((previous) =>
        previous !== null &&
        previous.columns === next.columns &&
        Math.abs(previous.scale - next.scale) < 0.005 &&
        previous.width === next.width &&
        previous.height === next.height
          ? previous
          : next,
      );
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutRef, canvasRef, maxColumns, fitToScreen, isFullscreen, ...deps]);
  return fit;
}

// Everything RacksGrid needs that ISN'T specific to which racks/nodes it's
// showing: the filter/color/density state and callbacks, plus the
// legend/selection/detail-panel wiring. Factored out so PodView.tsx — which
// computes `racks` and `title` for whichever tab is active (a pod, the
// combined cross-pod view, or Unplaced) — can take `RacksGridControlsProps`
// and forward it with a single `{...controls}` instead of listing it all
// inline.
interface RacksGridControlsProps {
  density: RackDensity;
  onDensityChange: (density: RackDensity) => void;
  colorMode: ColorMode;
  onColorModeChange: (mode: ColorMode) => void;
  // Thresholds + step count the load color mode grades `cpuLoadRatio`
  // against (from `TopologyResponse.loadThresholds`/`loadGradientSteps`).
  loadScale: LoadScale;
  search: string;
  onSearchChange: (value: string) => void;
  filters: RackFilters;
  onFiltersChange: (filters: RackFilters) => void;
  partitions: string[];

  // Legend counts are topology-wide (every node, not just the ones in this
  // particular rack/flat view), matching the pre-refactor behavior where
  // the legend sat outside any single pod's content.
  legendNodes: TopologyNodeDto[];
  activeNode: TopologyNodeDto | null;
  onSelect: (node: TopologyNodeDto) => void;
  onCloseDetail: () => void;
  // The viewer's rack look (rack-theme.ts).
  theme: RackThemeTokens;
}

interface RacksGridProps extends RacksGridControlsProps {
  // Heading shown above the content, inside the same fullscreen-able box
  // (e.g. "Compute pod (12 racks)", "All pods, combined (19 racks)",
  // "Unplaced nodes") — PodView.tsx computes this per active tab.
  title: string;
  // Rack-elevation mode when non-empty. When empty, `flatNodes` renders
  // instead as a dense button grid — used for the Unplaced-only tab and
  // the "no layout configured" fallback, where there's nothing to draw as
  // racks but the same filters/legend/detail/fullscreen shell still
  // applies.
  racks: RacksGridRack[];
  flatNodes?: TopologyNodeDto[];
  flatNodesDescription?: string;
  rackHeight: number;
  // The user's saved "racks per row" preference (ui-settings'
  // topology.maxRacksPerRow), as a maximum: the view shows
  // min(maxRacksPerRow, racks that fit) per row, as a CSS Grid of that
  // many `max-content` columns (see useRackFit). Without it, racks
  // simply wrap.
  maxRacksPerRow?: number;
  // The pod/combined/unplaced tablist (PodView.tsx), rendered inside the
  // canvas above the title so switching tabs — including into and out of
  // the combined view — doesn't require leaving it, and this one RacksGrid
  // instance (and its fullscreen state) survives every tab switch.
  tabsSlot?: ReactNode;
  // The 2-D/3-D switch (PodView.tsx), shown beside the fullscreen button so
  // every control that acts on the whole canvas sits in one place.
  viewToggle?: ReactNode;
}

// The rack elevation (or flat node grid), its own fullscreen toggle, and
// its filter/legend/detail sidebar, all as one self-contained unit. This
// used to be three separate pieces — RacksSection's always-visible
// horizontal filter bar, and two near-identical wrapper components
// (RacksTabs, CombinedRacksView) each rebuilding the same grid + sticky
// detail column — which made "let this one view go fullscreen" awkward:
// there was no single element that was just "the rack view" to expand.
// Folding the filters and the fullscreen toggle into this component means
// switching pod tabs (rendered here via tabsSlot, state owned one level up
// in PodView.tsx) doesn't touch this component's fullscreen state, and
// entering fullscreen takes the tab bar with it along with everything else.
function RacksGrid({
  title,
  racks,
  flatNodes,
  flatNodesDescription,
  rackHeight,
  maxRacksPerRow,
  tabsSlot,
  viewToggle,
  density,
  onDensityChange,
  colorMode,
  onColorModeChange,
  loadScale,
  search,
  onSearchChange,
  filters,
  onFiltersChange,
  partitions,
  legendNodes,
  activeNode,
  onSelect,
  onCloseDetail,
  theme,
}: RacksGridProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fitToScreen, setFitToScreen] = useState(true);
  const fit = useRackFit(layoutRef, containerRef, { maxColumns: maxRacksPerRow, fitToScreen, isFullscreen }, [density, racks]);
  const columns = fit?.columns ?? maxRacksPerRow;
  const scale = fit?.scale ?? 1;

  // Keeps isFullscreen in sync when the real Fullscreen API is used and the
  // browser exits it on its own (Escape, or any other UA gesture) rather
  // than through our own button.
  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Escape-to-exit for the CSS-fallback path only (see toggleFullscreen):
  // the real Fullscreen API already handles Escape on its own.
  useEffect(() => {
    if (!isFullscreen || document.fullscreenElement) {
      return undefined;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsFullscreen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen]);

  function toggleFullscreen() {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    if (document.fullscreenElement === container) {
      void document.exitFullscreen();
      return;
    }
    if (container.requestFullscreen) {
      container.requestFullscreen().catch(() => {
        // Fullscreen API present but refused (e.g. an embedding iframe
        // without `allowfullscreen`, or a thin-client/kiosk policy) — fall
        // back to a viewport-filling CSS mode rather than doing nothing.
        setIsFullscreen(true);
      });
      return;
    }
    // No Fullscreen API at all (older browser). Same CSS fallback.
    setIsFullscreen((prev) => !prev);
  }

  const filtering = search.trim() !== '' || filters.status !== 'all' || filters.partition !== 'all';
  const matchCount = legendNodes.filter((node) => nodeMatches(node, search, filters)).length;

  const layoutClassName = columns !== undefined ? 'grid items-start' : 'flex flex-wrap items-start justify-center';

  let mainContent;
  if (racks.length > 0) {
    // The outer box takes the layout's scaled size, so the page around it
    // lays out at that size too (a transform alone keeps the unscaled
    // footprint); the layout inside is scaled from its top-left corner.
    const scaled = fit !== null && scale < 1;
    mainContent = (
      <div
        className="relative mx-auto"
        style={scaled ? { width: fit.width * scale, height: fit.height * scale } : undefined}
      >
      <div
        ref={layoutRef}
        className={`rack-layout min-w-0 gap-4 ${layoutClassName} ${scaled ? 'absolute left-0 top-0 origin-top-left' : 'justify-center'}`}
        style={{
          ...(columns !== undefined ? { gridTemplateColumns: `repeat(${columns}, max-content)` } : {}),
          ...(scaled ? { transform: `scale(${scale})`, width: fit.width } : {}),
        }}
      >
        {racks.map(({ rack, podName }) => (
          <RackColumn
            key={podName !== undefined ? `${podName}/${rack.id}` : rack.id}
            rack={rack}
            rackHeight={rackHeight}
            density={density}
            colorMode={colorMode}
            loadScale={loadScale}
            search={search}
            filters={filters}
            activeNode={activeNode}
            onSelect={onSelect}
            podName={podName}
            theme={theme}
          />
        ))}
      </div>
      </div>
    );
  } else if (flatNodes !== undefined && flatNodes.length > 0) {
    mainContent = (
      <div className="min-w-0">
        {flatNodesDescription !== undefined ? (
          <p className={`mb-2 text-sm ${theme.muted}`}>{flatNodesDescription}</p>
        ) : null}
        <div className="flex flex-wrap gap-1" role="list" aria-label={title}>
          {flatNodes.map((node) => {
            const matches = nodeMatches(node, search, filters);
            const active = node.name === activeNode?.name;
            const searching = search.trim() !== '';
            return (
              <button
                key={node.name}
                type="button"
                role="listitem"
                aria-label={`${node.name}: ${nodeColorLabel(node, colorMode, loadScale)}`}
                aria-pressed={active}
                onClick={() => onSelect(node)}
                style={nodeColorStyle(node, colorMode, loadScale)}
                className={`h-8 w-28 truncate rounded-sm border border-black/10 px-1.5 text-left text-xs font-mono text-slate-900 outline-none transition-colors hover:brightness-95 focus-visible:ring-2 focus-visible:ring-sky-400 ${nodeColorClass(node, colorMode)} ${matches ? '' : 'opacity-20 saturate-50'} ${searching && matches ? 'ring-2 ring-sky-400' : ''} ${active ? `ring-2 ${theme.dark ? 'ring-white' : 'ring-slate-900'}` : ''}`}
              >
                {node.name}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else {
    mainContent = <p className={`text-sm ${theme.muted}`}>No nodes here.</p>;
  }

  return (
    // This div — the dotted-grid canvas — is the thing that goes fullscreen.
    // Its header (title + fullscreen toggle + match-count banner) and the
    // filters/legend/detail sidebar all live inside it, so entering
    // fullscreen takes the whole rack view with it rather than leaving
    // those controls behind in the page underneath.
    <div
      ref={containerRef}
      // Inline, the view takes its natural height and the page scrolls as
      // usual: no nested scroll box. Fullscreen is the viewport, so only
      // there can content overflow and scroll.
      className={`rack-scroll rounded-lg ${theme.canvas} ${
        isFullscreen ? 'fixed inset-0 z-50 overflow-auto overscroll-contain p-5' : 'p-4'
      }`}
      style={{ ...DOTTED_GRID_STYLE, backgroundImage: `radial-gradient(circle, ${theme.dots} 1.5px, transparent 1.5px)` }}
    >
      {/*
        Tabs (when present) and the fullscreen toggle share one row at the
        top right of the canvas, so the toggle reads as acting on the whole
        canvas rather than on whichever tab happens to be active.
      */}
      <div className={`mb-3 flex items-center justify-between gap-2 ${tabsSlot ? `border-b ${theme.headerBorder}` : ''}`}>
        {tabsSlot ?? <span />}
        <div className="flex shrink-0 items-center gap-2 pb-1">
        {viewToggle}
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-pressed={isFullscreen}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          className={`shrink-0 rounded border p-1.5 ${theme.control}`}
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className={`text-sm font-semibold ${theme.title}`}>{title}</h3>
        {racks.length > 0 ? (
          <label className={`ml-auto flex cursor-pointer items-center gap-2 text-xs ${theme.muted}`}>
            <input
              type="checkbox"
              checked={fitToScreen}
              onChange={(event) => setFitToScreen(event.target.checked)}
              className="h-3.5 w-3.5 accent-sky-500"
            />
            Fit to screen
            {fitToScreen && scale < 1 ? <span className="tabular-nums opacity-75">({Math.round(scale * 100)}%)</span> : null}
          </label>
        ) : null}
        {filtering ? (
          <p className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${theme.pill}`} role="status">
            {matchCount} of {legendNodes.length} nodes match
          </p>
        ) : null}
      </div>

      <div className="flex items-start gap-4">
        {/*
          flex-1 takes the width left over after the sidebar's fixed 260px;
          the rack layout centers itself within that and wraps (and, with
          Fit to screen, scales) to fit it (useRackFit), so nothing scrolls. min-w-0 lets it
          shrink below its content's width instead of pushing the sidebar
          out.
        */}
        <div className="min-w-0 flex-1">{mainContent}</div>

        {/*
          Sticky, so the filters and the selected node's details stay in
          view while the page (or, in fullscreen, the canvas) scrolls past
          tall racks.
        */}
        <div className="sticky top-4 ml-auto flex max-h-[calc(100vh-2rem)] w-[260px] flex-shrink-0 flex-col gap-3 self-start overflow-y-auto rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <RacksFilters
            search={search}
            onSearchChange={onSearchChange}
            filters={filters}
            onFiltersChange={onFiltersChange}
            partitions={partitions}
            colorMode={colorMode}
            onColorModeChange={onColorModeChange}
            density={density}
            onDensityChange={onDensityChange}
          />
          <Legend nodes={legendNodes} colorMode={colorMode} loadScale={loadScale} />
          <NodeDetailPanel node={activeNode} onClose={onCloseDetail} />
        </div>
      </div>
    </div>
  );
}

export { RacksGrid, DOTTED_GRID_STYLE };
export type { RacksGridRack, RacksGridControlsProps };
