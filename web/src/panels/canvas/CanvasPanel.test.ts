import { describe, expect, it } from 'vitest';
import { DETAIL_FULL, DETAIL_TITLE, detailAt, resized } from './CanvasPanel';
import { nearestOnRect } from './CanvasPanels';

describe('a canvas panel drawn at a scale', () => {
  it('shows everything down to DETAIL_FULL, then its title down to DETAIL_TITLE, then nothing', () => {
    expect(detailAt(30)).toBe('full');
    expect(detailAt(1)).toBe('full');
    expect(detailAt(DETAIL_FULL)).toBe('full');
    expect(detailAt(DETAIL_FULL - 1e-9)).toBe('title');
    expect(detailAt(DETAIL_TITLE)).toBe('title');
    expect(detailAt(DETAIL_TITLE - 1e-9)).toBe('blank');
    expect(detailAt(0.01)).toBe('blank');
  });

  it('points at its target from its nearest edge', () => {
    const r = { x: 10, y: 20, w: 100, h: 50 };
    expect(nearestOnRect([0, 0], r)).toEqual([10, 20]);
    expect(nearestOnRect([200, 40], r)).toEqual([110, 40]);
    expect(nearestOnRect([50, 30], r)).toEqual([50, 30]); // (inside: the point itself)
  });
});

describe('a panel resized by its corner', () => {
  const min: [number, number] = [220, 150];
  it('takes the size dragged to, at its scale, while it is at least its smallest', () => {
    expect(resized([340, 230], [60, -40], min)).toEqual({ size: [400, 190], r: 1 });
    expect(resized([340, 230], [-120, -80], min)).toEqual({ size: [220, 150], r: 1 });
  });

  it('past its smallest, keeps its shape and scales down so that it follows the pointer on screen', () => {
    const { size, r } = resized([340, 230], [-230, -80], min); // 110 × 150: half its smallest width
    expect(r).toBeCloseTo(0.5, 12);
    expect(size.map((v) => v * r)).toEqual([110, 150]);
    expect(size[0]).toBeCloseTo(220, 9);
    const both = resized([340, 230], [-285, -155], min); // 55 × 75: a quarter of the one, half of the other
    expect(both.r).toBeCloseTo(0.25, 12);
    expect(both.size.map((v) => +(v * both.r).toFixed(9))).toEqual([55, 75]);
    expect(resized([340, 230], [-1000, 0], min).size[0] * resized([340, 230], [-1000, 0], min).r).toBe(1); // (never below a pixel)
    expect(resized([100, 100], [-50, 0], [0, 0])).toEqual({ size: [50, 100], r: 1 }); // (no smallest: no scaling)
  });
});
