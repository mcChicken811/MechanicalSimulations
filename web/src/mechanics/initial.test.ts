import { describe, expect, test } from 'vitest';
import { presets } from '../ui/presets';
import { deriveEquations } from './derive';
import { PoseEditor } from './initial';
import type { Design } from './model';
import { NumericSystem } from './simulate';

const editor = (d: Design) => {
  const sys = new NumericSystem(deriveEquations(d, { gravity: 9.81 }));
  return new PoseEditor(sys, sys.derivation.coords.map((c) => c.initial), new Float64Array(sys.n));
};

/** A four-bar: crank A–B, coupler B–C, rocker C–D, A and D on the ground. */
const fourBar = (): Design => ({
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 0.3, y: 0.6, kind: 'free', mass: 0 }, { id: 2, x: 1.4, y: 0.8, kind: 'free', mass: 0 }, { id: 3, x: 1.5, y: 0, kind: 'fixed', mass: 0 }],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 1 }, { id: 2, a: 2, b: 3, mass: 1 }],
  springs: [], gears: [], meshes: [], rackMeshes: [],
});

describe('setting the initial state by hand', () => {
  test('where a material point is: a joint, a point along a bar, a point on a gear', () => {
    const e = editor(fourBar());
    expect(e.point({ kind: 'point', id: 1 })!.r).toEqual([expect.closeTo(0.3, 9), expect.closeTo(0.6, 9)]);
    expect(e.point({ kind: 'bar', a: 0, b: 1, s: 0.5 })!.r).toEqual([expect.closeTo(0.15, 9), expect.closeTo(0.3, 9)]);
    expect(e.point({ kind: 'point', id: 99 })).toBeNull();
    expect(e.point({ kind: 'bar', a: 0, b: 99, s: 0.5 })).toBeNull();
    expect(e.point({ kind: 'gear', gear: 0, center: 99, u: 0, v: 0 })).toBeNull();
    const g = presets.find((p) => p.name.startsWith('Gear train'))?.build() ?? presets.find((p) => p.build().gears.some((x) => !x.locked))!.build();
    const gear = g.gears.find((x) => !x.locked)!;
    const ge = editor(g);
    const centre = g.points.find((p) => p.id === gear.center)!;
    const at = ge.point({ kind: 'gear', gear: gear.id, center: gear.center, u: 0.1, v: 0 })!;
    expect(at.r[0]).toBeCloseTo(centre.x + 0.1, 6);
    expect(Math.hypot(...at.Jx, ...at.Jy)).toBeGreaterThan(0); // it moves as the gear turns
  });

  test('the coordinates a point moves with, and those the constraints tie together', () => {
    const e = editor(fourBar());
    expect(e.related({ kind: 'point', id: 1 }).length).toBeGreaterThan(0);
    expect(e.related({ kind: 'point', id: 99 })).toEqual([]);
    expect(e.related({ kind: 'point', id: 0 })).toEqual([]); // the ground does not move
    expect(e.connected(0)).toEqual([...Array(e.sys.n).keys()]); // a four-bar is one loop
  });

  test('pulling the crank moves the loop, keeping it closed', () => {
    const e = editor(fourBar());
    const mp = { kind: 'point' as const, id: 1 };
    e.startDrag(0, mp);
    expect(e.dragFree).toEqual(e.connected(0));
    const before = e.point(mp)!.r;
    for (let i = 0; i < 30; i++) expect(e.dragStep([0, 0.67], 0.016)).toBe(true);
    const after = e.point(mp)!.r;
    expect(Math.hypot(after[0] - 0, after[1] - 0.67)).toBeLessThan(Math.hypot(before[0] - 0, before[1] - 0.67));
    const phi = new Float64Array(e.sys.nc);
    e.sys.phi(e.q, phi);
    expect(Math.max(...phi.map(Math.abs))).toBeLessThan(1e-8);
  });

  test('a rate set by the mouse: the point heads for it, the constraints kept', () => {
    const e = editor(fourBar());
    const mp = { kind: 'point' as const, id: 1 };
    const rate = e.chaseRate(0, mp, [0.2, 0.7], 0.5);
    expect(rate).not.toBe(0);
    const v = e.velocity(mp)!;
    const r = e.point(mp)!.r;
    expect(v[0] * (0.2 - r[0]) + v[1] * (0.7 - r[1])).toBeGreaterThan(0);
    const pq = new Float64Array(e.sys.nc * e.sys.n);
    e.sys.phiQ(e.q, pq);
    for (let a = 0; a < e.sys.nc; a++) expect(Math.abs([...e.qd].reduce((s, x, j) => s + pq[a * e.sys.n + j] * x, 0))).toBeLessThan(1e-9);
    expect(e.velocity({ kind: 'point', id: 99 })).toBeNull();
    expect(e.dragStep([0, 0], 0.01)).toBe(false); // no pull started
  });
});
