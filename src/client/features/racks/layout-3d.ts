// Pure world-coordinate geometry for the 3-D rack scene (RackScene3D.tsx).
// Kept free of `three`/`@react-three/fiber` imports so it can be unit
// tested under jsdom, which has no WebGL — see milestone-3d-view.md's
// "Testing" section: layout math is a pure module, the Canvas itself stays
// thin.
//
// Units are meters. World axes: x east, y up, z south — so the site's
// floor coordinates (`TopologyRackDto.position`: x east, y south) map
// straight onto world (x, z). A rack's footprint, size and facing come
// from the layout (`config.d/topology.yaml`, Meeting 6); 1U = 44.45mm and
// the 19" rail gives 482.6mm of usable width for the nodes inside.
import type { TopologyFacing } from '../../../shared/api/v1/topology.ts';

const RACK_UNIT_M = 0.04445;
const RAIL_WIDTH_M = 0.4826;
// Spacing for the fallback layout only (no floor positions configured):
// enough that neighboring racks/pods don't visually fuse.
const RACK_GAP_M = 0.15;
const POD_GAP_M = 1.2;

interface Box3D {
  // Center position and full size, both in world space.
  position: [number, number, number];
  size: [number, number, number];
}

// Where a rack (or floor fixture) stands: the world-space center of its
// footprint, which way its front points, and its outer size.
interface FloorPlacement {
  x: number;
  z: number;
  facing: TopologyFacing;
  width: number;
  depth: number;
  height: number;
}

// Geometry below is built in the rack's own local frame — x across the
// front (left to right as seen from the front), y up, z front-to-back with
// the front face at +z — then turned to the rack's facing. A rack facing
// south needs no turn; each other facing is a quarter turn about y. Only
// quarter turns exist, so a rotated axis-aligned box stays axis-aligned
// (width and depth just swap), which keeps every InstancedMesh matrix a
// plain position+scale.
const FACING_QUARTER_TURNS: Record<TopologyFacing, number> = {
  south: 0,
  east: 1,
  north: 2,
  west: 3,
};

// Rotates a local (x, z) offset to the rack's facing: one quarter turn
// takes local +z (the front) to world +x (east).
function rotateOffset(x: number, z: number, facing: TopologyFacing): [number, number] {
  switch (FACING_QUARTER_TURNS[facing]) {
    case 1:
      return [z, -x];
    case 2:
      return [-x, -z];
    case 3:
      return [-z, x];
    default:
      return [x, z];
  }
}

// Unit vector, in world space, pointing out of the rack's front face.
function facingNormal(facing: TopologyFacing): [number, number, number] {
  const [x, z] = rotateOffset(0, 1, facing);
  return [x, 0, z];
}

// A local-frame box placed in the world at `placement`.
function placeBox(local: Box3D, placement: FloorPlacement): Box3D {
  const [lx, ly, lz] = local.position;
  const [sx, sy, sz] = local.size;
  const [dx, dz] = rotateOffset(lx, lz, placement.facing);
  const sideways = FACING_QUARTER_TURNS[placement.facing] % 2 === 1;
  return {
    position: [placement.x + dx, ly, placement.z + dz],
    size: sideways ? [sz, sy, sx] : [sx, sy, sz],
  };
}

function placePoint(local: [number, number, number], placement: FloorPlacement): [number, number, number] {
  const [dx, dz] = rotateOffset(local[0], local[2], placement.facing);
  return [placement.x + dx, local[1], placement.z + dz];
}

// Fallback when the layout gives no floor positions: racks in a row along
// x within each pod, pods stacked along z, every rack facing south (toward
// the camera's default spawn). `rackIndex`/`podIndex` are display order,
// already sorted by the caller.
function fallbackPlacement(
  rackIndex: number,
  podIndex: number,
  dimensions: { width: number; depth: number; height: number },
): FloorPlacement {
  return {
    x: rackIndex * (dimensions.width + RACK_GAP_M),
    z: podIndex * (dimensions.depth + POD_GAP_M),
    facing: 'south',
    ...dimensions,
  };
}

// The rack's own outer box (sits on the floor).
function rackFrameBox3D(placement: FloorPlacement): Box3D {
  return placeBox(
    { position: [0, placement.height / 2, 0], size: [placement.width, placement.height, placement.depth] },
    placement,
  );
}

// A floor fixture (UPS, CRAC, PDU, pillar) is placed exactly like a rack.
const fixtureBox3D = rackFrameBox3D;

// Height of U1's bottom edge above the floor: the rack's unit span is
// centered vertically inside its frame, leaving the frame's extra height
// (a 2.0 m cabinet around 42U = 1.87 m of rails) split between plinth
// and top.
function rackUnitBase(placement: FloorPlacement, rackUnits: number): number {
  return Math.max(0, (placement.height - rackUnits * RACK_UNIT_M) / 2);
}

// How far a node's front sits behind the frame's front edge, and how much
// of the rack's depth a node fills — servers are shorter than the cabinet.
const NODE_FRONT_INSET_M = 0.03;
const NODE_DEPTH_FRACTION = 0.8;

// Sliver cut from each node's own slot when it shares a chassis with
// siblings, so adjacent sleds get a visible seam instead of touching
// same-colored edges (the 2-D view draws a border between slots instead).
// A single-node box is unaffected.
const SIBLING_GAP_FRACTION = 0.08;

interface ChassisSlot {
  // Position in the chassis' face grid: column 0 is the left as seen from
  // the front, row 0 is the bottom.
  column: number;
  row: number;
  columns: number;
  rows: number;
}

// The slot for the `index`-th node of a chassis split `columns` x `rows`:
// nodes fill the bottom row first, left to right, then the row above — so
// a 2U Quad (2 x 2) reads as two 1U boxes, each cut in half (Meeting 6).
function chassisSlot(index: number, columns: number, rows: number): ChassisSlot {
  return { column: index % columns, row: Math.floor(index / columns), columns, rows };
}

// One node's box in the rack's local frame. `u`/`height` place the
// chassis vertically (U1 is the bottom, matching the 2-D elevation and
// topology.yaml); `slot` picks its cell in the chassis face.
function nodeLocalBox(placement: FloorPlacement, rackUnits: number, u: number, height: number, slot: ChassisSlot): Box3D {
  const railWidth = Math.min(RAIL_WIDTH_M, placement.width * 0.95);
  const chassisHeight = height * RACK_UNIT_M;
  const chassisBottom = rackUnitBase(placement, rackUnits) + (u - 1) * RACK_UNIT_M;
  const columnPitch = railWidth / slot.columns;
  const rowPitch = chassisHeight / slot.rows;
  const width = slot.columns > 1 ? columnPitch * (1 - SIBLING_GAP_FRACTION) : columnPitch;
  const boxHeight = slot.rows > 1 ? rowPitch * (1 - SIBLING_GAP_FRACTION) : rowPitch;
  const depth = placement.depth * NODE_DEPTH_FRACTION;
  return {
    position: [
      -railWidth / 2 + columnPitch * (slot.column + 0.5),
      chassisBottom + rowPitch * (slot.row + 0.5),
      placement.depth / 2 - NODE_FRONT_INSET_M - depth / 2,
    ],
    size: [width, boxHeight, depth],
  };
}

// A thin "LED strip" box on a node's front face (local +z), near the
// bottom like a real server's status lights. Cosmetic only — rendered as a
// second, non-interactive InstancedMesh so the node reads as hardware
// rather than a flat colored block. Takes and returns local-frame boxes.
function nodeAccentBox3D(nodeBox: Box3D): Box3D {
  const [width, height, depth] = nodeBox.size;
  const [cx, cy, cz] = nodeBox.position;
  const stripHeight = Math.min(height * 0.22, 0.012);
  const stripDepth = 0.004;
  return {
    position: [cx, cy - height / 2 + stripHeight / 2 + height * 0.1, cz + depth / 2 - stripDepth / 2],
    size: [width * 0.88, stripHeight, stripDepth],
  };
}

// Thin, dark vent-slit boxes across a node's front face, above the LED
// strip, so the bezel isn't one flat panel. Always 3, in the band between
// the LED strip (bottom ~38% of the face) and the top edge. Local frame.
function nodeVentBoxes3D(nodeBox: Box3D): Box3D[] {
  const [width, height, depth] = nodeBox.size;
  const [cx, cy, cz] = nodeBox.position;
  const ventDepth = 0.003;
  const frontZ = cz + depth / 2 - ventDepth / 2;
  const bandBottom = cy - height / 2 + height * 0.38;
  const bandTop = cy + height / 2 - height * 0.1;
  const bandHeight = bandTop - bandBottom;
  if (bandHeight <= 0) {
    return [];
  }
  const count = 3;
  const ventHeight = Math.min(bandHeight / (count * 2), 0.006);
  const boxes: Box3D[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count;
    boxes.push({
      position: [cx, bandBottom + t * bandHeight, frontZ],
      size: [width * 0.82, ventHeight, ventDepth],
    });
  }
  return boxes;
}

interface FanDisc3D {
  center: [number, number, number];
  // Direction the fan faces (out of the node's front), world space once
  // placed; local +z before.
  normal: [number, number, number];
  outerRadius: number;
  innerRadius: number;
  depth: number;
}

// A fan hub centered on a node's front face — only for nodes with a GPU
// (the caller checks) and a face at least 2U tall, so a circle reads as a
// fan rather than a blob. Local frame.
function nodeFanDisc3D(nodeBox: Box3D): FanDisc3D | null {
  const [width, height, depth] = nodeBox.size;
  const [cx, cy, cz] = nodeBox.position;
  // The face itself, not the chassis: a GPU node in a split chassis can be
  // shorter than its chassis.
  if (height < RACK_UNIT_M * 2 * (1 - SIBLING_GAP_FRACTION)) {
    return null;
  }
  const diameter = Math.min(width, height) * 0.7;
  const fanDepth = 0.012;
  return {
    center: [cx, cy, cz + depth / 2 - fanDepth / 2],
    normal: [0, 0, 1],
    outerRadius: diameter / 2,
    innerRadius: (diameter / 2) * 0.32,
    depth: fanDepth,
  };
}

function placeFan(fan: FanDisc3D, placement: FloorPlacement): FanDisc3D {
  return { ...fan, center: placePoint(fan.center, placement), normal: facingNormal(placement.facing) };
}

export {
  chassisSlot,
  facingNormal,
  fallbackPlacement,
  fixtureBox3D,
  nodeAccentBox3D,
  nodeFanDisc3D,
  nodeLocalBox,
  nodeVentBoxes3D,
  placeBox,
  placeFan,
  placePoint,
  POD_GAP_M,
  RACK_GAP_M,
  RACK_UNIT_M,
  RAIL_WIDTH_M,
  rackFrameBox3D,
  rackUnitBase,
  rotateOffset,
};
export type { Box3D, ChassisSlot, FanDisc3D, FloorPlacement };
