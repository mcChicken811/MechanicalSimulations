/**
 * The joint forces to find, column by column (how each enters the Newton–Euler equations), and
 * readers that turn the solution into force items: pins, ground supports and rails (with the
 * slider stops' known pushes), locked gears and mounted hubs, gear and rack meshes, welds.
 *
 * @module
 */
import { railOf, type DBodyRef, type Design, type DGear, type DMesh, type DPoint, type DRackMesh } from '../model';
import type { ForceItem } from '../forces';
import type { Loads, NumericSystem } from '../simulate';
import { bodyKey, cross, sub, type Bodies, type Body } from './Bodies';
import type { Kinematics, Vec } from './Kinematics';
import type { Knowns } from './Knowns';

export type Entries = [number, number][];
type Reader = (x: Float64Array) => ForceItem;

const X: Vec = [1, 0];
const Y: Vec = [0, 1];
const unit = (d: Vec): Vec => {
  const L = Math.hypot(...d) || 1e-12;
  return [d[0] / L, d[1] / L];
};
const scaled = (s: number, u: Vec): Vec => [s * u[0], s * u[1]];
const name = (r: DBodyRef) => (r.kind === 'link' ? `bar ${r.id}` : r.kind === 'motor' ? `motor ${r.id}` : `gear ${r.id}`);

export class Unknowns {
  readonly cols: Entries[] = [];
  readonly readers: Reader[] = [];

  constructor(
    private readonly d: Design,
    private readonly sys: NumericSystem,
    private readonly kin: Kinematics,
    private readonly bodies: Bodies,
    private readonly knowns: Knowns,
  ) {}

  private col(entries: Entries): number {
    this.cols.push(entries);
    return this.cols.length - 1;
  }

  /** A force component along unit `u` acting on body k at `at`. */
  private onBody(k: number, at: Vec, u: Vec, sign = 1): Entries {
    return [
      [3 * k, sign * u[0]],
      [3 * k + 1, sign * u[1]],
      [3 * k + 2, sign * cross(sub(at, this.bodies.list[k].G), u)],
    ];
  }

  private onNode(id: number, u: Vec, sign = 1): Entries {
    const r = this.knowns.nodeRow.get(id)!;
    return [
      [r, sign * u[0]],
      [r + 1, sign * u[1]],
    ];
  }

  /** A force between two bodies along u at `at` (on a, and back on b). */
  private between(ka: number, kb: number, at: Vec, u: Vec): number {
    return this.col([...this.onBody(ka, at, u), ...this.onBody(kb, at, u, -1)]);
  }

  /** Every unknown, in order. */
  addAll(loads: Loads): void {
    this.bodies.list.forEach((B, k) => this.pins(B, k));
    for (const id of this.knowns.nodeIds) this.support(id, loads);
    for (const gr of this.d.gears) this.lock(gr);
    for (const mesh of this.d.meshes) this.mesh(mesh);
    for (const rm of this.d.rackMeshes) this.rack(rm);
    for (const j of this.bodies.joins) this.weld(j);
  }

  /** A body at each of its joints (and those pinned onto it): a pin force, 2 unknowns, back on the joint. */
  private pins(B: Body, k: number): void {
    for (const p of this.d.points) if (p.pin && bodyKey(p.pin) === B.key) B.nodes.add(p.id);
    for (const id of B.nodes) {
      const at = this.kin.P(id);
      if (!at || !this.knowns.nodeRow.has(id)) continue;
      const cx = this.col([...this.onBody(k, at, X), ...this.onNode(id, X, -1)]);
      const cy = this.col([...this.onBody(k, at, Y), ...this.onNode(id, Y, -1)]);
      this.readers.push((x) => ({ key: `pin:${B.key}@${id}`, label: `joint`, body: B.ref, node: id, at, F: [x[cx], x[cy]] }));
    }
  }

  /** A fixed joint's ground support (2 unknowns), or a rail's push square to it (1). */
  private support(id: number, loads: Loads): void {
    const p = this.d.points.find((x) => x.id === id)!;
    const at = this.kin.P(id)!;
    if (p.kind === 'fixed') {
      const [cx, cy] = [this.col(this.onNode(id, X)), this.col(this.onNode(id, Y))];
      this.readers.push((x) => ({ key: `ground@${id}`, label: 'ground support', body: null, node: id, at, F: [x[cx], x[cy]] }));
    } else if (railOf(p)) this.rail(p, at, loads);
  }

  /** A joint on a rail, on the ground or on a body (pushed back on it): the stops' pushes along it, and the unknown square to it. */
  private rail(p: DPoint, at: Vec, loads: Loads): void {
    const rail = railOf(p)!;
    const onBody = rail.on ? this.bodies.at(bodyKey(rail.on)) : undefined;
    const a = (rail.angle * Math.PI) / 180 + (onBody !== undefined ? this.bodies.list[onBody].turn : 0);
    const [t, nrm]: [Vec, Vec] = [[Math.cos(a), Math.sin(a)], [-Math.sin(a), Math.cos(a)]];
    for (const st of loads.stops.filter((s) => s.joint === p.id)) {
      const meta = { type: 'stop' as const, key: 'stop', label: 'end stop' };
      this.knowns.onNode(p.id, scaled(st.along, t), meta);
      if (onBody !== undefined) this.knowns.onBody(onBody, at, scaled(-st.along, t), 0, meta);
    }
    if (onBody === undefined) {
      const c = this.col(this.onNode(p.id, nrm));
      this.readers.push((x) => ({ key: `rail@${p.id}`, label: 'ground rail', body: null, node: p.id, at, F: scaled(x[c], nrm) }));
      return;
    }
    const B = this.bodies.list[onBody];
    const c = this.col([...this.onNode(p.id, nrm), ...this.onBody(onBody, at, nrm, -1)]);
    this.readers.push((x) => ({ key: `rail@${p.id}`, label: `rail on ${name(B.ref)}`, body: null, node: p.id, at, F: scaled(x[c], nrm) }));
    this.readers.push((x) => ({ key: `brail:${B.key}@${p.id}`, label: 'slider on its rail', body: B.ref, node: p.id, at, F: scaled(-x[c], nrm) }));
  }

  /** A locked gear, or a propeller whose hub is mounted (and not joined): a couple from the ground. */
  private lock(gr: DGear): void {
    const k = this.bodies.at(`gear:${gr.id}`);
    if (k === undefined || !this.held(gr)) return;
    const c = this.col([[3 * k + 2, 1]]);
    const B = this.bodies.list[k];
    this.readers.push((x) => ({ key: `lock:${gr.id}`, label: 'held by the ground', body: B.ref, at: B.G, F: [0, 0], M: x[c] }));
  }

  private held(gr: DGear): boolean {
    if (!gr.propeller) return !!gr.locked;
    const joined = this.bodies.joins.some((j) => [j.a, j.b].some((r) => r.kind === 'gear' && r.id === gr.id));
    return !!gr.motor && gr.motor.mounted !== false && !joined;
  }

  /** Gears in mesh (as the derivation kept them): a tangential tooth force at the pitch point. */
  private mesh(mesh: DMesh): void {
    const [ka, kb] = [this.bodies.at(`gear:${mesh.a}`), this.bodies.at(`gear:${mesh.b}`)];
    const [ga, gb] = [this.d.gears.find((x) => x.id === mesh.a), this.d.gears.find((x) => x.id === mesh.b)];
    if (ka === undefined || kb === undefined || !ga || !gb || !this.derived(mesh.id, 'gear')) return;
    const [A, B] = [this.bodies.list[ka], this.bodies.list[kb]];
    const u = unit(sub(B.G, A.G));
    const at: Vec = [A.G[0] + u[0] * ga.radius, A.G[1] + u[1] * ga.radius];
    const t: Vec = [-u[1], u[0]];
    const c = this.between(ka, kb, at, t);
    this.readers.push((x) => ({ key: `mesh:${mesh.id}:a`, label: `teeth on g${gb.id}`, body: A.ref, at, F: scaled(x[c], t) }));
    this.readers.push((x) => ({ key: `mesh:${mesh.id}:b`, label: `teeth on g${ga.id}`, body: B.ref, at, F: scaled(-x[c], t) }));
  }

  /** Whether the derivation kept a mesh (it ignores one between wheels, or whose centres part). */
  private derived(id: number, kind: 'gear' | 'rack'): boolean {
    return this.sys.derivation.meshes.some((m) => m.id === id && m.kind === kind);
  }

  /** A gear on a rack: along the rack at the pitch point, and square to it when the rack holds the gear's centre distance. */
  private rack(rm: DRackMesh): void {
    const [kg, kr] = [this.bodies.at(`gear:${rm.gear}`), this.bodies.at(`link:${rm.rack}`)];
    const rack = this.d.links.find((l) => l.id === rm.rack);
    const gr = this.d.gears.find((x) => x.id === rm.gear);
    if (kg === undefined || kr === undefined || !rack || !gr || !this.derived(rm.id, 'rack')) return;
    const pa = this.kin.P(rack.a)!;
    const e = unit(sub(this.kin.P(rack.b)!, pa));
    const c0 = this.bodies.list[kg].G;
    const s = (c0[0] - pa[0]) * e[0] + (c0[1] - pa[1]) * e[1];
    const at: Vec = [pa[0] + s * e[0], pa[1] + s * e[1]];
    const nr: Vec = [-e[1], e[0]];
    const ct = this.between(kg, kr, at, e);
    const holds = this.sys.derivation.constraints.some((c) => c.rackDistance && c.rackMesh === rm.id);
    const cn = holds ? this.between(kg, kr, at, nr) : -1;
    const F = (x: Float64Array): Vec => [x[ct] * e[0] + (cn >= 0 ? x[cn] * nr[0] : 0), x[ct] * e[1] + (cn >= 0 ? x[cn] * nr[1] : 0)];
    this.readers.push((x) => ({ key: `rack:${rm.id}:g`, label: `teeth on rack ${rack.id}`, body: this.bodies.list[kg].ref, at, F: F(x) }));
    this.readers.push((x) => ({ key: `rack:${rm.id}:r`, label: `teeth on g${gr.id}`, body: this.bodies.list[kr].ref, at, F: scaled(-1, F(x)) }));
  }

  /** Joined bodies hold each other with a couple, and a force where they share no joint. */
  private weld(j: { id: number; a: DBodyRef; b: DBodyRef }): void {
    const [ka, kb] = [this.bodies.at(bodyKey(j.a)), this.bodies.at(bodyKey(j.b))];
    if (ka === undefined || kb === undefined || ka === kb) return;
    const [A, B] = [this.bodies.list[ka], this.bodies.list[kb]];
    const sharedId = [...A.nodes].find((id) => B.nodes.has(id) && this.kin.P(id));
    const shared = sharedId !== undefined;
    // a couple where they meet (their shared joint), else between their centres of mass
    const at: Vec = shared ? this.kin.P(sharedId)! : [(A.G[0] + B.G[0]) / 2, (A.G[1] + B.G[1]) / 2];
    const cm = this.col([
      [3 * ka + 2, 1],
      [3 * kb + 2, -1],
    ]);
    const [cx, cy] = shared ? [-1, -1] : [this.between(ka, kb, at, X), this.between(ka, kb, at, Y)];
    const Fv = (x: Float64Array): Vec => (shared ? [0, 0] : [x[cx], x[cy]]);
    this.readers.push((x) => ({ key: `weld:${j.id}:a`, label: `weld to ${name(B.ref)}`, body: A.ref, at, F: Fv(x), M: x[cm] }));
    this.readers.push((x) => ({ key: `weld:${j.id}:b`, label: `weld to ${name(A.ref)}`, body: B.ref, at, F: scaled(-1, Fv(x)), M: -x[cm] }));
  }
}
