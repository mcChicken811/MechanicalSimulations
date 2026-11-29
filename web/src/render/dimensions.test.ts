// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { Design } from '../mechanics/model';
import { fakeCanvases } from '../testing/canvas';
import { dimensionAt, dimGeom, dimNormal } from './dimensions';
import { toScreen, type Vec, type View } from './render';

fakeCanvases();

const design: Design = {
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0 }, { id: 2, x: -1, y: 1, kind: 'free', mass: 0 }],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 0, mass: 1 }], springs: [], meshes: [], rackMeshes: [],
  gears: [{ id: 0, center: 2, radius: 0.2, teeth: 10, mass: 1, locked: false }],
  dimensions: [{ kind: 'link', id: 0 }, { kind: 'gear', id: 0, angle: Math.PI, dist: 0.5 }, { kind: 'point', id: 1, dx: 0.3, dy: 0.3 }],
};
const view: View = { scale: 100, ox: 300, oy: 300 };
const scene = { design, pos: (id: number) => [design.points[id].x, design.points[id].y] as Vec, gearAngle: () => 0 };

test('a dimension is picked up by its line or its text, the last drawn first', () => {
  const g = dimGeom(view, scene, design.dimensions![0])!;
  const [a, b] = g.lines[0];
  expect(dimensionAt(view, scene, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 3])).toBe(0);
  expect(dimensionAt(view, scene, g.text.at)).toBe(0);
  const radius = dimGeom(view, scene, design.dimensions![1])!;
  expect(radius.text.align).toBe('right'); // pointing left, the text ends at its leader
  expect(dimensionAt(view, scene, [radius.text.at[0] - 5, radius.text.at[1]])).toBe(1);
  const joint = dimGeom(view, scene, design.dimensions![2])!;
  expect(joint.faint.length).toBe(1); // dragged away: a leader back to the joint
  expect(dimensionAt(view, scene, [joint.text.at[0] + 5, joint.text.at[1] + 5])).toBe(2);
  expect(dimensionAt(view, scene, [0, 0])).toBeNull();
});

test('a length reads upright whichever way its bar runs, on the bar’s upper side', () => {
  const back = dimGeom(view, scene, { kind: 'link', id: 1 })!; // drawn from right to left
  expect(Math.abs(back.text.rot)).toBeLessThanOrEqual(Math.PI / 2);
  expect(dimNormal([0, 0], [1, 0]).map((x) => x + 0)).toEqual([0, 1]);
  expect(dimNormal([0, 0], [0, -1]).map((x) => x + 0)).toEqual([1, 0]); // upright: its right side
  expect(dimGeom(view, scene, { kind: 'spring', id: 0 })).toBeNull();
  expect(dimGeom(view, { ...scene, pos: () => toScreen(view, [0, 0]) as Vec }, { kind: 'link', id: 0 })).toBeNull(); // too short to show
});
