/**
 * The right-click list's entries, gathered from whoever has some: each side-panel block adds
 * its own (scenes and weather, integrators, files, examples), asked again each time the list
 * opens or changes, so they show things as they are now.
 *
 * @module
 */
import type { Command } from '../ui/palette';

/** Where entries come from: called each time the list is built. */
export type CommandSource = () => Command[];

/** The sources of the right-click list's entries. */
export class CommandRegistry {
  private readonly sources: CommandSource[] = [];

  add(source: CommandSource) {
    this.sources.push(source);
  }

  /** Every source's entries now, in the order they were added. */
  all(): Command[] {
    return this.sources.flatMap((s) => s());
  }
}
