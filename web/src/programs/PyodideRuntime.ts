/**
 * Chips' Python programs in the chips' worker (Pyodide), from the page: loading, ticks with a time
 * limit, and restarting Python when a program does not answer in time. One worker serves every
 * chip, and stays loaded between runs, so the next Play is quick.
 *
 * @module
 */
import type { ChipLog, ChipRuntime, CompiledProgram, TickInputs, TickResult } from '../mechanics/chips/runtime';
import type { ChipManifest } from '../mechanics/chips/topics';
import { pyodideFiles } from './assets';
import { chipLoad } from './PythonHost';
import ChipWorker from './worker/chipWorker?worker&inline';
import type { FromWorker, LoadStage, Request, ToWorker } from './worker/protocol';

/** A chip's program that did not answer in time: Python was stopped. */
export class ChipTimeout extends Error {
  readonly stuck = true;
}

export interface PyodideRuntimeOptions {
  /** How long a tick may take (ms). */
  limitMs?: number;
  /** How long the programs may take to load, once Python and their packages are (ms). */
  loadLimitMs?: number;
  /** Asked before loading: false not to run the programs. */
  ask?: () => Promise<boolean>;
  /** How far loading has got. */
  stage?: (s: LoadStage) => void;
}

type Call = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout>; limitMs?: number; what: string };

/** Runs chips' Python programs in a worker. */
export class PyodideRuntime implements ChipRuntime {
  private worker: Worker | null = null;
  private readonly calls = new Map<number, Call>();
  private nextId = 0;
  private loadLogs: ChipLog[] = [];

  constructor(private readonly opts: PyodideRuntimeOptions = {}) {}

  /** Whether Python is loaded (or loading). */
  get started(): boolean {
    return this.worker !== null;
  }

  async load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[], seed: number) {
    if (this.opts.ask && !(await this.opts.ask())) throw new Error('you chose not to run the programs that came with this design');
    for (const c of chips) await c.program.prepare?.();
    const files = await pyodideFiles();
    this.loadLogs = (await this.call({ kind: 'load', files, chips: chips.map((c) => chipLoad(c.manifest, c.program)), seed }, undefined, 'load')) as ChipLog[];
  }

  tick(inputs: ReadonlyMap<number, TickInputs>): Promise<TickResult> {
    return this.call({ kind: 'tick', inputs: new Map(inputs) }, this.opts.limitMs ?? 50, 'tick').then((r) => {
      const res = r as TickResult;
      if (this.loadLogs.length) [res.logs, this.loadLogs] = [[...this.loadLogs, ...res.logs], []];
      return res;
    });
  }

  async reset() {
    this.loadLogs = [];
    if (!this.worker) return;
    try {
      await this.call({ kind: 'reset' }, 2000, 'reset');
    } catch {
      this.stop(new Error('Python was stopped'));
    }
  }

  dispose() {
    this.stop(new Error('Python was stopped'));
  }

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new ChipWorker();
    w.onmessage = (e: MessageEvent<FromWorker>) => this.reply(e.data);
    w.onerror = (e) => {
      e.preventDefault();
      this.stop(new Error(`Python stopped: ${e.message || 'the worker failed'}`));
    };
    this.worker = w;
    return w;
  }

  private call(m: Request, limitMs: number | undefined, what: string): Promise<unknown> {
    const w = this.ensure();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const c: Call = { resolve, reject, limitMs, what };
      this.calls.set(id, c);
      if (limitMs !== undefined) this.limit(c, limitMs);
      w.postMessage({ ...m, id } satisfies ToWorker);
    });
  }

  /** Stop Python if a call is not answered within `ms`. */
  private limit(c: Call, ms: number) {
    c.timer = setTimeout(() => this.stop(new ChipTimeout(c.what === 'tick' ? `it did not answer within ${ms} ms (a loop that never ends?), so Python was stopped` : `it did not finish loading within ${ms / 1000} s (a loop that never ends?), so Python was stopped`)), ms);
  }

  private reply(m: FromWorker) {
    const c = this.calls.get(m.id);
    if (!c) return;
    if ('stage' in m) {
      this.opts.stage?.(m.stage);
      if (m.stage === 'programs') this.limit(c, this.opts.loadLimitMs ?? 5000);
      return;
    }
    clearTimeout(c.timer);
    this.calls.delete(m.id);
    if ('failed' in m) c.reject(new Error(m.failed));
    else c.resolve(m.result);
  }

  /** End the worker, failing what it had not answered; the next load starts Python again. */
  private stop(why: Error) {
    this.worker?.terminate();
    this.worker = null;
    for (const c of this.calls.values()) {
      clearTimeout(c.timer);
      c.reject(why);
    }
    this.calls.clear();
  }
}
