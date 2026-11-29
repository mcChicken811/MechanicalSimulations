/**
 * The mechanism's rigid bodies at a state, for Newton–Euler: each bar, gear (a propeller as its 3D
 * rotor) and free motor housing, with its mass, centre of mass and its acceleration, inertia and
 * angular acceleration; and each bar's motion, for its internal forces.
 *
 * @module
 */
import { motorHousingRadius, propellerInertia, type DBodyRef, type Design, type DGear, type DLink } from '../model';
import type { BarState } from '../forces';
import type { NumericSystem } from '../simulate';
import type { Kinematics, Vec } from './Kinematics';

export interface Body {
  ref: DBodyRef;
  key: string;
  m: number;
  G: Vec;
  aG: Vec;
  /** I α (+ İ ω): the moment needed about G. */
  Ia: number;
  /** Inertia about G, and the velocity of G (for air drag). */
  I: number;
  vG: Vec;
  w: number;
  nodes: Set<number>;
  /** The body's turn since the drawing (for rails on it). */
  turn: number;
}

export const bodyKey = (r: DBodyRef) => `${r.kind}:${r.id}`;
export const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

export class Bodies {
  readonly list: Body[] = [];
  readonly index = new Map<string, number>();
  readonly bars: BarState[] = [];
  /** Joins between bodies, a propeller's motor taken as its hub. */
  readonly joins: { id: number; a: DBodyRef; b: DBodyRef }[];

  constructor(
    private readonly d: Design,
    private readonly sys: NumericSystem,
    private readonly kin: Kinematics,
  ) {
    const asBody = (r: DBodyRef): DBodyRef => (r.kind === 'motor' && d.gears.find((x) => x.id === r.id)?.propeller ? { kind: 'gear', id: r.id } : r);
    this.joins = (d.joins ?? []).map((j) => ({ id: j.id, a: asBody(j.a), b: asBody(j.b) }));
    for (const l of d.links) this.addBar(l);
    for (const gr of d.gears) if (kin.P(gr.center) && sys.gearIds.includes(gr.id)) this.addGear(gr);
  }

  /** The body `key` ("gear:2"), if it is one. */
  at(key: string): number | undefined {
    return this.index.get(key);
  }

  private add(b: Body): void {
    this.index.set(b.key, this.list.length);
    this.list.push(b);
  }

  private addBar(l: DLink): void {
    const { kin } = this;
    const [pa, pb] = [kin.P(l.a), kin.P(l.b)];
    if (!pa || !pb) return;
    const [va, vb, aa, ab] = [kin.V(l.a), kin.V(l.b), kin.A(l.a), kin.A(l.b)];
    this.bars.push({ id: l.id, m: l.mass, A: pa, B: pb, vA: va, vB: vb, aA: aa, aB: ab });
    const dd = sub(pb, pa);
    const L2 = dd[0] ** 2 + dd[1] ** 2 || 1e-12;
    const alpha = cross(dd, sub(ab, aa)) / L2; // a_b − a_a = α k × d − ω² d
    const [a0, b0] = [this.d.points.find((p) => p.id === l.a)!, this.d.points.find((p) => p.id === l.b)!];
    const I = (l.mass * L2) / 12;
    this.add({ ref: { kind: 'link', id: l.id }, key: `link:${l.id}`, m: l.mass, G: mid(pa, pb), aG: mid(aa, ab), Ia: I * alpha, I, vG: mid(va, vb), w: cross(dd, sub(vb, va)) / L2, nodes: new Set([l.a, l.b]), turn: Math.atan2(dd[1], dd[0]) - Math.atan2(b0.y - a0.y, b0.x - a0.x) });
  }

  private addGear(gr: DGear): void {
    const { kin } = this;
    const c = kin.P(gr.center)!;
    const nodes = new Set([gr.center, ...this.d.points.filter((p) => p.gear === gr.id || (p.pin?.kind === 'gear' && p.pin.id === gr.id)).map((p) => p.id)]);
    const [alpha, w] = [kin.gearRate(gr.id, kin.qdd), kin.gearRate(gr.id, kin.qd)];
    const moving = { G: c, aG: kin.A(gr.center), vG: kin.V(gr.center), w, nodes, turn: kin.gearTurn(gr.id) };
    if (gr.propeller) {
      const [I, Idot] = this.rotorInertia(gr);
      this.add({ ref: { kind: 'gear', id: gr.id }, key: `gear:${gr.id}`, m: gr.mass + (gr.motor ? (gr.motor.mass ?? 0.5) : 0), Ia: I * alpha + Idot * w, I, ...moving });
      return;
    }
    const I = 0.5 * gr.mass * gr.radius ** 2;
    this.add({ ref: { kind: 'gear', id: gr.id }, key: `gear:${gr.id}`, m: gr.mass, Ia: I * alpha, I, ...moving });
    // its motor's housing: a body unless mounted on the ground (and not joined to anything)
    if (gr.motor && (gr.motor.mounted === false || this.joinedHousing(gr.id))) this.addHousing(gr, c);
  }

  /** A propeller's yaw inertia I₂ sin²φ + I₃ cos²φ, and its rate, changing as the blades spin. */
  private rotorInertia(gr: DGear): [number, number] {
    const { I2, I3 } = propellerInertia(gr);
    const pr = this.sys.derivation.propellers.find((x) => x.id === gr.id);
    const [phi, phid] = pr && pr.spin >= 0 ? [this.kin.q[pr.spin], this.kin.qd[pr.spin]] : [0, 0];
    return [I2 * Math.sin(phi) ** 2 + I3 * Math.cos(phi) ** 2, (I2 - I3) * Math.sin(2 * phi) * phid];
  }

  private joinedHousing(id: number): boolean {
    return this.joins.some((j) => [j.a, j.b].some((r) => r.kind === 'motor' && r.id === id));
  }

  private addHousing(gr: DGear, c: Vec): void {
    const mM = gr.motor!.mass ?? 0.5;
    const [wM, aM] = this.kin.housingRates(gr.id);
    const I = 0.5 * mM * motorHousingRadius(gr) ** 2;
    this.add({ ref: { kind: 'motor', id: gr.id }, key: `motor:${gr.id}`, m: mM, G: c, aG: this.kin.A(gr.center), Ia: I * aM, I, vG: this.kin.V(gr.center), w: wM, nodes: new Set([gr.center]), turn: 0 });
  }
}
