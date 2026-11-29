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
    let prepared = false;
    let energy: { T: number; V: number } | null = null;
    for (let i = 0; i < this.probes.length; i++) {
      const p = this.probes[i];
      if (p.kind === 'quantity') {
        const spec = this.specs[i];
        if (!spec) {
          out[k + i] = 0;
          continue;
        }
        if (!prepared) {
          this.sensors!.prepare(sim.q);
          prepared = true;
        }
        out[k + i] = this.sensors!.read(spec, sim.qd, this.unwraps[i]).value;
      } else if (p.kind === 'energy') {
        energy ??= sim.energy();
        out[k + i] = p.which === 'T' ? energy.T : p.which === 'V' ? energy.V : energy.T + energy.V;
      } else if (p.kind === 'contacts') out[k + i] = sim.contactCount();
      else if (p.kind === 'stretch') {
        const r = bank.wires.stretch(p.wire);
        out[k + i] = Number.isNaN(r) ? 0 : r;
      } else out[k + i] = sim.t;
    }
  }
}
