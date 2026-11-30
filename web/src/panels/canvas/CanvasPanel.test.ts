import { describe, expect, it } from 'vitest';
import { DETAIL_FULL, DETAIL_TITLE, detailAt } from './CanvasPanel';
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
