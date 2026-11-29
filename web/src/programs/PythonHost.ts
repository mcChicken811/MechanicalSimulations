/**
 * Chips' Python programs on a Pyodide interpreter: the `rclpy` stand-in and the host
 * (`python/`) put in its file system, each chip's program loaded, its ticks run. It runs wherever
 * Pyodide does: in the chips' worker in the app, and in Node in the tests.
 *
 * @module
 */
import type { PyodideAPI } from 'pyodide';
import type { ChipError, ChipGraph, ChipLog, ChipRuntime, CompiledProgram, TickInputs, TickResult } from '../mechanics/chips/runtime';
import type { ChipManifest } from '../mechanics/chips/topics';

/** The stand-in's files, by path under `python/`. */
const FILES = import.meta.glob('./python/**/*.py', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Where the stand-in goes in Pyodide's file system (first on `sys.path`). */
const LIB = '/home/pyodide/chiplib';

/** A chip's program as the host loads it. */
export interface ChipLoad {
  manifest: ChipManifest;
  source: string;
  /** Its name in tracebacks (`chip_c1.py`). */
  filename: string;
  /** Parameter values set in the inspector, as text (typed like each parameter's default). */
  params: Record<string, string>;
  attachments: { name: string; data: Uint8Array }[];
}

/** What a tick's JSON from the host holds. */
interface TickJson {
  write: (number | null)[];
  logs: ChipLog[];
  error: (ChipError & { line: number | null; block: string | null }) | null;
  /** Its ROS graph, when it changed. */
  graph?: ChipGraph['nodes'];
}

/** The host on an interpreter. */
export class PythonHost {
  private readonly host: {
    begin(seed: number): void;
    load(chip: number, manifest: string, source: string, filename: string, params: string, folder: string, files: unknown): string;
    tick(chip: number, t: number, reads: string, snapped: string, keys: string): string;
    reset(): void;
  };
  private chips: number[] = [];

  constructor(private readonly py: PyodideAPI) {
    for (const [path, text] of Object.entries(FILES)) {
      const to = `${LIB}/${path.replace(/^\.\/python\//, '')}`;
      py.FS.mkdirTree(to.slice(0, to.lastIndexOf('/')));
      py.FS.writeFile(to, text);
    }
    py.runPython(`import sys\nif ${JSON.stringify(LIB)} not in sys.path: sys.path.insert(0, ${JSON.stringify(LIB)})`);
    this.host = py.pyimport('_linkage_host') as unknown as PythonHost['host'];
  }

  /** Fetch the packages the programs import that Pyodide has but has not loaded (NumPy, …). */
  async packages(chips: readonly ChipLoad[]) {
    for (const c of chips) await this.py.loadPackagesFromImports(c.source);
  }

  /** Load the chips' programs for a new run; what they printed while loading. */
  load(chips: readonly ChipLoad[], seed: number): ChipLog[] {
    this.host.begin(seed);
    this.chips = chips.map((c) => c.manifest.chip);
    const logs: ChipLog[] = [];
    for (const c of chips) {
      const files = this.py.toPy(Object.fromEntries(c.attachments.map((a) => [a.name, a.data])));
      try {
        const out = JSON.parse(this.host.load(c.manifest.chip, JSON.stringify(c.manifest), c.source, c.filename, JSON.stringify(c.params), `/home/pyodide/chips/${c.manifest.namespace.slice(1)}`, files)) as { logs: ChipLog[] };
        logs.push(...out.logs);
      } finally {
        files.destroy();
      }
    }
    return logs;
  }

  /** Run the chips due at a tick. */
  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult {
    const res: TickResult = { outputs: new Map(), logs: [], errors: [] };
    for (const [chip, input] of inputs) {
      if (!this.chips.includes(chip)) continue;
      const reads = JSON.stringify(input.read.map((r) => Array.from(r, (v) => (Number.isNaN(v) ? null : v))));
      const out = JSON.parse(this.host.tick(chip, input.t, reads, JSON.stringify(input.snapped), JSON.stringify(input.keys ?? []))) as TickJson;
      res.outputs.set(chip, { write: Float64Array.from(out.write, (v) => (v === null ? NaN : v)) });
      res.logs.push(...out.logs);
      if (out.graph) (res.graphs ??= []).push({ chip, nodes: out.graph });
      if (out.error) res.errors.push({ chip, message: out.error.message, traceback: out.error.traceback, ...(out.error.block ? { block: out.error.block } : out.error.line ? { line: out.error.line } : {}) });
    }
    return res;
  }

  /** End the programs (their shutdown callbacks run). */
  reset() {
    this.host.reset();
    this.chips = [];
  }
}

/** A chip's program as the host loads it, from its compiled form. */
export function chipLoad(manifest: ChipManifest, program: CompiledProgram): ChipLoad {
  return { manifest, source: program.source, filename: `${manifest.namespace.slice(1)}.py`, params: program.params ?? {}, attachments: program.attachments };
}

/**
 * The host as a runtime that answers at once, on an interpreter in this thread (Node, and the
 * tests). The app runs Python in a worker instead (`PyodideRuntime`), so a program never holds up the page.
 */
export class PythonHostRuntime implements ChipRuntime {
  private pendingLogs: ChipLog[] = [];

  constructor(private readonly host: PythonHost) {}

  load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[], seed: number) {
    this.pendingLogs = this.host.load(chips.map((c) => chipLoad(c.manifest, c.program)), seed);
  }

  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult {
    const r = this.host.tick(inputs);
    if (this.pendingLogs.length) [r.logs, this.pendingLogs] = [[...this.pendingLogs, ...r.logs], []];
    return r;
  }

  reset() {
    this.host.reset();
  }

  dispose() {
    this.host.reset();
  }
}
