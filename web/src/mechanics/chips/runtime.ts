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
  /** Parameter values set in the chip's inspector, as text (Python programs). */
  params?: Record<string, string>;
  /** For block programs: the block a line of the source belongs to, to show errors on blocks. */
  blockAt?(line: number): string | null;
  /** Finish compiling before it runs (a block program loads Blockly first), if it has to. */
  prepare?(): Promise<void>;
}

/** A chip's readings at a tick. */
export interface TickInputs {
  /** Simulated time (s). */
  t: number;
  /** Per topic the chip reads (manifest order), its fields' values; NaN where a snapped wire brings nothing. */
  read: Float64Array[];
  /** Names of the chip's wires that snapped since its last tick. */
  snapped: readonly string[];
  /** Keys pressed and released on the page since its last tick, in order (`/keyboard`). */
  keys?: readonly KeyEvent[];
}

/** A key pressed or released (the keyboard's repeats left out). */
export interface KeyEvent {
  /** `'w'` (letters in lower case), `'1'`, `'space'`, `'ArrowUp'`: the browser's `key`. */
  key: string;
  /** The physical key: `'KeyW'`, `'Space'`: the browser's `code`. */
  code: string;
  down: boolean;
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
  /** For a block program: the block it happened in. */
  block?: string;
  /** It did not answer in time, and its runtime was stopped (the run should pause). */
  stuck?: boolean;
}

/** A node of a chip's ROS graph: the topics it publishes and subscribes to (as it named them), its timers' periods (s). */
export interface GraphNode {
  name: string;
  publishes: string[];
  subscribes: string[];
  timers: number[];
}

/** A chip's ROS graph as its program has made it. */
export interface ChipGraph {
  chip: number;
  nodes: GraphNode[];
}

/** What the chips did at a tick. */
export interface TickResult {
  outputs: Map<number, TickOutputs>;
  logs: ChipLog[];
  errors: ChipError[];
  /** The graphs of chips whose nodes, topics or timers changed (a chip's first tick included). */
  graphs?: ChipGraph[];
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
