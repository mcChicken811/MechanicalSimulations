/**
 * Linkage Lab without the page, in Node: built into `dist/headless.mjs` (`npm run build`).
 *
 * - `node dist/headless.mjs examples`: the examples' names.
 * - `node dist/headless.mjs design NAME`: an example's design, as JSON (to build packages from in tests).
 * - `node dist/headless.mjs export <design or project .json | --example NAME> <out.llpkg> [--gravity m/s²] [--damping 1/s] [--step s] [--integrator NAME] [--tolerance x] [--friction on|off]`:
 *   package a design for training, as the app's Export package does: a project with the Simulation
 *   block's settings it was saved with (gravity, air drag, integrator, step, tolerance, friction),
 *   each flag given overriding its setting; a design or an example with the app's defaults.
 * - `node dist/headless.mjs serve`: the training engine, over standard input and output (EngineServer.ts).
 * - `node dist/headless.mjs policy NAME.json NAME.npz '[[obs…], …]'`: a policy's commands for observations, as a chip computes
 *   them (JSON on standard output), to check the app's evaluation against Python's.
 *
 * @module
 */
import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { normaliseDesign } from '../app/DesignDocument';
import { buildPackage, packPackage } from '../mechanics/run/package';
import { defaultFriction, type FrictionSettings, type Integrator, INTEGRATORS } from '../mechanics/simulate';
import type { PackageSettings } from '../mechanics/run/package';
import { type ProjectFile, readFile as readDesignFile } from '../ui/files';
import { presets } from '../ui/presets';
import { serveFrames } from './EngineServer';
import { PolicyNetwork } from '../programs/PolicyNetwork';

/** The value after a flag, if given. */
function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/**
 * The settings a run is packaged with: a project's Simulation block as saved (its controls, by id),
 * else the app's defaults; a flag given overrides each.
 */
export function packageSettings(project: ProjectFile | null, args: string[]): PackageSettings {
  const c = project?.controls ?? {};
  const num = (id: string, fallback: number) => {
    const v = Number(c[id]);
    return typeof c[id] === 'string' && Number.isFinite(v) ? v : fallback;
  };
  const friction: FrictionSettings = { ...defaultFriction(), enabled: c.friction === true, pin: num('fpin', 0.02), mesh: num('fmesh', 0.5), rail: num('frail', 0.5), coolingTime: num('fcool', 4) };
  const f = flag(args, '--friction');
  if (f !== undefined) friction.enabled = f === 'on';
  const integrator = (flag(args, '--integrator') ?? (typeof c.integrator === 'string' ? c.integrator : 'rk4')) as Integrator;
  if (!(integrator in INTEGRATORS)) throw new Error(`no integrator ${integrator} (${Object.keys(INTEGRATORS).join(', ')})`);
  return {
    gravity: Number(flag(args, '--gravity') ?? (c.gravity === false ? 0 : 9.81)),
    damping: Number(flag(args, '--damping') ?? num('damping', 0)),
    friction,
    integrator,
    step: Number(flag(args, '--step') ?? num('step-size', 0.001)),
    tolerance: Number(flag(args, '--tolerance') ?? num('tolerance', 1e-6)),
  };
}

async function exportPackage(args: string[]) {
  const example = flag(args, '--example');
  const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  let design;
  let project: ProjectFile | null = null;
  let out: string | undefined;
  if (example !== undefined) {
    const p = presets.find((x) => x.name === example) ?? presets.find((x) => x.name.toLowerCase().includes(example.toLowerCase()));
    if (!p) throw new Error(`no example named ${example} (see: examples)`);
    design = p.build();
    out = positional[0];
  } else {
    const [file, o] = positional;
    if (!file) throw new Error('export: give a design or project file, or --example NAME');
    const read = readDesignFile(JSON.parse(await readFile(file, 'utf8')));
    design = read && normaliseDesign(read.design);
    project = read?.project ?? null;
    if (!design) throw new Error(`${file} is not a Linkage Lab design or project`);
    out = o;
  }
  if (!out) throw new Error('export: give the package file to write (…/name.llpkg)');
  const pkg = buildPackage(design, packageSettings(project, args));
  const bytes = packPackage(pkg);
  await writeFile(out, bytes);
  process.stderr.write(`wrote ${out}: ${(bytes.length / 1024).toFixed(0)} KB, fingerprint ${pkg.fingerprint}, chips ${pkg.chips.length}\n`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'examples') {
    for (const p of presets) process.stdout.write(`${p.name}\n`);
  } else if (cmd === 'design') {
    const p = presets.find((x) => x.name === args[0]);
    if (!p) throw new Error(`no example named ${args[0]} (see: examples)`);
    process.stdout.write(`${JSON.stringify(p.build())}\n`);
  } else if (cmd === 'export') {
    await exportPackage(args);
  } else if (cmd === 'policy') {
    const [json, npz, obs] = args;
    const net = await PolicyNetwork.read(await readFile(json), await readFile(npz));
    const rows = JSON.parse(obs) as number[][];
    const out = rows.map((o) => {
      const a = new Float64Array(net.doc.actions.length);
      net.act(o, a);
      return [...a];
    });
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } else if (cmd === 'serve') {
    // standard output carries the protocol: anything logged goes to standard error
    console.log = console.info = console.warn = (...a: unknown[]) => process.stderr.write(`${a.join(' ')}\n`);
    await serveFrames(process.stdin, (b) => process.stdout.write(b));
  } else {
    process.stderr.write('usage: headless.mjs examples | export (<file.json> | --example NAME) <out.llpkg> [--gravity g] [--damping c] [--step h] [--integrator name] [--tolerance x] [--friction on|off] | serve\n');
    process.exitCode = 2;
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
