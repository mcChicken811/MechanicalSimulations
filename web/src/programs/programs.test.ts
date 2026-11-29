import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChipRuntime, TickInputs } from '../mechanics/chips/runtime';
import type { DProgram } from '../mechanics/model';
import { BLOCKLY_VERSION, PYODIDE_VERSION } from './assets';
import { declaredParameters } from './ChipProgram';
import { FakeRuntime } from './FakeRuntime';
import { ProgramTrust } from './ProgramTrust';
import { RoutingRuntime } from './RoutingRuntime';

describe('trusting programs', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it('asks about a program until it is trusted, in this browser, and never about a policy', () => {
    const s = store();
    const p: DProgram = { kind: 'python', source: 'print(1)' };
    expect(new ProgramTrust(s).trusted(p)).toBe(false);
    new ProgramTrust(s).trust(p);
    expect(new ProgramTrust(s).trusted(p)).toBe(true);
    expect(new ProgramTrust(s).trusted({ kind: 'python', source: 'print(2)' })).toBe(false); // changed: asked again
    expect(new ProgramTrust(s).trusted({ kind: 'policy', policy: 'x.json' })).toBe(true);
  });
});

describe('routing chips to their runtimes', () => {
  it('gives each runtime its own chips, and waits only if one does', async () => {
    const a = new FakeRuntime(new Map([[0, () => [1]]]));
    const b = new FakeRuntime(new Map([[1, () => [2]]]), 'by promise');
    const r = new RoutingRuntime(new Map<number, ChipRuntime>([[0, a], [1, b]]));
    const m = (chip: number) => ({ version: 1 as const, chip, namespace: `/chip_c${chip + 1}`, rateHz: 100, topics: [{ name: 'x/command', type: 'std_msgs/Float64' as const, dir: 'out' as const, wire: 0, fields: ['data'] }] });
    await r.load([{ manifest: m(0), program: FakeRuntime.program() }, { manifest: m(1), program: FakeRuntime.program() }], 0);
    const input: TickInputs = { t: 0, read: [], snapped: [] };
    const res = await r.tick(new Map([[0, input], [1, input]]));
    expect([...res.outputs].map(([c, o]) => [c, o.write[0]])).toEqual([[0, 1], [1, 2]]);
    expect(r.tick(new Map([[0, input]]))).not.toBeInstanceOf(Promise); // (chip 0's runtime answers at once)
  });
});

describe('the inspector’s view of a program', () => {
  it('finds the parameters a program declares, with their defaults', () => {
    expect(declaredParameters("a = self.declare_parameter('gain', 2.5).value\nb = node.declare_parameter(\"mode\")\nself.declare_parameter('gain', 1)")).toEqual([{ name: 'gain', default: '2.5' }, { name: 'mode', default: '' }]);
  });
});

it('loads the versions of Pyodide and Blockly that package.json has', () => {
  const deps = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).dependencies;
  expect([PYODIDE_VERSION, BLOCKLY_VERSION]).toEqual([deps.pyodide, deps.blockly]);
});
