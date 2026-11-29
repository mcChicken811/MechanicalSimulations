/**
 * The chips during a run, without the page: before every step their wires are measured (and
 * snap); at each chip's ticks its readings go to the runtime and its commands come back, held
 * until its next tick. The run never steps past a tick until the runtime has answered it, so
 * runs stay repeatable however long a program takes. The app, Node and the training engines run
 * chips through this alike.
 *
 * @module
 */
import type { DChip, Design } from '../model';
import type { Simulator } from '../simulate';
import { ChipIO } from './ChipIO';
import type { ChipError, ChipGraph, ChipLog, ChipRuntime, CompiledProgram, KeyEvent, TickInputs, TickResult } from './runtime';
import type { ChipManifest } from './topics';
import { WireMonitor } from './WireMonitor';

/** A point in simulated time a run may not step past until the gate lets it. */
export interface StepGate {
  /** Before a step of h from the simulator's state: true to step now, or a promise to wait for first. */
  before(sim: Simulator, h: number): true | Promise<void>;
}

/** A chip's status: no program, loading it, running, or stopped by an error. */
export type ChipStatus = 'idle' | 'loading' | 'running' | 'crashed';

/** What happens to the chips, for the page (messages, sounds, lights) to show. */
export type ChipEvent =
  | { kind: 'wire-snapped'; wires: readonly number[] }
  | { kind: 'log'; log: ChipLog }
  | { kind: 'graph'; graph: ChipGraph }
  | { kind: 'error'; error: ChipError }
  | { kind: 'status'; chip: number; status: ChipStatus };

const NONE: readonly string[] = [];

const isPromise = <T>(x: T | Promise<T>): x is Promise<T> => typeof (x as Promise<T>)?.then === 'function';

/** The chips of a run. */
export class ChipBank implements StepGate {
  readonly wires: WireMonitor;
  private readonly io: ChipIO;
  private readonly statusOf = new Map<number, ChipStatus>();
  /** Each running chip's next tick (s of simulated time). */
  private readonly next = new Map<number, number>();
  /** Per chip, its wires' names that snapped since its last tick. */
  private readonly snappedSince = new Map<number, string[]>();
  /** Per chip, the keys pressed and released since its last tick. */
  private readonly keysSince = new Map<number, KeyEvent[]>();
  private readonly listeners: ((e: ChipEvent) => void)[] = [];
  private loaded = false;
  private loading: Promise<void> | null = null;
  private pending: Promise<void> | null = null;
  private disposed = false;
  /** Counts restarts: an answer to a tick from before the latest restart is ignored. */
  private epoch = 0;

  constructor(
    private design: Design,
    private sim: Simulator,
    private readonly runtime: ChipRuntime | null,
    private readonly programs: ReadonlyMap<number, CompiledProgram>,
    private readonly seed = 0,
  ) {
    this.wires = new WireMonitor(design, sim);
    this.io = new ChipIO(design, sim, this.chips());
    for (const c of design.chips ?? []) this.statusOf.set(c.id, this.programmed(c) ? 'loading' : 'idle');
  }

  /** A chip's manifest. */
  manifest(chip: number): ChipManifest | undefined {
    return this.io.manifest(chip);
  }

  status(chip: number): ChipStatus {
    return this.statusOf.get(chip) ?? 'idle';
  }

  on(f: (e: ChipEvent) => void) {
    this.listeners.push(f);
  }

  /** Follow a new simulator (a rebuild, or bars broken): programs, snapped wires and ticks carry on. */
  rebind(design: Design, sim: Simulator) {
    [this.design, this.sim] = [design, sim];
    this.wires.rebind(design, sim);
    this.io.rebind(design, sim, this.chips());
  }

  /**
   * Start over on a fresh simulator (a training episode): wires whole, programs reset, every
   * running chip ticking again from the start.
   */
  restart(design: Design, sim: Simulator): void | Promise<void> {
    this.epoch++;
    this.pending = null;
    this.wires.snapped.clear();
    this.snappedSince.clear();
    this.keysSince.clear();
    this.rebind(design, sim);
    this.io.forgetAngles(); // a bar's angle starts within a turn, not where the last episode left it
    for (const [id, s] of this.statusOf) if (s === 'crashed') this.setStatus(id, 'running');
    for (const id of this.next.keys()) this.next.set(id, sim.t);
    return this.runtime?.reset();
  }

  /** A key pressed or released: every running chip has it at its next tick. */
  key(e: KeyEvent) {
    for (const id of this.next.keys()) {
      if (this.statusOf.get(id) !== 'running') continue; // (a crashed chip has no next tick to take them)
      const list = this.keysSince.get(id) ?? [];
      list.push(e);
      this.keysSince.set(id, list);
    }
  }

  /** Stop answering: a reply still on its way is dropped. */
  dispose() {
    this.disposed = true;
    this.listeners.length = 0;
  }

  before(sim: Simulator, h: number): true | Promise<void> {
    const snapped = this.wires.check();
    if (snapped.length) this.snap(snapped);
    if (!this.runtime || !this.programs.size) return true;
    if (this.pending) return this.pending;
    const loading = this.loaded ? null : this.load();
    if (loading) return loading;
    const due = [...this.next].filter(([id, t]) => this.statusOf.get(id) === 'running' && sim.t + h / 2 >= t).map(([id]) => id);
    if (!due.length) return true;
    const r = this.runtime.tick(this.inputsFor(due));
    if (isPromise(r)) return this.awaitTick(r, due, h);
    this.finish(r, due, h);
    return true;
  }

  /** The due chips' readings, with the wires snapped and keys pressed since their last tick (then forgotten). */
  private inputsFor(due: number[]): Map<number, TickInputs> {
    this.io.prepare();
    const inputs = new Map<number, TickInputs>();
    for (const id of due) {
      const keys = this.keysSince.get(id);
      inputs.set(id, { ...this.io.read(id, this.wires.snapped, this.snappedSince.get(id) ?? NONE), ...(keys ? { keys } : {}) });
      this.snappedSince.delete(id);
      this.keysSince.delete(id);
    }
    return inputs;
  }

  /** A tick answered later: applied when it comes, unless the run was reset or disposed meanwhile; a failure crashes the chips. */
  private awaitTick(r: Promise<TickResult>, ticked: number[], h: number): Promise<void> {
    const epoch = this.epoch;
    const current = () => !this.disposed && epoch === this.epoch;
    this.pending = r.then(
      (res) => {
        if (!current()) return;
        this.pending = null;
        this.finish(res, ticked, h);
      },
      (err: unknown) => {
        if (!current()) return;
        this.pending = null;
        const stuck = (err as { stuck?: boolean })?.stuck === true;
        for (const id of ticked) this.crash({ chip: id, message: String(err instanceof Error ? err.message : err), traceback: '', ...(stuck ? { stuck } : {}) });
      },
    );
    return this.pending;
  }

  /** Load the programs; null once loaded (synchronously), else the promise of it. */
  private load(): Promise<void> | null {
    if (this.loading) return this.loading;
    const chips = this.chips().filter((c) => this.programmed(c));
    const list = chips.map((c) => ({ manifest: this.io.manifest(c.id)!, program: this.programs.get(c.id)! }));
    const ready = () => {
      this.loaded = true;
      for (const c of chips) {
        this.setStatus(c.id, 'running');
        this.next.set(c.id, this.sim.t);
      }
    };
    try {
      const r = this.runtime!.load(list, this.seed);
      if (!isPromise(r)) {
        ready();
        return null;
      }
      this.loading = r.then(ready, (err: unknown) => this.failedToLoad(chips, err));
      return this.loading;
    } catch (err) {
      this.failedToLoad(chips, err);
      return null;
    }
  }

  private failedToLoad(chips: { id: number }[], err: unknown): void {
    this.loaded = true;
    for (const c of chips) this.crash({ chip: c.id, message: `Its program could not be loaded: ${err instanceof Error ? err.message : String(err)}`, traceback: '' });
  }

  /** Apply what the chips said at a tick, and set their next ticks. */
  private finish(res: TickResult, ticked: readonly number[], h: number) {
    for (const id of ticked.filter((x) => this.statusOf.get(x) === 'running')) {
      const out = res.outputs.get(id);
      if (out) this.io.apply(id, out, this.wires.snapped);
      this.scheduleNext(id, h);
    }
    for (const log of res.logs) this.emit({ kind: 'log', log });
    for (const graph of res.graphs ?? []) this.emit({ kind: 'graph', graph });
    for (const e of res.errors) this.crash(e);
  }

  /** A chip's next tick: a whole number of steps on at its rate, after now (a big step queues none up behind it). */
  private scheduleNext(id: number, h: number): void {
    const chip = this.design.chips?.find((c) => c.id === id);
    const period = Math.max(1, Math.round(1 / ((chip?.rateHz ?? 100) * h))) * h;
    let t = this.next.get(id)! + period;
    while (t <= this.sim.t + h / 2) t += period;
    this.next.set(id, t);
  }

  /** A chip's program stopped with an error: what it drives is cut off. */
  private crash(error: ChipError) {
    if (this.statusOf.get(error.chip) === 'crashed') return;
    this.io.cutOffChip(error.chip);
    this.setStatus(error.chip, 'crashed');
    this.emit({ kind: 'error', error });
  }

  /** Wires that just snapped: cut off what they drive, and tell their chips at their next tick. */
  private snap(wires: readonly number[]) {
    this.io.cutOff(wires);
    for (const id of wires) {
      const w = this.design.wires?.find((x) => x.id === id);
      if (!w) continue;
      const list = this.snappedSince.get(w.chip) ?? [];
      list.push(this.io.wireName(w.chip, id));
      this.snappedSince.set(w.chip, list);
    }
    this.emit({ kind: 'wire-snapped', wires });
  }

  private setStatus(chip: number, status: ChipStatus) {
    this.statusOf.set(chip, status);
    this.emit({ kind: 'status', chip, status });
  }

  private emit(e: ChipEvent) {
    for (const f of this.listeners) f(e);
  }

  /** The design's chips. */
  private chips(): DChip[] {
    return this.design.chips ?? [];
  }

  /** Whether a chip has a program to run. */
  private programmed(c: DChip): boolean {
    return this.programs.has(c.id);
  }
}
