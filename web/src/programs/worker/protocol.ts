/**
 * What the page and the chips' worker say to each other: each request has an id, and its answer
 * (or its failure) the same id; while loading, the worker also says how far it has got.
 *
 * @module
 */
import type { TickInputs } from '../../mechanics/chips/runtime';
import type { ChipLoad } from '../PythonHost';

/** Where Pyodide's own files are, and where the packages programs import are. */
export interface PyodideFiles {
  core: string;
  packages: string;
}

/** A request, before it is given its id. */
export type Request = { kind: 'load'; files: PyodideFiles; chips: ChipLoad[]; seed: number } | { kind: 'tick'; inputs: Map<number, TickInputs> } | { kind: 'reset' };

export type ToWorker = Request & { id: number };

/** How far loading has got: Python itself, the packages the programs import, the programs. */
export type LoadStage = 'python' | 'packages' | 'programs';

export type FromWorker = { id: number; result: unknown } | { id: number; failed: string } | { id: number; stage: LoadStage };
