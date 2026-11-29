/**
 * The right-hand side of the Newton–Euler equations, b = m a − the known forces (rows Fx, Fy, M_G
 * per body; Fx, Fy per joint), and the known loads listed: weight, air drag, springs, motors,
 * friction, and the simulator's point loads (contact, air, the mouse pull) and slider stops.
 *
 * @module
 */
import type { DBodyRef, Design } from '../model';
import type { ForceSettings, LoadItem } from '../forces';
import type { Loads, NumericSystem } from '../simulate';
import { bodyKey, cross, sub, type Bodies } from './Bodies';
import type { Kinematics, Vec } from './Kinematics';

type Meta = { type: LoadItem['type']; key: string; label: string };

const WEIGHT: Meta = { type: 'weight', key: 'weight', label: 'weight' };
const DRAG: Meta = { type: 'drag', key: 'drag', label: 'air drag' };
const POINT_LABEL: Partial<Record<LoadItem['type'], string>> = { contact: 'ground contact', air: 'propeller air' };

export class Knowns {
  readonly b: Float64Array;
  readonly applied: LoadItem[] = [];
  /** The first row of each joint's equations. */
  readonly nodeRow: Map<number, number>;
  readonly nodeIds: number[];
  readonly rows: number;

  constructor(
    private readonly d: Design,
    private readonly sys: NumericSystem,
    private readonly kin: Kinematics,
    private readonly bodies: Bodies,
  ) {
    const B = bodies.list;
    this.nodeIds = [...sys.pointIndex.keys()];
    this.nodeRow = new Map(this.nodeIds.map((id, k) => [id, 3 * B.length + 2 * k]));
    this.rows = 3 * B.length + 2 * this.nodeIds.length;
    this.b = new Float64Array(this.rows);
    B.forEach((body, k) => this.b.set([body.m * body.aG[0], body.m * body.aG[1], body.Ia], 3 * k));
    for (const id of this.nodeIds) {
      const a = kin.A(id);
      const m = this.pointMass(id);
      this.b.set([m * a[0], m * a[1]], this.nodeRow.get(id)!);
    }
  }

  pointMass(id: number): number {
    return this.d.points.find((x) => x.id === id)?.mass ?? 0;
  }

  /** A known force (and couple) on body k at point `at`: off the right-hand side, and listed. */
  onBody(k: number, at: Vec, F: Vec, M: number, meta: Meta): void {
    const body = this.bodies.list[k];
    this.b[3 * k] -= F[0];
    this.b[3 * k + 1] -= F[1];
    this.b[3 * k + 2] -= cross(sub(at, body.G), F) + M;
    this.applied.push({ ...meta, body: body.ref, at, F, ...(M ? { M } : {}) });
  }

  onNode(id: number, F: Vec, meta: Meta): void {
    const r = this.nodeRow.get(id);
    if (r === undefined) return;
    this.b[r] -= F[0];
    this.b[r + 1] -= F[1];
    this.applied.push({ ...meta, body: null, node: id, at: this.kin.P(id)!, F });
  }

  /** Every known load, in order. */
  addAll(settings: ForceSettings, loads: Loads): void {
    this.weights(settings.gravity);
    this.drag(settings.damping ?? 0);
    this.springs();
    this.motors(loads);
    if (settings.friction?.enabled) this.friction(settings.friction);
    for (const pl of loads.points) this.pointLoad(pl);
  }

  /** Weight, at each centre of mass (and on each point mass). */
  private weights(g: number): void {
    if (!g) return;
    this.bodies.list.forEach((B, k) => B.m && this.onBody(k, B.G, [0, -B.m * g], 0, WEIGHT));
    for (const id of this.nodeIds) if (this.pointMass(id)) this.onNode(id, [0, -this.pointMass(id) * g], WEIGHT);
  }

  /** Air drag: the simulator's −c M q̇ is −c m v_G at each centre of mass and −c I ω about it. */
  private drag(c: number): void {
    if (c <= 0) return;
    this.bodies.list.forEach((B, k) => this.onBody(k, B.G, [-c * B.m * B.vG[0], -c * B.m * B.vG[1]], -c * B.I * B.w, DRAG));
    for (const id of this.nodeIds) {
      const m = this.pointMass(id);
      const v = this.kin.V(id);
      if (m) this.onNode(id, [-c * m * v[0], -c * m * v[1]], DRAG);
    }
  }

  /** Springs, pulling their ends together (or apart). */
  private springs(): void {
    for (const sp of this.d.springs) {
      const [pa, pb] = [this.kin.P(sp.a), this.kin.P(sp.b)];
      if (!pa || !pb) continue;
      const dd = sub(pb, pa);
      const L = Math.hypot(...dd) || 1e-12;
      const pull = sp.k * (L - sp.rest);
      const F = sp.tensionOnly && pull < 0 ? 0 : pull; // a tension-only spring goes slack
      const u: Vec = [dd[0] / L, dd[1] / L];
      const meta: Meta = { type: 'spring', key: `spring:${sp.id}`, label: `spring ${sp.id}` };
      this.onNode(sp.a, [F * u[0], F * u[1]], meta);
      this.onNode(sp.b, [-F * u[0], -F * u[1]], meta);
    }
  }

  /** Motors: +τ on the gear, −τ on its housing (a mounted one passes it to the ground). A propeller's spins its blades about an axis in the plane. */
  private motors(loads: Loads): void {
    const der = this.sys.derivation;
    const paramIndex = new Map(der.params.map((p, i) => [p.sym, i]));
    for (const mo of der.motors) {
      const gr = this.d.gears.find((x) => x.id === mo.id);
      if (!gr || gr.propeller) continue;
      const rho = mo.terms.reduce((s, t) => s + t.k * this.kin.qd[t.coord], 0);
      // as the simulator applied it, if it says (a motor too stiff for its step is softened there)
      const tau = loads.motors?.find((x) => x.id === mo.id)?.tau ?? this.sys.params[paramIndex.get(mo.tau)!] - (mo.b ? this.sys.params[paramIndex.get(mo.b)!] * rho : 0);
      const [kg, kh] = [this.bodies.at(`gear:${gr.id}`), this.bodies.at(`motor:${gr.id}`)];
      if (kg !== undefined) this.onBody(kg, this.bodies.list[kg].G, [0, 0], tau, { type: 'motor', key: 'motor', label: 'motor torque' });
      if (kh !== undefined) this.onBody(kh, this.bodies.list[kh].G, [0, 0], -tau, { type: 'motor', key: 'motor', label: 'motor torque (reaction)' });
    }
  }

  /** Friction: pin torques between the bodies meeting at a joint; drag along ground rails. */
  private friction(fr: NonNullable<ForceSettings['friction']>): void {
    for (const jt of this.sys.derivation.joints) {
      if (fr.pin > 0) this.pinFriction(jt, fr.pin);
      if (jt.rail !== null && fr.rail > 0) {
        const t: Vec = [Math.cos(jt.rail), Math.sin(jt.rail)];
        const v = this.kin.V(jt.id);
        const f = -fr.rail * (v[0] * t[0] + v[1] * t[1]);
        this.onNode(jt.id, [f * t[0], f * t[1]], { type: 'friction', key: 'friction', label: 'rail friction' });
      }
    }
  }

  /** Each pair of bodies at a joint (the ground one of them if it holds the joint) rubs: a torque against their relative turn. */
  private pinFriction(jt: NumericSystem['derivation']['joints'][number], pin: number): void {
    const bar = (link: number) => this.bodies.at(`link:${link}`) ?? null;
    const parts: { k: number | null; w: number }[] = [
      ...jt.bars.map((x) => ({ k: bar(x.link), w: bar(x.link) !== null ? this.bodies.list[bar(x.link)!].w : 0 })),
      ...jt.gears.map((gid) => ({ k: this.bodies.at(`gear:${gid}`) ?? null, w: this.kin.gearRate(gid, this.kin.qd) })),
      ...(jt.ground ? [{ k: null, w: 0 }] : []),
    ];
    const meta: Meta = { type: 'friction', key: `friction@${jt.id}`, label: 'pin friction' };
    const at = this.kin.P(jt.id)!;
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const T = pin * (parts[i].w - parts[j].w);
        if (parts[i].k !== null) this.onBody(parts[i].k!, at, [0, 0], -T, meta);
        if (parts[j].k !== null) this.onBody(parts[j].k!, at, [0, 0], T, meta);
      }
  }

  /** A point load of the simulator's: on a joint, a bar (by its ends), a gear or a housing. */
  private pointLoad(pl: Loads['points'][number]): void {
    const meta: Meta = { type: pl.type, key: pl.type, label: POINT_LABEL[pl.type] ?? 'your pull' };
    if (pl.on.kind === 'node') {
      this.onNode(pl.on.id, pl.F, meta);
      return;
    }
    const ref = this.loadedBody(pl.on);
    const k = ref ? this.bodies.at(bodyKey(ref)) : undefined;
    if (k !== undefined) this.onBody(k, pl.at, pl.F, 0, meta);
  }

  private loadedBody(on: Exclude<Loads['points'][number]['on'], { kind: 'node' }>): DBodyRef | undefined {
    if (on.kind !== 'seg') return { kind: on.kind, id: on.id };
    const l = this.d.links.find((x) => (x.a === on.a && x.b === on.b) || (x.a === on.b && x.b === on.a));
    return l ? { kind: 'link', id: l.id } : undefined;
  }
}
