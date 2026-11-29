import { describe, expect, test } from 'vitest';
import { deriveEquations } from '../derive';
import type { Design } from '../model';
import { NumericSystem, Simulator } from '../simulate';

/** A free-turning gear on a fixed axle. */
const wheel = (): Design => ({
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }],
  links: [], springs: [], meshes: [], rackMeshes: [],
  gears: [{ id: 0, center: 0, radius: 0.2, teeth: 20, mass: 1, locked: false }],
});

/** A bar hanging from a pivot. */
const bar = (): Design => ({
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0 }],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }], springs: [], gears: [], meshes: [], rackMeshes: [],
});

const simulator = (d: Design) => new Simulator(new NumericSystem(deriveEquations(d, { gravity: 0 })));

describe('the pull of the mouse', () => {
  test('pulling a point on a gear turns it towards the cursor', () => {
    const sim = simulator(wheel());
    sim.capture = { points: [], stops: [], motors: [] };
    sim.grab = { a: 0, b: 0, s: 0, gear: { id: 0, u: 0.2, v: 0 }, target: [0, 0.2], stiffness: 50 };
    for (let i = 0; i < 50; i++) sim.step(2e-3);
    expect(sim.q[0]).toBeGreaterThan(0.01); // turning anticlockwise, to the cursor above
    expect(sim.appliedForce[1]).not.toBe(0);
    expect(sim.capture.points.at(-1)).toMatchObject({ type: 'pull', on: { kind: 'gear', id: 0 } });
  });

  test('a point along a bar, and a grab on joints that are gone', () => {
    const sim = simulator(bar());
    sim.capture = { points: [], stops: [], motors: [] };
    sim.grab = { a: 0, b: 1, s: 0.5, target: [0.5, 1], stiffness: 50 };
    sim.step(2e-3);
    expect(sim.capture.points.at(-1)).toMatchObject({ type: 'pull', on: { kind: 'seg', a: 0, b: 1 } });
    sim.grab = { a: 0, b: 9, s: 0.5, target: [0.5, 1], stiffness: 50 };
    sim.appliedForce = [0, 0];
    sim.step(2e-3);
    expect(sim.appliedForce).toEqual([0, 0]); // nothing to pull
  });
});

describe('sensing a gear', () => {
  test('its turn and turn rate, from its coordinate (and its drawn angle)', async () => {
    const { Sensors } = await import('./Sensors');
    const sim = simulator(wheel());
    sim.qd[0] = 2;
    for (let i = 0; i < 10; i++) sim.step(1e-3);
    const sensors = new Sensors(sim);
    sensors.prepare(sim.q);
    const unwrap = { lastAngle: null };
    expect(sensors.read({ quantity: 'angle', gear: 0, angle0: 0.5 }, sim.qd, unwrap).value).toBeCloseTo(0.5 + sim.q[0], 9);
    expect(sensors.read({ quantity: 'omega', gear: 0 }, sim.qd, unwrap).value).toBeCloseTo(2, 6);
    expect(sensors.read({ quantity: 'angle', gear: 7 }, sim.qd, unwrap).value).toBe(0); // a gear that is not there
    expect(sensors.read({ quantity: 'angle', a: 0, b: 9 }, sim.qd, unwrap).row).toBeNull(); // nor a bar
  });
});
