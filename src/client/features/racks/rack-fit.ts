// Fit-to-screen math for the 2-D rack layout (RacksGrid.tsx), kept pure so
// it's unit-testable without layout. Given each rack's rendered size, the
// space available and the viewer's racks-per-row maximum, picks how many
// racks go in a row and how far to scale the whole layout down so every
// rack is visible without scrolling.

interface FitInput {
  // Rendered width of one rack (all racks share it) and each rack's
  // rendered height, in display order.
  rackWidth: number;
  rackHeights: number[];
  gap: number;
  availableWidth: number;
  // Null when height doesn't constrain (fit-to-screen off).
  availableHeight: number | null;
  // The viewer's racks-per-row maximum; undefined means no maximum.
  maxColumns: number | undefined;
}

interface FitResult {
  columns: number;
  // <= 1; 1 means actual size.
  scale: number;
  // Unscaled size of the layout at `columns`.
  width: number;
  height: number;
}

function layoutSize(columns: number, rackWidth: number, rackHeights: number[], gap: number): { width: number; height: number } {
  let height = 0;
  let rows = 0;
  for (let start = 0; start < rackHeights.length; start += columns) {
    height += Math.max(...rackHeights.slice(start, start + columns));
    rows += 1;
  }
  const used = Math.min(columns, rackHeights.length);
  return { width: used * rackWidth + (used - 1) * gap, height: height + Math.max(0, rows - 1) * gap };
}

// Tries every row width up to the maximum and keeps the one that needs the
// least shrinking; among equally good ones, the one with more racks per row
// (a shorter layout).
function fitLayout(input: FitInput): FitResult {
  const { rackWidth, rackHeights, gap, availableWidth, availableHeight, maxColumns } = input;
  const most = Math.max(1, Math.min(maxColumns ?? rackHeights.length, rackHeights.length));
  let best: FitResult | null = null;
  for (let columns = 1; columns <= most; columns += 1) {
    const { width, height } = layoutSize(columns, rackWidth, rackHeights, gap);
    const byWidth = width > 0 ? availableWidth / width : 1;
    const byHeight = availableHeight !== null && height > 0 ? availableHeight / height : 1;
    const scale = Math.min(1, byWidth, byHeight);
    // Actual size (fit-to-screen off) never shrinks: just the widest row
    // that fits the width.
    if (availableHeight === null && width > availableWidth && columns > 1) {
      break;
    }
    if (best === null || scale > best.scale + 1e-6 || Math.abs(scale - best.scale) <= 1e-6) {
      best = { columns, scale: availableHeight === null ? 1 : scale, width, height };
    }
  }
  return best ?? { columns: 1, scale: 1, width: 0, height: 0 };
}

export { fitLayout, layoutSize };
export type { FitInput, FitResult };
