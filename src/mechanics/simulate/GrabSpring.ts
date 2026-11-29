/**
 * The user's pull while it runs: a spring towards the cursor and a damper that steadies the
 * point, scaled by its effective mass, applied as a generalized force where it is grabbed.
 *
 * @module
 */
import { type Simulator } from '../simulate';

/** The pull on a grabbed point. */
export class GrabSpring {
  /** Generalized force of the mouse spring: Q = Jᵀ F at the grabbed material point. */
  applyGrab(q: Float64Array, qd: Float64Array, f: Float64Array) {
    const g = this.sim.grab;
    if (!g) return;
    const { n, sys, pos, jac } = this.sim;
    const ia = sys.pointIndex.get(g.a);
    const ib = sys.pointIndex.get(g.b);
    if (ia === undefined || ib === undefined) return;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    const wa = 1 - g.s;
    const wb = g.s;
    let J = (row: number, j: number) => wa * jac[ia * 2 * n + row * n + j] + wb * jac[ib * 2 * n + row * n + j];
    let rx = wa * pos[2 * ia] + wb * pos[2 * ib];
    let ry = wa * pos[2 * ia + 1] + wb * pos[2 * ib + 1];
    if (g.gear) {
      // r = r_c + Rot(φ)(u, v);  ∂r/∂q = ∂r_c/∂q + Rot'(φ)(u, v) ∂φ/∂q
      const k = sys.gearCoord.get(g.gear.id) ?? -1;
      const phi = k >= 0 ? q[k] : 0;
      const [c, s] = [Math.cos(phi), Math.sin(phi)];
      const { u, v } = g.gear;
      rx += u * c - v * s;
      ry += u * s + v * c;
      const dx = -u * s - v * c;
      const dy = u * c - v * s;
      const base = J;
      J = (row, j) => base(row, j) + (j === k ? (row === 0 ? dx : dy) : 0);
    }
    let vx = 0;
    let vy = 0;
    for (let j = 0; j < n; j++) {
      vx += J(0, j) * qd[j];
      vy += J(1, j) * qd[j];
    }
    // The spring pulls the point towards the cursor; the damper steadies it like a firm hand,
    // resisting its motion in every direction (damping only along the line to the cursor
    // leaves held mechanisms swinging for seconds). The app's arrow and the free-body diagram
    // both show this whole force (so off the line to the cursor while the point moves).
    const c = 2 * 0.5 * Math.sqrt(g.stiffness * Math.max(sys.totalMass, 1e-3));
    const Fx = g.stiffness * (g.target[0] - rx) - c * vx;
    const Fy = g.stiffness * (g.target[1] - ry) - c * vy;
    this.sim.appliedForce = [Fx, Fy];
    for (let j = 0; j < n; j++) f[j] += J(0, j) * Fx + J(1, j) * Fy;
    this.sim.capture?.points.push({ type: 'pull', at: [rx, ry], F: [Fx, Fy], on: g.gear ? { kind: 'gear', id: g.gear.id } : g.a === g.b ? { kind: 'node', id: g.a } : { kind: 'seg', a: g.a, b: g.b } });
  }

  constructor(private readonly sim: Simulator) {}
}
