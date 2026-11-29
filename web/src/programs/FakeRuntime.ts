/**
 * A runtime of TypeScript functions, one per chip, for tests: each tick, a chip's function gets
 * its readings and returns its commands (in its manifest's order; NaN or nothing: no command). It
 * can answer at once or by promise, to test both ways a run waits.
 *
 * @module
 */
import type { ChipRuntime, CompiledProgram, TickInputs, TickOutputs, TickResult } from '../mechanics/chips/runtime';
import type { ChipManifest } from '../mechanics/chips/topics';

/** A chip's program as a function: its readings at a tick → its commands. Throwing stops it, as an error would. */
export type FakeProgram = (input: TickInputs, manifest: ChipManifest) => readonly number[] | void;

/** Runs chips' programs given as functions. */
export class FakeRuntime implements ChipRuntime {
  /** Ticks run so far, and the times of each. */
  readonly ticks: number[] = [];
  private manifests = new Map<number, ChipManifest>();

  constructor(
    private readonly programs: ReadonlyMap<number, FakeProgram>,
    private readonly answer: 'at once' | 'by promise' = 'at once',
  ) {}

  /** A compiled program for a chip whose function this runtime has (its source is not run). */
  static program(): CompiledProgram {
    return { source: '', attachments: [] };
  }

  load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[]): void | Promise<void> {
    this.manifests = new Map(chips.map((c) => [c.manifest.chip, c.manifest]));
    return this.answer === 'by promise' ? Promise.resolve() : undefined;
  }

  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult | Promise<TickResult> {
    const res: TickResult = { outputs: new Map(), logs: [], errors: [] };
    for (const [chip, input] of inputs) {
      const m = this.manifests.get(chip);
      const f = this.programs.get(chip);
      if (!m || !f) continue;
      this.ticks.push(input.t);
      try {
        const out = f(input, m) ?? [];
        const write = new Float64Array(m.topics.filter((t) => t.dir === 'out').length).fill(NaN);
        out.forEach((v, i) => (write[i] = v));
        res.outputs.set(chip, { write } satisfies TickOutputs);
      } catch (e) {
        res.errors.push({ chip, message: e instanceof Error ? e.message : String(e), traceback: '' });
      }
    }
    return this.answer === 'by promise' ? Promise.resolve(res) : res;
  }

  reset() {
    this.ticks.length = 0;
  }

  dispose() {}
}
