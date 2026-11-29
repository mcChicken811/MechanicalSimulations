import { expect, test } from 'vitest';
import { freeSlot } from './GroundEditor';

test('a waypoint goes in order along the ground, not on one already there', () => {
  const pts: [number, number][] = [[-1, 0], [0, 0.1], [1, 0]];
  expect([freeSlot(pts, -2), freeSlot(pts, 0.5), freeSlot(pts, 2), freeSlot([], 0)]).toEqual([0, 2, 3, 0]);
  expect([freeSlot(pts, 0.0005), freeSlot(pts, -0.0005), freeSlot(pts, -1.0005)]).toEqual([null, null, null]);
});
