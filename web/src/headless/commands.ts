/**
 * The headless app's commands (see main.ts), given what they read and write so tests can run
 * them: the examples, an example's design, exporting a package, a policy's commands, serving the
 * engine.
 *
 * @module
 */
import { normaliseDesign } from '../app/DesignDocument';
import type { Design } from '../mechanics/model';
import { buildPackage, packPackage, type PackageSettings } from '../mechanics/run/package';
import { defaultFriction, type FrictionSettings, type Integrator, INTEGRATORS } from '../mechanics/simulate';
import { PolicyNetwork } from '../programs/PolicyNetwork';
import { type ProjectFile, readFile as readDesignFile } from '../ui/files';
import { presets } from '../ui/presets';

/** What a command reads and writes. */
export interface CommandIO {
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  out(text: string): void;
  err(text: string): void;
  /** Serve the training engine on standard input and output. */
  serve(): Promise<void>;
}

export const USAGE = 'usage: headless.mjs examples | export (<file.json> | --example NAME) <out.llpkg> [--gravity g] [--damping c] [--step h] [--integrator name] [--tolerance x] [--friction on|off] | serve\n';

/** The value after a flag, if given. */
function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** A Simulation block control saved as a number (a text box's string), else the fallback. */
function controlNumber(c: Record<string, unknown>, id: string, fallback: number): number {
  const v = Number(c[id]);
  return typeof c[id] === 'string' && Number.isFinite(v) ? v : fallback;
}

/** Friction as the project saved it (off with the app's coefficients if none), `--friction on|off` over it. */
function frictionOf(c: Record<string, unknown>, args: string[]): FrictionSettings {
  const num = (id: string, fallback: number) => controlNumber(c, id, fallback);
  const f = flag(args, '--friction');
  return { ...defaultFriction(), enabled: f !== undefined ? f === 'on' : c.friction === true, pin: num('fpin', 0.02), mesh: num('fmesh', 0.5), rail: num('frail', 0.5), coolingTime: num('fcool', 4) };
}

function integratorOf(c: Record<string, unknown>, args: string[]): Integrator {
  const integrator = (flag(args, '--integrator') ?? (typeof c.integrator === 'string' ? c.integrator : 'rk4')) as Integrator;
  if (!(integrator in INTEGRATORS)) throw new Error(`no integrator ${integrator} (${Object.keys(INTEGRATORS).join(', ')})`);
  return integrator;
}

/**
 * The settings a run is packaged with: a project's Simulation block as saved (its controls, by id),
 * else the app's defaults; a flag given overrides each.
 */
export function packageSettings(project: ProjectFile | null, args: string[]): PackageSettings {
  const c = project?.controls ?? {};
  const value = (name: string, id: string, fallback: number) => Number(flag(args, name) ?? controlNumber(c, id, fallback));
  return {
    gravity: Number(flag(args, '--gravity') ?? (c.gravity === false ? 0 : 9.81)),
    damping: value('--damping', 'damping', 0),
    friction: frictionOf(c, args),
    integrator: integratorOf(c, args),
    step: value('--step', 'step-size', 0.001),
    tolerance: value('--tolerance', 'tolerance', 1e-6),
  };
}

/** An example by its name, or the first whose name contains it (any case). */
function example(name: string): Design {
  const p = presets.find((x) => x.name === name) ?? presets.find((x) => x.name.toLowerCase().includes(name.toLowerCase()));
  if (!p) throw new Error(`no example named ${name} (see: examples)`);
  return p.build();
}

/** What `export` packages and where to: an example, or a design or project file (with its settings). */
async function exportSource(args: string[], io: CommandIO): Promise<{ design: Design; project: ProjectFile | null; out: string | undefined }> {
  const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const name = flag(args, '--example');
  if (name !== undefined) return { design: example(name), project: null, out: positional[0] };
  const [file, out] = positional;
  if (!file) throw new Error('export: give a design or project file, or --example NAME');
  const read = readDesignFile(JSON.parse(await io.readText(file)));
  const design = read && normaliseDesign(read.design);
  if (!design) throw new Error(`${file} is not a Linkage Lab design or project`);
  return { design, project: read.project ?? null, out };
}

export async function exportPackage(args: string[], io: CommandIO): Promise<void> {
  const { design, project, out } = await exportSource(args, io);
  if (!out) throw new Error('export: give the package file to write (…/name.llpkg)');
  const pkg = buildPackage(design, packageSettings(project, args));
  const bytes = packPackage(pkg);
  await io.writeBytes(out, bytes);
  io.err(`wrote ${out}: ${(bytes.length / 1024).toFixed(0)} KB, fingerprint ${pkg.fingerprint}, chips ${pkg.chips.length}\n`);
}

/** A policy's commands for rows of observations, as a chip computes them. */
async function policyCommands([json, npz, obs]: string[], io: CommandIO): Promise<void> {
  const net = await PolicyNetwork.read(await io.readBytes(json), await io.readBytes(npz));
  const rows = (JSON.parse(obs) as number[][]).map((o) => {
    const a = new Float64Array(net.doc.actions.length);
    net.act(o, a);
    return [...a];
  });
  io.out(`${JSON.stringify(rows)}\n`);
}

const COMMANDS: Record<string, (args: string[], io: CommandIO) => Promise<void> | void> = {
  examples: (_, io) => presets.forEach((p) => io.out(`${p.name}\n`)),
  design: (args, io) => {
    const p = presets.find((x) => x.name === args[0]);
    if (!p) throw new Error(`no example named ${args[0]} (see: examples)`);
    io.out(`${JSON.stringify(p.build())}\n`);
  },
  export: exportPackage,
  policy: policyCommands,
  serve: (_, io) => io.serve(),
};

/** Runs a command; the exit code (2: no such command, its usage given). */
export async function runCommand(cmd: string | undefined, args: string[], io: CommandIO): Promise<number> {
  const run = cmd === undefined ? undefined : COMMANDS[cmd];
  if (!run) {
    io.err(USAGE);
    return 2;
  }
  await run(args, io);
  return 0;
}
