/**
 * The joints' positions, velocities and accelerations at a state (a = J q̈ + J̇ q̇, J̇ q̇ by central
 * differences), and the gears' and motor housings' turns and rates.
 *
 * @module
 */
import type { NumericSystem } from '../simulate';

export type Vec = [number, number];

export class Kinematics {
  private readonly pos: Float64Array;
  private readonly vel: Float64Array;
  private readonly acc: Float64Array;
  private readonly gearAngles: Float64Array;
  private readonly motorAngles: Float64Array;
  private readonly motorAngleIdx: Map<number, number>;

  constructor(
    private readonly sys: NumericSystem,
    readonly q: ArrayLike<number>,
    readonly qd: ArrayLike<number>,
    readonly qdd: ArrayLike<number>,
  ) {
    const np = sys.pointIndex.size;
    this.pos = new Float64Array(2 * np);
    sys.positions(q, this.pos);
    [this.vel, this.acc] = this.rates(np);
    this.gearAngles = new Float64Array(sys.gearIds.length);
    sys.gearAngles(q, this.gearAngles);
    const der = sys.derivation;
    this.motorAngleIdx = new Map(der.motorAngles.map((m, i) => [m.id, i]));
    this.motorAngles = new Float64Array(der.motorAngles.length);
    sys.motorAngles(q, this.motorAngles);
  }

  /** Every joint's velocity J q̇ and acceleration J q̇ + J̇ q̇, J̇ q̇ by central differences along q̇. */
  private rates(np: number): [Float64Array, Float64Array] {
    const { sys, q, qd, qdd } = this;
    const n = sys.n;
    const jac = new Float64Array(2 * n * np);
    sys.jacobians(q, jac);
    const speed = Math.sqrt(Array.from(qd).reduce((a, v) => a + v * v, 0));
    const h = speed > 0 ? 1e-5 / Math.max(1, speed) : 0;
    const [jp, jm] = [new Float64Array(2 * n * np), new Float64Array(2 * n * np)];
    if (h > 0) {
      sys.jacobians(Array.from(q, (v, m) => v + h * qd[m]), jp);
      sys.jacobians(Array.from(q, (v, m) => v - h * qd[m]), jm);
    }
    const [vel, acc] = [new Float64Array(2 * np), new Float64Array(2 * np)];
    for (let row = 0; row < 2 * np; row++) {
      let [v, a] = [0, 0];
      for (let m = 0; m < n; m++) {
        const k = row * n + m;
        v += jac[k] * qd[m];
        a += jac[k] * qdd[m] + (h > 0 ? ((jp[k] - jm[k]) / (2 * h)) * qd[m] : 0);
      }
      [vel[row], acc[row]] = [v, a];
    }
    return [vel, acc];
  }

  private at(buf: Float64Array, id: number): Vec {
    const i = this.sys.pointIndex.get(id)!;
    return [buf[2 * i], buf[2 * i + 1]];
  }

  /** A joint's position, or null if it is not in the mechanism. */
  P(id: number): Vec | null {
    return this.sys.pointIndex.has(id) ? this.at(this.pos, id) : null;
  }

  V(id: number): Vec {
    return this.at(this.vel, id);
  }

  A(id: number): Vec {
    return this.at(this.acc, id);
  }

  /** A gear's turn since the drawing (0 if it does not turn). */
  gearTurn(id: number): number {
    const k = this.sys.gearIds.indexOf(id);
    return k >= 0 ? this.gearAngles[k] : 0;
  }

  /** A gear's rate in `x` (q̇ or q̈): its coordinate's, 0 if it turns with none. */
  gearRate(id: number, x: ArrayLike<number>): number {
    const k = this.sys.gearCoord.get(id) ?? -1;
    return k >= 0 ? x[k] : 0;
  }

  /** A motor housing's ψ̇ and ψ̈: its turn is linear in the coordinates, its gradient found by differences. */
  housingRates(id: number): [number, number] {
    const k = this.motorAngleIdx.get(id);
    if (k === undefined) return [0, 0];
    const buf = new Float64Array(this.motorAngles.length);
    let [w, a] = [0, 0];
    for (let m = 0; m < this.sys.n; m++) {
      const qq = Array.from(this.q);
      qq[m] += 1e-6;
      this.sys.motorAngles(qq, buf);
      const grad = (buf[k] - this.motorAngles[k]) / 1e-6;
      w += grad * this.qd[m];
      a += grad * this.qdd[m];
    }
    return [w, a];
  }
}
