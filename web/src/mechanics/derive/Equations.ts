/**
 * From the placed mechanism to its equations of motion: the kinetic and potential energies body by
 * body, the springs, Lagrange's equations in mass-matrix form, the motors' generalized forces, and
 * the constraints kept (independent ones) with their Jacobian Φ_q and γ. Generators: they yield
 * their progress (0 → 1) between pieces of work.
 *
 * @module
 */
import { Poly, timeDerivative, trigSimplify } from '../../cas/poly';
import { gearLabel, motorTorque, propellerInertia, springLabel, type DGear, type DLink } from '../model';
import type { Constraint, Derivation, SpringTerm } from '../derive';
import type { Parameters } from './Parameters';
import type { Placement, Vec } from './Placement';
import type { Topology } from './Topology';

const dot = (u: Vec, v: Vec) => u[0].mul(v[0]).add(u[1].mul(v[1]));
const capital = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}`;

export class Equations {
  T = Poly.zero;
  V = Poly.zero;
  readonly springs: SpringTerm[] = [];
  readonly M: Poly[][] = [];
  readonly f: Poly[] = [];
  readonly motors: Derivation['motors'] = [];
  readonly phiQ: Poly[][] = [];
  readonly gamma: Poly[] = [];
  /** The constraints kept: those that move, the optional ones only if independent of the rest. */
  kept: Constraint[] = [];
  private readonly qs: string[];
  private readonly qds: string[];

  constructor(
    private readonly top: Topology,
    private readonly par: Parameters,
    private readonly place: Placement,
    private readonly spins: Map<number, string>,
    private readonly warnings: string[],
  ) {
    this.qs = place.coords.map((c) => c.sym);
    this.qds = place.coords.map((c) => c.vel);
  }

  private velocity([x, y]: Vec): Vec {
    return [timeDerivative(x, this.qs, this.qds), timeDerivative(y, this.qs, this.qds)];
  }

  private rate(angle: Poly): Poly {
    return timeDerivative(angle, this.qs, this.qds);
  }

  private dependsOnQ(e: Poly): boolean {
    return this.qs.some((q) => e.dependsOn(q));
  }

  // ---- energies ----

  /** T and V, body by body. */
  *energies(): Generator<number, void, void> {
    yield 0.05;
    const { links, gears } = this.top;
    const bodies = links.length + gears.length + this.par.pointMass.size;
    let done = 0;
    const bodyDone = () => 0.05 + (0.2 * ++done) / bodies;
    for (const l of links) {
      yield bodyDone();
      this.bar(l);
    }
    for (const gr of gears) {
      yield bodyDone();
      if (this.place.gearAngle.has(gr.id)) this.gear(gr);
    }
    for (const gr of gears) if (gr.motor && this.place.housingAngle.has(gr.id)) this.housing(gr);
    for (const [pid, m] of this.par.pointMass) {
      yield bodyDone();
      this.particle(pid, m);
    }
    this.T = trigSimplify(this.T);
    yield 0.3;
    // terms of V that do not depend on q are an irrelevant additive constant
    this.V = Poly.fromTerms([...trigSimplify(this.V).terms.values()].filter((t) => this.dependsOnQ(Poly.fromTerms([t]))));
  }

  /** A uniform bar: T = m/6 (v_a·v_a + v_a·v_b + v_b·v_b), its weight at its middle. */
  private bar(l: DLink): void {
    const [ra, rb] = [this.place.positions.get(l.a)!, this.place.positions.get(l.b)!];
    const [va, vb] = [this.velocity(ra), this.velocity(rb)];
    const m = this.par.linkMass.get(l.id)!;
    const g = this.par.g;
    this.T = this.T.add(m.scale(1 / 6).mul(dot(va, va).add(dot(va, vb)).add(dot(vb, vb))));
    if (g) this.V = this.V.add(m.mul(g).scale(0.5).mul(ra[1].add(rb[1])));
  }

  /** m g y of a mass at height y, if there is gravity. */
  private weigh(m: Poly, y: Poly): void {
    if (this.par.g) this.V = this.V.add(m.mul(this.par.g).mul(y));
  }

  /** A gear: ½ m v_c², and ½ I φ̇² with I = ½ m R² (a propeller: its 3D body's), and its weight. */
  private gear(gr: DGear): void {
    const rc = this.place.positions.get(gr.center)!;
    const vc = this.velocity(rc);
    const m = this.par.gearMass.get(gr.id)!;
    const R = this.par.gearRadius.get(gr.id)!;
    this.T = this.T.add(m.scale(0.5).mul(dot(vc, vc)));
    if (gr.propeller) this.propeller(gr, rc, vc);
    else if (!gr.locked) {
      const w = this.rate(this.place.gearAngle.get(gr.id)!); // φ̇: its own coordinate's rate, or its group's
      this.T = this.T.add(m.mul(R).mul(R).mul(w).mul(w).scale(0.25));
    }
    this.weigh(m, rc[1]);
  }

  /** A propeller, a 3D rigid body in the plane: ½ (I₁ φ̇² + I₂ θ̇² sin² φ + I₃ θ̇² cos² φ), its motor riding on the hub. */
  private propeller(gr: DGear, rc: Vec, vc: Vec): void {
    const lab = gearLabel(gr.id);
    const { I1, I2, I3 } = propellerInertia(gr);
    const w = this.rate(this.place.gearAngle.get(gr.id)!); // θ̇
    const sp = this.spins.get(gr.id);
    if (sp) this.T = this.T.add(this.par.param(`Ia${gr.id}`, `I_{1,\\mathrm{P}${lab}}`, I1, 'kg·m²').mul(Poly.sym(`${sp}_d`)).mul(Poly.sym(`${sp}_d`)).scale(0.5));
    if (!w.isZero()) this.T = this.T.add(this.yawInertia(gr, I2, I3, sp).mul(w).mul(w).scale(0.5));
    if (gr.motor) {
      const mm = this.par.param(`mm${gr.id}`, `m_{\\mathrm{M}${lab}}`, Math.max(gr.motor.mass ?? 0.5, 1e-6), 'kg');
      this.T = this.T.add(mm.scale(0.5).mul(dot(vc, vc)));
      this.weigh(mm, rc[1]);
    }
  }

  /** The propeller's moment about the axis out of the plane: I₃ for three or more blades (or blades that do not spin), else I₂ sin² φ + I₃ cos² φ. */
  private yawInertia(gr: DGear, I2: number, I3: number, sp: string | undefined): Poly {
    const lab = gearLabel(gr.id);
    const i3 = () => this.par.param(`Ic${gr.id}`, `I_{3,\\mathrm{P}${lab}}`, I3, 'kg·m²');
    if (Math.abs(I2 - I3) < 1e-15 * Math.max(I3, 1e-300) || !sp) return i3();
    const [sn, cs] = [Poly.sin([[sp, 1]]), Poly.cos([[sp, 1]])];
    return this.par.param(`Ib${gr.id}`, `I_{2,\\mathrm{P}${lab}}`, I2, 'kg·m²').mul(sn).mul(sn).add(i3().mul(cs).mul(cs));
  }

  /** A motor housing: ½ m v² of the axle, ½ I ψ̇² of its turn, and its weight. */
  private housing(gr: DGear): void {
    const rc = this.place.positions.get(gr.center)!;
    const vc = this.velocity(rc);
    const m = this.par.housingMass.get(gr.id)!;
    this.T = this.T.add(m.scale(0.5).mul(dot(vc, vc)));
    const w = this.rate(this.place.housingAngle.get(gr.id)!);
    if (!w.isZero()) this.T = this.T.add(this.par.housingInertia.get(gr.id)!.mul(w).mul(w).scale(0.5));
    this.weigh(m, rc[1]);
  }

  private particle(pid: number, m: Poly): void {
    const r = this.place.positions.get(pid)!;
    const v = this.velocity(r);
    this.T = this.T.add(m.scale(0.5).mul(dot(v, v)));
    this.weigh(m, r[1]);
  }

  // ---- springs ----

  /** Each spring's ℓ² = D and ½ ∂D/∂q (its force is worked out numerically from them). */
  *springTerms(): Generator<number, void, void> {
    const springs = this.top.springs;
    for (const [si, s] of springs.entries()) {
      yield 0.3 + (0.05 * si) / springs.length;
      const lab = springLabel(s.id);
      const [k, rest] = [`k${s.id}`, `l0${s.id}`];
      this.par.param(k, `k_{${lab}}`, Math.max(s.k, 0), 'N/m');
      this.par.param(rest, `\\ell_{0,${lab}}`, Math.max(s.rest, 0), 'm');
      const [ax, ay] = this.place.positions.get(s.a)!;
      const [bx, by] = this.place.positions.get(s.b)!;
      const [dx, dy] = [bx.sub(ax), by.sub(ay)];
      const D = trigSimplify(dx.mul(dx).add(dy.mul(dy)));
      if (!this.dependsOnQ(D)) {
        this.warnings.push(`Spring k${lab} joins two joints that cannot move relative to each other, so it has no effect.`);
        continue;
      }
      const grad = this.qs.map((q) => trigSimplify(D.diff(q).scale(0.5)));
      this.springs.push({ id: s.id, k, rest, kLatex: `k_{${lab}}`, lLatex: `\\ell_{${lab}}`, restLatex: `\\ell_{0,${lab}}`, dx, dy, D, grad, tensionOnly: !!s.tensionOnly });
    }
  }

  // ---- Lagrange's equations ----

  /** M = ∂²L/∂q̇², f = ∂L/∂q − (∂²L/∂q̇∂q) q̇. */
  *lagrange(): Generator<number, void, void> {
    const { qs, qds } = this;
    const L = this.T.sub(this.V);
    const n = qs.length;
    const p = qds.map((qd) => L.diff(qd)); // generalized momenta ∂L/∂q̇
    for (let i = 0; i < n; i++) {
      yield 0.35 + (0.5 * i) / n;
      this.M.push(qds.map((qd) => trigSimplify(p[i].diff(qd))));
      let fi = L.diff(qs[i]);
      for (let j = 0; j < n; j++) if (p[i].dependsOn(qs[j])) fi = fi.sub(p[i].diff(qs[j]).mul(Poly.sym(qds[j])));
      this.f.push(trigSimplify(fi));
    }
  }

  // ---- motors ----

  /** τ on the gear, −τ on the housing: Q = (τ − b ρ̇) ∂ρ/∂q with ρ = φ − ψ, the gear's turn in the housing. */
  addMotors(): void {
    for (const gr of this.top.gears) {
      if (!gr.motor || !this.place.gearAngle.has(gr.id) || (!gr.propeller && !this.place.housingAngle.has(gr.id))) continue;
      const rel = this.motorTurn(gr);
      const terms = this.qs.map((q, i) => ({ coord: i, k: rel.diff(q).constantValue() ?? 0 })).filter((t) => t.k !== 0);
      if (!terms.length) this.warnings.push(this.stuckMotor(gr));
      else this.addMotor(gr, rel, terms);
    }
  }

  /** ρ, what the motor turns: a propeller's motor spins its blades relative to the hub it is part of (ρ = φ_spin). */
  private motorTurn(gr: DGear): Poly {
    if (!gr.propeller) return this.place.gearAngle.get(gr.id)!.sub(this.place.housingAngle.get(gr.id)!);
    const sp = this.spins.get(gr.id);
    return sp ? Poly.sym(sp) : Poly.zero;
  }

  private stuckMotor(gr: DGear): string {
    const lab = gearLabel(gr.id);
    if (gr.propeller) return `Propeller P${lab} is braked, so its motor cannot spin it.`;
    if (gr.locked) return `Gear g${lab} is locked, so its motor cannot turn it.`;
    return `Motor M${lab} cannot turn gear g${lab}: the gear and the motor's housing are held together.`;
  }

  private addMotor(gr: DGear, rel: Poly, terms: { coord: number; k: number }[]): void {
    const motor = gr.motor!;
    const lab = gearLabel(gr.id);
    const chipDriven = (this.top.design.wires ?? []).some((w) => w.to.kind === 'motor' && w.to.gear === gr.id);
    let torque = this.par.param(`tau${gr.id}`, `\\tau_{\\mathrm{g}${lab}}`, motorTorque(motor, chipDriven), 'N·m');
    let b: string | null = null;
    if (motor.noLoadRpm > 0) {
      // the torque falls linearly to zero at the no-load speed, reached turning the way τ pushes:
      // b = |τ| / Ω (a clockwise motor, τ < 0, runs free at ω = −Ω). With a lever, b = scale / Ω
      // whatever its position, so the lever sets the free speed too, as voltage does in a DC motor;
      // a chip's command works the same way, with its full throw the motor's torque.
      b = `bm${gr.id}`;
      const full = motor.lever && !chipDriven ? Math.abs(motor.lever.scale) : Math.abs(motor.torque);
      const bp = this.par.param(b, `b_{\\mathrm{g}${lab}}`, full / ((motor.noLoadRpm * 2 * Math.PI) / 60), 'N·m·s');
      torque = torque.sub(bp.mul(this.rate(rel)));
    }
    for (const { coord: i, k } of terms) this.f[i] = this.f[i].add(torque.scale(k));
    this.motors.push({ id: gr.id, terms, tau: `tau${gr.id}`, b });
  }

  // ---- constraints ----

  /**
   * The constraints kept: those that move (a still one is dropped, with a warning), and the
   * optional ones (a rack's distance, attachments, often enforced already) only if their
   * gradient at the start is independent of the others', since a redundant constraint would make
   * the equations singular. Then Φ_q and γ of each.
   */
  *keepConstraints(attachNames: Map<number, string>): Generator<number, void, void> {
    const moving = this.movingConstraints();
    const independent = this.independence();
    const optional = (c: Constraint) => !!c.rackDistance || c.attached !== undefined;
    for (const c of moving) if (!optional(c)) independent(c.phi);
    this.kept = moving.filter((c) => !optional(c) || independent(c.phi));
    const dropped = (id: number) => moving.some((c) => c.attached === id) && !this.kept.some((c) => c.attached === id);
    for (const [id, lab] of attachNames) if (dropped(id)) this.warnings.push(`${capital(lab)}, but it already moves that way, so the constraint was dropped.`);
    for (const [k, c] of this.kept.entries()) {
      yield 0.85 + (0.15 * k) / this.kept.length;
      this.addRow(c);
    }
  }

  private movingConstraints(): Constraint[] {
    const moving: Constraint[] = [];
    for (const c of this.place.constraints) {
      const phi = trigSimplify(c.phi);
      if (this.dependsOnQ(phi)) moving.push({ ...c, phi });
      // (a rack pinned at both ends is the usual stationary rack, so that needs no warning)
      else if (!this.top.links.find((l) => l.id === c.loop?.bar)?.rack) this.warnings.push(`${c.reason}: it cannot move, so the constraint was dropped`);
    }
    return moving;
  }

  /** A test of whether a constraint's gradient at the start is independent of those passed before (Gram–Schmidt). */
  private independence(): (phi: Poly) => boolean {
    const env0 = this.place.initialEnv();
    const basis: number[][] = [];
    return (phi) => {
      const r = this.qs.map((q) => phi.diff(q).evaluate(env0));
      const norm0 = Math.hypot(...r);
      if (norm0 < 1e-12) return false;
      for (const b of basis) {
        const d = r.reduce((s, x, i) => s + x * b[i], 0);
        for (let i = 0; i < r.length; i++) r[i] -= d * b[i];
      }
      const norm = Math.hypot(...r);
      if (norm < 1e-8 * norm0) return false;
      basis.push(r.map((x) => x / norm));
      return true;
    };
  }

  /** Φ_q's row and γ = −(Φ_q q̇)_q q̇ of a constraint. */
  private addRow(c: Constraint): void {
    const row = this.qs.map((q) => trigSimplify(c.phi.diff(q)));
    let phiDot = Poly.zero;
    row.forEach((d, j) => (phiDot = phiDot.add(d.mul(Poly.sym(this.qds[j])))));
    this.phiQ.push(row);
    this.gamma.push(trigSimplify(timeDerivative(phiDot, this.qs, this.qds).scale(-1)));
  }
}
