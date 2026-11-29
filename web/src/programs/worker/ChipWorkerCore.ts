/**
 * What the chips' worker does with each message (chipWorker.ts only wires it to the worker):
 * loading Python and the programs, with the network there only while packages are fetched, then
 * ticks and resets. Given the worker's global scope and how to start Python, so tests can drive it.
 *
 * @module
 */
import type { TickInputs, TickResult } from '../../mechanics/chips/runtime';
import type { ChipLoad } from '../PythonHost';
import type { FromWorker, LoadStage, PyodideFiles, ToWorker } from './protocol';

/** What reaches the network from a worker, taken away while programs run. */
export const NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'Worker', 'SharedWorker', 'caches'];

/** The network of a scope: taken away (from it and the prototypes it inherits from), and given back. */
export class NetworkGuard {
  private readonly removed: { on: object; name: string; d: PropertyDescriptor }[] = [];

  constructor(private readonly scope: object) {}

  /** Removes every API of NETWORK that can be removed, wherever on the prototype chain it is. */
  take(): void {
    for (let o: object | null = this.scope; o; o = Object.getPrototypeOf(o)) for (const name of NETWORK) this.remove(o, name);
  }

  private remove(o: object, name: string): void {
    const d = Object.getOwnPropertyDescriptor(o, name);
    if (d?.configurable && delete (o as Record<string, unknown>)[name]) this.removed.push({ on: o, name, d });
  }

  giveBack(): void {
    for (const r of this.removed.splice(0)) Object.defineProperty(r.on, r.name, r.d);
  }
}

/** The chips' Python host, as the worker uses it. */
export interface ChipHost {
  packages(chips: ChipLoad[]): Promise<void>;
  load(chips: ChipLoad[], seed: number): unknown;
  tick(inputs: Map<number, TickInputs>): TickResult | Promise<TickResult>;
  reset(): void;
}

export class ChipWorkerCore {
  private host: Promise<ChipHost> | null = null;

  constructor(
    private readonly post: (m: FromWorker) => void,
    private readonly network: NetworkGuard,
    private readonly startPython: (files: PyodideFiles, stage: (s: LoadStage) => void) => Promise<ChipHost>,
  ) {}

  /** A message answered: its result posted with its id, or why it failed. */
  receive(m: ToWorker): Promise<void> {
    return this.answer(m).then(
      (result) => this.post({ id: m.id, result }),
      (err: unknown) => this.post({ id: m.id, failed: err instanceof Error ? err.message : String(err) }),
    );
  }

  private async answer(m: ToWorker): Promise<unknown> {
    if (m.kind === 'load') return this.load(m);
    const h = await this.host;
    if (!h) throw new Error('Python is not loaded');
    if (m.kind === 'tick') return h.tick(m.inputs);
    h.reset();
    return null;
  }

  /** Python (once; again after it failed), the programs' packages with the network, then the programs without it. */
  private async load(m: Extract<ToWorker, { kind: 'load' }>): Promise<unknown> {
    const stage = (s: LoadStage) => this.post({ id: m.id, stage: s });
    this.network.giveBack();
    const h = await (this.host ??= this.startPython(m.files, stage)).catch((e: unknown) => {
      this.host = null;
      throw e;
    });
    stage('packages');
    await h.packages(m.chips);
    this.network.take();
    stage('programs');
    return h.load(m.chips, m.seed);
  }
}
