// Pure world-coordinate geometry for the 3-D rack scene (RackScene3D.tsx).
// Kept free of `three`/`@react-three/fiber` imports so it can be unit
// tested under jsdom, which has no WebGL — see milestone-3d-view.md's
// "Testing" section: layout math is a pure module, the Canvas itself stays
// thin.
//
// Units are meters, derived from real rack-unit proportions
// (milestone-3d-view.md's "Geometry: procedural first"): a 42U rack is
// 600 x 1070 x 2000mm, 1U = 44.45mm, and the 19" rail gives 482.6mm of
// usable width.

const RACK_UNIT_M = 0.04445;
const RACK_WIDTH_M = 0.4826;
const RACK_DEPTH_M = 1.07;
// Gaps are a layout choice, not a hardware dimension: enough that
// neighboring racks/pods don't visually fuse, small enough that a pod of a
// dozen racks doesn't sprawl.
const RACK_GAP_M = 0.15;
const POD_GAP_M = 1.2;

interface RackOrigin {
  // World-space center of the rack's footprint (x: left-right across a
  // pod's row, z: depth, separating pods front-to-back). y is always 0 —
  // the floor.
  x: number;
  z: number;
}

// One rack's position within its pod's row, and the pod's position among
// all pods — a simple grid: each pod is one row of racks along x, pods
// stack along z. `rackIndex`/`podIndex` are display order (already sorted
// by the caller, e.g. via rack-order.ts), not the physical `grid` field —
// 3-D doesn't yet have real floor-plan coordinates (milestone-3d-view.md's
// open question on floor plan data), so this is the same "racks in a row"
// assumption the 2-D view makes, extruded into a third dimension.
function rackOrigin(rackIndex: number, podIndex: number): RackOrigin {
  return {
    x: rackIndex * (RACK_WIDTH_M + RACK_GAP_M),
    z: podIndex * (RACK_DEPTH_M + POD_GAP_M),
  };
}

interface Box3D {
  // Center position of the node's bounding box.
  position: [number, number, number];
  size: [number, number, number];
}

// World-space box for one node sharing a rack box (RackBox.tsx's DOM
// equivalent): `u`/`height` place it vertically (U1 is the rack's bottom,
// matching the 2-D elevation and racks.yaml), `nodeIndex`/`nodeCount` split
// the rack's width evenly across however many nodes share this box (a 4-
// sled chassis gets 4 quarter-width boxes), same rule as RackBox.tsx's
// `widthFraction = 1 / box.nodes.length`.
function nodeBox3D(origin: RackOrigin, u: number, height: number, nodeIndex: number, nodeCount: number): Box3D {
  const boxHeight = height * RACK_UNIT_M;
  const centerY = (u - 1) * RACK_UNIT_M + boxHeight / 2;
  const slotWidth = RACK_WIDTH_M / nodeCount;
  const centerX = origin.x - RACK_WIDTH_M / 2 + slotWidth * (nodeIndex + 0.5);
  return {
    position: [centerX, centerY, origin.z],
    size: [slotWidth, boxHeight, RACK_DEPTH_M],
  };
}

// The rack frame's own bounding box, drawn to `rackHeight` units tall
// (matching the "full" density's shared-scale behavior in the 2-D view)
// regardless of how many units its boxes actually occupy.
function rackFrameBox3D(origin: RackOrigin, rackHeightUnits: number): Box3D {
  const height = rackHeightUnits * RACK_UNIT_M;
  return {
    position: [origin.x, height / 2, origin.z],
    size: [RACK_WIDTH_M, height, RACK_DEPTH_M],
  };
}

export { nodeBox3D, POD_GAP_M, RACK_DEPTH_M, RACK_GAP_M, RACK_UNIT_M, RACK_WIDTH_M, rackFrameBox3D, rackOrigin };
export type { Box3D, RackOrigin };
