import {
  chassisSlot,
  facingNormal,
  fallbackPlacement,
  nodeAccentBox3D,
  nodeFanDisc3D,
  nodeLocalBox,
  nodeVentBoxes3D,
  placeBox,
  placeFan,
  RACK_GAP_M,
  RACK_UNIT_M,
  RAIL_WIDTH_M,
  rackFrameBox3D,
  rackUnitBase,
  rotateOffset,
} from '../../src/client/features/racks/layout-3d';
import type { FloorPlacement } from '../../src/client/features/racks/layout-3d';

const DIMENSIONS = { width: 0.6, depth: 1.07, height: 2.0 };

function placement(overrides: Partial<FloorPlacement> = {}): FloorPlacement {
  return { x: 0, z: 0, facing: 'south', ...DIMENSIONS, ...overrides };
}

const SINGLE = chassisSlot(0, 1, 1);

describe('fallbackPlacement', () => {
  test('racks within the same pod are spaced along x, facing south', () => {
    const first = fallbackPlacement(0, 0, DIMENSIONS);
    const second = fallbackPlacement(1, 0, DIMENSIONS);
    expect(second.x - first.x).toBeCloseTo(DIMENSIONS.width + RACK_GAP_M);
    expect(second.z).toBe(first.z);
    expect(first.facing).toBe('south');
  });

  test('different pods are spaced along z, not x', () => {
    const podA = fallbackPlacement(0, 0, DIMENSIONS);
    const podB = fallbackPlacement(0, 1, DIMENSIONS);
    expect(podB.x).toBe(podA.x);
    expect(podB.z).toBeGreaterThan(podA.z);
  });
});

describe('facing', () => {
  test('a quarter turn takes the front (local +z) east, and four make a full circle', () => {
    // `+ 0` folds -0 into 0 so toEqual compares directions, not signed zeros.
    const normal = (facing: Parameters<typeof facingNormal>[0]) => facingNormal(facing).map((v) => v + 0);
    expect(normal('south')).toEqual([0, 0, 1]);
    expect(normal('east')).toEqual([1, 0, 0]);
    expect(normal('north')).toEqual([0, 0, -1]);
    expect(normal('west')).toEqual([-1, 0, 0]);
    expect(rotateOffset(0.2, 0.5, 'south')).toEqual([0.2, 0.5]);
  });

  test('an east- or west-facing rack swaps width and depth on the floor', () => {
    const south = rackFrameBox3D(placement());
    const east = rackFrameBox3D(placement({ facing: 'east' }));
    expect(south.size).toEqual([0.6, 2.0, 1.07]);
    expect(east.size).toEqual([1.07, 2.0, 0.6]);
  });

  test('a node sits toward the front of its rack, whichever way the rack faces', () => {
    const local = nodeLocalBox(placement(), 42, 1, 1, SINGLE);
    const east = placeBox(local, placement({ x: 5, z: 5, facing: 'east' }));
    const west = placeBox(local, placement({ x: 5, z: 5, facing: 'west' }));
    expect(east.position[0]).toBeGreaterThan(5);
    expect(west.position[0]).toBeLessThan(5);
    expect(east.position[2]).toBeCloseTo(5);
  });
});

describe('rackFrameBox3D', () => {
  test('sits on the floor at its placement, with the configured size', () => {
    const frame = rackFrameBox3D(placement({ x: 3, z: 4, height: 2.2 }));
    expect(frame.position).toEqual([3, 1.1, 4]);
    expect(frame.size).toEqual([0.6, 2.2, 1.07]);
  });
});

describe('nodeLocalBox', () => {
  test("the rack's unit span is centered inside a taller frame", () => {
    const base = rackUnitBase(placement(), 42);
    expect(base).toBeCloseTo((2.0 - 42 * RACK_UNIT_M) / 2);
    const box = nodeLocalBox(placement(), 42, 1, 1, SINGLE);
    expect(box.position[1] - box.size[1] / 2).toBeCloseTo(base);
  });

  test('U1 sits on the floor when the frame is exactly rackUnits tall', () => {
    const box = nodeLocalBox(placement({ height: 42 * RACK_UNIT_M }), 42, 1, 1, SINGLE);
    expect(box.position[1] - box.size[1] / 2).toBeCloseTo(0);
  });

  test('a taller box is proportionally taller and sits higher', () => {
    const flush = placement({ height: 42 * RACK_UNIT_M });
    const oneU = nodeLocalBox(flush, 42, 5, 1, SINGLE);
    const fourU = nodeLocalBox(flush, 42, 5, 4, SINGLE);
    expect(fourU.size[1]).toBeCloseTo(oneU.size[1] * 4);
    expect(fourU.position[1]).toBeCloseTo(4 * RACK_UNIT_M + (4 * RACK_UNIT_M) / 2);
  });

  test('a single node fills the rail width', () => {
    expect(nodeLocalBox(placement(), 42, 1, 1, SINGLE).size[0]).toBeCloseTo(RAIL_WIDTH_M);
  });

  test('side-by-side nodes split the rail width on an even pitch, with a seam between', () => {
    const boxes = [0, 1, 2].map((i) => nodeLocalBox(placement(), 42, 1, 2, chassisSlot(i, 3, 1)));
    const pitch = RAIL_WIDTH_M / 3;
    expect(boxes[1]!.position[0] - boxes[0]!.position[0]).toBeCloseTo(pitch);
    for (const box of boxes) {
      expect(box.size[0]).toBeLessThan(pitch);
      expect(box.size[1]).toBeCloseTo(2 * RACK_UNIT_M);
    }
  });

  test('a 2U Quad is two 1U rows, each cut in half, filled bottom row first', () => {
    const boxes = [0, 1, 2, 3].map((i) => nodeLocalBox(placement(), 42, 1, 2, chassisSlot(i, 2, 2)));
    const [bottomLeft, bottomRight, topLeft, topRight] = boxes;
    expect(bottomLeft!.position[0]).toBeLessThan(bottomRight!.position[0]);
    expect(bottomLeft!.position[1]).toBeCloseTo(bottomRight!.position[1]);
    expect(topLeft!.position[1]).toBeGreaterThan(bottomLeft!.position[1]);
    expect(topLeft!.position[0]).toBeCloseTo(bottomLeft!.position[0]);
    expect(topRight!.position[0]).toBeCloseTo(bottomRight!.position[0]);
    for (const box of boxes) {
      expect(box.size[0]).toBeLessThan(RAIL_WIDTH_M / 2);
      expect(box.size[1]).toBeLessThan(RACK_UNIT_M);
      // Short and wide: each sled is wider than it is tall.
      expect(box.size[0]).toBeGreaterThan(box.size[1]);
    }
  });
});

describe('chassisSlot', () => {
  test('fills left to right, then the row above', () => {
    expect(chassisSlot(0, 2, 2)).toMatchObject({ column: 0, row: 0 });
    expect(chassisSlot(1, 2, 2)).toMatchObject({ column: 1, row: 0 });
    expect(chassisSlot(2, 2, 2)).toMatchObject({ column: 0, row: 1 });
  });
});

describe('nodeAccentBox3D', () => {
  test("sits on the box's front face, narrower and near the bottom of the box", () => {
    const node = nodeLocalBox(placement(), 42, 1, 2, SINGLE);
    const accent = nodeAccentBox3D(node);
    expect(accent.position[2] + accent.size[2] / 2).toBeCloseTo(node.position[2] + node.size[2] / 2);
    expect(accent.size[0]).toBeLessThan(node.size[0]);
    expect(accent.position[1]).toBeLessThan(node.position[1]);
  });
});

describe('nodeVentBoxes3D', () => {
  test('sits on the front face, between the LED strip and the top edge', () => {
    const node = nodeLocalBox(placement(), 42, 1, 2, SINGLE);
    const vents = nodeVentBoxes3D(node);
    expect(vents).toHaveLength(3);
    const accent = nodeAccentBox3D(node);
    for (const vent of vents) {
      expect(vent.position[1]).toBeGreaterThan(accent.position[1]);
      expect(vent.position[1]).toBeLessThan(node.position[1] + node.size[1] / 2);
    }
  });

  test('vent height stays clamped on a tall box rather than growing with it', () => {
    const vents = nodeVentBoxes3D(nodeLocalBox(placement(), 42, 1, 8, SINGLE));
    for (const vent of vents) {
      expect(vent.size[1]).toBeLessThanOrEqual(0.006);
    }
  });
});

describe('nodeFanDisc3D', () => {
  test('a tall GPU-sized box gets a centered fan disc on its front face', () => {
    const node = nodeLocalBox(placement(), 42, 1, 4, SINGLE);
    const fan = nodeFanDisc3D(node);
    expect(fan).not.toBeNull();
    expect(fan!.center[0]).toBeCloseTo(node.position[0]);
    expect(fan!.normal).toEqual([0, 0, 1]);
  });

  test('a short 1U face is too small to read as a fan', () => {
    expect(nodeFanDisc3D(nodeLocalBox(placement(), 42, 1, 1, SINGLE))).toBeNull();
  });

  test("a placed fan faces out of the rack's front", () => {
    const fan = nodeFanDisc3D(nodeLocalBox(placement(), 42, 1, 4, SINGLE))!;
    const placed = placeFan(fan, placement({ x: 2, z: 2, facing: 'west' }));
    expect(placed.normal).toEqual([-1, 0, 0]);
    expect(placed.center[0]).toBeLessThan(2);
  });
});
