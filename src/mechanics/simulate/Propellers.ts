/**
 * Propeller air: thrust along the spin axis, falling with the advance ratio, the air torque
 * against the spin, and the rotor drag (H-force) across the axis, as generalized forces at the
 * centre and on the spin, with the power they take or give counted as air work.
 *
 * @module
 */
import { type Simulator } from '../simulate';

/** The propellers' air in a running simulation. */
export class Propellers {
  readonly gearAngleBuf: Float64Array;

  /** Per propeller, the index of its hub's yaw in gearAngles order (−1 if it cannot turn). */
  readonly propHub: number[];

  /**
   * The air on the propellers, as generalized forces. For a spin of n rev/s (n = φ̇ / 2π),
   * diameter D, air density ρ, hub yaw θ, axis n̂ = (−sin θ, cos θ) and disk line ê = (cos θ, sin θ):
   *   thrust     T = ±ρ D⁴ C_T n|n| − ρ D³ (C_T/J₀) |n| (v · n̂)    (C_T falling linearly with J = V/(nD))
   *   rotor drag H = −ρ D³ C_H |n| (v · ê)                         (the H-force, in the disk's plane)
   *   air torque Q = −ρ D⁵ C_Q n|n| on φ
   * T n̂ + H ê acts at the centre, Q_q = Jᵀ(T n̂ + H ê); the thrust passes through the centre, so
   * it does not turn the hub.
   */
  applyPropellers(q: Float64Array, qd: Float64Array, f: Float64Array, stage: number) {
    const props = this.sim.sys.derivation.propellers;
    if (stage >= 0) this.sim.stageAirPower[stage] = 0;
    if (!props.length) return;
    const { n, sys, pos, jac } = this.sim, { gearAngleBuf } = this;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    sys.gearAngles(q, gearAngleBuf);
    let power = 0;
    props.forEach((pr, k) => {
      const i = sys.pointIndex.get(pr.center);
      if (i === undefined) return;
      const th = pr.angle0 + (this.propHub[k] >= 0 ? gearAngleBuf[this.propHub[k]] : 0);
      const [ex, ey] = [Math.cos(th), Math.sin(th)];
      const [nx, ny] = [-ey, ex];
      let vx = 0;
      let vy = 0;
      for (let m = 0; m < n; m++) {
        vx += jac[i * 2 * n + m] * qd[m];
        vy += jac[i * 2 * n + n + m] * qd[m];
      }
      const w = pr.spin >= 0 ? qd[pr.spin] : 0;
      const rev = w / (2 * Math.PI);
      const { rho, ct, cq, j0, ch, hand } = pr.aero;
      const D = 2 * pr.radius;
      const D3 = D * D * D;
      const T = hand * rho * D3 * D * ct * rev * Math.abs(rev) - rho * D3 * (ct / j0) * Math.abs(rev) * (vx * nx + vy * ny);
      const H = -rho * D3 * ch * Math.abs(rev) * (vx * ex + vy * ey);
      const Q = -rho * D3 * D * D * cq * rev * Math.abs(rev);
      const Fx = T * nx + H * ex;
      const Fy = T * ny + H * ey;
      for (let m = 0; m < n; m++) f[m] += jac[i * 2 * n + m] * Fx + jac[i * 2 * n + n + m] * Fy;
      this.sim.capture?.points.push({ type: 'air', at: [pos[2 * i], pos[2 * i + 1]], on: { kind: 'gear', id: pr.id }, F: [Fx, Fy] });
      if (pr.spin >= 0) f[pr.spin] += Q;
      power += Fx * vx + Fy * vy + Q * w;
      if (stage <= 0) this.sim.thrust.set(pr.id, T);
    });
    if (stage >= 0) this.sim.stageAirPower[stage] = power;
  }

  constructor(private readonly sim: Simulator) {
    const sys = sim.sys;
    const d = sim.sys.derivation;
    this.gearAngleBuf = new Float64Array(sys.gearIds.length);
    this.propHub = d.propellers.map((pr) => sys.gearIds.indexOf(pr.id));
  }
}
