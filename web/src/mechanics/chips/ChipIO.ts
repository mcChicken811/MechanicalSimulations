/**
 * Between chips and the simulation: each chip's readings (motor states, PID controller states,
 * parts' states, in its manifest's order) from the simulator's state, and its commands applied as
 * motor torques and PID targets. A snapped wire brings nothing and carries nothing: a motor whose
 * wire snaps, or whose chip's program stops with an error, goes to zero torque; a PID controller
 * keeps the last target it was given.
 *
 * @module
 */
import { type DChip, type Design, QUANTITY_SCALE, type Quantity, wireName } from '../model';
import { sensorSpecOf } from '../run/controllerSpecs';
import type { SensorSpec, Simulator } from '../simulate';
import { type AngleUnwrap, Sensors } from '../simulate/Sensors';
import type { TickInputs, TickOutputs } from './runtime';
import { type ChipManifest, manifestOf, readTopics, writeTopics } from './topics';

/** Where a reading comes from. */
type ReadSource =
  | { kind: 'motor'; wire: number; gear: number }
  | { kind: 'pid'; wire: number; gear: number }
  | { kind: 'body'; wire: number; specs: (SensorSpec | null)[]; unwraps: AngleUnwrap[] };

/** Where a command goes. */
type WriteTarget = { kind: 'motor'; wire: number; gear: number; max: number } | { kind: 'pid'; wire: number; gear: number };

/** A field of a part's state, as a quantity the sensors read. */
const FIELD_QUANTITY: Record<string, Quantity> = { x: 'x', y: 'y', theta: 'angle', vx: 'vx', vy: 'vy', omega: 'omega', spin: 'spin' };

const NONE: readonly string[] = [];

/** One chip's readings and commands, bound to the simulator. */
interface ChipPorts {
  manifest: ChipManifest;
  reads: ReadSource[];
  writes: WriteTarget[];
  inputs: TickInputs;
  names: Map<number, string>;
}

/** Reads chips' inputs from a simulation and applies their outputs to it. */
export class ChipIO {
  private ports = new Map<number, ChipPorts>();
  private sim!: Simulator;
  private sensors!: Sensors;
  /** Where each motor's turn in its housing was at the start (coordinate values), by gear. */
  private motorStart = new Map<number, number>();

  constructor(design: Design, sim: Simulator, chips: readonly DChip[]) {
    this.rebind(design, sim, chips);
  }

  /** Bind to a new simulator (a rebuild, bars broken, a new episode); angles keep unwrapping where they were. */
  rebind(design: Design, sim: Simulator, chips: readonly DChip[]) {
    const unwrapsOf = new Map<number, AngleUnwrap[]>();
    for (const p of this.ports.values()) for (const r of p.reads) if (r.kind === 'body') unwrapsOf.set(r.wire, r.unwraps);
    this.sim = sim;
    this.sensors = new Sensors(sim);
    const der = sim.sys.derivation;
    this.motorStart = new Map(der.motors.map((m) => [m.id, m.terms.reduce((a, t) => a + t.k * der.coords[t.coord].initial, 0)]));
    this.ports = new Map(
      chips.map((chip) => {
        const manifest = manifestOf(design, chip);
        const wires = new Map((design.wires ?? []).map((w) => [w.id, w]));
        const reads = readTopics(manifest).flatMap((t): ReadSource[] => {
          const w = wires.get(t.wire)!;
          if (w.to.kind === 'motor') return [{ kind: 'motor', wire: w.id, gear: w.to.gear }];
          if (w.to.kind === 'pid') return [{ kind: 'pid', wire: w.id, gear: w.to.gear }];
          const body = w.to.body;
          const specs = t.fields.map((f) => sensorSpecOf(design, body, FIELD_QUANTITY[f]));
          return [{ kind: 'body', wire: w.id, specs, unwraps: unwrapsOf.get(w.id) ?? t.fields.map(() => ({ lastAngle: null })) }];
        });
        const writes = writeTopics(manifest).map((t): WriteTarget => {
          const w = wires.get(t.wire)!;
          const gear = (w.to as { gear: number }).gear;
          return w.to.kind === 'motor' ? { kind: 'motor', wire: w.id, gear, max: Math.abs(design.gears.find((g) => g.id === gear)?.motor?.torque ?? 0) } : { kind: 'pid', wire: w.id, gear };
        });
        const inputs: TickInputs = { t: 0, read: readTopics(manifest).map((t) => new Float64Array(t.fields.length)), snapped: NONE };
        const names = new Map((design.wires ?? []).filter((w) => w.chip === chip.id).map((w) => [w.id, wireName(design, w)]));
        return [chip.id, { manifest, reads, writes, inputs, names }];
      }),
    );
  }

  /** Unwrap angles afresh (a new episode: no turns carried over from the last). */
  forgetAngles() {
    for (const p of this.ports.values()) for (const r of p.reads) if (r.kind === 'body') for (const u of r.unwraps) u.lastAngle = null;
  }

  /** A chip's manifest. */
  manifest(chip: number): ChipManifest | undefined {
    return this.ports.get(chip)?.manifest;
  }

  /** A wire's name among its chip's topics. */
  wireName(chip: number, wire: number): string {
    return this.ports.get(chip)?.names.get(wire) ?? `wire_${wire}`;
  }

  /** Evaluate the state once for the reads of a tick. */
  prepare() {
    this.sensors.prepare(this.sim.q);
  }

  /**
   * A chip's readings now (after `prepare`), into its reused inputs: NaN where its wire has snapped.
   * `snapped` lists its wires' names that snapped since its last tick.
   */
  read(chip: number, snappedWires: ReadonlySet<number>, snapped: readonly string[]): TickInputs {
    const p = this.ports.get(chip)!;
    p.inputs.t = this.sim.t;
    p.inputs.snapped = snapped;
    p.reads.forEach((r, i) => {
      const out = p.inputs.read[i];
      if (snappedWires.has(r.wire)) out.fill(NaN);
      else if (r.kind === 'motor') this.readMotor(r.gear, out);
      else if (r.kind === 'pid') this.readPid(r.gear, out);
      else for (let f = 0; f < r.specs.length; f++) out[f] = r.specs[f] ? this.sensors.read(r.specs[f]!, this.sim.qd, r.unwraps[f]).value : 0;
    });
    return p.inputs;
  }

  /** A motor's turn since the run started, its rate and its torque (zeros for a motor that cannot turn). */
  private readMotor(gear: number, out: Float64Array): void {
    const sim = this.sim;
    const k = sim.sys.derivation.motors.findIndex((m) => m.id === gear);
    if (k < 0) {
      out.fill(0);
      return;
    }
    let pos = -(this.motorStart.get(gear) ?? 0);
    let vel = 0;
    for (const t of sim.sys.derivation.motors[k].terms) {
      pos += t.k * sim.q[t.coord];
      vel += t.k * sim.qd[t.coord];
    }
    [out[0], out[1], out[2]] = [pos, vel, sim.motors.motorTorque(k, sim.qd)];
  }

  /** A PID controller's measurement, target and error (in SI) and output (zeros for one without a sensor). */
  private readPid(gear: number, out: Float64Array): void {
    const c = this.sim.controllers.find((x) => x.motor === gear);
    if (!c) {
      out.fill(0);
      return;
    }
    const k = QUANTITY_SCALE[c.sensor.quantity];
    [out[0], out[1], out[2], out[3]] = [c.y / k, c.target / k, c.e / k, c.u];
  }

  /** Apply a chip's commands (NaN: none), except along snapped wires. */
  apply(chip: number, out: TickOutputs, snappedWires: ReadonlySet<number>) {
    const p = this.ports.get(chip);
    if (!p) return;
    for (let i = 0; i < p.writes.length; i++) {
      const v = out.write[i];
      const w = p.writes[i];
      if (!Number.isFinite(v) || snappedWires.has(w.wire)) continue;
      if (w.kind === 'motor') this.sim.setMotorTorque(w.gear, Math.max(-w.max, Math.min(w.max, v)));
      else {
        const c = this.sim.controllers.find((x) => x.motor === w.gear);
        if (c) c.target = v * QUANTITY_SCALE[c.sensor.quantity];
      }
    }
  }

  /** Wires cut off (snapped): a motor along one goes to zero torque; a PID controller keeps its target. */
  cutOff(wires: readonly number[]) {
    for (const p of this.ports.values()) for (const w of p.writes) if (w.kind === 'motor' && wires.includes(w.wire)) this.sim.setMotorTorque(w.gear, 0);
  }

  /** A chip's program stopped: what it drives is cut off. */
  cutOffChip(chip: number) {
    const p = this.ports.get(chip);
    if (p) this.cutOff(p.writes.map((w) => w.wire));
  }
}
