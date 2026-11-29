/**
 * A mechanism package: everything an engine outside the app needs to run a design as the app
 * does: the design, the run's settings, the derived equations as tables, what the force elements
 * and PID controllers need, the initial state, and each chip's manifest and wiring. Written as a
 * `.llpkg` file: an uncompressed zip of `package.json` and `.npy` arrays (npz.ts), with a
 * fingerprint that detects any difference.
 *
 * @module
 */
import { Poly } from '../../cas/poly';
import { type Anchor, chipAnchor, wireEndAnchor } from '../chips/anchors';
import { type ChipManifest, manifestOf } from '../chips/topics';
import type { Derivation } from '../derive';
import { fnv1a64, type NumArray, readNpz, writeNpz } from '../io/npz';
import type { Design } from '../model';
import type { ControllerSpec, FrictionSettings, Integrator } from '../simulate';
import { controllerSpecs } from './controllerSpecs';
import { RunCore } from './RunCore';
import { buildTables, type EquationTables, type TermTable } from './tables';

/** The package format's name and version. */
export const PACKAGE_FORMAT = 'linkage-lab-package';
export const PACKAGE_VERSION = 1;

/** The settings a run is packaged with. */
export interface PackageSettings {
  /** m/s²; 0 without gravity. */
  gravity: number;
  /** Air drag (1/s). */
  damping: number;
  friction: FrictionSettings;
  integrator: Integrator;
  /** Step (s; the adaptive integrator's largest). */
  step: number;
  /** The adaptive integrator's tolerance. */
  tolerance: number;
}

/** A chip as an engine runs it: its manifest, where it is, and its wires' far ends and lengths. */
export interface PackagedChip {
  manifest: ChipManifest;
  anchor: Anchor | null;
  wires: { id: number; length: number; end: Anchor | null }[];
}

/** A packaged mechanism. */
export interface MechanismPackage {
  format: typeof PACKAGE_FORMAT;
  version: typeof PACKAGE_VERSION;
  /** 64-bit FNV-1a of everything else (header without it, then the arrays by name). */
  fingerprint: string;
  design: Design;
  settings: PackageSettings;
  /** The derivation without its polynomials (they are the tables): coordinates, parameters, motors, propellers, gears, joints, meshes, stops, springs. */
  derivation: Record<string, unknown>;
  controllers: ControllerSpec[];
  /** The state the run starts in: the drawing, at its initial rates made consistent with the constraints. */
  initial: { q: number[]; qd: number[] };
  chips: PackagedChip[];
  tables: EquationTables;
}

/** A copy of a value with its polynomials (and maps of them) left out: the JSON an engine needs. */
function withoutPolys(x: unknown): unknown {
  if (x instanceof Poly) return undefined;
  if (x instanceof Map) return undefined;
  if (Array.isArray(x)) {
    const out = x.map(withoutPolys);
    return out.every((v) => v === undefined) && x.length ? undefined : out;
  }
  if (x && typeof x === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      const w = withoutPolys(v);
      if (w !== undefined) out[k] = w;
    }
    return out;
  }
  return x;
}

/**
 * Package a design with its settings: derived as the app derives it (or from a derivation of it
 * already made, with the same gravity), started as the app starts it.
 */
export function buildPackage(design: Design, settings: PackageSettings, derivation?: Derivation): MechanismPackage {
  const core = derivation ? new RunCore(design, derivation, settings) : RunCore.derive(design, settings);
  const d = core.derivation;
  const chips = (design.chips ?? []).map((c): PackagedChip => ({
    manifest: manifestOf(design, c),
    anchor: chipAnchor(design, c),
    wires: (design.wires ?? []).filter((w) => w.chip === c.id).map((w) => ({ id: w.id, length: w.length, end: wireEndAnchor(design, w) })),
  }));
  const pkg: MechanismPackage = {
    format: PACKAGE_FORMAT,
    version: PACKAGE_VERSION,
    fingerprint: '',
    design: JSON.parse(JSON.stringify(design)),
    settings: JSON.parse(JSON.stringify(settings)),
    derivation: withoutPolys(d) as Record<string, unknown>,
    controllers: controllerSpecs(design),
    initial: { q: [...core.sim.q], qd: [...core.sim.qd] },
    chips,
    tables: buildTables(d),
  };
  pkg.fingerprint = fingerprintOf(pkg);
  return pkg;
}

/** The package's arrays, by name in the file. */
function arraysOf(t: EquationTables): Record<string, NumArray> {
  const out: Record<string, NumArray> = {};
  for (const [k, v] of Object.entries(t.atoms)) out[`atoms.${k}`] = v;
  for (const [set, tab] of Object.entries(t.sets)) for (const [k, v] of Object.entries(tab)) out[`sets.${set}.${k}`] = v as NumArray;
  return out;
}

/** The header: everything but the arrays and the fingerprint. */
function headerOf(p: MechanismPackage): Omit<MechanismPackage, 'tables' | 'fingerprint'> & { sets: string[] } {
  const { tables, fingerprint: _, ...rest } = p;
  return { ...rest, sets: Object.keys(tables.sets) };
}

/** A package's fingerprint: of its header (without the fingerprint), then its arrays in name order. */
export function fingerprintOf(p: MechanismPackage): string {
  const arrays = arraysOf(p.tables);
  const enc = new TextEncoder();
  return fnv1a64([enc.encode(JSON.stringify(headerOf(p))), ...Object.keys(arrays).sort().map((k) => new Uint8Array(arrays[k].buffer, arrays[k].byteOffset, arrays[k].byteLength))]);
}

/** A package as `.llpkg` bytes. */
export function packPackage(p: MechanismPackage): Uint8Array {
  return writeNpz(arraysOf(p.tables), { package: { ...headerOf(p), fingerprint: p.fingerprint } });
}

/** A package from `.llpkg` bytes; throws if it is not one, or its fingerprint does not match its content. */
export async function unpackPackage(bytes: Uint8Array): Promise<MechanismPackage> {
  const { arrays, json } = await readNpz(bytes);
  const head = json.get('package') as (Omit<MechanismPackage, 'tables'> & { sets: string[] }) | undefined;
  if (head?.format !== PACKAGE_FORMAT) throw new Error('not a Linkage Lab mechanism package');
  if (head.version !== PACKAGE_VERSION) throw new Error(`mechanism package version ${head.version}; this reads version ${PACKAGE_VERSION}`);
  const get = (name: string) => {
    const a = arrays.get(name);
    if (!a) throw new Error(`mechanism package: ${name} is missing`);
    return a.data;
  };
  const tables: EquationTables = {
    atoms: { kind: get('atoms.kind') as Uint8Array, argStart: get('atoms.argStart') as Uint32Array, argVar: get('atoms.argVar') as Uint32Array, argCoef: get('atoms.argCoef') as Float64Array },
    sets: Object.fromEntries(
      head.sets.map((set): [string, TermTable] => [
        set,
        { outStart: get(`sets.${set}.outStart`) as Uint32Array, termCoef: get(`sets.${set}.termCoef`) as Float64Array, factorStart: get(`sets.${set}.factorStart`) as Uint32Array, factorAtom: get(`sets.${set}.factorAtom`) as Uint32Array, factorPow: get(`sets.${set}.factorPow`) as Uint32Array },
      ]),
    ),
  };
  const { sets: _, ...rest } = head;
  const pkg: MechanismPackage = { ...rest, tables };
  if (fingerprintOf(pkg) !== pkg.fingerprint) throw new Error('mechanism package: its fingerprint does not match its content (changed or damaged)');
  return pkg;
}
