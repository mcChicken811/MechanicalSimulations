import { describe, expect, it } from 'vitest';
import { compile } from '../../cas/codegen';
import { presets } from '../../ui/presets';
import { deriveEquations } from '../derive';
import { readNpz, writeNpz } from '../io/npz';
import { defaultFriction, equationSets } from '../simulate';
import { buildPackage, type PackageSettings, packPackage, unpackPackage } from './package';
import { RunCore } from './RunCore';
import { evaluateAtoms, evaluateSet } from './tables';

const SETTINGS: PackageSettings = { gravity: 9.81, damping: 0, friction: defaultFriction(), integrator: 'rk4', step: 0.001, tolerance: 1e-6 };

/** A deterministic pseudo-random sequence (so a failure repeats). */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
}

describe('equation tables', () => {
  it('evaluate to the compiled functions’ results bit for bit, for every example', () => {
    const r = rng(7);
    for (const p of presets) {
      const d = deriveEquations(p.build(), { gravity: 9.81 });
      const { tables } = buildPackage(p.build(), SETTINGS);
      const n = d.coords.length;
      const inputs = { coords: d.coords.map((c) => c.sym), vels: d.coords.map((c) => c.vel), params: d.params.map((x) => x.sym) };
      const q = Float64Array.from(d.coords, (c) => c.initial + 0.3 * r());
      const qd = Float64Array.from(d.coords, () => 2 * r());
      const params = Float64Array.from(d.params, (x) => x.value);
      const vars = Float64Array.from([...q, ...qd, ...params]);
      const atoms = new Float64Array(tables.atoms.kind.length);
      evaluateAtoms(tables.atoms, vars, atoms);
      for (const [name, polys] of Object.entries(equationSets(d))) {
        const want = new Float64Array(polys.length);
        compile(polys, inputs)(q, qd, params, want);
        const got = new Float64Array(polys.length);
        evaluateSet(tables.sets[name], atoms, got);
        expect({ example: p.name, set: name, values: [...got] }).toEqual({ example: p.name, set: name, values: [...want] });
      }
      expect(n).toBeGreaterThan(0);
    }
  }, 60_000); // (every example compiled and evaluated: slow under coverage)
});

describe('mechanism packages', () => {
  it('read back exactly what was written, fingerprint included', async () => {
    const preset = presets.find((p) => p.name.includes('PID'))!;
    const pkg = buildPackage(preset.build(), SETTINGS);
    const back = await unpackPackage(packPackage(pkg));
    expect(back.fingerprint).toBe(pkg.fingerprint);
    expect(back).toEqual(pkg);
    expect(buildPackage(preset.build(), SETTINGS).fingerprint).toBe(pkg.fingerprint); // the same design, the same fingerprint
    expect(buildPackage(preset.build(), { ...SETTINGS, damping: 0.1 }).fingerprint).not.toBe(pkg.fingerprint);
  });

  it('start where the app starts, with the chips’ manifests and wiring', () => {
    const d = presets[0].build();
    d.chips = [{ id: 0, on: { kind: 'link', id: 0 }, at: [0.1, 0], rateHz: 50, program: null }];
    d.wires = [{ id: 0, chip: 0, to: { kind: 'sensor', body: { kind: 'point', id: 1 }, at: [0, 0] }, length: 5 }];
    d.initialRates = { [deriveEquations(d, { gravity: 9.81 }).coords[0].sym]: 1 };
    const pkg = buildPackage(d, SETTINGS);
    const core = RunCore.derive(d, SETTINGS);
    expect(pkg.initial.q).toEqual([...core.sim.q]);
    expect(pkg.initial.qd).toEqual([...core.sim.qd]);
    expect(pkg.chips[0].manifest.rateHz).toBe(50);
    expect(pkg.chips[0].anchor).toEqual({ kind: 'bar', a: 0, b: 1, u: 0.1, v: 0 });
    expect(pkg.chips[0].wires[0].end).toEqual({ kind: 'point', id: 1 });
    expect(JSON.stringify(pkg.derivation)).not.toContain('"terms"'); // no polynomials in the header
  });

  it('refuse a file that was changed', async () => {
    const bytes = packPackage(buildPackage(presets[0].build(), SETTINGS));
    const { arrays, json } = await readNpz(bytes);
    const head = json.get('package') as { settings: PackageSettings };
    head.settings.damping = 0.5;
    const changed = writeNpz(Object.fromEntries([...arrays].map(([k, v]) => [k, v])), { package: head });
    await expect(unpackPackage(changed)).rejects.toThrow('fingerprint');
    await expect(unpackPackage(writeNpz({}, { other: 1 }))).rejects.toThrow('not a Linkage Lab mechanism package');
  });
});
