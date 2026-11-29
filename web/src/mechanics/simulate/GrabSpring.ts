/**
 * The user's pull while it runs: a spring towards the cursor and a damper that steadies the
 * point, scaled by its effective mass, applied as a generalized force where it is grabbed.
 *
 * @module
 */
import { type PointLoad, type Simulator } from '../simulate';

/** The pull on a grabbed point. */
export class GrabSpring {
  /** Generalized force of the mouse spring: Q = Jᵀ F at the grabbed material point. */
  applyGrab(q: Float64Array, qd: Float64Array, f: Float64Array) {
    const g = this.sim.grab;
    const p = g && this.grabbed(g, q);
    if (!g || !p) return;
    const { n, sys } = this.sim;
    const { rx, ry, J } = p;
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
    const on: PointLoad['on'] = g.gear ? { kind: 'gear', id: g.gear.id } : g.a === g.b ? { kind: 'node', id: g.a } : { kind: 'seg', a: g.a, b: g.b };
    this.sim.capture?.points.push({ type: 'pull', at: [rx, ry], F: [Fx, Fy], on });
  }

  /** The grabbed material point r at q and ∂r/∂q (row 0: x, 1: y), or null if its joints are gone. */
  private grabbed(g: NonNullable<Simulator['grab']>, q: Float64Array): { rx: number; ry: number; J: (row: number, j: number) => number } | null {
    const { n, sys, pos, jac } = this.sim;
    const [ia, ib] = [sys.pointIndex.get(g.a), sys.pointIndex.get(g.b)];
    if (ia === undefined || ib === undefined) return null;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    const [wa, wb] = [1 - g.s, g.s];
    const J = (row: number, j: number) => wa * jac[ia * 2 * n + row * n + j] + wb * jac[ib * 2 * n + row * n + j];
    const [rx, ry] = [wa * pos[2 * ia] + wb * pos[2 * ib], wa * pos[2 * ia + 1] + wb * pos[2 * ib + 1]];
    if (!g.gear) return { rx, ry, J };
    // r = r_c + Rot(φ)(u, v);  ∂r/∂q = ∂r_c/∂q + Rot'(φ)(u, v) ∂φ/∂q
    const k = sys.gearCoord.get(g.gear.id) ?? -1;
    const phi = k >= 0 ? q[k] : 0;
    const [c, s] = [Math.cos(phi), Math.sin(phi)];
    const { u, v } = g.gear;
    const [dx, dy] = [-u * s - v * c, u * c - v * s];
    return { rx: rx + (u * c - v * s), ry: ry + (u * s + v * c), J: (row, j) => J(row, j) + (j === k ? (row === 0 ? dx : dy) : 0) };
  }

  constructor(private readonly sim: Simulator) {}
}
