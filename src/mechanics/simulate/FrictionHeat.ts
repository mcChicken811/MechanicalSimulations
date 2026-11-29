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
    const { n, sys, pos, jac, friction } = this.sim, { bodyGrad } = this;
    const d = sys.derivation;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    const dotQd = (g: Float64Array) => {
      let s = 0;
      for (let m = 0; m < n; m++) s += g[m] * qd[m];
      return s;
    };
    d.joints.forEach((jt, ji) => {
      let P = 0;
      const ij = sys.pointIndex.get(jt.id)!;
      // angular-velocity gradients ∂ω/∂q̇ of the bodies meeting here
      let nb = 0;
      for (const bar of jt.bars) {
        const ia = sys.pointIndex.get(bar.a)!;
        const ib = sys.pointIndex.get(bar.b)!;
        const dx = pos[2 * ib] - pos[2 * ia];
        const dy = pos[2 * ib + 1] - pos[2 * ia + 1];
        const L2 = dx * dx + dy * dy || 1e-12;
        const g = bodyGrad[nb++];
        for (let m = 0; m < n; m++) {
          const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
          const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
          g[m] = (dx * ddy - dy * ddx) / L2; // the bar's angle θ = atan2(Δy, Δx)
        }
      }
      for (const gid of jt.gears) {
        const g = bodyGrad[nb++];
        g.fill(0);
        const k = sys.gearCoord.get(gid) ?? -1;
        if (k >= 0) g[k] = 1;
      }
      if (jt.ground) bodyGrad[nb++].fill(0);
      if (friction.pin > 0)
        for (let a = 0; a < nb; a++)
          for (let b = a + 1; b < nb; b++) {
            const ga = bodyGrad[a];
            const gb = bodyGrad[b];
            let w = 0;
            for (let m = 0; m < n; m++) w += (ga[m] - gb[m]) * qd[m];
            P += friction.pin * w * w;
            for (let m = 0; m < n; m++) f[m] -= friction.pin * w * (ga[m] - gb[m]);
          }
      if (jt.rail !== null && friction.rail > 0) {
        // speed along the ground rail: v = (cos a, sin a) · ṙ
        const g = bodyGrad[0];
        const [c, sn] = [Math.cos(jt.rail), Math.sin(jt.rail)];
        for (let m = 0; m < n; m++) g[m] = c * jac[ij * 2 * n + m] + sn * jac[ij * 2 * n + n + m];
        const v = dotQd(g);
        P += friction.rail * v * v;
        for (let m = 0; m < n; m++) f[m] -= friction.rail * v * g[m];
      }
      power[ji] = P;
    });
    if (d.meshes.length) {
      sys.meshGrads(q, this.sim.meshBuf);
      d.meshes.forEach((_, mi) => {
        const g = this.sim.meshBuf.subarray(mi * n, mi * n + n);
        const v = dotQd(g);
        power[d.joints.length + mi] = friction.mesh * v * v;
        for (let m = 0; m < n; m++) f[m] -= friction.mesh * v * g[m];
      });
    }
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
