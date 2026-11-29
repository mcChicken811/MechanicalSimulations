/**
 * Reading quantities on parts: a joint's or a bar's centre's x and y, a bar's angle, a gear's turn,
 * their rates, and a propeller's spin; with ∂(the position or angle)/∂q. The PID controllers and
 * the chips read through the same class, so a quantity means the same to both. Positions and
 * Jacobians are evaluated once per state (`prepare`), then any number of quantities read from them.
 * Reading makes no garbage: the result and its row are reused, valid until the next read.
 *
 * @module
 */
import { QUANTITY_IS_RATE } from '../model';
import type { SensorSpec, Simulator } from '../simulate';

/** A reading in SI units: the value, its rate where known exactly (positions and angles; else null), ∂/∂q (null if the part is not moving). */
export interface SensorReading {
  value: number;
  rate: number | null;
  row: Float64Array | null;
}

/** Where a bar's angle has got to, to unwrap the next reading past ±180°. */
export interface AngleUnwrap {
  lastAngle: number | null;
}

/** Reads quantities on parts of a running simulation. */
export class Sensors {
  private rowBuf: Float64Array | null = null;
  private gears: Float64Array | null = null;
  private readonly out: SensorReading = { value: 0, rate: null, row: null };

  constructor(private readonly sim: Simulator) {}

  /** Evaluate positions, Jacobians and gear turns at q, for the reads that follow. */
  prepare(q: ArrayLike<number>) {
    const { sys, pos, jac } = this.sim;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    this.gears ??= new Float64Array(sys.gearIds.length);
    if (this.gears.length) sys.gearAngles(q, this.gears);
  }

  /** A quantity at the prepared state, with rates qd; `unwrap` carries a bar's angle across ±180°. */
  read(s: SensorSpec, qd: ArrayLike<number>, unwrap: AngleUnwrap): SensorReading {
    const row = (this.rowBuf ??= new Float64Array(this.sim.n));
    row.fill(0);
    const qn = s.quantity;
    if (qn === 'spin') return this.spin(s, qd);
    const value = qn === 'angle' || qn === 'omega' ? this.angle(s, unwrap) : this.position(s, qn === 'x' || qn === 'vx' ? 0 : 1);
    return value === null ? this.nothing() : this.finish(value, QUANTITY_IS_RATE[qn], qd);
  }

  /** The value, or its rate row · q̇ for a rate, with the row. */
  private finish(value: number, isRate: boolean, qd: ArrayLike<number>): SensorReading {
    const row = this.rowBuf!;
    let rate = 0;
    for (let m = 0; m < this.sim.n; m++) rate += row[m] * qd[m];
    const out = this.out;
    out.row = row;
    [out.value, out.rate] = isRate ? [rate, null] : [value, rate];
    return out;
  }

  /** A propeller's blade spin rate, from its coordinate; null reading if it has none (braked). */
  private spin(s: SensorSpec, qd: ArrayLike<number>): SensorReading {
    const pr = this.sim.sys.derivation.propellers.find((x) => x.id === s.gear);
    if (!pr || pr.spin < 0) return this.nothing();
    const out = this.out;
    this.rowBuf![pr.spin] = 1;
    [out.value, out.rate, out.row] = [qd[pr.spin], null, this.rowBuf];
    return out;
  }

  /** A bar's angle, or a gear's turn; null if the bar is not in the mechanism. */
  private angle(s: SensorSpec, unwrap: AngleUnwrap): number | null {
    if (s.a !== undefined && s.b !== undefined) return this.barAngle(s.a, s.b, unwrap);
    // a gear's turn (a propeller's hub yaw), from its coordinate
    const { sys } = this.sim;
    const gi = sys.gearIds.indexOf(s.gear ?? -1);
    const k = sys.gearCoord.get(s.gear ?? -1) ?? -1;
    if (k >= 0) this.rowBuf![k] = 1;
    return (s.angle0 ?? 0) + (gi >= 0 ? this.gears![gi] : 0);
  }

  /** A bar's direction θ = atan2(dy, dx), unwrapped: ∂θ = (dx ∂dy − dy ∂dx) / L². */
  private barAngle(a: number, b: number, unwrap: AngleUnwrap): number | null {
    const { n, sys, pos, jac } = this.sim;
    const [ia, ib] = [sys.pointIndex.get(a), sys.pointIndex.get(b)];
    if (ia === undefined || ib === undefined) return null;
    const row = this.rowBuf!;
    const dx = pos[2 * ib] - pos[2 * ia];
    const dy = pos[2 * ib + 1] - pos[2 * ia + 1];
    const L2 = dx * dx + dy * dy || 1e-12;
    for (let m = 0; m < n; m++) {
      const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
      const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
      row[m] = (dx * ddy - dy * ddx) / L2;
    }
    const raw = Math.atan2(dy, dx);
    const prev = unwrap.lastAngle;
    const value = prev === null ? raw : prev + Math.atan2(Math.sin(raw - prev), Math.cos(raw - prev));
    unwrap.lastAngle = value;
    return value;
  }

  /** A joint's coordinate, or a bar's centre's. */
  private position(s: SensorSpec, axis: 0 | 1): number {
    if (s.a !== undefined && s.b !== undefined) return this.pointRow(s.a, axis, 0.5) + this.pointRow(s.b, axis, 0.5);
    return this.pointRow(s.point ?? s.center, axis, 1);
  }

  /** No reading: the part is not in the mechanism. */
  private nothing(): SensorReading {
    this.out.value = 0;
    this.out.rate = null;
    this.out.row = null;
    return this.out;
  }

  /** Add w ∂(a joint's coordinate)/∂q to the row; w times the coordinate (0 if the joint does not move). */
  private pointRow(pid: number | undefined, axis: 0 | 1, w: number): number {
    const i = pid === undefined ? undefined : this.sim.sys.pointIndex.get(pid);
    if (i === undefined) return 0;
    const { n, pos, jac } = this.sim;
    const row = this.rowBuf!;
    for (let m = 0; m < n; m++) row[m] += w * jac[i * 2 * n + axis * n + m];
    return w * pos[2 * i + axis];
  }
}
