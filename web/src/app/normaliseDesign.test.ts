import { describe, expect, test } from 'vitest';
import { normaliseDesign } from './DesignDocument';

const base = () => ({ points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0 }], links: [{ id: 0, a: 0, b: 1, mass: 1 }] });

describe('a design read from storage or a file', () => {
  test('is not a design without points and bars', () => {
    expect(normaliseDesign(null)).toBeNull();
    expect(normaliseDesign({ points: [] })).toBeNull();
    expect(normaliseDesign({ points: [], links: 'x' })).toBeNull();
  });

  test('from before springs, gears, joins and racks: their lists made', () => {
    const d = normaliseDesign(base())!;
    expect([d.springs, d.gears, d.meshes, d.joins, d.rackMeshes, d.chips, d.wires]).toEqual([[], [], [], [], [], [], []]);
  });

  test('gears in the old gear-pair format dropped, and meshes, joins, pins and rails to parts that are not there', () => {
    const d = normaliseDesign({
      ...base(),
      gears: [{ id: 0, a: 1, b: 2 }],
      meshes: [{ id: 0, a: 0, b: 1 }],
      joins: [{ id: 0, a: { kind: 'link', id: 0 }, b: { kind: 'link', id: 7 } }],
      rackMeshes: [{ id: 0, gear: 0, rack: 0 }],
      points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0, pin: { kind: 'link', id: 9 }, slide: { angle: 'up' } }],
    })!;
    expect([d.gears, d.meshes, d.joins, d.rackMeshes]).toEqual([[], [], [], []]);
    expect(d.points[1].pin).toBeUndefined();
    expect(d.points[1].slide).toBeUndefined();
  });

  test('a ground saved as a straight line: waypoints across the machine; one that is neither, or too short, dropped', () => {
    const line = normaliseDesign({ ...base(), ground: { y: -1, slope: 5, restitution: 0.4, friction: 0.6 } })!;
    expect(line.ground!.points.length).toBe(9);
    expect(line.ground!.points[0][0]).toBeCloseTo(-2);
    expect(line.ground!.restitution).toBe(0.4);
    expect(normaliseDesign({ ...base(), ground: { restitution: 0.4 } })!.ground).toBeUndefined();
    expect(normaliseDesign({ ...base(), ground: { points: [[0, 0]], restitution: 0.3, friction: 0.8 } })!.ground).toBeUndefined();
    expect(normaliseDesign({ ...base(), ground: { points: [[0, 0], [1]], restitution: 0.3, friction: 0.8 } })!.ground).toBeUndefined();
  });

  test('chips and wires: the malformed dropped, rates and lengths filled in, a chip-driven motor without its lever', () => {
    const d = normaliseDesign({
      ...base(),
      gears: [{ id: 0, center: 0, radius: 0.1, teeth: 10, mass: 1, locked: false, motor: { torque: 1, noLoadRpm: 0, lever: { color: '#f00', scale: 1, position: 0 } } }],
      chips: [{ id: 0, on: null, at: [0, 0] }, { id: 1, on: null, at: [0] }, null],
      wires: [{ id: 0, chip: 0, to: { kind: 'motor', gear: 0 } }, { id: 1, chip: 0, to: { kind: 'sensor', body: { kind: 'link', id: 0 } } }],
    })!;
    expect(d.chips).toEqual([{ id: 0, on: null, at: [0, 0], rateHz: 100, program: null }]);
    expect(d.wires!.map((w) => [w.id, w.length])).toEqual([[0, 5]]);
    expect(d.gears[0].motor!.lever).toBeUndefined();
  });

  test('a design that throws while it is read is not a design', () => {
    expect(normaliseDesign({ points: [null], links: [], gears: [], joins: [{ a: null }] })).toBeNull();
  });
});
