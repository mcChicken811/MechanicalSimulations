// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { placeAlong, zoneOf } from './GraphPanel';

const l = { a: 0, b: 1, t0: 0, t1: 1, lo: 0, hi: 1, L: 58, R: 10, T: 8, B: 22, W: 400, H: 160 };

test('which part of a graph a point is over: the value axis, the time axis, the plot, or none', () => {
  expect([zoneOf(l, 20, 80), zoneOf(l, 200, 150), zoneOf(l, 200, 80)]).toEqual(['y', 'x', 'plot']);
  expect([zoneOf(l, 395, 80), zoneOf(l, 20, 150), zoneOf(l, 200, 2), zoneOf(l, 395, 150)]).toEqual([null, null, null, null]);
});

test('the place along a bar under the mouse over its diagram', () => {
  expect(placeAlong(l, 58 + 166, 2)).toBeCloseTo(1);
  expect([placeAlong(null, 100, 2), placeAlong(l, null, 2), placeAlong(l, 10, 2), placeAlong(l, 399, 2)]).toEqual([null, null, null, null]);
});
