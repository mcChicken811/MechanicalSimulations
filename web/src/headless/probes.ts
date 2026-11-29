/**
 * Probes: values of the run beyond what the chip senses, for rewards and endings in training: any
 * quantity of any part (as the inspector measures it, SI units), the energies, the number of
 * contacts, a wire's stretch, the time.
 *
 * @module
 */
import type { ChipBank } from '../mechanics/chips/ChipBank';
import type { Design, Quantity } from '../mechanics/model';
import { sensorSpecOf } from '../mechanics/run/controllerSpecs';
import type { SensorSpec, Simulator } from '../mechanics/simulate';
import { type AngleUnwrap, Sensors } from '../mechanics/simulate/Sensors';

/** What one read of the probes shares: sensors prepared and energy worked out at most once. */
interface ReadingNow {
  sim: Simulator;
  bank: ChipBank;
  prepared: boolean;
  energy: { T: number; V: number } | null;
}

/** A value of the run to read each step. */
export type Probe =
  | { kind: 'quantity'; body: { kind: 'point' | 'link' | 'gear'; id: number }; quantity: Quantity }
  | { kind: 'energy'; which: 'T' | 'V' | 'E' }
  | { kind: 'contacts' }
  | { kind: 'stretch'; wire: number }
  | { kind: 'time' };

/** Reads a list of probes from a run. */
export class ProbeReader {
  private specs: (SensorSpec | null)[];
  private unwraps: AngleUnwrap[];
  private sensors: Sensors | null = null;

  constructor(
    design: Design,
    private readonly probes: readonly Probe[],
  ) {
    this.specs = probes.map((p) => (p.kind === 'quantity' ? sensorSpecOf(design, p.body, p.quantity) : null));
    this.unwraps = probes.map(() => ({ lastAngle: null }));
  }

  get size(): number {
    return this.probes.length;
  }

  /** Read from a new simulator (a new episode): angles unwrap afresh. */
  bind(sim: Simulator) {
    this.sensors = new Sensors(sim);
    for (const u of this.unwraps) u.lastAngle = null;
  }

  /** The probes' values now into out[k…]. A snapped wire's stretch is Infinity; a part not moving reads 0. */
  read(sim: Simulator, bank: ChipBank, out: Float64Array, k: number) {
    const now: ReadingNow = { sim, bank, prepared: false, energy: null };
    for (let i = 0; i < this.probes.length; i++) out[k + i] = this.value(i, now);
  }

  /** One probe's value, preparing the sensors or working out the energy the first time a probe needs them. */
  private value(i: number, now: ReadingNow): number {
    const p = this.probes[i];
    const { sim } = now;
    switch (p.kind) {
      case 'quantity':
        return this.quantity(i, now);
      case 'energy': {
        const e = (now.energy ??= sim.energy());
        return p.which === 'T' ? e.T : p.which === 'V' ? e.V : e.T + e.V;
      }
      case 'contacts':
        return sim.contactCount();
      case 'stretch': {
        const r = now.bank.wires.stretch(p.wire);
        return Number.isNaN(r) ? 0 : r;
      }
      default:
        return sim.t;
    }
  }

  private quantity(i: number, now: ReadingNow): number {
    const spec = this.specs[i];
    if (!spec) return 0;
    if (!now.prepared) {
      this.sensors!.prepare(now.sim.q);
      now.prepared = true;
    }
    return this.sensors!.read(spec, now.sim.qd, this.unwraps[i]).value;
  }
}
