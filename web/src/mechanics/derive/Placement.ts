/**
 * The generalized coordinates and every joint's position in them: placed from the ground (and
 * from a seed joint of each floating part) through bars, gears and joined groups, a spanning forest
 * of the joint graph. A joint reached a second way closes a loop: a constraint. Afterwards it says
 * how any body is turned and where it is (bodyFrame), for the constraints added later.
 *
 * @module
 */
import { defineSymbol, Poly } from '../../cas/poly';
import { gearLabel, linkLabel, pointLabel, type DBodyRef, type DGear, type DLink, type DPoint } from '../model';
import type { Constraint, Coordinate } from '../derive';
import type { Group, Groups } from './Groups';
import type { Parameters } from './Parameters';
import { groundRail, isAxis, type Topology } from './Topology';

export type Vec = [Poly, Poly];

/** How a body is turned (and its coordinate's symbol, null if it cannot turn), and its reference point. */
export interface Frame {
  angle: Poly;
  sym: string | null;
  at: Vec;
}

/** A group's frame: its reference bar (or none), origin joint, drawn angle, and the coordinate it turns with. */
interface GroupFrame {
  ref: DLink | undefined;
  origin: DPoint;
  th0: number;
  sym: string | null;
}

/** Rot(θ)(u, v), given cos θ and sin θ. */
export const rotate = (cos: Poly, sin: Poly, [u, v]: Vec): Vec => [u.mul(cos).sub(v.mul(sin)), u.mul(sin).add(v.mul(cos))];

/** cos θ and sin θ of a coordinate, or of no turn. */
export const cosSin = (sym: string | null): Vec => (sym ? [Poly.cos([[sym, 1]]), Poly.sin([[sym, 1]])] : [Poly.const(1), Poly.zero]);

export class Placement {
  readonly coords: Coordinate[] = [];
  readonly positions = new Map<number, Vec>();
  readonly constraints: Constraint[] = [];
  /** Bars whose absolute angle is a coordinate, and that coordinate's symbol. */
  readonly barAngle = new Map<number, string>();
  /** Rotation of every placed gear (Poly.zero when locked). */
  readonly gearAngle = new Map<number, Poly>();
  /** The coordinate symbol a gear's frame turns with (its own φ, or its group's), null if it cannot turn. */
  readonly gearSym = new Map<number, string | null>();
  /** Rotation ψ of each motor housing since the drawing, by its gear's id, and the symbol it turns with. */
  readonly housingAngle = new Map<number, Poly>();
  readonly housingSym = new Map<number, string | null>();
  /** Bars of a group other than its reference bar: their angle is the group's coordinate plus `off`. */
  readonly groupBar = new Map<number, { sym: string | null; off: number }>();
  readonly groupPlaced = new Set<number>();
  private readonly queue: number[] = [];
  private readonly visitedLink = new Set<number>();

  constructor(
    private readonly top: Topology,
    private readonly par: Parameters,
    private readonly groups: Groups,
    private readonly warnings: string[],
  ) {}

  /** A new coordinate, as a symbol. */
  coord(sym: string, base: string, sub: string, kind: Coordinate['kind'], initial: number): Poly {
    const latex = `${base}_{${sub}}`;
    defineSymbol(sym, latex, 'coord');
    defineSymbol(`${sym}_d`, `\\dot{${base}}_{${sub}}`, 'vel');
    this.coords.push({ sym, vel: `${sym}_d`, latex, base, sub, kind, initial });
    return Poly.sym(sym);
  }

  /** Places every joint: from the ground first, then from a seed of each floating part. */
  placeAll(): void {
    this.placeAnchors();
    this.propagate();
    for (let unplaced = this.unplaced(); unplaced.length; unplaced = this.unplaced()) {
      // a floating part's seed, preferring a joint on a ground rail (one coordinate, not two)
      const seed = unplaced.find((p) => groundRail(p) !== null) ?? unplaced[0];
      this.positions.set(seed.id, this.seedPosition(seed));
      this.queue.push(seed.id);
      this.propagate();
    }
  }

  private unplaced(): DPoint[] {
    return this.top.active.filter((p) => !this.positions.has(p.id));
  }

  private placeAnchors(): void {
    for (const p of this.top.active) {
      if (p.kind === 'fixed') {
        this.positions.set(p.id, [this.par.anchorX(p), this.par.anchorY(p)]);
        this.queue.push(p.id);
      } else if (!this.top.bodyIds.has(p.id) && p.mass <= 0) {
        // only springs touch it and it has no mass: it cannot have dynamics of its own
        this.positions.set(p.id, [this.par.anchorX(p), this.par.anchorY(p)]);
        this.warnings.push(`Joint ${pointLabel(p.id)} has no mass and no bars, so it is held in place as a spring anchor.`);
      }
    }
  }

  /** A floating part's seed joint: free (x, y), or one coordinate along its ground rail. */
  private seedPosition(seed: DPoint): Vec {
    const lab = pointLabel(seed.id);
    const a = groundRail(seed);
    const x = () => this.coord(`x${seed.id}`, 'x', lab, 'x', seed.x);
    const y = () => this.coord(`y${seed.id}`, 'y', lab, 'y', seed.y);
    if (a === null) return [x(), y()];
    if (isAxis(a, Math.PI / 2)) return [this.par.anchorX(seed), y()];
    if (isAxis(a, 0)) return [x(), this.par.anchorY(seed)];
    // r = r₀ + s (cos a, sin a): s is the distance along the rail from where it was drawn
    const s = this.coord(`s${seed.id}`, 's', lab, 's', 0);
    return [this.par.anchorX(seed).add(s.scale(Math.cos(a))), this.par.anchorY(seed).add(s.scale(Math.sin(a)))];
  }

  /** Places what the queued joints carry, breadth first. */
  private propagate(): void {
    while (this.queue.length) {
      const pid = this.queue.shift()!;
      this.placeBodiesAt(pid);
      for (const l of this.top.adjacency.get(pid) ?? []) this.followBar(l, pid);
    }
  }

  /** The groups, gears and motor housings at a placed joint, if not placed yet. */
  private placeBodiesAt(pid: number): void {
    for (const gi of this.groups.groupsAt.get(pid) ?? []) if (!this.groupPlaced.has(gi)) this.placeGroup(gi, pid);
    for (const gid of this.top.gearsAt.get(pid) ?? []) if (!this.gearAngle.has(gid)) this.placeGear(gid, pid);
    for (const gr of this.top.housingsAt.get(pid) ?? []) if (!this.housingAngle.has(gr.id)) this.placeHousing(gr);
  }

  /** A bar from a placed joint: a tree bar places its other end, a loop bar becomes a constraint. */
  private followBar(l: DLink, pid: number): void {
    if (this.visitedLink.has(l.id)) return;
    this.visitedLink.add(l.id);
    const otherId = l.a === pid ? l.b : l.a;
    if (this.positions.has(otherId)) this.closeLoop(l, pid, otherId);
    else this.treeBar(l, pid, otherId);
  }

  /** A tree bar: its absolute angle, measured from end a towards end b, is a coordinate. */
  private treeBar(l: DLink, pid: number, otherId: number): void {
    const [a, b] = [this.top.pointById.get(l.a)!, this.top.pointById.get(l.b)!];
    const th = `th${l.id}`;
    this.coord(th, '\\theta', linkLabel(l.id), 'angle', Math.atan2(b.y - a.y, b.x - a.x));
    this.barAngle.set(l.id, th);
    const L = this.par.linkLen.get(l.id)!;
    const s = l.a === pid ? 1 : -1;
    const [px, py] = this.positions.get(pid)!;
    const pos: Vec = [px.add(L.mul(Poly.cos([[th, 1]])).scale(s)), py.add(L.mul(Poly.sin([[th, 1]])).scale(s))];
    this.positions.set(otherId, pos);
    this.lockConstraints(this.top.pointById.get(otherId)!, pos, `reached through bar ${linkLabel(l.id)}`);
    this.queue.push(otherId);
  }

  /** Both ends of a bar already placed: the bar closes a loop, so its length is a constraint. */
  private closeLoop(l: DLink, pid: number, otherId: number): void {
    const [px, py] = this.positions.get(pid)!;
    const [ox, oy] = this.positions.get(otherId)!;
    const [dx, dy] = [ox.sub(px), oy.sub(py)];
    const L = this.par.linkLen.get(l.id)!;
    this.constraints.push({
      phi: dx.mul(dx).add(dy.mul(dy)).sub(L.mul(L)),
      reason: `bar ${linkLabel(l.id)} closes a loop: |r_${pointLabel(otherId)} − r_${pointLabel(pid)}| = L_${linkLabel(l.id)}`,
      loop: { dx, dy, L, bar: l.id },
    });
  }

  /** A joint placed through a body is held as its own kind requires: fixed, or on a ground rail. */
  private lockConstraints(p: DPoint, [x, y]: Vec, via: string): void {
    const lab = pointLabel(p.id);
    const [ax, ay] = [() => x.sub(this.par.anchorX(p)), () => y.sub(this.par.anchorY(p))];
    if (p.kind === 'fixed') {
      this.constraints.push({ phi: ax(), reason: `joint ${lab}: x locked (${via})` }, { phi: ay(), reason: `joint ${lab}: y locked (${via})` });
      return;
    }
    const a = groundRail(p);
    if (a === null) return;
    if (isAxis(a, Math.PI / 2)) this.constraints.push({ phi: ax(), reason: `joint ${lab}: x locked, on a vertical rail (${via})` });
    else if (isAxis(a, 0)) this.constraints.push({ phi: ay(), reason: `joint ${lab}: y locked, on a horizontal rail (${via})` });
    // otherwise it stays on the line through its drawn place: n · (r − r₀) = 0, n = (−sin a, cos a)
    else this.constraints.push({ phi: ax().scale(-Math.sin(a)).add(ay().scale(Math.cos(a))), reason: `joint ${lab}: slides on a ground rail at ${((a * 180) / Math.PI).toFixed(1)}° (${via})` });
  }

  /** A joint of a body placed at `pos`: placed if new, else the body closes a loop (two constraints). */
  private reach(pid: number, pos: Vec, on: string): void {
    const known = this.positions.get(pid);
    if (!known) {
      this.positions.set(pid, pos);
      this.lockConstraints(this.top.pointById.get(pid)!, pos, `on ${on}`);
      this.queue.push(pid);
      return;
    }
    const why = `joint ${pointLabel(pid)} on ${on} closes a loop`;
    this.constraints.push({ phi: pos[0].sub(known[0]), reason: `${why} (x)` }, { phi: pos[1].sub(known[1]), reason: `${why} (y)` });
  }

  /** A gear's own turn φ (a propeller's hub turns by θ in the plane; its blades' spin is φ). */
  private gearCoordinate(gr: DGear): Poly {
    const lab = gearLabel(gr.id);
    return gr.propeller ? this.coord(`ph${gr.id}`, '\\theta', `P${lab}`, 'angle', 0) : this.coord(`ph${gr.id}`, '\\varphi', lab, 'angle', 0);
  }

  /** Places a whole gear from one of its joints that is already placed. */
  private placeGear(gid: number, fromPid: number): void {
    const gr = this.top.gearById.get(gid)!;
    const fixed = this.top.hubFixed(gr);
    const sym = fixed ? null : `ph${gid}`;
    this.gearAngle.set(gid, fixed ? Poly.zero : this.gearCoordinate(gr));
    this.gearSym.set(gid, sym);
    const [cos, sin] = cosSin(sym);
    const [fx, fy] = this.positions.get(fromPid)!;
    const [fu, fv] = rotate(cos, sin, this.par.pinOffset(gid, fromPid));
    const [cx, cy] = [fx.sub(fu), fy.sub(fv)];
    for (const pid of this.top.gearJoints.get(gid)!) {
      if (pid === fromPid) continue;
      const [ou, ov] = rotate(cos, sin, this.par.pinOffset(gid, pid));
      this.reach(pid, [cx.add(ou), cy.add(ov)], `gear ${gearLabel(gid)}`);
    }
  }

  /** A group's frame: its first bar's direction (drawn at th0), or its first gear's; turning by a coordinate unless it holds a locked gear. */
  private groupFrame(G: Group): GroupFrame {
    const locked = G.gears.some((g) => g.locked && !g.propeller); // a braked propeller only stops its blades
    const ref = G.bars[0];
    const refDisk = G.gears[0] ?? G.housings[0]; // a gear, or else a motor housing, gives the frame
    const origin = this.top.pointById.get(ref ? ref.a : refDisk.center)!;
    const end = ref && this.top.pointById.get(ref.b)!;
    const th0 = end ? Math.atan2(end.y - origin.y, end.x - origin.x) : 0;
    if (locked) return { ref, origin, th0, sym: null };
    if (ref) {
      this.coord(`th${ref.id}`, '\\theta', linkLabel(ref.id), 'angle', th0);
      this.barAngle.set(ref.id, `th${ref.id}`);
      return { ref, origin, th0, sym: `th${ref.id}` };
    }
    if (G.gears.length) {
      this.gearCoordinate(G.gears[0]);
      return { ref, origin, th0, sym: `ph${G.gears[0].id}` };
    }
    this.coord(`ms${refDisk.id}`, '\\psi', gearLabel(refDisk.id), 'angle', 0);
    return { ref, origin, th0, sym: `ms${refDisk.id}` };
  }

  /** A joint's place (u, v) in a group's frame, from the drawing. */
  private groupOffset(f: GroupFrame, pid: number): Vec {
    if (pid === f.origin.id) return [Poly.zero, Poly.zero];
    if (f.ref && pid === f.ref.b) return [this.par.linkLen.get(f.ref.id)!, Poly.zero];
    const p = this.top.pointById.get(pid)!;
    const [dx, dy] = [p.x - f.origin.x, p.y - f.origin.y];
    const [c, s] = [Math.cos(f.th0), Math.sin(f.th0)];
    const lab = pointLabel(pid);
    return [this.par.constant(`gu${pid}`, `u_{${lab}}`, c * dx + s * dy, 'm'), this.par.constant(`gv${pid}`, `v_{${lab}}`, -s * dx + c * dy, 'm')];
  }

  /**
   * Places a whole group of joined bodies from one of its joints that is already placed: one
   * rotation coordinate (its first bar's angle, or its first gear's φ; none if it holds a locked
   * gear), and every joint at r_origin + Rot(θ)(u, v) with (u, v) from the drawing.
   */
  private placeGroup(gi: number, fromPid: number): void {
    this.groupPlaced.add(gi);
    const G = this.groups.list[gi];
    const f = this.groupFrame(G);
    // Rot(θ) of the frame (θ absolute for a bar frame, θ = φ for a gear frame); a locked group keeps its drawn frame
    const [cos, sin] = f.sym ? cosSin(f.sym) : [Poly.const(Math.cos(f.th0)), Poly.const(Math.sin(f.th0))];
    const [fx, fy] = this.positions.get(fromPid)!;
    const [fu, fv] = rotate(cos, sin, this.groupOffset(f, fromPid));
    const [ox, oy] = [fx.sub(fu), fy.sub(fv)];
    const name = `the joined ${[...G.bars.map((l) => `bar ${linkLabel(l.id)}`), ...G.gears.map((g) => `g${gearLabel(g.id)}`), ...G.housings.map((g) => `motor M${gearLabel(g.id)}`)].join(', ')}`;
    for (const pid of G.joints) {
      if (pid === fromPid) continue;
      const [du, dv] = rotate(cos, sin, this.groupOffset(f, pid));
      this.reach(pid, [ox.add(du), oy.add(dv)], name);
    }
    this.turnWithGroup(G, f);
  }

  /** A group's other bars turn at its angle plus a constant; its gears and housings with it. */
  private turnWithGroup(G: Group, f: GroupFrame): void {
    for (const l of G.bars) {
      this.visitedLink.add(l.id); // rigid inside the group: no loop of its own
      if (l === f.ref) continue;
      const [a, b] = [this.top.pointById.get(l.a)!, this.top.pointById.get(l.b)!];
      this.groupBar.set(l.id, { sym: f.sym, off: Math.atan2(b.y - a.y, b.x - a.x) - (f.sym ? f.th0 : 0) });
    }
    // a gear's φ is its turn since the drawing: the group's turn
    const turn = f.sym ? (f.ref ? Poly.sym(f.sym).sub(Poly.const(f.th0)) : Poly.sym(f.sym)) : Poly.zero;
    for (const g of G.gears) {
      this.gearAngle.set(g.id, turn);
      this.gearSym.set(g.id, f.sym);
    }
    for (const g of G.housings) {
      // a housing in a group turns with it (its mounting does not matter then)
      this.housingAngle.set(g.id, turn);
      this.housingSym.set(g.id, f.sym);
    }
  }

  /** A motor housing on its own: mounted on the ground (no coordinate), or free to turn by ψ. */
  private placeHousing(gr: DGear): void {
    if (gr.motor!.mounted !== false) {
      this.housingAngle.set(gr.id, Poly.zero);
      this.housingSym.set(gr.id, null);
      return;
    }
    this.housingAngle.set(gr.id, this.coord(`ms${gr.id}`, '\\psi', gearLabel(gr.id), 'angle', 0));
    this.housingSym.set(gr.id, `ms${gr.id}`);
  }

  // ---- after placing: bodies' frames, for the constraints added on top ----

  /** Whether an expression changes with the coordinates. */
  movable(e: Poly): boolean {
    return this.coords.some((c) => e.dependsOn(c.sym));
  }

  /** r_b − r_a of a bar. */
  relative(l: DLink): Vec {
    const [ax, ay] = this.positions.get(l.a)!;
    const [bx, by] = this.positions.get(l.b)!;
    return [bx.sub(ax), by.sub(ay)];
  }

  /** The coordinates' and parameters' values as drawn. */
  initialEnv(): Record<string, number> {
    const env: Record<string, number> = {};
    for (const c of this.coords) env[c.sym] = c.initial;
    for (const p of this.par.list) env[p.sym] = p.value;
    return env;
  }

  /** The absolute angle of a bar (direction a → b) as an expression in the coordinates. */
  angleOf(l: DLink): Poly {
    const known = this.barAngle.get(l.id);
    if (known) return Poly.sym(known);
    const inGroup = this.groupBar.get(l.id);
    if (inGroup) return inGroup.sym ? Poly.sym(inGroup.sym).add(Poly.const(inGroup.off)) : Poly.const(inGroup.off);
    const [dx, dy] = this.relative(l);
    if (!this.movable(dx) && !this.movable(dy)) return Poly.zero; // both ends fixed: constant angle
    return this.explicitAngle(l, dx, dy);
  }

  /** A loop-closing bar's angle made explicit, replacing |Δr| = L by Δr = L(cos θ, sin θ). */
  private explicitAngle(l: DLink, dx: Poly, dy: Poly): Poly {
    const [a, b] = [this.top.pointById.get(l.a)!, this.top.pointById.get(l.b)!];
    const th = `th${l.id}`;
    const thP = this.coord(th, '\\theta', linkLabel(l.id), 'angle', Math.atan2(b.y - a.y, b.x - a.x));
    this.barAngle.set(l.id, th);
    const L = this.par.linkLen.get(l.id)!;
    const idx = this.constraints.findIndex((c) => c.loop?.bar === l.id);
    const why = `bar ${linkLabel(l.id)} closes a loop; its angle θ_${linkLabel(l.id)} is explicit because a gear uses it`;
    const xy: Constraint[] = [
      { phi: dx.sub(L.mul(Poly.cos([[th, 1]]))), reason: `${why} (x)` },
      { phi: dy.sub(L.mul(Poly.sin([[th, 1]]))), reason: `${why} (y)` },
    ];
    if (idx < 0) this.constraints.push(...xy);
    else this.constraints.splice(idx, 1, ...xy);
    return thP;
  }

  /** A body's angle (and its coordinate symbol, null if it cannot turn) and reference point; null if it is not placed. */
  bodyFrame(ref: DBodyRef): Frame | null {
    if (ref.kind === 'link') {
      const l = this.top.links.find((x) => x.id === ref.id);
      return l ? this.barFrame(l) : null;
    }
    const gr = this.top.gearById.get(ref.id);
    const [angles, syms] = ref.kind === 'motor' ? [this.housingAngle, this.housingSym] : [this.gearAngle, this.gearSym];
    if (!gr || !angles.has(gr.id)) return null;
    return this.turning(syms.get(gr.id) ?? null, gr.center);
  }

  private turning(sym: string | null, at: number): Frame {
    return { angle: sym ? Poly.sym(sym) : Poly.zero, sym, at: this.positions.get(at)! };
  }

  private barFrame(l: DLink): Frame {
    const inGroup = this.groupBar.get(l.id);
    // a group's bar uses the group's frame (a constant turn from its own direction)
    if (inGroup) return this.turning(inGroup.sym, l.a);
    const angle = this.angleOf(l);
    return { angle, sym: this.barAngle.get(l.id) ?? null, at: this.positions.get(l.a)! };
  }
}
