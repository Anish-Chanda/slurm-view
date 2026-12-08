import { fitLayout, layoutSize } from '../../src/client/features/racks/rack-fit';

describe('layoutSize', () => {
  test('rows are as tall as their tallest rack, plus gaps', () => {
    expect(layoutSize(2, 100, [300, 200, 400], 10)).toEqual({ width: 210, height: 300 + 400 + 10 });
  });
});

describe('fitLayout', () => {
  const base = { rackWidth: 100, gap: 10, maxColumns: 6 };

  test('everything fits at actual size: as many per row as the width allows', () => {
    const fit = fitLayout({ ...base, rackHeights: [300, 300, 300, 300], availableWidth: 1000, availableHeight: 800 });
    expect(fit).toMatchObject({ columns: 4, scale: 1 });
  });

  test('too tall for the screen: shrinks just enough to fit the height', () => {
    // 600px racks on a 300px-tall screen need half scale however they're arranged.
    const fit = fitLayout({ ...base, rackHeights: [600, 600, 600, 600], availableWidth: 1000, availableHeight: 300 });
    expect(fit.columns).toBe(4);
    expect(fit.scale).toBeCloseTo(0.5);
  });

  test('picks the row width that needs the least shrinking', () => {
    // In a 300px-wide area on a 900px screen: one row of 4 is 430px wide
    // (0.70 scale); two or three per row make two 600px rows, 1210px tall
    // (0.74). Wrapping wins, and of the two ties the wider row is kept.
    const fit = fitLayout({ ...base, rackHeights: [600, 600, 600, 600], availableWidth: 300, availableHeight: 900 });
    expect(fit.columns).toBe(3);
    expect(fit.scale).toBeCloseTo(900 / 1210);
  });

  test('never exceeds the racks-per-row maximum', () => {
    const fit = fitLayout({ ...base, maxColumns: 2, rackHeights: [100, 100, 100, 100], availableWidth: 1000, availableHeight: 1000 });
    expect(fit.columns).toBe(2);
  });

  test('without fit to screen, never scales: the widest row that fits the width', () => {
    const fit = fitLayout({ ...base, rackHeights: [900, 900, 900, 900], availableWidth: 330, availableHeight: null });
    expect(fit).toMatchObject({ columns: 3, scale: 1 });
  });
});
