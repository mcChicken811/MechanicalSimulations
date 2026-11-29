/**
 * Simulates a derived mechanism. `NumericSystem` holds the compiled equations; `Simulator` steps them with the chosen integrator, adding contact, friction and heating, motors, PID control, propellers and the user's pull.
 *
 * @module
 */
import { compile, type CompiledFn } from '../cas/codegen';
import type { Poly } from '../cas/poly';
import type { Derivation } from './derive';
import { type Quantity } from './model';
import { solveInPlace } from './linalg';
import { SliderStops } from './simulate/SliderStops';
import { GroundContact } from './simulate/GroundContact';
import { MotorDrive } from './simulate/MotorDrive';
import { Controllers } from './simulate/Controllers';
import { Propellers } from './simulate/Propellers';
import { FrictionHeat } from './simulate/FrictionHeat';
import { GrabSpring } from './simulate/GrabSpring';
import { Stepper } from './simulate/Stepper';

/**
 * The equations a simulation evaluates, each set a list of polynomials in the coordinates, their
 * rates and the parameters: M's upper triangle (row by row), f, Φ, Φ_q (row by row), γ, the
 * active joints' positions (x, y each) and their Jacobians (∂x/∂q then ∂y/∂q per joint), T and V,
 * per spring [D, ½∂D/∂q…], the gears' turns, per mesh ∂v_pitch/∂q̇, per slider stop [s, ∂s/∂q…],
 * and the housings' turns. NumericSystem compiles exactly these, and a mechanism package exports
 * exactly these, so the two never differ.
 */
export function equationSets(d: Derivation): Record<'mass' | 'force' | 'phi' | 'phiQ' | 'gamma' | 'pos' | 'jac' | 'energy' | 'springs' | 'gearAngles' | 'meshGrads' | 'stops' | 'motorAngles', Poly[]> {
  const coords = d.coords.map((c) => c.sym);
  const pos: Poly[] = [];
  const jac: Poly[] = [];
  for (const id of d.activePoints) {
    const [x, y] = d.positions.get(id)!;
    pos.push(x, y);
    for (const c of coords) jac.push(x.diff(c));
    for (const c of coords) jac.push(y.diff(c));
  }
  return {
    mass: d.M.flatMap((row, i) => row.slice(i)),
    force: d.f,
    phi: d.constraints.map((c) => c.phi),
    phiQ: d.phiQ.flat(),
    gamma: d.gamma,
    pos,
    jac,
    energy: [d.T, d.V],
    springs: d.springs.flatMap((sp) => [sp.D, ...sp.grad]),
    gearAngles: d.gearAngles.map((ga) => ga.angle),
    meshGrads: d.meshes.flatMap((m) => m.pitchGrad),
    stops: d.sliderStops.flatMap((st) => [st.s, ...st.grad]),
    motorAngles: d.motorAngles.map((m) => m.angle),
  };
}

/** The symbolic derivation compiled to fast numeric functions. */
export class NumericSystem {
  readonly n: number;
  readonly nc: number;
  readonly params: Float64Array;
  readonly pointIndex: Map<number, number>;
  readonly totalMass: number;

  private readonly massFn: CompiledFn;
  private readonly massBuf: Float64Array;
  private readonly forceFn: CompiledFn;
  private readonly phiFn: CompiledFn;
  private readonly phiQFn: CompiledFn;
  private readonly gammaFn: CompiledFn;
  private readonly posFn: CompiledFn;
  private readonly jacFn: CompiledFn;
  private readonly energyFn: CompiledFn;
  /** Per spring: [D, ½∂D/∂q_0, …, ½∂D/∂q_{n−1}]. */
  private readonly springFn: CompiledFn;
  private readonly springParams: { k: number; rest: number; tensionOnly: boolean }[];
  private readonly springBuf: Float64Array;
  private readonly gearAngleFn: CompiledFn;
  /** Per slider stop: [s, ∂s/∂q_0, …, ∂s/∂q_{n−1}]. */
  private readonly stopFn: CompiledFn;
  private readonly motorAngleFn: CompiledFn;
  private readonly meshGradFn: CompiledFn;
  /** Gear ids in gearAngles order, and the index of each gear's φ in q (−1 when locked). */
  readonly gearIds: number[];
  readonly gearCoord: Map<number, number>;

  constructor(readonly derivation: Derivation) {
    const d = derivation;
    const inputs = { coords: d.coords.map((c) => c.sym), vels: d.coords.map((c) => c.vel), params: d.params.map((p) => p.sym) };
    this.n = d.coords.length;
    this.nc = d.constraints.length;
    this.params = Float64Array.from(d.params.map((p) => p.value));
    this.pointIndex = new Map(d.activePoints.map((id, i) => [id, i]));
    this.totalMass = d.params.filter((p) => p.unit === 'kg').reduce((s, p) => s + p.value, 0);

    const eq = equationSets(d);
    // M is symmetric: compile the upper triangle only, mass() mirrors it
    this.massFn = compile(eq.mass, inputs);
    this.massBuf = new Float64Array((this.n * (this.n + 1)) / 2);
    this.forceFn = compile(eq.force, inputs);
    this.phiFn = compile(eq.phi, inputs);
    this.phiQFn = compile(eq.phiQ, inputs);
    this.gammaFn = compile(eq.gamma, inputs);
    this.posFn = compile(eq.pos, inputs);
    this.jacFn = compile(eq.jac, inputs);
    this.energyFn = compile(eq.energy, inputs);
    const paramIndex = new Map(d.params.map((p, i) => [p.sym, i]));
    this.springParams = d.springs.map((sp) => ({ k: paramIndex.get(sp.k)!, rest: paramIndex.get(sp.rest)!, tensionOnly: sp.tensionOnly }));
    this.springFn = compile(eq.springs, inputs);
    this.springBuf = new Float64Array(d.springs.length * (this.n + 1));
    this.gearIds = d.gearAngles.map((ga) => ga.id);
    this.gearAngleFn = compile(eq.gearAngles, inputs);
    // the coordinate each gear turns with (its own φ, or the angle of the group it is joined into)
    this.gearCoord = new Map(this.gearIds.map((id) => [id, d.gearCoords.find((g) => g.id === id)?.coord ?? -1]));
    this.meshGradFn = compile(eq.meshGrads, inputs);
    this.stopFn = compile(eq.stops, inputs);
    this.motorAngleFn = compile(eq.motorAngles, inputs);
  }
  /** Turn ψ of every motor housing, in derivation.motorAngles order. */
  motorAngles(q: ArrayLike<number>, out: Float64Array) {
    this.motorAngleFn(q, EMPTY, this.params, out);
  }
  /** Per slider stop: its travel s and ∂s/∂q (n + 1 entries each, concatenated). */
  stops(q: ArrayLike<number>, out: Float64Array) {
    this.stopFn(q, EMPTY, this.params, out);
  }
  /** Per mesh, ∂v_pitch/∂q̇ (n entries each, concatenated). */
  meshGrads(q: ArrayLike<number>, out: Float64Array) {
    this.meshGradFn(q, EMPTY, this.params, out);
  }
  /** Rotation φ of every gear, in gearIds order. */
  gearAngles(q: ArrayLike<number>, out: Float64Array) {
    this.gearAngleFn(q, EMPTY, this.params, out);
  }

  mass(q: ArrayLike<number>, out: Float64Array) {
    const { n, massBuf: u } = this;
    this.massFn(q, EMPTY, this.params, u);
    for (let i = 0, k = 0; i < n; i++)
      for (let j = i; j < n; j++, k++) {
        out[i * n + j] = u[k];
        out[j * n + i] = u[k];
      }
  }
  /** f(q, q̇), including the spring forces −∂V_s/∂q. */
  force(q: ArrayLike<number>, qd: ArrayLike<number>, out: Float64Array) {
    this.forceFn(q, qd, this.params, out);
    const { n, springParams, springBuf: buf, params } = this;
    if (!springParams.length) return;
    this.springFn(q, EMPTY, params, buf);
    springParams.forEach((sp, j) => {
      const o = j * (n + 1);
      const len = Math.sqrt(Math.max(buf[o], 0));
      const rest = params[sp.rest];
      if (sp.tensionOnly && len < rest) return; // a slack cable pulls nothing
      // −∂/∂q ½k(ℓ − ℓ₀)² = −k (1 − ℓ₀/ℓ) · ½ ∂(ℓ²)/∂q
      const c = rest === 0 ? params[sp.k] : params[sp.k] * (1 - rest / Math.max(len, 1e-9));
      for (let i = 0; i < n; i++) out[i] -= c * buf[o + 1 + i];
    });
  }
  /** Σ ½ k (ℓ − ℓ₀)² over all springs (tension-only ones only while stretched). */
  springEnergy(q: ArrayLike<number>): number {
    const { n, springParams, springBuf: buf, params } = this;
    if (!springParams.length) return 0;
    this.springFn(q, EMPTY, params, buf);
    let V = 0;
    springParams.forEach((sp, j) => {
      const stretch = Math.sqrt(Math.max(buf[j * (n + 1)], 0)) - params[sp.rest];
      if (!sp.tensionOnly || stretch > 0) V += 0.5 * params[sp.k] * stretch * stretch;
    });
    return V;
  }
  phi(q: ArrayLike<number>, out: Float64Array) {
    this.phiFn(q, EMPTY, this.params, out);
  }
  phiQ(q: ArrayLike<number>, out: Float64Array) {
    this.phiQFn(q, EMPTY, this.params, out);
  }
  gamma(q: ArrayLike<number>, qd: ArrayLike<number>, out: Float64Array) {
    this.gammaFn(q, qd, this.params, out);
  }
  /** Positions of all active joints, [x0, y0, x1, y1, …] in activePoints order. */
  positions(q: ArrayLike<number>, out: Float64Array) {
    this.posFn(q, EMPTY, this.params, out);
  }
  /** Per joint: 2×n Jacobian ∂r/∂q, row-major, concatenated in activePoints order. */
  jacobians(q: ArrayLike<number>, out: Float64Array) {
    this.jacFn(q, EMPTY, this.params, out);
  }
  energy(q: ArrayLike<number>, qd: ArrayLike<number>): { T: number; V: number } {
    const out = new Float64Array(2);
    this.energyFn(q, qd, this.params, out);
    return { T: out[0], V: out[1] + this.springEnergy(q) };
  }
}

const EMPTY = new Float64Array(0);

/**
 * A spring from the mouse to a material point of the mechanism: (1−s)·r_a + s·r_b on a bar,
 * or, when `gear` is set, the point at offset (u, v) in that gear's frame (a is its centre).
 */
export interface Grab {
  a: number;
  b: number;
  s: number;
  gear?: { id: number; u: number; v: number };
  target: [number, number];
  stiffness: number; // N/m
}

/**
 * Viscous friction as a Rayleigh dissipation function R(q, q̇); each equation gains −∂R/∂q̇ᵢ
 * and friction turns energy into heat at the rate P = 2R.
 *   pin joints:  R = ½ c_pin Σ over pairs of bodies at the joint (ω_i − ω_k)²   (N·m·s)
 *   rails:       R = ½ c_rail v²                                            (N·s/m)
 *   gear teeth:  R = ½ c_mesh v_pitch²,  v_pitch = R_a (φ̇_a − θ̇_c)            (N·s/m)
 *                (for a rack, v_pitch = R (φ̇ − θ̇_rack), the speed along the rack)
 * Each joint and mesh has a temperature rise ΔT obeying Newton's law of cooling,
 *   C dΔT/dt = P − (C/τ) ΔT.
 */
export interface FrictionSettings {
  enabled: boolean;
  pin: number;
  rail: number;
  mesh: number;
  /** Cooling time constant τ (s). */
  coolingTime: number;
  /** Heat capacity C of each joint or mesh (J/K). */
  heatCapacity: number;
}

/** Temperature rise (K) by joint id, gear-mesh id and rack-mesh id. */
export interface Heat {
  joints: Map<number, number>;
  meshes: Map<number, number>;
  racks: Map<number, number>;
}

/**
 * Ground contact, as compliant (penalty) contact. Every joint is checked against the ground
 * line, and every gear or wheel rim against the nearest points of the terrain (a slope, or a
 * waypoint it rolls over); a bar cannot reach below the ground before one of its ends does,
 * so its joints cover it, except at a terrain peak (see applyPeaks). A point that has sunk by δ is pushed out along the
 * ground normal n and held by friction along the ground t, through Q = Jᵀ(F_n n + F_t t):
 *   F_n = max(0, k δ + c δ̇),   k = m ω²,   c = 2 ζ m ω,   ζ set from the restitution e
 *   |F_t| ≤ μ F_n: a stiff spring-damper to where the point first touched (static friction),
 *          sliding along at the Coulomb limit when it is exceeded.
 * m is the effective mass the contact pushes against, 1 / (gᵀ A g) with g = Jᵀn and A the
 * constrained inverse inertia (from the KKT matrix), found once when the contact starts. So
 * every contact responds at the same rate ω, whatever it carries: a 5 g fingertip and a 70 kg
 * leg are equally stable with the 1 ms RK4 step, and anything resting sinks only g/ω² (MuJoCo
 * sets contact softness the same way, as a time constant). The coefficient of restitution e
 * sets the damping ratio ζ, calibrated for the clamped force (see clampedRestitution).
 */
export interface GroundSettings {
  /** The terrain's waypoints, sorted by x; level beyond the first and the last. */
  points: [number, number][];
  restitution: number;
  friction: number;
}

/** A straight ground through (0, y) at `slope` radians, as simulator settings (for tests and simple cases). */
export function straightGroundSettings(y: number, slope: number, restitution: number, friction: number): GroundSettings {
  const t = Math.tan(slope);
  return { points: [[-1e3, y - 1e3 * t], [1e3, y + 1e3 * t]], restitution, friction };
}

/**
 * The terrain line, ready for queries: for an x, the segment under it (or the level extension
 * beyond an end), its normal n and direction t, and the distance along the terrain from the
 * first waypoint to the segment's start (so friction anchors stay put across segments).
 */
export class Terrain {
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly s0: number[];
  constructor(points: [number, number][]) {
    this.xs = points.map((p) => p[0]);
    this.ys = points.map((p) => p[1]);
    this.s0 = [0];
    for (let i = 1; i < points.length; i++) this.s0.push(this.s0[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.ys[i] - this.ys[i - 1]));
  }
  private segs: TerrainSegment[] | null = null;
  /**
   * The terrain as straight pieces, left to right: the level run in from the left, the segments
   * between waypoints, and the level run out to the right. Waypoint k joins pieces k and k + 1.
   */
  segments(): TerrainSegment[] {
    if (this.segs) return this.segs;
    const { xs, ys, s0 } = this;
    const far = 1e6;
    const last = xs.length - 1;
    const piece = (x0: number, y0: number, x1: number, y1: number, s: number): TerrainSegment => {
      const L = Math.hypot(x1 - x0, y1 - y0) || 1e-12;
      const [tx, ty] = [(x1 - x0) / L, (y1 - y0) / L];
      return { x0, y0, x1, y1, tx, ty, nx: -ty, ny: tx, L, s };
    };
    const out = [piece(xs[0] - far, ys[0], xs[0], ys[0], -far)];
    for (let i = 0; i < last; i++) out.push(piece(xs[i], ys[i], xs[i + 1], ys[i + 1], s0[i]));
    out.push(piece(xs[last], ys[last], xs[last] + far, ys[last], s0[last]));
    return (this.segs = out);
  }

  /** The segment under x: its start point, unit direction t, normal n = k × t, and arc length at its start. */
  at(x: number): { x0: number; y0: number; tx: number; ty: number; nx: number; ny: number; s: number } {
    const { xs, ys, s0 } = this;
    const last = xs.length - 1;
    if (x <= xs[0]) return { x0: xs[0], y0: ys[0], tx: 1, ty: 0, nx: 0, ny: 1, s: 0 };
    if (x >= xs[last]) return { x0: xs[last], y0: ys[last], tx: 1, ty: 0, nx: 0, ny: 1, s: s0[last] };
    let [lo, hi] = [0, last];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid;
      else hi = mid;
    }
    const [dx, dy] = [xs[hi] - xs[lo], ys[hi] - ys[lo]];
    const L = Math.hypot(dx, dy) || 1;
    return { x0: xs[lo], y0: ys[lo], tx: dx / L, ty: dy / L, nx: -dy / L, ny: dx / L, s: s0[lo] };
  }
}

/** A straight piece of the terrain: its ends, direction t, normal n = k × t, length, and arc length at its start. */
interface TerrainSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  L: number;
  s: number;
}

/** Response rate ω of every contact (rad/s): resting objects sink g/ω² ≈ 0.16 mm. */
export const CONTACT_OMEGA = 250;

/** The deepest a terrain peak can be inside a bar and still count as touching it (m). */
export const PEAK_REACH = 0.05;

/** Largest contact damping ratio: 2ζω h stays within RK4's stable range at the 1 ms step. */
const MAX_ZETA = 4;

/**
 * Restitution of the contact spring-damper with damping ratio ζ. Its force is clamped at zero
 * (the ground cannot pull), so the point leaves while still slightly below the ground and a
 * little faster than the textbook e = exp(−ζπ/√(1−ζ²)): even ζ = 1 bounces back at 0.135.
 * Found by integrating the unit contact δ'' = −max(0, δ + 2ζδ') from δ' = 1 until δ = 0.
 */
function clampedRestitution(zeta: number): number {
  const dt = 2e-3;
  const acc = (d: number, v: number) => -Math.max(0, d + 2 * zeta * v);
  let [d, v] = [0, 1];
  for (let i = 0; i < 20000; i++) {
    const k1v = acc(d, v);
    const k2v = acc(d + (dt / 2) * v, v + (dt / 2) * k1v);
    const k3v = acc(d + (dt / 2) * (v + (dt / 2) * k1v), v + (dt / 2) * k2v);
    const k4v = acc(d + dt * (v + (dt / 2) * k2v), v + dt * k3v);
    d += (dt / 6) * (v + 2 * (v + (dt / 2) * k1v) + 2 * (v + (dt / 2) * k2v) + (v + dt * k3v));
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    if (d <= 0) return Math.max(0, -v);
  }
  return 0;
}

const zetaCache = new Map<number, number>();
/** The damping ratio whose clamped contact has restitution e (e below about 0.014 gives ζ = 4). */
export function dampingRatio(e: number): number {
  const key = Math.round(Math.min(Math.max(e, 0), 1) * 1000) / 1000;
  let z = zetaCache.get(key);
  if (z === undefined) {
    let [lo, hi] = [0, MAX_ZETA];
    if (clampedRestitution(hi) >= key) z = hi;
    else {
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (clampedRestitution(mid) > key) lo = mid;
        else hi = mid;
      }
      z = (lo + hi) / 2;
    }
    zetaCache.set(key, z);
  }
  return z;
}

/** A touching point: the effective masses along n and t, and where static friction holds it. */
export interface ContactState {
  mn: number;
  mt: number;
  anchor: number | null;
  /** Just made: its impact is still to be reported (see Simulator.events). */
  fresh: boolean;
}

/**
 * Where a PID controller's sensor reads, resolved to the simulator's terms: a joint (`point`), a
 * bar's two end joints (`a`, `b`: its centre and angle), or a gear (`gear` with its `center`
 * joint; `angle0` added to its turn, and `spin` for a propeller's blades).
 */
export interface SensorSpec {
  quantity: Quantity;
  point?: number;
  a?: number;
  b?: number;
  gear?: number;
  center?: number;
  angle0?: number;
}

/** A PID controller for the simulator: its motor (gear id), sensor, gains, torque limit and target (display units). */
export interface ControllerSpec {
  motor: number;
  sensor: SensorSpec;
  kp: number;
  ki: number;
  kd: number;
  max: number;
  target: number;
  /**
   * Which way it pushes: 'auto' finds the way the motor moves the quantity when it starts (and
   * does nothing if the motor cannot move it); 'forward' takes a positive torque to raise the
   * quantity, 'reverse' to lower it, whatever the check finds. 'auto' if absent.
   */
  direction?: PidDirection;
}

export type PidDirection = 'auto' | 'forward' | 'reverse';

/** A running controller: its spec and what it is doing now. */
export interface Controller extends ControllerSpec {
  integral: number;
  /** The sign it pushes with: +1 takes a positive torque to raise the measurement, −1 to lower it, 0 (auto only) does nothing. */
  sign: number;
  /** What the check found when it started (or its direction was last set): +1, −1, or 0 if the motor cannot move the quantity. */
  detected: number;
  /** Measurement, error and output (N·m) at the last step. */
  y: number;
  e: number;
  u: number;
  prevY: number | null;
  dFilt: number;
  lastAngle: number | null;
}

/**
 * A force the simulator applies at a point, outside the symbolic equations (ground contact,
 * propeller air, the mouse pull): where, how much, and on what — a joint, a bar or a gear, or a
 * point at fraction s along a joint pair (the mouse pull on a bar, found by its ends).
 */
export interface PointLoad {
  /** What it is: ground contact (or a terrain peak), propeller air, or the mouse pull. */
  type: 'contact' | 'air' | 'pull';
  at: [number, number];
  F: [number, number];
  on: { kind: 'node'; id: number } | { kind: 'link'; id: number } | { kind: 'gear'; id: number } | { kind: 'seg'; a: number; b: number };
}
/** The loads applied at a state: point forces, and slider-stop pushes along their rails (+ raises the travel s). */
export interface Loads {
  points: PointLoad[];
  stops: { joint: number; along: number }[];
  /** Each motor's torque as applied (its speed–torque line, held integrable: see limitMotorDamping), by gear id. */
  motors?: { id: number; tau: number }[];
}

/**
 * The integrators to step the equations with. All explicit, all built on the same q̈(q, q̇):
 *  - Butcher tableaux (Euler, midpoint, Heun, Kutta's RK3, RK4): stages k_i = f(y + h Σ a_ij k_j),
 *    y ← y + h Σ b_i k_i, for y = (q, q̇);
 *  - partitioned ones that treat q and q̇ apart, kind to the energy of a conservative system:
 *    symplectic Euler (q̇ first, then q with the new q̇) and velocity Verlet;
 *  - Dormand–Prince RK45, adaptive: inside each step it takes as many sub-steps as its error
 *    estimate (5th against 4th order) needs to stay within the tolerance.
 * The heat, contact losses and motor and air work are summed over a step with the same weights b
 * the integrator combines its stages with, so the energy budget matches it.
 */
export type Integrator = 'euler' | 'symplectic-euler' | 'midpoint' | 'heun' | 'verlet' | 'rk3' | 'rk4' | 'rk45';

export const INTEGRATORS: Record<Integrator, { name: string; order: number; evaluations: number; note: string }> = {
  euler: { name: 'Euler (explicit)', order: 1, evaluations: 1, note: 'the simplest; gains energy, needs small steps' },
  'symplectic-euler': { name: 'Symplectic Euler', order: 1, evaluations: 1, note: 'first order, but keeps the energy of a swinging system bounded' },
  midpoint: { name: 'Midpoint (RK2)', order: 2, evaluations: 2, note: 'second order, two evaluations' },
  heun: { name: 'Heun (RK2, trapezoid)', order: 2, evaluations: 2, note: 'second order, two evaluations' },
  verlet: { name: 'Velocity Verlet', order: 2, evaluations: 2, note: 'second order and symplectic for conservative forces: the energy wobbles but does not drift' },
  rk3: { name: "Kutta's RK3", order: 3, evaluations: 3, note: 'third order, three evaluations' },
  rk4: { name: 'Runge–Kutta 4 (classic)', order: 4, evaluations: 4, note: 'fourth order; the default' },
  rk45: { name: 'Dormand–Prince RK45 (adaptive)', order: 5, evaluations: 7, note: 'fifth order with an error estimate: the step is the most it takes, smaller where the motion needs it' },
};

export interface Tableau {
  c: number[];
  a: number[][];
  b: number[];
}

export const TABLEAUX: Partial<Record<Integrator, Tableau>> = {
  euler: { c: [0], a: [[]], b: [1] },
  midpoint: { c: [0, 0.5], a: [[], [0.5]], b: [0, 1] },
  heun: { c: [0, 1], a: [[], [1]], b: [0.5, 0.5] },
  rk3: { c: [0, 0.5, 1], a: [[], [0.5], [-1, 2]], b: [1 / 6, 2 / 3, 1 / 6] },
  rk4: { c: [0, 0.5, 0.5, 1], a: [[], [0.5], [0, 0.5], [0, 0, 1]], b: [1 / 6, 1 / 3, 1 / 3, 1 / 6] },
};

/** Dormand–Prince 5(4): its stages, its 5th-order weights, and the 4th-order ones for the error. */
export const DOPRI: Tableau & { e: number[] } = {
  c: [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1],
  a: [
    [],
    [1 / 5],
    [3 / 40, 9 / 40],
    [44 / 45, -56 / 15, 32 / 9],
    [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
    [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656],
    [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84],
  ],
  b: [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84, 0],
  e: [5179 / 57600, 0, 7571 / 16695, 393 / 640, -92097 / 339200, 187 / 2100, 1 / 40],
};

/** The most stages any integrator has (the per-stage bookkeeping is sized for it). */
export const MAX_STAGES = 7;

/** Something that happened in a step, for sound: a landing on the ground or a slider hitting a stop, with its speed and the effective mass it stopped. */
export interface SimEvent {
  kind: 'impact' | 'stop';
  speed: number;
  mass: number;
}

/** A joint, which can touch the ground. */
export interface ContactCandidate {
  point: number;
}

/** A gear or wheel rim: its centre's point index, its angle coordinate (−1 if it cannot turn) and radius. */
export interface Disk {
  point: number;
  phi: number;
  radius: number;
}

/**
 * Where a rim touches (or nearly touches) the terrain: the inside of a segment, or a waypoint
 * at a crest. n points from the touching point to the rim's centre; gap is the distance between
 * them less the radius.
 */
export interface DiskFeature {
  key: string;
  gap: number;
  nx: number;
  ny: number;
  along: number;
}

export const defaultFriction = (): FrictionSettings => ({ enabled: false, pin: 0.02, rail: 0.5, mesh: 0.5, coolingTime: 4, heatCapacity: 0.02 });

export class Simulator {
  /** The integrators. */
  readonly stepper: Stepper;
  /** The pull on a grabbed point. */
  readonly pull: GrabSpring;
  /** Friction and heating in a running simulation. */
  readonly frictionHeat: FrictionHeat;
  /** The propellers' air in a running simulation. */
  readonly propellers: Propellers;
  /** Running the PID controllers. */
  readonly pid: Controllers;
  /** The motors of a running simulation. */
  readonly motors: MotorDrive;
  /** Ground contact in a running simulation. */
  readonly contact: GroundContact;
  /** The slider end stops of a running simulation. */
  readonly stops: SliderStops;
  readonly q: Float64Array;
  readonly qd: Float64Array;
  t = 0;
  /** Mass-proportional drag coefficient c (1/s): Q_drag = −c M q̇. */
  damping = 0;
  grab: Grab | null = null;
  /** Total force of the grab, spring pull plus damping (N). */
  appliedForce: [number, number] = [0, 0];
  friction: FrictionSettings = defaultFriction();
  /** Temperature rise (K) of every joint (derivation.joints order) and mesh (derivation.meshes order). */
  readonly jointHeat: Float64Array;
  readonly meshHeat: Float64Array;
  /** Total energy turned into heat by friction and by ground impacts (J). */
  dissipated = 0;
  /** Ground contact, or null for none. */
  ground: GroundSettings | null = null;
  /** PID controllers driving motors, run once a step (see setControllers). */
  controllers: Controller[] = [];
  /** Impacts since the UI last emptied this (at most 64 kept), for sound. */
  readonly events: SimEvent[] = [];
  /**
   * After each step, for sound: the fastest a rim rolls along the ground and slips on it, and
   * the fastest a joint scrapes along it (m/s).
   */
  readonly contactMotion = { rolling: 0, slip: 0, scrape: 0 };
  /** Total work done by the motors (J). */
  motorWork = 0;
  /** Total work done by the air on the propellers (J): thrust, rotor drag and air torque. */
  airWork = 0;
  /** Each propeller's thrust along its axis n just now (N), by gear id. */
  readonly thrust = new Map<number, number>();
  /** Current friction power (W) of every joint then every mesh. */
  readonly power: Float64Array;
  /** @internal */ readonly meshBuf: Float64Array;

  /** @internal */ readonly n: number;
  private readonly nc: number;
  private readonly M: Float64Array;
  private readonly f: Float64Array;
  private readonly K: Float64Array;
  private readonly rhs: Float64Array;
  private readonly Phi: Float64Array;
  private readonly PhiQ: Float64Array;
  private readonly gam: Float64Array;
  /** @internal */ readonly pos: Float64Array;
  /** @internal */ readonly jac: Float64Array;
  private readonly JJt: Float64Array;
  private readonly mu: Float64Array;
  /** While set, every point force applied is also written here (see snapshot). */
  /** @internal */ capture: Loads | null = null;
  /** Joint ids by point index. */
  /** @internal */ readonly pointIds: number[];
  private readonly K2: Float64Array;
  private readonly r2: Float64Array;
  /** Ground-contact power dissipated at each stage of a step (W). */
  /** @internal */ readonly stageContactPower = new Float64Array(MAX_STAGES);
  /** Motor power delivered at each stage (W). */
  private readonly stageMotorPower = new Float64Array(MAX_STAGES);
  /** Air power on the propellers at each stage (W). */
  /** @internal */ readonly stageAirPower = new Float64Array(MAX_STAGES);
  /** How the equations are stepped (see INTEGRATORS), and the adaptive one's tolerance (relative and absolute). */
  integrator: Integrator = 'rk4';
  tolerance = 1e-6;
  adaptiveSteps = 0;

  constructor(readonly sys: NumericSystem) {
    const { n, nc } = sys;
    this.n = n;
    this.nc = nc;
    this.q = Float64Array.from(sys.derivation.coords.map((c) => c.initial));
    this.qd = new Float64Array(n);
    this.drawnQ = new Float64Array(n);
    this.M = new Float64Array(n * n);
    this.f = new Float64Array(n);
    this.K = new Float64Array((n + nc) * (n + nc));
    this.rhs = new Float64Array(n + nc);
    this.Phi = new Float64Array(nc);
    this.PhiQ = new Float64Array(nc * n);
    this.gam = new Float64Array(nc);
    this.pos = new Float64Array(2 * sys.pointIndex.size);
    this.jac = new Float64Array(2 * n * sys.pointIndex.size);
    this.JJt = new Float64Array(nc * nc);
    this.mu = new Float64Array(nc);
    const d = sys.derivation;
    this.jointHeat = new Float64Array(d.joints.length);
    this.meshHeat = new Float64Array(d.meshes.length);
    const ne = d.joints.length + d.meshes.length;
    this.power = new Float64Array(ne);
    this.meshBuf = new Float64Array(d.meshes.length * n);
    this.K2 = new Float64Array((n + nc) * (n + nc));
    this.r2 = new Float64Array(n + nc);
    this.pointIds = [];
    for (const [id, i] of sys.pointIndex) this.pointIds[i] = id;
    this.stops = new SliderStops(this);
    this.contact = new GroundContact(this);
    this.motors = new MotorDrive(this);
    this.pid = new Controllers(this);
    this.propellers = new Propellers(this);
    this.frictionHeat = new FrictionHeat(this);
    this.pull = new GrabSpring(this);
    this.stepper = new Stepper(this);
  }

  /** q̈ from M q̈ = f + Q, Φ_q q̈ = γ (Baumgarte-stabilised), solved as one KKT system. */
  accelerations(q: Float64Array, qd: Float64Array, out: Float64Array, stage = -1): boolean {
    const { n, sys, M, f, rhs } = this;
    sys.mass(q, M);
    sys.force(q, qd, f);
    if (this.friction.enabled) this.frictionHeat.applyFriction(q, qd, f, stage >= 0 ? this.frictionHeat.stagePower[stage] : this.power);
    this.applyDamping(qd, f);
    this.softenStiffMotors(qd, f);
    this.pull.applyGrab(q, qd, f);
    this.propellers.applyPropellers(q, qd, f, stage);
    this.contact.applyContacts(q, qd, f, stage);
    this.stops.applyStops(q, qd, f, stage);
    if (stage >= 0) this.stageMotorPower[stage] = this.motorPower(qd);
    if (!this.solveKKT(q, qd, f, 1e-10) && !this.solveKKT(q, qd, f, 1e-6)) return false;
    for (let i = 0; i < n; i++) out[i] = rhs[i];
    return true;
  }

  /** Air drag, −c M q̇. (Plain loops here and below: this runs at every stage of every step.) */
  private applyDamping(qd: Float64Array, f: Float64Array): void {
    const { n, M } = this;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += M[i * n + j] * qd[j];
      f[i] -= this.damping * s;
    }
  }

  /** A gear's turn rate in its motor's housing, ρ̇. */
  private motorRate(k: number, qd: Float64Array): number {
    let w = 0;
    for (const t of this.motors.motorParams[k].terms) w += t.k * qd[t.coord];
    return w;
  }

  /** A motor too stiff for the step: its torque as limitMotorDamping makes it (f has τ − b ρ̇). */
  private softenStiffMotors(qd: Float64Array, f: Float64Array): void {
    const motorParams = this.motors.motorParams;
    for (let k = 0; k < motorParams.length; k++) {
      if ((this.motors.motorStiff[k] ?? 1) >= 1) continue;
      const m = motorParams[k];
      const w = this.motorRate(k, qd);
      const d = this.motors.motorTorque(k, qd) - (this.sys.params[m.tau] - (m.b >= 0 ? this.sys.params[m.b] * w : 0));
      for (const t of m.terms) f[t.coord] += t.k * d;
    }
  }

  /** The power the motors put in, τ(ρ̇) ρ̇ (their torque is in f already, symbolically). */
  private motorPower(qd: Float64Array): number {
    let P = 0;
    for (let k = 0; k < this.motors.motorParams.length; k++) P += this.motors.motorTorque(k, qd) * this.motorRate(k, qd);
    return P;
  }

  /** Assemble [M Φ_qᵀ; Φ_q −εI] [q̈; −λ] = [f; γ̃] and solve it; the result is left in rhs. */
  private solveKKT(q: Float64Array, qd: Float64Array, f: Float64Array, eps: number): boolean {
    const { n, nc, sys, M, K, rhs } = this;
    const N = n + nc;
    K.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
      rhs[i] = f[i];
    }
    if (nc > 0) {
      const { Phi, PhiQ, gam } = this;
      sys.phi(q, Phi);
      sys.phiQ(q, PhiQ);
      sys.gamma(q, qd, gam);
      const alpha = 10;
      const beta = 10;
      for (let k = 0; k < nc; k++) {
        let phiDot = 0;
        for (let j = 0; j < n; j++) {
          const v = PhiQ[k * n + j];
          K[(n + k) * N + j] = v;
          K[j * N + n + k] = v;
          phiDot += v * qd[j];
        }
        K[(n + k) * N + n + k] = -eps; // regularises redundant constraints
        rhs[n + k] = gam[k] - 2 * alpha * phiDot - beta * beta * Phi[k];
      }
    }
    return solveInPlace(K, rhs, N);
  }

  /** gᵀ A g: how readily the mechanism moves along g, A being the constrained inverse inertia. */
  /** @internal */ mobility(q: Float64Array, g: Float64Array): number {
    const { n, nc, sys, M, K2: K, r2: r, PhiQ } = this;
    const N = n + nc;
    K.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
      r[i] = g[i];
    }
    if (nc > 0) {
      sys.phiQ(q, PhiQ);
      for (let k = 0; k < nc; k++) {
        for (let j = 0; j < n; j++) K[(n + k) * N + j] = K[j * N + n + k] = PhiQ[k * n + j];
        K[(n + k) * N + n + k] = -1e-10;
        r[n + k] = 0;
      }
    }
    if (!solveInPlace(K, r, N)) return 0;
    let w = 0;
    for (let i = 0; i < n; i++) w += g[i] * r[i];
    return w;
  }

  /**
   * Set the torque at rest of the motor on gear `gearId` while it runs (a lever moving): only
   * the parameter τ changes, so the state carries on. False if the gear has no running motor.
   */
  setMotorTorque(gearId: number, tau: number): boolean {
    const k = this.sys.derivation.motors.findIndex((m) => m.id === gearId);
    if (k < 0) return false;
    this.sys.params[this.motors.motorParams[k].tau] = tau;
    return true;
  }

  /** Current spin φ of every propeller's blades, keyed by its gear's id. */
  spinAngles(q: ArrayLike<number> = this.q): Map<number, number> {
    return new Map(this.sys.derivation.propellers.map((pr) => [pr.id, pr.spin >= 0 ? q[pr.spin] : 0]));
  }

  /** @internal */ event(kind: SimEvent['kind'], speed: number, mass: number) {
    if (speed > 0 && this.events.length < 64) this.events.push({ kind, speed, mass });
  }

  /** Each motor now, for sound: its gear's turn rate in its housing (rad/s), the torque it gives, and its torque at rest (N·m). */
  motorStates(): { id: number; speed: number; torque: number; stall: number }[] {
    const { sys, qd } = this;
    return this.motors.motorParams.map((m, k) => {
      let w = 0;
      for (const t of m.terms) w += t.k * qd[t.coord];
      const tau = sys.params[m.tau];
      return { id: sys.derivation.motors[k].id, speed: w, torque: this.motors.motorTorque(k, qd), stall: Math.abs(tau) };
    });
  }

  /** Pitch-line speed of every gear and rack mesh now (m/s), in derivation.meshes order. */
  meshSpeeds(): number[] {
    const { n, sys, q, qd, meshBuf } = this;
    sys.meshGrads(q, meshBuf);
    return sys.derivation.meshes.map((_, k) => {
      let v = 0;
      for (let m = 0; m < n; m++) v += meshBuf[k * n + m] * qd[m];
      return v;
    });
  }

  /** The fastest any joint moves now (m/s). */
  maxJointSpeed(): number {
    const { n, sys, q, qd, jac } = this;
    sys.jacobians(q, jac);
    let best = 0;
    for (let i = 0; i < sys.pointIndex.size; i++) {
      let vx = 0;
      let vy = 0;
      for (let m = 0; m < n; m++) {
        vx += jac[i * 2 * n + m] * qd[m];
        vy += jac[i * 2 * n + n + m] * qd[m];
      }
      best = Math.max(best, Math.hypot(vx, vy));
    }
    return best;
  }

  /**
   * The accelerations q̈ at the current state and every load applied there (point forces and
   * slider-stop pushes), for working out the constraint forces (see forces.ts).
   */
  snapshot(): { qdd: Float64Array; loads: Loads } {
    const qdd = new Float64Array(this.n);
    this.capture = { points: [], stops: [], motors: this.motors.motorParams.map((_, k) => ({ id: this.sys.derivation.motors[k].id, tau: this.motors.motorTorque(k, this.qd) })) };
    try {
      if (!this.accelerations(this.q, this.qd, qdd, -1)) qdd.fill(NaN);
    } finally {
      const loads = this.capture;
      this.capture = null;
      // eslint-disable-next-line no-unsafe-finally
      return { qdd, loads: loads! };
    }
  }

  /** Number of points touching the ground now. */
  contactCount(): number {
    return this.contact.contacts.reduce((k, c) => k + (c ? 1 : 0), this.contact.diskContacts.size);
  }

  /** One classical 4th-order Runge–Kutta step of size h on y = (q, q̇). */
  /**
   * Advance by h. Near the ground (a point touching it, or about to within the step) the step
   * is split into four, as contact forces switch on and off within a few milliseconds; into
   * eight for very dead impacts (ζ > 1), whose strong damping needs it for the energy budget.
   */
  step(h: number): boolean {
    this.motors.limitMotorDamping(h);
    if (this.controllers.length) this.pid.runControllers(h);
    const ground = !!this.ground && this.contact.nearGround(h);
    const stops = this.stops.updateStops(h);
    const parts = ground || stops ? (this.deadImpact(ground, stops) ? 8 : 4) : 1;
    for (let k = 0; k < parts; k++) if (!this.stepper.rkStep(h / parts)) return false;
    return true;
  }

  /** Whether an impact near now is very dead (ζ > 1): on the ground, or at a slider's stop. */
  private deadImpact(ground: boolean, stops: boolean): boolean {
    if (ground && dampingRatio(this.ground!.restitution) > 1) return true;
    return stops && this.sys.derivation.sliderStops.some((st) => dampingRatio(st.restitution) > 1);
  }

  /**
   * Set the PID controllers. Each one finds which way its motor moves its quantity here and
   * now (s = sign of rowᵀ A g, A the constrained inverse inertia, row = ∂y/∂q and g = ∂ρ/∂q the
   * motor's generalized-force direction); `carry` keeps the integral of controllers that were
   * running already (a parameter changed mid-run).
   */
  setControllers(specs: ControllerSpec[], carry: Controller[] = []) {
    this.controllers = specs.map((sp) => {
      const old = carry.find((c) => c.motor === sp.motor && c.sensor.quantity === sp.sensor.quantity);
      const c: Controller = { ...sp, integral: old?.integral ?? 0, sign: 0, detected: 0, y: 0, e: 0, u: 0, prevY: null, dFilt: 0, lastAngle: old?.lastAngle ?? null };
      this.pid.applyDirection(c);
      return c;
    });
    this.pid.runControllers(0);
  }

  /** Change a controller's target, gains or direction while it runs (keeping its integral). */
  tuneController(motor: number, change: Partial<Pick<ControllerSpec, 'kp' | 'ki' | 'kd' | 'max' | 'target' | 'direction'>>) {
    const c = this.controllers.find((x) => x.motor === motor);
    if (!c) return;
    Object.assign(c, change);
    if (change.direction !== undefined) {
      const was = c.sign;
      this.pid.applyDirection(c); // 'auto' checks again, here and now
      if (c.sign !== was) c.integral = 0; // what it had built up pushed the other way
    }
  }

  /** rowᵀ A g: how the quantity with gradient `row` accelerates under the generalized force g. */
  /** @internal */ response(q: Float64Array, g: Float64Array, row: Float64Array): number {
    const { n, nc, sys, M, K2: K, r2: r, PhiQ } = this;
    const N = n + nc;
    sys.mass(q, M);
    K.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) K[i * N + j] = M[i * n + j];
      r[i] = g[i];
    }
    if (nc > 0) {
      sys.phiQ(q, PhiQ);
      for (let k = 0; k < nc; k++) {
        for (let j = 0; j < n; j++) K[(n + k) * N + j] = K[j * N + n + k] = PhiQ[k * n + j];
        K[(n + k) * N + n + k] = -1e-10;
        r[n + k] = 0;
      }
    }
    if (!solveInPlace(K, r, N)) return 0;
    let w = 0;
    for (let i = 0; i < n; i++) w += row[i] * r[i];
    return w;
  }

  /** After a step of h whose stages were weighted `w`: time, work and heat, then projection, contacts and stops. */
  /** @internal */ finishStep(h: number, w: number[]): boolean {
    const { n } = this;
    const avg = (P: ArrayLike<number>) => w.reduce((s, x, k) => s + x * P[k], 0);
    this.t += h;
    this.motorWork += avg(this.stageMotorPower) * h;
    this.airWork += avg(this.stageAirPower) * h;
    this.frictionHeat.updateHeat(h, w);
    this.project();
    this.contact.updateContacts(h, w);
    this.stops.updateStops(h);
    for (let i = 0; i < n; i++) if (!Number.isFinite(this.q[i]) || !Number.isFinite(this.qd[i])) return false;
    return true;
  }

  /** Temperature rise (K) of every joint keyed by joint id, and of every gear or rack mesh keyed by mesh id. */
  heat(): Heat {
    const d = this.sys.derivation;
    const of = (kind: 'gear' | 'rack') => new Map(d.meshes.flatMap((m, i) => (m.kind === kind ? [[m.id, this.meshHeat[i]] as [number, number]] : [])));
    return { joints: new Map(d.joints.map((j, i) => [j.id, this.jointHeat[i]])), meshes: of('gear'), racks: of('rack') };
  }

  /** Remove constraint drift: Newton-project q onto Φ = 0 and q̇ onto Φ_q q̇ = 0. */
  project() {
    const { n, nc, sys, Phi, PhiQ, mu, q, qd } = this;
    if (nc === 0) return;
    for (let iter = 0; iter < 3; iter++) {
      sys.phi(q, Phi);
      if (Phi.every((v) => Math.abs(v) < 1e-12)) break;
      sys.phiQ(q, PhiQ);
      mu.set(Phi);
      if (!this.solveJJt(mu)) break;
      this.subtractPhiQt(q);
    }
    sys.phiQ(q, PhiQ);
    for (let k = 0; k < nc; k++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += PhiQ[k * n + j] * qd[j];
      mu[k] = s;
    }
    if (this.solveJJt(mu)) this.subtractPhiQt(qd);
  }

  /** Solve (Φ_q Φ_qᵀ + εI) μ = rhs in place (PhiQ filled). */
  private solveJJt(rhs: Float64Array): boolean {
    const { n, nc, PhiQ, JJt } = this;
    for (let a = 0; a < nc; a++)
      for (let b = 0; b < nc; b++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += PhiQ[a * n + j] * PhiQ[b * n + j];
        JJt[a * nc + b] = s + (a === b ? 1e-12 : 0);
      }
    return solveInPlace(JJt, rhs, nc);
  }

  /** x −= Φ_qᵀ μ. */
  private subtractPhiQt(x: Float64Array): void {
    const { n, nc, PhiQ, mu } = this;
    for (let j = 0; j < n; j++) for (let k = 0; k < nc; k++) x[j] -= PhiQ[k * n + j] * mu[k];
  }

  /** Current joint positions keyed by joint id. */
  /** Position of one joint (cheaper than jointPositions when only one is needed). */
  jointPosition(id: number): [number, number] | null {
    const i = this.sys.pointIndex.get(id);
    if (i === undefined) return null;
    this.sys.positions(this.q, this.pos);
    return [this.pos[2 * i], this.pos[2 * i + 1]];
  }

  /**
   * The state `ahead` s on from now, to draw a frame at its own time: q + q̇·ahead, for ahead less
   * than a step (the run lags the clock by up to a step; drawing the state as stepped would
   * move parts by a whole number of steps per frame, unevenly). Kept in a buffer of its own.
   */
  drawnState(ahead: number): Float64Array {
    const out = this.drawnQ;
    for (let i = 0; i < this.n; i++) out[i] = this.q[i] + this.qd[i] * ahead;
    return out;
  }

  private readonly drawnQ: Float64Array;

  jointPositions(q: ArrayLike<number> = this.q): Map<number, [number, number]> {
    this.sys.positions(q, this.pos);
    const out = new Map<number, [number, number]>();
    for (const [id, i] of this.sys.pointIndex) out.set(id, [this.pos[2 * i], this.pos[2 * i + 1]]);
    return out;
  }

  /**
   * Added to V: the derivation leaves out V's constant terms, which differ between mechanisms,
   * so a simulation carried on with another one (bars broken) keeps E continuous with this.
   */
  energyOffset = 0;

  /** T and V, V including the energy stored in ground contacts. */
  energy() {
    const e = this.sys.energy(this.q, this.qd);
    return { T: e.T, V: e.V + this.contact.contactEnergy() + this.energyOffset };
  }

  /** Current rotation of every gear, keyed by gear id. */
  gearAngles(q: ArrayLike<number> = this.q): Map<number, number> {
    const out = new Float64Array(this.sys.gearIds.length);
    this.sys.gearAngles(q, out);
    return new Map(this.sys.gearIds.map((id, i) => [id, out[i]]));
  }

  /** Current turn of every motor housing since the drawing, keyed by its gear's id. */
  motorAngles(q: ArrayLike<number> = this.q): Map<number, number> {
    const d = this.sys.derivation;
    const out = new Float64Array(d.motorAngles.length);
    this.sys.motorAngles(q, out);
    return new Map(d.motorAngles.map((m, i) => [m.id, out[i]]));
  }

  constraintError(): number {
    if (this.nc === 0) return 0;
    this.sys.phi(this.q, this.Phi);
    let e = 0;
    for (let k = 0; k < this.nc; k++) e = Math.max(e, Math.abs(this.Phi[k]));
    return e;
  }
}
