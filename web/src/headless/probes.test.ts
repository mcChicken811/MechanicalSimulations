import { expect, test } from 'vitest';
import type { ChipBank } from '../mechanics/chips/ChipBank';
import { deriveEquations } from '../mechanics/derive';
import type { Design } from '../mechanics/model';
import { NumericSystem, Simulator } from '../mechanics/simulate';
import { ProbeReader } from './probes';

const pendulum = (): Design => ({
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0 }],
  links: [{ id: 0, a: 0, b: 1, mass: 2 }], springs: [], gears: [], meshes: [], rackMeshes: [],
});

test('every kind of probe reads its value, a part that is not there reading 0', () => {
  const d = pendulum();
  const sim = new Simulator(new NumericSystem(deriveEquations(d, { gravity: 9.81 })));
  for (let i = 0; i < 100; i++) sim.step(1e-3);
  const r = new ProbeReader(d, [
    { kind: 'quantity', body: { kind: 'point', id: 1 }, quantity: 'y' },
    { kind: 'quantity', body: { kind: 'link', id: 9 }, quantity: 'x' },
    { kind: 'energy', which: 'T' },
    { kind: 'energy', which: 'V' },
    { kind: 'energy', which: 'E' },
    { kind: 'contacts' },
    { kind: 'stretch', wire: 0 },
    { kind: 'stretch', wire: 1 },
    { kind: 'time' },
  ]);
  r.bind(sim);
  const bank = { wires: { stretch: (w: number) => (w === 0 ? 0.5 : NaN) } } as unknown as ChipBank;
  const out = new Float64Array(r.size + 1);
  r.read(sim, bank, out, 1);
  const e = sim.energy();
  expect(out[1]).toBeCloseTo(sim.jointPosition(1)![1], 9);
  expect(out[2]).toBe(0);
  expect([out[3], out[4], out[5]]).toEqual([e.T, e.V, e.T + e.V]);
  expect([out[6], out[7], out[8], out[9]]).toEqual([0, 0.5, 0, sim.t]);
});
