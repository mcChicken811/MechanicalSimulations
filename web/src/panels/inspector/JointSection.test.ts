import { expect, test } from 'vitest';
import type { DPoint } from '../../mechanics/model';
import { setStop, setStops } from './JointSection';

test('a rail’s stops: the low end at or below 0, the high at or above, blank for none; restitution 0…1', () => {
  const r = { min: null as number | null, max: null as number | null, restitution: 0.2 };
  setStop(r, 'min', 0.5);
  setStop(r, 'max', -1);
  expect(r).toEqual({ min: 0, max: 0, restitution: 0.2 });
  setStop(r, 'min', -2);
  setStop(r, 'max', NaN); // not a number: unchanged
  setStop(r, 'restitution', 3);
  expect(r).toEqual({ min: -2, max: 0, restitution: 1 });
  setStop(r, 'restitution', null);
  setStop(r, 'max', null);
  expect(r).toEqual({ min: -2, max: null, restitution: 0.2 });
});

test('a joint’s stops set from text: on a rail only; no stop at either end, none', () => {
  const p = { id: 0, x: 0, y: 0, kind: 'lockY', mass: 0 } as DPoint;
  setStops(p, 'min', '-0.5');
  expect(p).toMatchObject({ kind: 'free', slide: { angle: 0, range: { min: -0.5, max: null, restitution: 0.2 } } });
  setStops(p, 'min', ' ');
  expect(p.slide?.range).toBeUndefined();
  const free = { id: 1, x: 0, y: 0, kind: 'free', mass: 0 } as DPoint;
  setStops(free, 'max', '1');
  expect(free.slide).toBeUndefined();
});
