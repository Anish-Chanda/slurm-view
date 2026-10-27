import {
  nodeBox3D,
  RACK_GAP_M,
  RACK_UNIT_M,
  RACK_WIDTH_M,
  rackFrameBox3D,
  rackOrigin,
} from '../../src/client/features/racks/layout-3d';

describe('rackOrigin', () => {
  test('racks within the same pod are spaced along x', () => {
    const first = rackOrigin(0, 0);
    const second = rackOrigin(1, 0);
    expect(second.x - first.x).toBeCloseTo(RACK_WIDTH_M + RACK_GAP_M);
    expect(second.z).toBe(first.z);
  });

  test('different pods are spaced along z, not x', () => {
    const podA = rackOrigin(0, 0);
    const podB = rackOrigin(0, 1);
    expect(podB.x).toBe(podA.x);
    expect(podB.z).toBeGreaterThan(podA.z);
  });
});

describe('nodeBox3D', () => {
  test('U1 sits on the floor (y starts at 0)', () => {
    const origin = rackOrigin(0, 0);
    const box = nodeBox3D(origin, 1, 1, 0, 1);
    const bottomY = box.position[1] - box.size[1] / 2;
    expect(bottomY).toBeCloseTo(0);
  });

  test('a taller box is proportionally taller and sits higher', () => {
    const origin = rackOrigin(0, 0);
    const oneU = nodeBox3D(origin, 5, 1, 0, 1);
    const fourU = nodeBox3D(origin, 5, 4, 0, 1);
    expect(fourU.size[1]).toBeCloseTo(oneU.size[1] * 4);
    expect(fourU.position[1]).toBeCloseTo(4 * RACK_UNIT_M + (4 * RACK_UNIT_M) / 2);
  });

  test('a box shared by N nodes splits the rack width evenly', () => {
    const origin = rackOrigin(0, 0);
    const slots = [0, 1, 2, 3].map((i) => nodeBox3D(origin, 1, 1, i, 4));
    for (const slot of slots) {
      expect(slot.size[0]).toBeCloseTo(RACK_WIDTH_M / 4);
    }
    // Slots tile the rack's full width with no gap or overlap.
    const leftEdges = slots.map((s) => s.position[0] - s.size[0] / 2).sort((a, b) => a - b);
    const rightEdges = slots.map((s) => s.position[0] + s.size[0] / 2).sort((a, b) => a - b);
    expect(leftEdges[0]).toBeCloseTo(origin.x - RACK_WIDTH_M / 2);
    expect(rightEdges.at(-1)).toBeCloseTo(origin.x + RACK_WIDTH_M / 2);
    for (let i = 1; i < slots.length; i += 1) {
      expect(leftEdges[i]).toBeCloseTo(rightEdges[i - 1]!);
    }
  });
});

describe('rackFrameBox3D', () => {
  test('frame height matches rackHeightUnits, regardless of what boxes occupy', () => {
    const origin = rackOrigin(0, 0);
    const frame = rackFrameBox3D(origin, 42);
    expect(frame.size[1]).toBeCloseTo(42 * RACK_UNIT_M);
    expect(frame.position[1]).toBeCloseTo((42 * RACK_UNIT_M) / 2);
  });
});
