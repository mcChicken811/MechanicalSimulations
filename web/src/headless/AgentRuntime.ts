/**
 * A chip driven by an agent in training: at each of the chip's ticks its readings are kept and the
 * run waits; the agent's next action is the chip's commands for that tick. It is a `ChipRuntime`
 * answering by promise, so the run waits on it exactly as it waits on a program in the app.
 *
 * @module
 */
import type { ChipRuntime, TickInputs, TickResult } from '../mechanics/chips/runtime';

/** The runtime of a chip whose program is an agent's actions. */
export class AgentRuntime implements ChipRuntime {
  /** The chip's readings at the tick the run waits at (ChipIO's arrays: copy before the next tick). */
  inputs: TickInputs | null = null;
  private answer: ((r: TickResult) => void) | null = null;

  constructor(private readonly chip: number) {}

  /** Whether the run is waiting for an action. */
  get waiting(): boolean {
    return this.answer !== null;
  }

  load() {}

  tick(inputs: ReadonlyMap<number, TickInputs>): Promise<TickResult> {
    this.inputs = inputs.get(this.chip) ?? null;
    return new Promise((resolve) => (this.answer = resolve));
  }

  /** The action for the tick the run waits at: the chip's commands, in its manifest's order (NaN: none). */
  act(write: Float64Array) {
    const answer = this.answer;
    this.answer = null;
    answer?.({ outputs: new Map([[this.chip, { write }]]), logs: [], errors: [] });
  }

  /** A new episode: an action still awaited is never given. */
  reset() {
    this.answer = null;
    this.inputs = null;
  }

  dispose() {
    this.reset();
  }
}
