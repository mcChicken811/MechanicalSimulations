/**
 * Bodies joined into one (bars, gears, motor housings, joined directly or through others): each
 * group is placed as a single rigid body.
 *
 * @module
 */
import { sameBody, type DBodyRef, type DGear, type DLink } from '../model';
import type { Topology } from './Topology';

/** A group: its bars and gears, and every joint on them. */
export interface Group {
  bars: DLink[];
  gears: DGear[];
  /** Gears whose motor housing is in the group. */
  housings: DGear[];
  joints: number[];
}

export const bodyKey = (r: DBodyRef) => `${r.kind}:${r.id}`;

export class Groups {
  readonly list: Group[] = [];
  /** Group index of a bar, gear or housing in a group, by bodyKey. */
  readonly groupOfBody = new Map<string, number>();
  /** The groups each joint is on. */
  readonly groupsAt = new Map<number, number[]>();
  private readonly parent = new Map<string, string>();

  constructor(private readonly top: Topology) {
    for (const j of top.joins) if (!sameBody(j.a, j.b) && top.exists(j.a) && top.exists(j.b)) this.parent.set(this.find(bodyKey(j.a)), this.find(bodyKey(j.b)));
    for (const list of this.members().values()) if (list.length >= 2) this.add(list);
    this.list.forEach((g, gi) => g.joints.forEach((pid) => this.groupsAt.set(pid, [...(this.groupsAt.get(pid) ?? []), gi])));
  }

  /** The root of a body's set (union-find, with path compression). */
  private find(k: string): string {
    const p = this.parent.get(k) ?? k;
    if (p === k) return k;
    const root = this.find(p);
    this.parent.set(k, root);
    return root;
  }

  /** The joined bodies, each once, by their set's root. */
  private members(): Map<string, DBodyRef[]> {
    const members = new Map<string, DBodyRef[]>();
    for (const r of this.top.joins.flatMap((j) => [j.a, j.b]).filter((r) => this.top.exists(r))) {
      const root = this.find(bodyKey(r));
      const list = members.get(root) ?? [];
      if (!list.some((x) => sameBody(x, r))) list.push(r);
      members.set(root, list);
    }
    return members;
  }

  private add(list: DBodyRef[]): void {
    const { linkById, gearById, gearJoints } = this.top;
    const of = (kind: DBodyRef['kind']) => list.filter((r) => r.kind === kind);
    const bars = of('link').map((r) => linkById.get(r.id)!);
    const gears = of('gear').map((r) => gearById.get(r.id)!);
    const housings = of('motor').map((r) => gearById.get(r.id)!);
    const joints = [...new Set([...bars.flatMap((l) => [l.a, l.b]), ...gears.flatMap((g) => gearJoints.get(g.id)!), ...housings.map((g) => g.center)])];
    for (const r of list) this.groupOfBody.set(bodyKey(r), this.list.length);
    this.list.push({ bars, gears, housings, joints });
  }
}
