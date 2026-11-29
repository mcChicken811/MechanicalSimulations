/**
 * The constraints added once every joint is placed: gears in mesh, gears on racks, joints pinned to
 * or sliding on a body; and the slider end stops' travel. (Joined bodies need none: each join makes
 * a group, placed as one rigid body; see Groups.)
 *
 * @module
 */
import { Poly, trigSimplify } from '../../cas/poly';
import { bodyName, gearLabel, linkLabel, pointLabel, railOf, type DGear, type DLink, type DMesh, type DPoint, type DRackMesh } from '../model';
import type { Constraint, Derivation, MeshInfo } from '../derive';
import type { Parameters } from './Parameters';
import { cosSin, type Frame, type Placement, type Vec } from './Placement';
import type { Topology } from './Topology';

/** A mesh's pitch-line speed v, for tooth friction. */
export interface MeshPart {
  id: number;
  kind: MeshInfo['kind'];
  a: number;
  b: number;
  v: Poly;
}

/** "Gear g1 …" from "gear g1 …". */
const capital = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}`;

export class Couplings {
  readonly meshParts: MeshPart[] = [];
  /** Joints attached to a body, with their description (for the warning if all its constraints are dropped). */
  readonly attachNames = new Map<number, string>();

  constructor(
    private readonly top: Topology,
    private readonly par: Parameters,
    private readonly place: Placement,
    private readonly warnings: string[],
  ) {}

  private get constraints(): Constraint[] {
    return this.place.constraints;
  }

  /** The blades' spin φ of each propeller placed, about its axis in the plane, unless braked; by gear id. */
  propellerSpins(): Map<number, string> {
    const spins = new Map<number, string>();
    for (const gr of this.top.gears)
      if (gr.propeller && this.place.gearAngle.has(gr.id) && !gr.locked) {
        spins.set(gr.id, `sp${gr.id}`);
        this.place.coord(`sp${gr.id}`, '\\varphi', `P${gearLabel(gr.id)}`, 'angle', 0);
      }
    return spins;
  }

  // ---- gears in mesh ----

  meshGears(): void {
    for (const mesh of this.top.design.meshes ?? []) {
      const [ga, gb] = [this.top.gearById.get(mesh.a), this.top.gearById.get(mesh.b)];
      if (ga && gb && ga !== gb && this.place.gearAngle.has(ga.id) && this.place.gearAngle.has(gb.id)) this.meshGear(mesh, ga, gb);
    }
  }

  private meshGear(mesh: DMesh, ga: DGear, gb: DGear): void {
    const lab = `${gearLabel(mesh.a)}–${gearLabel(mesh.b)}`;
    if (ga.wheel || gb.wheel) {
      this.warnings.push(`Gears ${lab}: a wheel has no teeth, so it cannot mesh; the mesh was ignored.`);
      return;
    }
    const tc = this.centreLine(ga, gb);
    if (!tc) {
      this.warnings.push(`Gears ${lab}: their centres can move apart, so they would not stay in mesh. Join the centres with a bar; the mesh was ignored.`);
      return;
    }
    const [Na, Nb] = [this.par.gearTeeth.get(ga.id)!, this.par.gearTeeth.get(gb.id)!];
    const [ta, tb] = [this.place.gearAngle.get(ga.id)!, this.place.gearAngle.get(gb.id)!];
    const expr = Na.mul(ta.sub(tc)).add(Nb.mul(tb.sub(tc)));
    const C = this.par.param(`Cm${mesh.id}`, `C_{${gearLabel(mesh.a)}${gearLabel(mesh.b)}}`, expr.evaluate(this.place.initialEnv()), 'rad');
    this.constraints.push({ phi: expr.sub(C), reason: `gears ${lab} mesh (${ga.teeth} : ${gb.teeth} teeth)`, gear: { Na, Nb, ta, tb, tc, C } });
    this.meshParts.push({ id: mesh.id, kind: 'gear', a: ga.id, b: gb.id, v: this.par.gearRadius.get(ga.id)!.mul(ta.sub(tc)) });
  }

  /**
   * θ_c, the direction of the line of centres, which must keep its length for the gears to stay
   * in mesh: constant, a carrier bar's angle, or a common gear's; null if the centres can part.
   */
  private centreLine(ga: DGear, gb: DGear): Poly | null {
    const [rax, ray] = this.place.positions.get(ga.center)!;
    const [rbx, rby] = this.place.positions.get(gb.center)!;
    if (!this.place.movable(rbx.sub(rax)) && !this.place.movable(rby.sub(ray))) return Poly.zero;
    const ends = (l: DLink) => (l.a === ga.center && l.b === gb.center) || (l.a === gb.center && l.b === ga.center);
    const carrier = this.top.links.find(ends);
    if (carrier) return this.place.angleOf(carrier);
    const common = [...this.top.gearJoints].find(([, ids]) => ids.includes(ga.center) && ids.includes(gb.center));
    return common ? this.place.gearAngle.get(common[0])! : null;
  }

  // ---- gears on racks ----

  meshRacks(): void {
    for (const rm of this.top.design.rackMeshes ?? []) {
      const gr = this.top.gearById.get(rm.gear);
      const rack = this.top.links.find((l) => l.id === rm.rack && l.rack);
      if (gr && rack && this.place.gearAngle.has(gr.id)) this.meshRack(rm, gr, rack);
    }
  }

  private meshRack(rm: DRackMesh, gr: DGear, rack: DLink): void {
    const [gl, rl] = [gearLabel(gr.id), linkLabel(rack.id)];
    if (gr.wheel) {
      this.warnings.push(`Wheel w${gl} has no teeth, so it cannot mesh with rack ${rl}; the mesh was ignored.`);
      return;
    }
    const lab = `gear g${gl} and rack ${rl}`;
    const { th, e: [ex, ey] } = this.rackDirection(rack);
    const [ax, ay] = this.place.positions.get(rack.a)!;
    const [cx, cy] = this.place.positions.get(gr.center)!;
    const [rx, ry] = [cx.sub(ax), cy.sub(ay)];
    const xi = rx.mul(ex).add(ry.mul(ey)); // position of the gear centre along the rack
    const h = ry.mul(ex).sub(rx.mul(ey)); // its distance from the pitch line, (r_c − r_a)·n
    const h0 = h.evaluate(this.place.initialEnv());
    if (Math.abs(h0) < 1e-9) {
      this.warnings.push(`${capital(lab)}: the gear centre lies on the rack's pitch line, so they cannot mesh. The mesh was ignored.`);
      return;
    }
    const side = h0 > 0 ? 1 : -1;
    const R = this.par.gearRadius.get(gr.id)!;
    if (this.place.movable(h)) {
      // drawn tangent: the centre stays R from the pitch line; otherwise it keeps the drawn distance
      const target = Math.abs(Math.abs(h0) - gr.radius) < 1e-6 ? R.scale(side) : this.par.param(`hr${rm.id}`, `h_{${gl},${rl}}`, h0, 'm');
      this.constraints.push({ phi: h.sub(target), reason: `${lab}: the gear centre keeps its distance from the rack's pitch line`, rackDistance: true, rackMesh: rm.id });
    }
    const rel = this.place.gearAngle.get(gr.id)!.sub(th);
    const sR = R.scale(side);
    const expr = xi.add(sR.mul(rel));
    const C = this.par.param(`Cr${rm.id}`, `C_{${gl},${rl}}`, expr.evaluate(this.place.initialEnv()), 'm');
    this.constraints.push({ phi: expr.sub(C), reason: `${lab} mesh: the pitch circle rolls along the rack without slipping`, rack: { xi, sR, rel, C } });
    this.meshParts.push({ id: rm.id, kind: 'rack', a: gr.id, b: rack.id, v: R.mul(rel) });
  }

  /** A rack's direction e and angle θ_rack (zero when the rack cannot turn: it is then absorbed in C). */
  private rackDirection(rack: DLink): { th: Poly; e: Vec } {
    const [dx, dy] = this.place.relative(rack);
    if (!this.place.movable(dx) && !this.place.movable(dy)) {
      const [a, b] = [this.top.pointById.get(rack.a)!, this.top.pointById.get(rack.b)!];
      const L0 = Math.hypot(b.x - a.x, b.y - a.y);
      return { th: Poly.zero, e: [Poly.const((b.x - a.x) / L0), Poly.const((b.y - a.y) / L0)] };
    }
    const th = this.place.angleOf(rack);
    const inGroup = this.place.groupBar.get(rack.id);
    const sym = this.place.barAngle.get(rack.id) ?? inGroup?.sym ?? null;
    const off = inGroup?.off ?? 0;
    // its direction: cos and sin of θ (+ the group offset)
    const [c, sn] = cosSin(sym);
    return { th, e: [c.scale(Math.cos(off)).sub(sn.scale(Math.sin(off))), sn.scale(Math.cos(off)).add(c.scale(Math.sin(off)))] };
  }

  // ---- joints pinned to, or sliding on, a body ----

  attachJoints(): void {
    for (const p of this.top.active) {
      const rail = railOf(p);
      const ref = p.pin ?? (rail?.on ? rail.on : null);
      const B = ref && this.place.positions.has(p.id) ? this.place.bodyFrame(ref) : null;
      if (B) this.attach(p, bodyName(this.top.design, ref!), B);
    }
  }

  private attach(p: DPoint, body: string, B: Frame): void {
    const lab = `joint ${pointLabel(p.id)}`;
    const [px, py] = this.place.positions.get(p.id)!;
    const d: Vec = [px.sub(B.at[0]), py.sub(B.at[1])];
    const parts = p.pin ? this.pinned(p, lab, body, B, d) : this.onRail(p, lab, body, B, d);
    const moving = parts.filter(([phi]) => this.place.movable(phi));
    if (!moving.length) this.warnings.push(`${capital(lab)} and ${body} cannot move, so the constraint has no effect.`);
    for (const [phi, reason] of moving) this.constraints.push({ phi, reason, attached: p.id });
  }

  /** A joint pinned to a body keeps its drawn place in the body's frame: r_P − r_A = Rot(θ)(u, v). */
  private pinned(p: DPoint, lab: string, body: string, B: Frame, [dx, dy]: Vec): [Poly, string][] {
    this.attachNames.set(p.id, `${lab} is pinned to ${body}`);
    const [cos, sin] = cosSin(B.sym);
    const [c0, s0, dx0, dy0] = [cos, sin, dx, dy].map((e) => e.evaluate(this.place.initialEnv()));
    const u = this.par.constant(`pu${p.id}`, `u_{${pointLabel(p.id)}}`, c0 * dx0 + s0 * dy0, 'm');
    const v = this.par.constant(`pv${p.id}`, `v_{${pointLabel(p.id)}}`, -s0 * dx0 + c0 * dy0, 'm');
    return [
      [dx.sub(u.mul(cos)).add(v.mul(sin)), `${lab} is pinned to ${body} (x)`],
      [dy.sub(u.mul(sin)).sub(v.mul(cos)), `${lab} is pinned to ${body} (y)`],
    ];
  }

  /** A joint on a rail fixed to a body stays on that line as the body turns: (r_P − r_A) · n(θ) = d. */
  private onRail(p: DPoint, lab: string, body: string, B: Frame, [dx, dy]: Vec): [Poly, string][] {
    const rail = railOf(p);
    if (!rail) return [];
    this.attachNames.set(p.id, `${lab} slides on ${body}`);
    const env = this.place.initialEnv();
    const [cos, sin] = cosSin(B.sym);
    // the rail's normal, drawn at angle a when the body was at θ₀, turns with the body:
    // n(θ) = Rot(θ − θ₀)(−sin a, cos a) = cos θ Rot(−θ₀) n₀ + sin θ Rot(π/2 − θ₀) n₀, θ₀ numeric
    const a = (rail.angle * Math.PI) / 180;
    const th0 = B.angle.evaluate(env);
    const [n0x, n0y] = [-Math.sin(a), Math.cos(a)];
    const [rc, rs] = [Math.cos(th0), Math.sin(th0)];
    const nx = cos.scale(rc * n0x + rs * n0y).sub(sin.scale(-rs * n0x + rc * n0y));
    const ny = sin.scale(rc * n0x + rs * n0y).add(cos.scale(-rs * n0x + rc * n0y));
    const along = dx.mul(nx).add(dy.mul(ny));
    const d = this.par.constant(`pd${p.id}`, `d_{${pointLabel(p.id)}}`, along.evaluate(env), 'm');
    return [[along.sub(d), `${lab} slides on a rail on ${body}`]];
  }

  // ---- slider end stops ----

  /**
   * Each slider with a range: its travel s = (r_P − r_A) · t(θ) − s₀ along the rail, t the rail's
   * direction turning with the body (fixed for a ground rail, r_A then the drawn position), zero
   * where it was drawn; with its gradient.
   */
  sliderStops(qs: string[]): Derivation['sliderStops'] {
    const stops: Derivation['sliderStops'] = [];
    for (const p of this.top.active) {
      const range = p.slide?.range;
      if (!railOf(p) || !range || (range.min === null && range.max === null) || !this.place.positions.has(p.id)) continue;
      const travel = this.travel(p);
      if (!travel || !qs.some((q) => travel.dependsOn(q))) continue;
      const s = trigSimplify(travel);
      stops.push({ joint: p.id, s, grad: qs.map((q) => trigSimplify(s.diff(q))), min: range.min, max: range.max, restitution: range.restitution });
    }
    return stops;
  }

  /** A slider's travel along its rail from where it was drawn; null if the body its rail is on is not placed. */
  private travel(p: DPoint): Poly | null {
    const rail = railOf(p)!;
    const a = (rail.angle * Math.PI) / 180;
    const [px, py] = this.place.positions.get(p.id)!;
    if (!rail.on) return px.sub(this.par.anchorX(p)).scale(Math.cos(a)).add(py.sub(this.par.anchorY(p)).scale(Math.sin(a)));
    const B = this.place.bodyFrame(rail.on);
    if (!B) return null;
    const env0 = this.place.initialEnv();
    const [cos, sin] = cosSin(B.sym);
    const th0 = B.angle.evaluate(env0);
    // t(θ) = Rot(θ − θ₀)(cos a, sin a) = Rot(θ) m, m = Rot(−θ₀)(cos a, sin a)
    const [mx, my] = [Math.cos(th0) * Math.cos(a) + Math.sin(th0) * Math.sin(a), -Math.sin(th0) * Math.cos(a) + Math.cos(th0) * Math.sin(a)];
    const [tx, ty] = [cos.scale(mx).sub(sin.scale(my)), sin.scale(mx).add(cos.scale(my))];
    const s = px.sub(B.at[0]).mul(tx).add(py.sub(B.at[1]).mul(ty));
    return s.sub(Poly.const(s.evaluate(env0)));
  }
}
