/**
 * A training run read from disk: a run folder picked in the browser's folder dialog, or a zip of
 * one. Works without the training server, on any computer the folder is copied to.
 *
 * @module
 */
import { readZip } from '../mechanics/io/npz';
import { FileBackedRun } from './RunSource';

/** The path below a run's own folder: "run1/episodes/x.npz" → "episodes/x.npz" (when every path shares that first folder). */
function belowTop(paths: string[]): (p: string) => string {
  const tops = new Set(paths.map((p) => p.split('/')[0]));
  const shared = tops.size === 1 && paths.every((p) => p.includes('/'));
  return shared ? (p) => p.slice(p.indexOf('/') + 1) : (p) => p;
}

/** A run from the files of a picked folder (each with its path in webkitRelativePath). */
export class FolderRun extends FileBackedRun {
  readonly name: string;
  private readonly byPath: Map<string, File>;

  constructor(files: readonly File[]) {
    super();
    const rel = files.map((f) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
    const below = belowTop(rel);
    this.byPath = new Map(files.map((f, i) => [below(rel[i]), f]));
    this.name = rel[0]?.includes('/') ? rel[0].split('/')[0] : 'training run';
  }

  protected paths(): string[] {
    return [...this.byPath.keys()];
  }

  async file(path: string): Promise<Uint8Array | null> {
    const f = this.byPath.get(path);
    return f ? new Uint8Array(await f.arrayBuffer()) : null;
  }
}

/** A run from a zip of its folder. */
export class ZipRun extends FileBackedRun {
  private constructor(
    readonly name: string,
    private readonly byPath: Map<string, Uint8Array>,
  ) {
    super();
  }

  static async read(name: string, bytes: Uint8Array): Promise<ZipRun> {
    const files = await readZip(bytes);
    const below = belowTop([...files.keys()]);
    return new ZipRun(name.replace(/\.zip$/i, ''), new Map([...files].filter(([p]) => !p.endsWith('/')).map(([p, b]) => [below(p), b])));
  }

  protected paths(): string[] {
    return [...this.byPath.keys()];
  }

  async file(path: string): Promise<Uint8Array | null> {
    return this.byPath.get(path) ?? null;
  }
}
