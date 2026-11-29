import { expect, test } from 'vitest';
import { deriveEquations } from '../derive';
import { breakBars } from '../fracture';
import type { Design } from '../model';
import { defaultFriction } from '../simulate';
import { RunCore } from './RunCore';

const pendulum = (): Design => ({
  points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0 }],
  links: [{ id: 0, a: 0, b: 1, mass: 2 }], springs: [], gears: [], meshes: [], rackMeshes: [],
});

test('a run carries on with a bar broken: same time and energy, the pieces moving on', () => {
  const core = RunCore.derive(pendulum(), { gravity: 9.81, damping: 0, friction: defaultFriction() });
  for (let i = 0; i < 200; i++) core.sim.step(1e-3);
  const total = (e: { T: number; V: number }) => e.T + e.V;
  const [t, E] = [core.sim.t, total(core.sim.energy())];
  const { design, cuts, pieces } = breakBars(core.design, [{ link: 0, u: [0.5] }]);
  const next = core.breakTo(design, deriveEquations(design, { gravity: 9.81 }), cuts, pieces);
  expect(next).not.toBeNull();
  expect(next!.t).toBe(t);
  expect(total(next!.energy())).toBeCloseTo(E, 6);
  expect(core.sim).toBe(next);
});
