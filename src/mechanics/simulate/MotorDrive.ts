/**
 * Motors: the torque each gives, τ − b ρ̇ along its speed–torque line (b = |τ|/Ω), and keeping
 * that line integrable: a motor too stiff for the step (b h / m beyond what RK4 follows) has its
 * line made as steep as the step allows, rechecked every 50 steps as the inertia changes.
 *
 * @module
 */
import { type Simulator } from '../simulate';

/** The motors of a running simulation. */
export class MotorDrive {
  readonly motorParams: { terms: { coord: number; k: number }[]; tau: number; b: number }[];

  /** For each motor, the fraction s ≤ 1 of its speed–torque damping that a step can follow (see limitMotorDamping). */
  motorStiff: number[] = [];

  private motorCheck = 0;

  /**
   * Keep every motor's speed–torque line integrable. Its −b ρ̇ against the inertia it drives,
   * m = 1 / gᵀ A g (A the constrained inverse inertia, g its torque's direction), dies away at the
   * rate b / m, which RK4 follows only while b h / m stays under 2.8: a slow motor driving almost
   * nothing (a bascule's motor once its leaf has broken off) would blow the simulation up. Such a
   * motor reaches its no-load speed within a step anyway, so its line is made s = 2 m / (b h)
   * times as steep: τ and b both (s τ − s b ρ̇: the same no-load speed, reached as fast as a step
   * shows) or, under a PID controller, which sets τ itself, b alone. Checked again every 50
   * steps as the mechanism moves (its inertia changes).
   */
  limitMotorDamping(h: number) {
    if (this.motorCheck-- > 0 || !this.motorParams.some((m) => m.b >= 0)) return;
    this.motorCheck = 50;
    const p = this.sim.sys.params;
    this.motorStiff = this.motorParams.map((m) => {
      if (m.b < 0 || !(p[m.b] > 0)) return 1;
      const g = new Float64Array(this.sim.n);
      for (const t of m.terms) g[t.coord] += t.k;
      const inv = this.sim.response(this.sim.q, g, g);
      return inv > 0 ? Math.min(1, 2 / (inv * h * p[m.b])) : 1;
    });
  }

  /** Motor k's torque at rates qd, as applied (its speed–torque line, made integrable). */
  motorTorque(k: number, qd: ArrayLike<number>): number {
    const m = this.motorParams[k];
    const p = this.sim.sys.params;
    let w = 0;
    for (let i = 0; i < m.terms.length; i++) w += m.terms[i].k * qd[m.terms[i].coord];
    const tau = p[m.tau];
    const b = m.b >= 0 ? p[m.b] : 0;
    const s = this.motorStiff[k] ?? 1;
    if (s >= 1) return tau - b * w;
    const controlled = this.sim.controllers.some((c) => c.motor === this.sim.sys.derivation.motors[k].id && c.sign !== 0);
    return controlled ? tau - s * b * w : s * (tau - b * w);
  }

  constructor(private readonly sim: Simulator) {
    const d = sim.sys.derivation;
    const paramIndex = new Map(d.params.map((p, i) => [p.sym, i]));
    this.motorParams = d.motors.map((m) => ({ terms: m.terms, tau: paramIndex.get(m.tau)!, b: m.b ? paramIndex.get(m.b)! : -1 }));
  }
}
