import { describe, expect, test } from 'vitest';
import { presets } from '../ui/presets';
import { deriveEquations, deriveSteps } from './derive';
import type { Design } from './model';

/** The coordinates' and parameters' values as drawn, with every rate 0.1. */
function drawnEnv(d: ReturnType<typeof deriveEquations>): Record<string, number> {
  const env: Record<string, number> = {};
  for (const c of d.coords) [env[c.sym], env[c.vel]] = [c.initial, 0.1];
  for (const p of d.params) env[p.sym] = p.value;
  return env;
}

describe('every example derives', () => {
  for (const p of presets)
    test(p.name, () => {
      const d = deriveEquations(p.build(), { gravity: 9.81 });
      const n = d.coords.length;
      const env = drawnEnv(d);
      expect(d.M.length).toBe(n);
      expect(d.f.length).toBe(n);
      expect(d.phiQ.length).toBe(d.constraints.length);
      expect(d.gamma.length).toBe(d.constraints.length);
      // M symmetric with no negative inertia (a coordinate may carry none of its own), everything finite where drawn
      for (let i = 0; i < n; i++) {
        expect(d.M[i][i].evaluate(env)).toBeGreaterThanOrEqual(0);
        for (let j = 0; j < i; j++) expect(d.M[i][j].evaluate(env)).toBeCloseTo(d.M[j][i].evaluate(env), 9);
        expect(Number.isFinite(d.f[i].evaluate(env))).toBe(true);
      }
      // the drawing satisfies every constraint
      for (const c of d.constraints) expect(Math.abs(c.phi.evaluate(env))).toBeLessThan(1e-6);
      for (const s of d.sliderStops) expect(Math.abs(s.s.evaluate(env))).toBeLessThan(1e-9);
      expect(new Set(d.coords.map((c) => c.sym)).size).toBe(n);
    });
});

test('the derivation reports its progress from 0 to 1, in order', () => {
  const steps = deriveSteps(presets[2].build(), { gravity: 9.81 });
  const seen: number[] = [];
  for (let r = steps.next(); !r.done; r = steps.next()) seen.push(r.value);
  expect(seen.at(-1)).toBe(1);
  expect(seen.every((v, i) => i === 0 || v >= seen[i - 1])).toBe(true);
});

describe('bodies a joint can ride on, and groups without a bar', () => {
  const axle = (id: number, extra: Partial<Design['gears'][number]> = {}): Design['gears'][number] => ({ id, center: id, radius: 0.1, teeth: 10, mass: 1, locked: false, ...extra });
  const base = (): Design => ({
    points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'fixed', mass: 0 }, { id: 2, x: 0.05, y: 0, kind: 'free', mass: 0.1 }],
    links: [], springs: [], meshes: [], rackMeshes: [],
    gears: [axle(0, { motor: { torque: 1, noLoadRpm: 0, mounted: false } }), axle(1, { motor: { torque: 1, noLoadRpm: 0, mounted: false } })],
  });

  test('a joint pinned on a gear, or on a motor housing, keeps its place in its frame', () => {
    for (const kind of ['gear', 'motor'] as const) {
      const d = base();
      d.points[2].pin = { kind, id: 0 };
      const der = deriveEquations(d, { gravity: 9.81 });
      expect(der.constraints.filter((c) => c.attached === 2).length, kind).toBe(2);
    }
    const d = base();
    d.points[2].pin = { kind: 'gear', id: 9 }; // a gear that is not there: nothing to ride on
    expect(deriveEquations(d, { gravity: 9.81 }).constraints.some((c) => c.attached === 2)).toBe(false);
  });

  test('groups led by a gear, by motor housings alone, or held by a locked gear', () => {
    const turns = (d: Design) => deriveEquations(d, { gravity: 9.81 }).coords.map((c) => c.sym);
    const gearLed = base();
    gearLed.joins = [{ id: 0, a: { kind: 'gear', id: 0 }, b: { kind: 'motor', id: 1 } }];
    expect(turns(gearLed)).toContain('ph0');
    const housings = base();
    housings.joins = [{ id: 0, a: { kind: 'motor', id: 0 }, b: { kind: 'motor', id: 1 } }];
    expect(turns(housings)).toContain('ms0');
    const locked = base();
    locked.gears[0].locked = true;
    locked.joins = [{ id: 0, a: { kind: 'gear', id: 0 }, b: { kind: 'gear', id: 1 } }];
    expect(turns(locked)).not.toContain('ph0');
  });
});
