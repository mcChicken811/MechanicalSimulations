/**
 * Where the parts are now (as drawn, as set with the Initial state tool, or as the simulation has
 * them), and which part is at a point of the drawing: joints, bars and racks, springs, gears,
 * wheels, propellers, motor housings, levers and PID controllers, top-most first.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import type { Pose } from '../mechanics/chips/anchors';
import { bodyName, chipLabel, type DChip, type DGear, type DWire, gearLabel, gearName, leverOf, motorHousingRadius, pointLabel, springLabel, wireName } from '../mechanics/model';
import { CHIP_SIZE, chipPlace, wireEnds, wirePoints } from '../render/parts/chip';
import { leverGeometry, pidGeometry, segmentDistance, type Selection, toScreen, type Vec, type View } from '../render/render';
import type { InitialStateTool } from './InitialStateTool';

/** What finding parts needs from the rest of the app. */
export interface PartLocatorApp {
  readonly doc: DesignDocument;
  readonly groundDistance: (w: Vec) => number;
  readonly initialTool: InitialStateTool;
  readonly session: SimulationSession;
  readonly viewport: Viewport;
}

/** A selection of what a lookup found, or null. */
const withKind = <K extends Selection['kind']>(kind: K, x: { id: number } | null | undefined): Selection | null => (x ? ({ kind, id: x.id } as Selection) : null);
const mapId = (kind: 'point', id: number | null): Selection | null => (id === null ? null : { kind, id });

const mapNullable = <T, R>(x: T | undefined, f: (x: T) => R | null): R | null => (x === undefined ? null : f(x));

/** Positions of the parts now, and hit testing. */
export class PartLocator {
  constructor(private readonly app: PartLocatorApp) {}

  /** The pose parts are at now, for placing chips and wire ends. */
  readonly pose: Pose = {
    x: (id) => this.pos(id)[0],
    y: (id) => this.pos(id)[1],
    gearAngle: (id) => this.gearAngle(id),
    motorAngle: (id) => this.motorAngle(id),
  };

  pos(id: number): Vec {
    const s = this.app.session.positions.get(id);
    if (this.app.session.sim && s) return s;
    const c = this.app.initialTool.pose?.positions.get(id);
    if (c) return c; // the pose being set with the Initial state tool
    const p = this.app.doc.design.points.find((pt) => pt.id === id)!;
    return [p.x, p.y];
  }

  joint(w: Vec, exclude: number | null = null, onlyActive = false): number | null {
    let best: number | null = null;
    let bestD = 11 / this.app.viewport.view.scale;
    for (const p of this.app.doc.design.points) {
      if (p.id === exclude) continue;
      if (onlyActive && !this.app.session.sim?.sys.pointIndex.has(p.id)) continue;
      const [x, y] = this.pos(p.id);
      const d = Math.hypot(x - w[0], y - w[1]);
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    }
    return best;
  }

  segmentAt(w: Vec, segments: readonly { id: number; a: number; b: number }[]): { id: number; s: number } | null {
    let best: { id: number; s: number } | null = null;
    let bestD = 9 / this.app.viewport.view.scale;
    for (const l of segments) {
      const { d, s } = segmentDistance(w, this.pos(l.a), this.pos(l.b));
      if (d < bestD) {
        bestD = d;
        best = { id: l.id, s };
      }
    }
    return best;
  }

  link(w: Vec) {
    return this.segmentAt(w, this.app.doc.design.links);
  }

  spring(w: Vec) {
    return this.segmentAt(w, this.app.doc.design.springs);
  }

  /** The view upright: levers, controllers and chips are drawn so, then turned with the rest (render/turned), so a point is on one if it is in the upright view. */
  private get upright(): View {
    return { ...this.app.viewport.view, rot: 0 };
  }

  /** The motors whose lever (its knob or stick, drawn on the housing) is under w. */
  leversAt(w: Vec): DGear[] {
    const sp = toScreen(this.upright, w);
    return this.app.doc.design.gears.filter((g) => {
      if (!leverOf(g.motor) || !this.app.doc.design.points.some((p) => p.id === g.center)) return false;
      const { base, knob, radius } = leverGeometry(this.upright, this.pos(g.center), this.motorTurnNow(g), g);
      return Math.hypot(sp[0] - knob[0], sp[1] - knob[1]) < radius + 4 || segmentDistance(sp, base, knob).d < 5;
    });
  }

  lever(w: Vec): DGear | null {
    return this.leversAt(w)[0] ?? null;
  }

  /** The turn of what a motor's lever and PID box ride on: its housing, or a propeller's hub. */
  motorTurnNow(g: DGear) {
    return (g.propeller ? this.gearAngle(g.id) : this.motorAngle(g.id));
  }

  /** The motors whose PID controller box is under w. */
  pidsAt(w: Vec): DGear[] {
    const sp = toScreen(this.upright, w);
    return this.app.doc.design.gears.filter((g) => {
      if (!g.motor?.pid || !this.app.doc.design.points.some((p) => p.id === g.center)) return false;
      const P = pidGeometry(this.upright, this.pos(g.center), this.motorTurnNow(g), g);
      const [dx, dy] = [sp[0] - P.c[0], sp[1] - P.c[1]];
      const [u, v] = [dx * Math.cos(P.rot) + dy * Math.sin(P.rot), -dx * Math.sin(P.rot) + dy * Math.cos(P.rot)];
      return Math.abs(u) <= P.w / 2 + 3 && Math.abs(v) <= P.h / 2 + 3;
    });
  }

  pid(w: Vec): DGear | null {
    return this.pidsAt(w)[0] ?? null;
  }

  /** Every part within `tol` pixels of w along a list of segments, nearest first. */
  segmentsAt(w: Vec, segments: readonly { id: number; a: number; b: number }[], tol = 9): number[] {
    return segments
      .map((l) => ({ id: l.id, d: segmentDistance(w, this.pos(l.a), this.pos(l.b)).d }))
      .filter((x) => x.d < tol / this.app.viewport.view.scale)
      .sort((a, b) => a.d - b.d)
      .map((x) => x.id);
  }

  /**
   * Everything selectable under w, from the top layer down (the order hitTest picks in): levers,
   * PID boxes, joints, bars and racks, springs, then propellers, gears and motor housings (which
   * select their gear), each kind nearest or smallest first; the ground last, as 'ground'.
   */
  allAt(w: Vec): (Selection | 'ground')[] {
    const out: (Selection | 'ground')[] = [];
    const add = (s: Selection) => {
      if (!out.some((x) => x !== 'ground' && x.kind === s.kind && x.id === s.id)) out.push(s);
    };
    this.chipsAt(w).forEach((c) => add({ kind: 'chip', id: c.id }));
    this.leversAt(w).forEach((g) => add({ kind: 'lever', id: g.id }));
    this.pidsAt(w).forEach((g) => add({ kind: 'pid', id: g.id }));
    this.app.doc.design.points
      .map((p) => ({ id: p.id, d: Math.hypot(this.pos(p.id)[0] - w[0], this.pos(p.id)[1] - w[1]) }))
      .filter((x) => x.d < 11 / this.app.viewport.view.scale)
      .sort((a, b) => a.d - b.d)
      .forEach((x) => add({ kind: 'point', id: x.id }));
    this.segmentsAt(w, this.app.doc.design.links).forEach((id) => add({ kind: 'link', id }));
    this.segmentsAt(w, this.app.doc.design.springs).forEach((id) => add({ kind: 'spring', id }));
    this.wiresAt(w).forEach((x) => add({ kind: 'wire', id: x.id }));
    [...this.propellersAt(w), ...this.gearsAt(w), ...this.housingsAt(w)].forEach((g) => add({ kind: 'gear', id: g.id }));
    if (this.app.doc.design.ground && this.app.groundDistance(w) < 8) out.push('ground');
    return out;
  }

  /** A selectable's name, for the hint while cycling. */
  pickName(x: Selection | 'ground'): string {
    if (x === 'ground') return 'the ground';
    return this.names[x.kind](x.id);
  }

  /** Each kind of selectable's name, by id. */
  private readonly names: Record<Selection['kind'], (id: number) => string> = {
    point: (id) => `joint ${pointLabel(id)}`,
    link: (id) => bodyName(this.app.doc.design, { kind: 'link', id }),
    spring: (id) => `spring ${springLabel(id)}`,
    gear: (id) => gearName(this.app.doc.design, id),
    lever: (id) => `lever L${gearLabel(id)}`,
    pid: (id) => `the PID controller on motor M${gearLabel(id)}`,
    chip: (id) => `chip ${chipLabel(id)}`,
    wire: (id) => {
      const wi = this.app.doc.design.wires?.find((y) => y.id === id);
      return wi ? `wire ${wireName(this.app.doc.design, wi)}` : 'a wire';
    },
  };


  /** The chips whose board contains w, topmost (last drawn) first. */
  chipsAt(w: Vec): DChip[] {
    const d = this.app.doc.design;
    const v = this.upright;
    return (d.chips ?? [])
      .filter((c) => {
        const at = chipPlace(d, c, this.pose);
        if (!at) return false;
        const [p, q] = [toScreen(v, at), toScreen(v, w)];
        return Math.abs(q[0] - p[0]) <= CHIP_SIZE.w / 2 + 3 && Math.abs(q[1] - p[1]) <= CHIP_SIZE.h / 2 + 4;
      })
      .reverse();
  }

  chip(w: Vec): DChip | null {
    return this.chipsAt(w)[0] ?? null;
  }

  /** The wires whose drawn curve passes within a few pixels of w, nearest first. */
  wiresAt(w: Vec): DWire[] {
    const d = this.app.doc.design;
    const v = this.upright;
    const q = toScreen(v, w);
    return (d.wires ?? [])
      .map((x) => {
        const ends = wireEnds(d, x, this.pose);
        if (!ends) return { x, dist: Infinity };
        const pts = wirePoints(ends[0], ends[1], x.length).map((p) => toScreen(v, p));
        let dist = Infinity;
        for (let i = 1; i < pts.length; i++) dist = Math.min(dist, segmentDistance(q, pts[i - 1], pts[i]).d);
        return { x, dist };
      })
      .filter((r) => r.dist < 6)
      .sort((a, b) => a.dist - b.dist)
      .map((r) => r.x);
  }

  wire(w: Vec): DWire | null {
    return this.wiresAt(w)[0] ?? null;
  }

  /** What a click at w selects: the first of these found there, small and drawn-on-top things first. */
  at(w: Vec): Selection | null {
    for (const find of this.lookups) {
      const s = find(w);
      if (s) return s;
    }
    return null;
  }

  private readonly lookups: ((w: Vec) => Selection | null)[] = [
    (w) => withKind('chip', this.chip(w)), // small, and drawn over everything
    (w) => withKind('lever', this.lever(w)), // small, and drawn on top
    (w) => withKind('pid', this.pid(w)),
    (w) => mapId('point', this.joint(w)),
    (w) => withKind('link', this.link(w)),
    (w) => withKind('spring', this.spring(w)),
    (w) => withKind('wire', this.wire(w)),
    (w) => withKind('gear', this.propeller(w) ?? this.gear(w) ?? this.housing(w)), // a motor's housing selects its gear (with the motor's settings)
  ];

  /** The gear whose pitch disk contains w (the smallest one when several do). */
  /** The gears whose pitch disk contains w, smallest first. */
  gearsAt(w: Vec): DGear[] {
    return this.app.doc.design.gears
      .filter((g) => {
        if (g.propeller || !this.app.doc.design.points.some((p) => p.id === g.center)) return false; // a propeller is picked by its blades (propellerAt)
        const c = this.pos(g.center);
        return Math.hypot(w[0] - c[0], w[1] - c[1]) < g.radius;
      })
      .sort((a, b) => a.radius - b.radius);
  }

  gear(w: Vec): DGear | null {
    return this.gearsAt(w)[0] ?? null;
  }

  gearAngle(id: number) {
    return (this.app.session.sim ? (this.app.session.gearAngles.get(id) ?? 0) : (this.app.initialTool.pose?.gearAngles.get(id) ?? 0));
  }

  motorAngle(id: number) {
    return (this.app.session.sim ? (this.app.session.motorAngles.get(id) ?? 0) : (this.app.initialTool.pose?.motorAngles.get(id) ?? 0));
  }

  /** The gear whose motor housing (a box from the axle out to one side) contains w. */
  /**
   * The propeller under w: near its blade line (the rotor disk, edge-on), its hub, or its motor
   * below the hub.
   */
  propellersAt(w: Vec): DGear[] {
    return this.app.doc.design.gears.filter((g) => g.propeller && this.app.doc.design.points.some((p) => p.id === g.center) && this.onPropeller(g, w));
  }

  /** Whether w is on a propeller: near its blade line (the rotor disk, edge-on), its hub, or its motor below the hub. */
  private onPropeller(g: DGear, w: Vec): boolean {
    const c = this.pos(g.center);
    const th = g.propeller!.angle + this.gearAngle(g.id);
    const [dx, dy] = [w[0] - c[0], w[1] - c[1]];
    const [u, v] = [dx * Math.cos(th) + dy * Math.sin(th), -dx * Math.sin(th) + dy * Math.cos(th)];
    const tol = 8 / this.app.viewport.view.scale;
    const R = g.radius;
    if (Math.abs(u) <= R + tol && Math.abs(v) <= Math.max(0.12 * R, tol)) return true;
    return !!g.motor && Math.abs(u) <= 0.13 * R + tol && v <= 0 && v >= -0.5 * R - tol;
  }

  propeller(w: Vec): DGear | null {
    return this.propellersAt(w)[0] ?? null;
  }

  housingsAt(w: Vec): DGear[] {
    return this.app.doc.design.gears.filter((g) => {
      if (!g.motor || g.propeller || !this.app.doc.design.points.some((p) => p.id === g.center)) return false;
      const c = this.pos(g.center);
      const r = motorHousingRadius(g);
      const t = -this.motorAngle(g.id);
      const [dx, dy] = [w[0] - c[0], w[1] - c[1]];
      const [u, v] = [dx * Math.cos(t) - dy * Math.sin(t), dx * Math.sin(t) + dy * Math.cos(t)];
      return u >= -0.9 * r && u <= 2.6 * r && Math.abs(v) <= 0.9 * r;
    });
  }

  housing(w: Vec): DGear | null {
    return this.housingsAt(w)[0] ?? null;
  }

  /** Where a part is now, for a link to it: a joint, a bar's or spring's middle, a gear's centre (a motor's lever and controller too), a chip, a wire's middle; null if it is not in the drawing. */
  place(kind: Selection['kind'], id: number): Vec | null {
    const d = this.app.doc.design;
    const middle = (x?: { a: number; b: number }): Vec | null => {
      if (!x) return null;
      const [a, b] = [this.pos(x.a), this.pos(x.b)];
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    };
    const centre = () => mapNullable(d.gears.find((g) => g.id === id), (g) => this.pos(g.center));
    const places: Record<Selection['kind'], () => Vec | null> = {
      point: () => (d.points.some((p) => p.id === id) ? this.pos(id) : null),
      link: () => middle(d.links.find((l) => l.id === id)),
      spring: () => middle(d.springs.find((s) => s.id === id)),
      gear: centre,
      lever: centre,
      pid: centre,
      chip: () => mapNullable(d.chips?.find((c) => c.id === id), (c) => chipPlace(d, c, this.pose)),
      wire: () => mapNullable(d.wires?.find((w) => w.id === id), (w) => this.wireMiddle(w)),
    };
    return places[kind]();
  }

  private wireMiddle(w: DWire): Vec | null {
    const ends = wireEnds(this.app.doc.design, w, this.pose);
    return ends && wirePoints(ends[0], ends[1], w.length, 2)[1];
  }

  /** World position of the point at offset (u, v) in a gear's frame. */
  gearPoint(g: DGear, u: number, v: number): Vec {
    const c = this.pos(g.center);
    const a = this.gearAngle(g.id);
    return [c[0] + u * Math.cos(a) - v * Math.sin(a), c[1] + u * Math.sin(a) + v * Math.cos(a)];
  }
}
