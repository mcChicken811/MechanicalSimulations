/**
 * The forces in the joints: what every pin, rail, gear mesh, rack, weld and ground support
 * carries at a state, worked out from the motion (inverse dynamics, Newton–Euler per body).
 *
 * The simulator's own multipliers λ exist only for the constraints that close loops (most joints
 * are built into the coordinates), so the joint forces are found afterwards: with q, q̇ and q̈
 * known, every body obeys
 *     m a_G = Σ F,        I_G α (+ İ ω for a two-bladed propeller) = Σ M_G,
 * and every joint (a massless pin, or a point mass) Σ F = m a. The known loads are gravity,
 * springs, motor torques (on the gear, and back on its housing), pin and rail friction, ground
 * contact, slider stops, propeller air and the mouse pull; the unknowns are the joint forces:
 *
 *   pin (a body at a joint)      2   at the joint
 *   rail (frictionless)          1   at the joint, square to the rail
 *   gear mesh                    1   at the pitch point, along the pitch circles' tangent
 *   rack mesh                    1–2 at the pitch point, along the rack (and square to it, when
 *                                    the rack holds the gear's centre distance)
 *   weld (joined bodies)         1–3 a couple, and a force where they share no joint
 *   ground (a fixed joint)       2   at the joint
 *   locked gear / mounted hub    1   a couple
 *
 * Solved together by least squares: x = (AᵀA + εI)⁻¹ Aᵀ b. The residual |Ax − b| checks that the
 * model accounts for the motion (it is not zero with mesh friction on, which is left out); a
 * rank-deficient A means redundant supports, whose split of the load a rigid model cannot fix
 * (the minimum-norm split is returned, flagged `indeterminate`).
 *
 * @module
 */
import { Bodies } from './forces/Bodies';
import { Kinematics } from './forces/Kinematics';
import { Knowns } from './forces/Knowns';
import { leastSquares } from './forces/leastSquares';
import { Unknowns } from './forces/Unknowns';
import type { DBodyRef, Design } from './model';
import type { Loads, NumericSystem } from './simulate';

type Vec = [number, number];

/** A force on a body (or, for supports, on a joint), where it acts, with a couple for welds and locks. */
export interface ForceItem {
  /** Stable across states, for graphs: e.g. 'pin:link:3@5'. */
  key: string;
  /** What it is, e.g. 'joint B', 'tooth contact with g2', 'weld to bar 2'. */
  label: string;
  /** The body it acts on, or null for a support acting on a joint. */
  body: DBodyRef | null;
  /** The joint it acts at (or on), if any. */
  node?: number;
  at: Vec;
  F: Vec;
  M?: number;
}

/** A known load on a body or a joint, where it acts: weight, a spring, a motor, friction, air drag, ground contact, a slider stop, propeller air, the mouse pull. */
export interface LoadItem {
  type: 'weight' | 'spring' | 'motor' | 'friction' | 'drag' | 'contact' | 'stop' | 'air' | 'pull';
  /** Stable across states, for graphs (several of one type on a part are listed apart, e.g. two springs). */
  key: string;
  label: string;
  body: DBodyRef | null;
  node?: number;
  at: Vec;
  F: Vec;
  M?: number;
}

export interface ForceResult {
  items: ForceItem[];
  /** The known loads on every body and joint. */
  loads: LoadItem[];
  /** RMS of the Newton–Euler equations' residual (N, N·m). */
  residual: number;
  /** Redundant supports: the split between them is the minimum-norm one, not the only one. */
  indeterminate: boolean;
  /** Each bar's ends: positions, velocities, accelerations (rigid, so linear in between), for its internal forces. */
  bars: BarState[];
}

/** A bar's motion: its ends A (l.a) and B (l.b), their velocities and accelerations, and its mass (spread evenly). */
export interface BarState {
  id: number;
  m: number;
  A: Vec;
  B: Vec;
  vA: Vec;
  vB: Vec;
  aA: Vec;
  aB: Vec;
}

export interface ForceSettings {
  gravity: number;
  /** Air drag c (1/s): −c m v at each centre of mass, −c I ω about it (the simulator's −c M q̇). */
  damping?: number;
  friction: { enabled: boolean; pin: number; rail: number } | null;
}

/**
 * The joint forces of design `d` (derived as sys) at state q, q̇ with accelerations q̈ and the
 * simulator's point loads: the bodies' motion (forces/Kinematics, Bodies), the known loads
 * (Knowns), the unknown joint forces (Unknowns), solved together (leastSquares).
 */
export function jointForces(d: Design, sys: NumericSystem, q: ArrayLike<number>, qd: ArrayLike<number>, qdd: ArrayLike<number>, loads: Loads, settings: ForceSettings): ForceResult {
  const kin = new Kinematics(sys, q, qd, qdd);
  const bodies = new Bodies(d, sys, kin);
  const knowns = new Knowns(d, sys, kin, bodies);
  knowns.addAll(settings, loads);
  const unknowns = new Unknowns(d, sys, kin, bodies, knowns);
  unknowns.addAll(loads);
  const { x, residual, indeterminate } = leastSquares(unknowns.cols, knowns.b);
  return { items: unknowns.readers.map((rd) => rd(x)), loads: knowns.applied, residual, indeterminate, bars: bodies.bars };
}
