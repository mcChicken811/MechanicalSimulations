/**
 * Automatic derivation of the equations of motion of a planar linkage.
 *
 * 1. Choose generalized coordinates from a spanning forest of the joint graph:
 *    each tree bar gets its absolute angle θ, and each component that is not
 *    pinned to the ground gets the free coordinate(s) of one root joint.
 * 2. Express every joint position r_P(q) symbolically.
 * 3. Kinetic energy of a uniform bar with end velocities v_A, v_B is
 *    T = m/6 (v_A·v_A + v_A·v_B + v_B·v_B); joint masses add ½ m v².
 *    Potential energy is gravitational.
 * 4. Lagrange's equations in mass-matrix form, with q and q̇ independent:
 *    M = ∂²L/∂q̇²,  f = ∂L/∂q − (∂²L/∂q̇∂q) q̇,   M q̈ = f + Q + Φ_qᵀ λ.
 * 5. Bars that close a loop, and locked axes on joints reached through the
 *    tree, become holonomic constraints Φ(q) = 0 (Lagrange multipliers).
 * 6. Springs add V = ½ k (ℓ − ℓ₀)² with ℓ = √D, D = Δx² + Δy². The square root is
 *    outside the trig-polynomial algebra, so D and ½ ∂D/∂q are kept symbolic and
 *    the exact generalized force −∂V/∂q = −k (1 − ℓ₀/ℓ) · ½ ∂D/∂q is evaluated
 *    numerically from them.
 * 7. A gear is a rigid disk with its own rotation φ (a coordinate unless the gear is
 *    locked). Its centre and pins sit at r_c + Rot(φ)(u, v), so bars attach to it like
 *    to any joint; it adds ½ m v_c² + ½ (½ m R²) φ̇² to T and m g y_c to V. A joint that is
 *    reached twice through gears closes a loop: r_P(q) = r_P'(q), two constraints.
 * 8. Two gears in mesh add N_a(φ_a − θ_c) + N_b(φ_b − θ_c) = C, θ_c being the direction of
 *    the line of centres (constant, a carrier bar, or a common gear). A carrier bar whose
 *    angle is not a coordinate gets an explicit angle θ and r_b − r_a = L(cos θ, sin θ).
 * 9. A rack is a bar with teeth; its pitch line runs through its two joints. A gear meshing
 *    with it rolls on that line: with e the rack direction, n = k × e, ξ = (r_c − r_a)·e and
 *    s = ±1 the side the gear is on, rolling without slip gives ξ + s R (φ − θ_rack) = C, and
 *    the centre stays at (r_c − r_a)·n = s R. The second constraint is dropped when the rest
 *    of the mechanism already enforces it (a rack on rails meshing with a pinion on an axle).
 * 11. Bodies joined into one (bars, racks, gears, joined directly or through others) are
 *    placed as a single rigid body: one rotation coordinate for the whole group (the first
 *    bar's angle θ, or the first gear's φ), and every joint of the group at
 *    r = r_origin + Rot(θ)(u, v), the offsets taken from the drawing. So a group needs at most
 *    three coordinates and no constraints of its own; its other bars turn at θ plus a constant
 *    and its gears with θ.
 * 13. A joint pinned onto a bar keeps its drawn place in the bar's frame, r_P − r_A = Rot(θ)(u, v)
 *    (two constraints); a joint on a rail fixed to a body stays on that line as the body moves,
 *    (r_P − r_A) · n(θ) = d with n the rail's normal turning with the body (one constraint). A
 *    ground rail at any angle gives n · (r_P − r_0) = 0, or, for a joint that seeds a floating
 *    part, a single coordinate s along the rail.
 * 12. A motor is a body of its own: a housing (a disk turning by ψ about the gear's axle),
 *    mounted on the ground, free, or joined to other bodies. It turns the gear by τ and its own
 *    housing back by −τ: with the relative angle ρ = φ − ψ, the generalized force is
 *    Q = (τ − b ρ̇) ∂ρ/∂q, b = τ/Ω making the torque fall to zero at the no-load speed Ω.
 * 14. A propeller is a 3D rigid body kept to the plane: its hub has the gear's coordinates
 *    (x, y of the centre and the yaw θ in the plane) and its blades spin by φ about the spin
 *    axis, which lies in the plane (Euler angles θ then φ). Its angular velocity in body axes
 *    (spin axis, blade 1, third axis) is ω = (φ̇, θ̇ sin φ, θ̇ cos φ), so the 3D rigid-body energy
 *    with z and the tilt out of the plane left out is
 *    T = ½ m (ẋ² + ẏ²) + ½ (I₁ φ̇² + I₂ θ̇² sin² φ + I₃ θ̇² cos² φ).
 *    A motor on it turns φ (its housing is the hub); the air's thrust, drag and torque are
 *    generalized forces worked out in the simulator each step.
 *
 * @module
 */
import type { Poly } from '../cas/poly';
import { Couplings } from './derive/Couplings';
import { Equations } from './derive/Equations';
import { Groups } from './derive/Groups';
import { Parameters } from './derive/Parameters';
import { Placement } from './derive/Placement';
import { groundRail, Topology } from './derive/Topology';
import { propellerAero, type Design, type DLink, type DPoint } from './model';

export interface Coordinate {
  sym: string;
  vel: string;
  latex: string;
  /** LaTeX base symbol and subscript, e.g. '\\theta' and '1'. */
  base: string;
  sub: string;
  /** What the coordinate measures ('s': distance along a ground rail). */
  kind: 'angle' | 'x' | 'y' | 's';
  initial: number;
}

export interface Parameter {
  sym: string;
  latex: string;
  value: number;
  unit: string;
}

export interface Constraint {
  phi: Poly;
  /** Short human-readable origin, e.g. "bar 3 closes a loop". */
  reason: string;
  /** For loop closures Φ = Δx² + Δy² − L², kept unexpanded for display. */
  loop?: { dx: Poly; dy: Poly; L: Poly; bar: number };
  /** For gear meshes Φ = N_a(θ_a − θ_c) + N_b(θ_b − θ_c) − C, kept for display. */
  gear?: { Na: Poly; Nb: Poly; ta: Poly; tb: Poly; tc: Poly; C: Poly };
  /** For a rack mesh Φ = ξ + sR (φ − θ_rack) − C, kept for display. */
  rack?: { xi: Poly; sR: Poly; rel: Poly; C: Poly };
  /** A rack's centre-distance constraint, dropped when the mechanism already enforces it. */
  rackDistance?: boolean;
  /** For a rack's centre-distance constraint, its rack mesh's id. */
  rackMesh?: number;
  /** An equation of a joint pinned to, or sliding on, a body, by joint id; dropped when already enforced. */
  attached?: number;
}

/** A spring's contribution V = ½ k (ℓ − ℓ₀)², ℓ = √D. */
export interface SpringTerm {
  id: number;
  /** Parameter symbols of the stiffness and rest length. */
  k: string;
  rest: string;
  /** LaTeX for k, ℓ, ℓ₀ of this spring. */
  kLatex: string;
  lLatex: string;
  restLatex: string;
  dx: Poly;
  dy: Poly;
  /** D = ℓ² = Δx² + Δy². */
  D: Poly;
  /** ½ ∂D/∂q_i = ℓ ∂ℓ/∂q_i for each coordinate. */
  grad: Poly[];
  /** Slack (no force) while shorter than its rest length. */
  tensionOnly: boolean;
}

/** The bodies that meet at a joint, for joint friction. */
export interface JointBodies {
  id: number;
  /** Bars meeting here (ending here, or with the joint pinned on them), by their two ends. */
  bars: { link: number; a: number; b: number }[];
  /** Gears this joint belongs to (as centre or pin) that can turn. */
  gears: number[];
  /** The ground or a slider block: a body that does not rotate. */
  ground: boolean;
  /** For a joint sliding on a ground rail, the rail's direction (rad); null otherwise. */
  rail: number | null;
}

/**
 * A gear mesh, for tooth friction: ∂v/∂q̇ of the pitch-line speed v = R_a(φ̇_a − θ̇_c).
 * For a rack mesh (kind 'rack'), a is the gear, b the rack, and v = R(φ̇ − θ̇_rack).
 */
export interface MeshInfo {
  id: number;
  kind: 'gear' | 'rack';
  a: number;
  b: number;
  pitchGrad: Poly[];
}

export interface Derivation {
  coords: Coordinate[];
  params: Parameter[];
  /** Rotation angle φ of every gear (zero for a locked gear), for drawing. */
  gearAngles: { id: number; angle: Poly }[];
  /**
   * End stops of sliders with a range: the joint's travel s(q) along its rail from where it was
   * drawn (relative to the body the rail is on), its gradient, and the limits.
   */
  sliderStops: { joint: number; s: Poly; grad: Poly[]; min: number | null; max: number | null; restitution: number }[];
  /** Motors: the index of the driven gear's φ in q, and the parameter indices of τ and b. */
  motors: { id: number; terms: { coord: number; k: number }[]; tau: string; b: string | null }[];
  /**
   * Propellers, for their air forces and drawing: centre joint, radius, drawn blade direction,
   * the index of the blades' spin φ in q (−1 if braked) and the aerodynamic coefficients. The
   * hub's yaw is the gear angle (gearAngles, gearCoords).
   */
  propellers: { id: number; center: number; radius: number; angle0: number; spin: number; aero: ReturnType<typeof propellerAero> }[];
  /** Rotation ψ of every motor housing (by its gear's id), for drawing. */
  motorAngles: { id: number; angle: Poly }[];
  /** For every gear that turns, the coordinate it turns with one for one (its φ, or its group's angle). */
  gearCoords: { id: number; coord: number }[];
  /** Centre joint and pitch radius of every gear in the mechanism, for ground contact. */
  gearDisks: { id: number; center: number; radius: number }[];
  /** Symbolic position of every active joint. */
  positions: Map<number, [Poly, Poly]>;
  T: Poly;
  V: Poly;
  M: Poly[][];
  f: Poly[];
  constraints: Constraint[];
  springs: SpringTerm[];
  /** Φ_q (nc × n). */
  phiQ: Poly[][];
  /** γ = −(Φ_q q̇)_q q̇, so that Φ_q q̈ = γ. */
  gamma: Poly[];
  activePoints: number[];
  activeLinks: number[];
  /** Topology for friction (Rayleigh dissipation). */
  joints: JointBodies[];
  meshes: MeshInfo[];
  warnings: string[];
}

export interface DeriveOptions {
  gravity: number; // m/s², 0 disables gravity entirely
}

export function deriveEquations(design: Design, opts: DeriveOptions): Derivation {
  const steps = deriveSteps(design, opts);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * The derivation as a generator: it yields its progress (0 → 1) between pieces of work, so the
 * app can run it a slice at a time and show a progress bar, and returns the Derivation. Each step
 * is a class of `derive/`: the parts (Topology), their parameters, the joined groups, the placing
 * of every joint in the coordinates (Placement), the constraints added on top (Couplings), and the
 * equations (Equations).
 */
export function* deriveSteps(design: Design, opts: DeriveOptions): Generator<number, Derivation, void> {
  const warnings: string[] = [];
  const top = new Topology(design);
  const par = new Parameters(top, opts.gravity);
  const groups = new Groups(top);
  const place = new Placement(top, par, groups, warnings);
  place.placeAll();
  const couplings = new Couplings(top, par, place, warnings);
  const spins = couplings.propellerSpins();
  couplings.meshGears();
  couplings.meshRacks();
  couplings.attachJoints();
  const qs = place.coords.map((c) => c.sym);
  const sliderStops = couplings.sliderStops(qs);
  const eq = new Equations(top, par, place, spins, warnings);
  yield* eq.energies();
  yield* eq.springTerms();
  yield* eq.lagrange();
  eq.addMotors();
  yield* eq.keepConstraints(couplings.attachNames);
  yield 1;
  const n = place.coords.length;
  if (n > 0 && eq.kept.length >= n) warnings.push('The mechanism has as many constraints as coordinates, so it may be locked.');
  return { ...assemble(top, place, couplings, spins), params: par.list, T: eq.T, V: eq.V, M: eq.M, f: eq.f, constraints: eq.kept, springs: eq.springs, motors: eq.motors, sliderStops, phiQ: eq.phiQ, gamma: eq.gamma, warnings };
}

/** The coordinate a gear turns with, one for one (its own φ, or its group's angle); −1 if none. */
function gearCoordOf(place: Placement, gid: number): number {
  const qs = place.coords.map((c) => c.sym);
  const a = place.gearAngle.get(gid);
  const deps = a ? qs.filter((q) => a.dependsOn(q)) : [];
  return deps.length === 1 && a!.diff(deps[0]).constantValue() === 1 ? qs.indexOf(deps[0]) : -1;
}

/** What a joint touches, for joint friction: its bars, the gears it turns with, and whether it is held by the ground. */
function jointBodies(top: Topology, place: Placement, p: DPoint): JointBodies {
  const gears = top.gearsAt.get(p.id) ?? [];
  const onBar = (l: DLink) => l.a === p.id || l.b === p.id || (p.pin?.kind === 'link' && p.pin.id === l.id);
  return {
    id: p.id,
    bars: top.links.filter(onBar).map((l) => ({ link: l.id, a: l.a, b: l.b })),
    gears: gears.filter((gid) => place.gearAngle.has(gid) && !top.hubFixed(top.gearById.get(gid)!)),
    ground: p.kind === 'fixed' || groundRail(p) !== null || gears.some((gid) => top.hubFixed(top.gearById.get(gid)!)),
    rail: groundRail(p),
  };
}

/** The placed mechanism's part of the Derivation: coordinates, positions, gears, propellers, joints and meshes. */
function assemble(top: Topology, place: Placement, couplings: Couplings, spins: Map<number, string>) {
  const { coords, gearAngle } = place;
  const qs = coords.map((c) => c.sym);
  const placed = top.gears.filter((gr) => gearAngle.has(gr.id));
  const spinIndex = (id: number) => (spins.has(id) ? coords.findIndex((c) => c.sym === spins.get(id)) : -1);
  return {
    coords,
    positions: place.positions,
    gearAngles: [...gearAngle].map(([id, angle]) => ({ id, angle })),
    motorAngles: [...place.housingAngle].map(([id, angle]) => ({ id, angle })),
    propellers: placed.filter((gr) => gr.propeller).map((gr) => ({ id: gr.id, center: gr.center, radius: gr.radius, angle0: gr.propeller!.angle, spin: spinIndex(gr.id), aero: propellerAero(gr.propeller!) })),
    gearCoords: [...gearAngle.keys()].map((id) => ({ id, coord: gearCoordOf(place, id) })).filter((g) => g.coord >= 0),
    gearDisks: placed.filter((gr) => !gr.propeller).map((gr) => ({ id: gr.id, center: gr.center, radius: gr.radius })),
    activePoints: top.active.map((pt) => pt.id),
    joints: top.active.map((p) => jointBodies(top, place, p)),
    meshes: couplings.meshParts.map(({ id, kind, a, b, v }) => ({ id, kind, a, b, pitchGrad: qs.map((q) => v.diff(q)) })),
    activeLinks: top.links.map((l) => l.id),
  };
}
