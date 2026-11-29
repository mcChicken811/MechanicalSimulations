/**
 * Viscous friction in pin joints, rails and gear teeth, from a Rayleigh dissipation function,
 * and the heat it makes: each joint and mesh warms by the power it dissipates and cools by
 * Newton's law of cooling.
 *
 * @module
 */
import { MAX_STAGES, type Simulator } from '../simulate';

/** Friction and heating in a running simulation. */
export class FrictionHeat {
  readonly stagePower: Float64Array[];

  readonly bodyGrad: Float64Array[];

  /** Add −∂R/∂q̇ to f and record the power 2R dissipated at every joint and mesh. */
  applyFriction(q: Float64Array, qd: Float64Array, f: Float64Array, power: Float64Array) {
    const { sys, pos, jac, friction } = this.sim;
    const d = sys.derivation;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    d.joints.forEach((jt, ji) => {
      const nb = this.bodyGradients(jt);
      power[ji] = (friction.pin > 0 ? this.pinFriction(nb, qd, f) : 0) + (jt.rail !== null && friction.rail > 0 ? this.railFriction(jt.id, jt.rail, qd, f) : 0);
    });
    if (d.meshes.length) this.meshFriction(q, qd, f, power);
  }

  private dotQd(g: Float64Array, qd: Float64Array): number {
    let s = 0;
    for (let m = 0; m < this.sim.n; m++) s += g[m] * qd[m];
    return s;
  }

  /** −c v g into f, a friction force on speed v = g · q̇; its power c v². */
  private resist(c: number, g: Float64Array, qd: Float64Array, f: Float64Array): number {
    const v = this.dotQd(g, qd);
    for (let m = 0; m < this.sim.n; m++) f[m] -= c * v * g[m];
    return c * v * v;
  }

  /** The angular-velocity gradients ∂ω/∂q̇ of the bodies meeting at a joint, into bodyGrad (the ground's 0); how many. */
  private bodyGradients(jt: (typeof this.sim.sys.derivation.joints)[number]): number {
    const { n, sys, pos, jac } = this.sim;
    let nb = 0;
    for (const bar of jt.bars) {
      const [ia, ib] = [sys.pointIndex.get(bar.a)!, sys.pointIndex.get(bar.b)!];
      const dx = pos[2 * ib] - pos[2 * ia];
      const dy = pos[2 * ib + 1] - pos[2 * ia + 1];
      const L2 = dx * dx + dy * dy || 1e-12;
      const g = this.bodyGrad[nb++];
      for (let m = 0; m < n; m++) {
        const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
        const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
        g[m] = (dx * ddy - dy * ddx) / L2; // the bar's angle θ = atan2(Δy, Δx)
      }
    }
    for (const gid of jt.gears) {
      const g = this.bodyGrad[nb++];
      g.fill(0);
      const k = sys.gearCoord.get(gid) ?? -1;
      if (k >= 0) g[k] = 1;
    }
    if (jt.ground) this.bodyGrad[nb++].fill(0);
    return nb;
  }

  /** Each pair of the nb bodies at a joint rubs: −c w ∂w/∂q̇ with w their relative turn rate; the power. */
  private pinFriction(nb: number, qd: Float64Array, f: Float64Array): number {
    const { n, friction } = this.sim;
    let P = 0;
    for (let a = 0; a < nb; a++)
      for (let b = a + 1; b < nb; b++) {
        const [ga, gb] = [this.bodyGrad[a], this.bodyGrad[b]];
        let w = 0;
        for (let m = 0; m < n; m++) w += (ga[m] - gb[m]) * qd[m];
        P += friction.pin * w * w;
        for (let m = 0; m < n; m++) f[m] -= friction.pin * w * (ga[m] - gb[m]);
      }
    return P;
  }

  /** Drag along a ground rail at angle `rail`: on the speed v = (cos a, sin a) · ṙ; the power. */
  private railFriction(id: number, rail: number, qd: Float64Array, f: Float64Array): number {
    const { n, sys, jac, friction } = this.sim;
    const ij = sys.pointIndex.get(id)!;
    const g = this.bodyGrad[0];
    const [c, sn] = [Math.cos(rail), Math.sin(rail)];
    for (let m = 0; m < n; m++) g[m] = c * jac[ij * 2 * n + m] + sn * jac[ij * 2 * n + n + m];
    return this.resist(friction.rail, g, qd, f);
  }

  /** Tooth friction, on each mesh's pitch-line speed. */
  private meshFriction(q: Float64Array, qd: Float64Array, f: Float64Array, power: Float64Array): void {
    const { n, sys, friction, meshBuf } = this.sim;
    const d = sys.derivation;
    sys.meshGrads(q, meshBuf);
    d.meshes.forEach((_, mi) => (power[d.joints.length + mi] = this.resist(friction.mesh, meshBuf.subarray(mi * n, mi * n + n), qd, f)));
  }

  /**
   * Heat from friction, averaged over the stages with the integrator's weights (so the energy
   * bookkeeping matches the integrator), then Newton's law of cooling solved exactly:
   * ΔT ← ΔT e^{−h/τ} + (P̄/C) τ (1 − e^{−h/τ}).
   */
  updateHeat(h: number, w: number[]) {
    const { friction, power, jointHeat, meshHeat } = this.sim, { stagePower } = this;
    const decay = Math.exp(-h / friction.coolingTime);
    const gain = (friction.coolingTime * (1 - decay)) / friction.heatCapacity;
    const nj = jointHeat.length;
    for (let e = 0; e < power.length; e++) {
      const P = friction.enabled ? w.reduce((s, x, k) => s + x * stagePower[k][e], 0) : 0;
      power[e] = P;
      this.sim.dissipated += P * h;
      const heat = e < nj ? jointHeat : meshHeat;
      const i = e < nj ? e : e - nj;
      heat[i] = heat[i] * decay + P * gain;
    }
  }

  constructor(private readonly sim: Simulator) {
    const { n } = sim.sys;
    const d = sim.sys.derivation;
    const ne = sim.power.length; // one per joint and mesh
    this.stagePower = Array.from({ length: MAX_STAGES }, () => new Float64Array(ne));
    const maxBodies = d.joints.reduce((m, j) => Math.max(m, j.bars.length + j.gears.length + 1), 1);
    this.bodyGrad = Array.from({ length: maxBodies }, () => new Float64Array(n));
  }
}
