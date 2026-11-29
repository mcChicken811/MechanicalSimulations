/**
 * What runs chips' programs, as the run sees it: a `ChipRuntime` is handed each chip's readings at
 * its ticks and gives back its commands. Python in a worker, a TypeScript fake in tests, and an
 * agent in training all implement it; the run never knows which it has. Readings and commands
 * are numbers in the order of the chip's manifest (topics.ts).
 *
 * @module
 */
import type { ChipManifest } from './topics';

/** A program, whatever it was written in, as a runtime runs it. */
export interface CompiledProgram {
  /** Python source. */
  source: string;
  /** Files the program reads, by name. */
  attachments: { name: string; data: Uint8Array }[];
  /** For block programs: the block a line of the source belongs to, to show errors on blocks. */
  blockAt?(line: number): string | null;
}

/** A chip's readings at a tick. */
export interface TickInputs {
  /** Simulated time (s). */
  t: number;
  /** Per topic the chip reads (manifest order), its fields' values; NaN where a snapped wire brings nothing. */
  read: Float64Array[];
  /** Names of the chip's wires that snapped since its last tick. */
  snapped: readonly string[];
}

/** A chip's commands at a tick. */
export interface TickOutputs {
  /** Per topic the chip publishes (manifest order), the value published; NaN where nothing was (the last command holds). */
  write: Float64Array;
}

/** What a chip's program said at a tick. */
export interface ChipLog {
  chip: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

/** An error that stopped a chip's program. */
export interface ChipError {
  chip: number;
  message: string;
  traceback: string;
  /** The line of the program it happened on, if known. */
  line?: number;
}

/** What the chips did at a tick. */
export interface TickResult {
  outputs: Map<number, TickOutputs>;
  logs: ChipLog[];
  errors: ChipError[];
}

/** Runs chips' programs. A synchronous answer lets the run carry on at once; a promise makes it wait. */
export interface ChipRuntime {
  /** Load the chips' programs, ready for their first tick. */
  load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[], seed: number): void | Promise<void>;
  /** Run the chips due at this tick on their readings; their commands. */
  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult | Promise<TickResult>;
  /** End the programs and clear their state, keeping what is loaded. */
  reset(): void | Promise<void>;
  dispose(): void;
}
