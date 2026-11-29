/**
 * One training environment without the page: a design's run (`RunCore`) with its chips
 * (`ChipBank`), one chip driven by an agent. An episode starts at the chip's first tick (`reset`);
 * each `step` gives the chip its commands for the tick the run waits at, then runs to its next
 * tick. Its readings are what the agent observes; probes give the rest of the run's state for
 * rewards and endings. The run goes exactly as it would in the app with a program on that chip.
 *
 * @module
 */
import { ChipBank } from '../mechanics/chips/ChipBank';
import { readTopics, writeTopics } from '../mechanics/chips/topics';
import type { Derivation } from '../mechanics/derive';
import type { Design } from '../mechanics/model';
import type { PackageSettings } from '../mechanics/run/package';
import { RunCore } from '../mechanics/run/RunCore';
import { AgentRuntime } from './AgentRuntime';
import { type Probe, ProbeReader } from './probes';

/** What an environment is opened with, besides the design. */
export interface EnvOptions {
  /** The chip the agent drives. */
  chip: number;
  probes: readonly Probe[];
  seed?: number;
}

/** Why an episode's step came out as it did: bits of `flags`. */
export const FLAG_FAILED = 1; // the solver could not take a step: the episode cannot go on
export const FLAG_SNAPPED = 2; // a wire snapped during the step

/** A training environment. */
export class HeadlessEnv {
  readonly core: RunCore;
  readonly bank: ChipBank;
  private readonly agent: AgentRuntime;
  private readonly probes: ProbeReader;
  /** The chip's readings at the tick the run waits at: its read topics' fields, concatenated in manifest order. */
  readonly obs: Float64Array;
  /** The probes' values at that tick. */
  readonly probe: Float64Array;
  /** Bits: FLAG_FAILED, FLAG_SNAPPED, for the last reset or step. */
  flags = 0;
  readonly readSize: number;
  readonly writeSize: number;
  private pending: Promise<void> | null = null;
  private failed = false;

  constructor(
    readonly design: Design,
    derivation: Derivation,
    private readonly settings: PackageSettings,
    readonly options: EnvOptions,
  ) {
    if (!design.chips?.some((c) => c.id === options.chip)) throw new Error(`the design has no chip ${options.chip + 1}`);
    this.core = new RunCore(design, derivation, settings);
    this.agent = new AgentRuntime(options.chip);
    this.bank = new ChipBank(design, this.core.sim, this.agent, new Map([[options.chip, { source: '', attachments: [] }]]), options.seed ?? 0);
    this.bank.on((e) => {
      if (e.kind === 'wire-snapped') this.flags |= FLAG_SNAPPED;
    });
    const m = this.bank.manifest(options.chip)!;
    this.readSize = readTopics(m).reduce((a, t) => a + t.fields.length, 0);
    this.writeSize = writeTopics(m).length;
    this.obs = new Float64Array(this.readSize);
    this.probes = new ProbeReader(design, options.probes);
    this.probe = new Float64Array(this.probes.size);
    this.probes.bind(this.core.sim);
  }

  /** Simulated time (s). */
  get t(): number {
    return this.core.sim.t;
  }

  /**
   * Start an episode: the drawing, with parameters set by symbol (a varied mechanism) and initial
   * rates set by coordinate symbol (the rest as the design has them), run to the chip's first tick.
   */
  async reset(params?: Readonly<Record<string, number>>, rates?: Readonly<Record<string, number>>) {
    this.core.reset(params);
    const sim = this.core.sim;
    if (rates && Object.keys(rates).length) {
      this.core.derivation.coords.forEach((c, i) => {
        if (rates[c.sym] !== undefined) sim.qd[i] = rates[c.sym];
      });
      sim.project();
    }
    sim.integrator = this.settings.integrator;
    sim.tolerance = this.settings.tolerance;
    this.probes.bind(sim);
    this.failed = false;
    this.flags = 0;
    this.pending = null;
    await this.bank.restart(this.design, sim);
    await this.run();
  }

  /** Give the chip its commands for this tick (its write topics, manifest order; NaN: none), and run to its next tick. */
  async step(write: Float64Array) {
    this.flags = this.failed ? FLAG_FAILED : 0;
    if (this.failed) return;
    this.agent.act(write);
    if (this.pending) await this.pending;
    this.pending = null;
    await this.run();
  }

  /** Step until the run waits at the chip's next tick (or the solver fails), then read the observation and probes. */
  private async run() {
    const sim = this.core.sim;
    const h = this.settings.step;
    this.pending = null;
    for (;;) {
      const open = this.bank.before(sim, h);
      if (open !== true) {
        if (this.agent.waiting) {
          this.pending = open; // settles once the agent acts
          break;
        }
        await open; // the chips' programs loading: not an agent's turn
        continue;
      }
      if (!sim.step(h) || !sim.qd.every(Number.isFinite)) {
        this.failed = true;
        this.flags |= FLAG_FAILED;
        break;
      }
    }
    const read = this.agent.inputs?.read ?? [];
    let k = 0;
    for (const r of read) for (let i = 0; i < r.length; i++) this.obs[k++] = r[i];
    this.probes.read(sim, this.bank, this.probe, 0);
  }
}
