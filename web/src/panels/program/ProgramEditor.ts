/**
 * What the program panel holds: an editor of one kind of program (Python as text, or blocks). The
 * panel works any of them through this, so it never knows which it has.
 *
 * @module
 */
import type { ChipManifest } from '../../mechanics/chips/topics';
import type { DProgram } from '../../mechanics/model';

/** Where an error happened: a line of Python, or a block. */
export type ErrorPlace = { line: number } | { block: string };

/** An editor of a chip's program. */
export interface ProgramEditor {
  /** Put the editor in `host`, showing `program`; `changed` is called when the user edits it. */
  mount(host: HTMLElement, program: DProgram, manifest: ChipManifest, changed: () => void): void | Promise<void>;
  /** The program as edited (the same kind, its other fields kept). */
  program(): DProgram;
  /** Show where an error happened, with its message; null clears it. */
  showError(place: ErrorPlace | null, message: string): void;
  /** Give the editor the keyboard. */
  focus(): void;
  /**
   * The window is now drawn at scale k (CSS). An editor whose pointer handling assumes no CSS
   * scale undoes it on its own element and zooms itself by k instead; one that copes (CodeMirror)
   * leaves this out.
   */
  setScale?(k: number): void;
  /** Take the editor out of the page. */
  dispose(): void;
}
