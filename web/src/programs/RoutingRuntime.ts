/**
 * Several runtimes as one: each chip's program goes to the runtime for its kind (policies to
 * `PolicyRuntime`, Python to `PyodideRuntime`), and a tick waits only if one of them makes it.
 *
 * @module
 */
import type { ChipRuntime, CompiledProgram, TickInputs, TickResult } from '../mechanics/chips/runtime';
import type { ChipManifest } from '../mechanics/chips/topics';

const isPromise = <T>(x: T | Promise<T>): x is Promise<T> => typeof (x as Promise<T>)?.then === 'function';

/** Chips' programs on the runtimes for their kinds. */
export class RoutingRuntime implements ChipRuntime {
  private readonly runtimes: ChipRuntime[];

  /** `route`: each chip's runtime. */
  constructor(private readonly route: ReadonlyMap<number, ChipRuntime>) {
    this.runtimes = [...new Set(route.values())];
  }

  load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[], seed: number): void | Promise<void> {
    const waits = this.runtimes.map((r) => r.load(chips.filter((c) => this.route.get(c.manifest.chip) === r), seed)).filter(isPromise);
    if (waits.length) return Promise.all(waits).then(() => undefined);
  }

  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult | Promise<TickResult> {
    const parts = this.runtimes.flatMap((r) => {
      const mine = new Map([...inputs].filter(([chip]) => this.route.get(chip) === r));
      return mine.size ? [r.tick(mine)] : [];
    });
    const merge = (rs: TickResult[]): TickResult => {
      const graphs = rs.flatMap((r) => r.graphs ?? []);
      return { outputs: new Map(rs.flatMap((r) => [...r.outputs])), logs: rs.flatMap((r) => r.logs), errors: rs.flatMap((r) => r.errors), ...(graphs.length ? { graphs } : {}) };
    };
    return parts.some(isPromise) ? Promise.all(parts).then(merge) : merge(parts as TickResult[]);
  }

  reset(): void | Promise<void> {
    const waits = this.runtimes.map((r) => r.reset()).filter(isPromise);
    if (waits.length) return Promise.all(waits).then(() => undefined);
  }

  dispose() {
    for (const r of this.runtimes) r.dispose();
  }
}
