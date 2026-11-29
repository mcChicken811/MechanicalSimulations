/**
 * Stepping the equations in time with the chosen integrator: explicit Runge–Kutta tableaux (Euler
 * through RK4), the partitioned symplectic Euler and velocity Verlet, and adaptive Dormand–Prince
 * RK45 (as many sub-steps as its error estimate needs for the tolerance).
 *
 * @module
 */
import { TABLEAUX, type Tableau, DOPRI, MAX_STAGES, type Simulator } from '../simulate';

/** The integrators. */
export class Stepper {
  /** The adaptive integrator's last sub-step (s), to start the next step's from; and how many it took in the last step. */
  private adaptiveDt = 0;

  /** Stage buffers: each stage's q̇ and q̈. */
  stageV: Float64Array[] = [];

  stageA: Float64Array[] = [];

  /** Scratch for a step (reused, so stepping makes no garbage): its start q0, q̇0, and a stage's q and q̇. */
  private readonly q0: Float64Array;
  private readonly v0: Float64Array;
  private readonly tq: Float64Array;
  private readonly tv: Float64Array;

  /** One step of h with the chosen integrator (the adaptive one in sub-steps), then the bookkeeping and constraint clean-up. */
  rkStep(h: number): boolean {
    const { n } = this.sim;
    if (n === 0) return true;
    if (this.sim.integrator === 'rk45') return this.adaptiveStep(h);
    const { q0, v0 } = this;
    q0.set(this.sim.q);
    v0.set(this.sim.qd);
    const weights = this.sim.integrator === 'symplectic-euler' || this.sim.integrator === 'verlet' ? this.partitionedStep(h, q0, v0) : this.tableauStep(TABLEAUX[this.sim.integrator] ?? TABLEAUX.rk4!, h, q0, v0);
    if (!weights) return false;
    return this.sim.finishStep(h, weights);
  }

  /**
   * An explicit Runge–Kutta step by tableau T from (q0, v0) into q, q̇: stage i at
   * (q0 + h Σ a_ij v_j, v0 + h Σ a_ij a_j), then q ← q0 + h Σ b_i v_i, q̇ ← v0 + h Σ b_i a_i.
   * Its weights b (for the bookkeeping), or null if a stage failed.
   */
  private tableauStep(T: Tableau, h: number, q0: Float64Array, v0: Float64Array): number[] | null {
    const { n } = this.sim, { stageV: V, stageA: A, tq, tv } = this;
    for (let s = 0; s < T.c.length; s++) {
      tq.set(q0);
      tv.set(v0);
      const row = T.a[s];
      for (let k = 0; k < row.length; k++) {
        const w = row[k];
        if (!w) continue;
        for (let i = 0; i < n; i++) {
          tq[i] += h * w * V[k][i];
          tv[i] += h * w * A[k][i];
        }
      }
      V[s].set(tv);
      if (!this.sim.accelerations(tq, tv, A[s], s)) return null;
    }
    for (let i = 0; i < n; i++) {
      let dq = 0;
      let dv = 0;
      for (let s = 0; s < T.b.length; s++) {
        dq += T.b[s] * V[s][i];
        dv += T.b[s] * A[s][i];
      }
      this.sim.q[i] = q0[i] + h * dq;
      this.sim.qd[i] = v0[i] + h * dv;
    }
    return T.b;
  }

  /**
   * The partitioned integrators, q and q̇ apart. Symplectic Euler: q̇ ← v0 + h q̈(q0, v0), then
   * q ← q0 + h q̇ (the new q̇). Velocity Verlet: q ← q0 + h v0 + ½h² a0, then
   * q̇ ← v0 + ½h (a0 + q̈(q, v0 + h a0)) (the end's q̇ predicted, as the forces depend on it).
   */
  private partitionedStep(h: number, q0: Float64Array, v0: Float64Array): number[] | null {
    const { n } = this.sim, { stageA: A } = this;
    if (!this.sim.accelerations(q0, v0, A[0], 0)) return null;
    if (this.sim.integrator === 'symplectic-euler') {
      for (let i = 0; i < n; i++) {
        this.sim.qd[i] = v0[i] + h * A[0][i];
        this.sim.q[i] = q0[i] + h * this.sim.qd[i];
      }
      return [1];
    }
    const vp = this.tv;
    for (let i = 0; i < n; i++) {
      this.sim.q[i] = q0[i] + h * v0[i] + 0.5 * h * h * A[0][i];
      vp[i] = v0[i] + h * A[0][i];
    }
    if (!this.sim.accelerations(this.sim.q, vp, A[1], 1)) return null;
    for (let i = 0; i < n; i++) this.sim.qd[i] = v0[i] + 0.5 * h * (A[0][i] + A[1][i]);
    return [0.5, 0.5];
  }

  /**
   * Dormand–Prince RK45 over h: sub-steps sized by its error estimate, the largest error
   * |y₅ − y₄| / (tol (1 + |y|)) over q and q̇ kept at most 1; a sub-step too large is tried again
   * smaller, each one taken is finished (bookkeeping, projection, contacts) as a step of its own.
   */
  private adaptiveStep(h: number): boolean {
    const tol = Math.max(this.sim.tolerance, 1e-12);
    let left = h;
    let dt = Math.min(h, this.adaptiveDt > 0 ? this.adaptiveDt : h);
    this.sim.adaptiveSteps = 0;
    for (let guard = 1; left > 1e-12; guard++) {
      if (guard > 20000) return false; // it cannot make progress
      dt = Math.min(dt, left);
      const { q0, v0 } = this;
      q0.set(this.sim.q);
      v0.set(this.sim.qd);
      if (!this.tableauStep(DOPRI, dt, q0, v0)) return false;
      const err = this.dopriError(dt, tol);
      const grow = err > 0 ? 0.9 * err ** -0.2 : 5;
      if (err <= 1 || dt <= 1e-7) {
        if (!this.sim.finishStep(dt, DOPRI.b)) return false;
        left -= dt;
        this.sim.adaptiveSteps++;
        dt *= Math.min(5, Math.max(0.2, grow));
        this.adaptiveDt = dt;
      } else {
        this.sim.q.set(q0);
        this.sim.qd.set(v0);
        dt *= Math.max(0.1, grow);
      }
    }
    return true;
  }

  /** The sub-step's error, the 5th-order result against the 4th-order one: max |y₅ − y₄| / (tol (1 + |y|)) over q and q̇. */
  private dopriError(dt: number, tol: number): number {
    const { n } = this.sim, { stageV: V, stageA: A } = this;
    let err = 0;
    for (let i = 0; i < n; i++) {
      let eq = 0;
      let ev = 0;
      for (let s = 0; s < 7; s++) {
        const d = DOPRI.b[s] - DOPRI.e[s];
        eq += d * V[s][i];
        ev += d * A[s][i];
      }
      err = Math.max(err, Math.abs(dt * eq) / (tol * (1 + Math.abs(this.sim.q[i]))), Math.abs(dt * ev) / (tol * (1 + Math.abs(this.sim.qd[i]))));
    }
    return err;
  }

  constructor(private readonly sim: Simulator) {
    const { n } = sim.sys;
    this.stageV = Array.from({ length: MAX_STAGES }, () => new Float64Array(n));
    this.stageA = Array.from({ length: MAX_STAGES }, () => new Float64Array(n));
    [this.q0, this.v0, this.tq, this.tv] = [0, 1, 2, 3].map(() => new Float64Array(n));
  }
}
