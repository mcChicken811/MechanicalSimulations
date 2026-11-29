/**
 * The simulation's record: its state at every frame since it started, with the energy figures
 * that are not functions of the state (heat and work add up over time), the accelerations and the
 * simulator's point loads (for the joint forces). Graphs and the joint forces read it; whoever
 * keeps something per frame listens for it being cleared or trimmed.
 *
 * @module
 */
import type { Loads, Simulator } from '../mechanics/simulate';

/** Frames kept: about 5 minutes at 60 frames a second. */
export const HISTORY_MAX = 20000;
/** Frames dropped from the front at once when it is full. */
const DROP = 2000;

/** The record of a run, frame by frame. */
export class History {
  t: number[] = [];
  q: Float64Array[] = [];
  qd: Float64Array[] = [];
  /** E = T + V, heat W, motor work W_m, air work W_a, and the largest constraint error max|Φ|. */
  e: number[] = [];
  w: number[] = [];
  wm: number[] = [];
  wa: number[] = [];
  phi: number[] = [];
  /** The accelerations and the simulator's point loads, for the joint forces. */
  qdd: Float64Array[] = [];
  loads: Loads[] = [];

  private readonly cleared: (() => void)[] = [];
  private readonly trimmed: ((dropped: number) => void)[] = [];

  /** Frames recorded. */
  get length(): number {
    return this.t.length;
  }

  /** Call f whenever the record is emptied. */
  onCleared(f: () => void) {
    this.cleared.push(f);
  }

  /** Call f with the number of frames dropped from the front, whenever it is full (indices shift by that much). */
  onTrimmed(f: (dropped: number) => void) {
    this.trimmed.push(f);
  }

  clear() {
    for (const a of this.arrays()) a.length = 0;
    for (const f of this.cleared) f();
  }

  /** Record the simulator's state now, unless its time has not moved on since the last frame. */
  /** A frame recorded elsewhere (a replayed episode), as `record` would have recorded it. */
  recordFrame(f: { t: number; q: Float64Array; qd: Float64Array; qdd: Float64Array; loads: Loads; e: number; w: number; wm: number; wa: number; phi: number }) {
    if (this.t.length && f.t <= this.t[this.t.length - 1]) return;
    this.t.push(f.t);
    this.q.push(f.q);
    this.qd.push(f.qd);
    this.qdd.push(f.qdd);
    this.loads.push(f.loads);
    this.e.push(f.e);
    this.w.push(f.w);
    this.wm.push(f.wm);
    this.wa.push(f.wa);
    this.phi.push(f.phi);
  }

  record(sim: Simulator) {
    if (this.t.length && sim.t <= this.t[this.t.length - 1]) return;
    this.t.push(sim.t);
    this.q.push(sim.q.slice());
    this.qd.push(sim.qd.slice());
    const snap = sim.snapshot();
    this.qdd.push(snap.qdd);
    this.loads.push(snap.loads);
    const { T, V } = sim.energy();
    this.e.push(T + V);
    this.w.push(sim.dissipated);
    this.wm.push(sim.motorWork);
    this.wa.push(sim.airWork);
    this.phi.push(sim.constraintError());
    if (this.t.length > HISTORY_MAX) {
      for (const a of this.arrays()) a.splice(0, DROP);
      for (const f of this.trimmed) f(DROP);
    }
  }

  private arrays(): unknown[][] {
    return [this.t, this.q, this.qd, this.e, this.w, this.wm, this.wa, this.phi, this.qdd, this.loads];
  }
}
