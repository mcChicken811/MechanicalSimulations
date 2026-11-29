/**
 * The parts of a design the derivation uses, and how they connect: bars and springs between joints
 * that exist, gears with the joints on them, joins between bodies, and the joints that take part.
 *
 * @module
 */
import { railOf, type DBodyRef, type Design, type DGear, type DLink, type DPoint } from '../model';

/** A ground rail's direction in radians, folded to [0, π), or null if the joint has none (or its rail is on a body). */
export function groundRail(p: DPoint): number | null {
  const r = railOf(p);
  if (!r || r.on) return null;
  return (((r.angle % 180) + 180) % 180) * (Math.PI / 180);
}

/** Whether a rail direction (rad) is the axis direction `target`. */
export const isAxis = (a: number, target: number) => Math.abs(a - target) < 1e-9;

/** A join between two bodies, a propeller's motor taken as its hub. */
export interface Join {
  id: number;
  a: DBodyRef;
  b: DBodyRef;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => m.set(k, [...(m.get(k) ?? []), v]);

export class Topology {
  readonly pointById: Map<number, DPoint>;
  /** Bars between two different joints that exist. */
  readonly links: DLink[];
  readonly linkById: Map<number, DLink>;
  readonly springs: NonNullable<Design['springs']>;
  /** Gears whose centre exists: rigid bodies made of a centre joint plus the joints pinned onto them. */
  readonly gears: DGear[];
  readonly gearById: Map<number, DGear>;
  readonly joins: Join[];
  /** Each gear's joints: its centre first, then the joints pinned onto it. */
  readonly gearJoints: Map<number, number[]>;
  /** The gears each joint belongs to. */
  readonly gearsAt = new Map<number, number[]>();
  /** Joints on a bar or a gear. */
  readonly bodyIds: Set<number>;
  /** Joints that take part, by id: on a body or a spring, or carrying a mass. */
  readonly active: DPoint[];
  /** The bars at each joint. */
  readonly adjacency = new Map<number, DLink[]>();
  /** Motor housings (not a propeller's, which is its hub) by their gear's centre. */
  readonly housingsAt = new Map<number, DGear[]>();

  constructor(readonly design: Design) {
    const pointById = (this.pointById = new Map(design.points.map((p) => [p.id, p])));
    const valid = (s: { a: number; b: number }) => s.a !== s.b && pointById.has(s.a) && pointById.has(s.b);
    this.links = design.links.filter(valid);
    this.linkById = new Map(this.links.map((l) => [l.id, l]));
    this.springs = (design.springs ?? []).filter(valid);
    this.gears = (design.gears ?? []).filter((gr) => pointById.has(gr.center));
    this.gearById = new Map(this.gears.map((gr) => [gr.id, gr]));
    this.joins = (design.joins ?? []).map((j) => ({ id: j.id, a: this.asBody(j.a), b: this.asBody(j.b) }));
    this.gearJoints = this.jointsOnGears();
    this.bodyIds = new Set([...this.links.flatMap((l) => [l.a, l.b]), ...this.gearsAt.keys()]);
    this.active = this.activeJoints();
    for (const l of this.links) for (const end of [l.a, l.b]) push(this.adjacency, end, l);
    for (const gr of this.gears) if (gr.motor && !gr.propeller) push(this.housingsAt, gr.center, gr);
  }

  /** Each gear's joints (its centre, then the joints pinned onto it), and each joint's gears into gearsAt. */
  private jointsOnGears(): Map<number, number[]> {
    const joints = new Map(this.gears.map((gr) => [gr.id, [gr.center]]));
    for (const p of this.design.points) if (this.pinnedOnGear(p)) joints.get(p.gear!)!.push(p.id);
    for (const [gid, ids] of joints) for (const id of ids) push(this.gearsAt, id, gid);
    return joints;
  }

  /** Joints on a body or a spring, or carrying a mass (a particle even with nothing attached), by id. */
  private activeJoints(): DPoint[] {
    const ids = new Set([...this.bodyIds, ...this.springs.flatMap((s) => [s.a, s.b]), ...this.design.points.filter((p) => p.mass > 0).map((p) => p.id)]);
    return this.design.points.filter((p) => ids.has(p.id)).sort((a, b) => a.id - b.id);
  }

  /** A joint pinned onto a gear other than as its centre. */
  private pinnedOnGear(p: DPoint): boolean {
    const gr = p.gear === undefined ? undefined : this.gearById.get(p.gear);
    return !!gr && gr.center !== p.id;
  }

  /** A propeller's motor housing is its hub: joining the motor joins the propeller. */
  private asBody(r: DBodyRef): DBodyRef {
    return r.kind === 'motor' && this.gearById.get(r.id)?.propeller ? { kind: 'gear', id: r.id } : r;
  }

  /** Whether a gear's own frame cannot turn: a locked gear, or a propeller whose motor is mounted on the ground (its hub). */
  hubFixed(gr: DGear): boolean {
    return gr.propeller ? !!gr.motor && gr.motor.mounted !== false : !!gr.locked;
  }

  /** Whether a body of a join exists: a bar, a gear, or a gear's motor. */
  exists(r: DBodyRef): boolean {
    if (r.kind === 'link') return this.linkById.has(r.id);
    if (r.kind === 'gear') return this.gearById.has(r.id);
    return !!this.gearById.get(r.id)?.motor;
  }
}
