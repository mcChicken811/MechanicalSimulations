/**
 * The drawing tools: Bar, Rack, Spring, Gear, Wheel and Propeller. Drag, or click twice. Ends on
 * a joint pin to it; a gear snaps into mesh with a gear or rack it touches, a rack runs tangent
 * along a gear, a propeller's second point sets its radius and blade line.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { Viewport } from '../app/Viewport';
import { type DLink, nextId, rackPitch, teethForRadius } from '../mechanics/model';
import type { Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { PartEditor } from './PartEditor';
import type { PartLocator } from './PartLocator';
import type { Snapper } from './Snapper';
import type { DrawingKind, MeshTarget } from './types';

/** What drawing parts needs from the rest of the app. */
export interface DrawToolApp {
  readonly DEFAULT_SPRING_K: number;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly editor: PartEditor;
  readonly locate: PartLocator;
  readonly selModel: SelectionModel;
  readonly sfx: (c: Cue) => void;
  readonly snapper: Snapper;
  readonly viewport: Viewport;
}

/** A part being drawn: from a joint (or a point) to the mouse, meshing with what it touches; dragged, or clicked twice. */
type Drawing = { kind: 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller'; mesh: MeshTarget | null; fromId: number | null; from: Vec; to: Vec; toId: number | null; downAt: Vec; clickMode: boolean };

/** The part being drawn, and adding it to the design. */
export class DrawTool {
  drawing: Drawing | null = null;

  constructor(private readonly app: DrawToolApp) {}

  /**
   * Radius for a gear centred at `c` with the pointer at `w`: snaps so that the pitch circle
   * touches a nearby gear's pitch circle (or a rack's pitch line), which also makes them mesh.
   */
  gearRadiusAt(c: Vec, w: Vec, centerId: number | null): { r: number; mesh: MeshTarget | null } {
    const r = Math.hypot(w[0] - c[0], w[1] - c[1]);
    const tol = 14 / this.app.viewport.view.scale;
    return this.meshWithGear(c, r, tol, centerId) ?? this.meshWithRack(c, r, tol, centerId) ?? { r: this.app.snapper.length(r), mesh: null };
  }

  /** The radius at which a gear at c touches another gear's pitch circle, if r is within tol of it. */
  private meshWithGear(c: Vec, r: number, tol: number, centerId: number | null): { r: number; mesh: MeshTarget } | null {
    for (const g of this.app.doc.design.gears) {
      if (g.center === centerId || g.wheel) continue; // a wheel has no teeth to mesh with
      const gc = this.app.locate.pos(g.center);
      const d = Math.hypot(gc[0] - c[0], gc[1] - c[1]);
      const touching = d - g.radius;
      if (touching > 0.03 && Math.abs(r - touching) < tol) return { r: touching, mesh: { gear: g.id, at: [c[0] + ((gc[0] - c[0]) * touching) / d, c[1] + ((gc[1] - c[1]) * touching) / d] } };
    }
    return null;
  }

  /** The radius at which a gear at c rolls on a rack's pitch line, if r is within tol of it. */
  private meshWithRack(c: Vec, r: number, tol: number, centerId: number | null): { r: number; mesh: MeshTarget } | null {
    for (const l of this.app.doc.design.links) {
      if (!l.rack || l.a === centerId || l.b === centerId) continue;
      const f = this.rackLine(l);
      const [rx, ry] = [c[0] - f.a[0], c[1] - f.a[1]];
      const xi = rx * f.e[0] + ry * f.e[1];
      const h = ry * f.e[0] - rx * f.e[1];
      if (xi > 0 && xi < f.L && Math.abs(h) > 0.03 && Math.abs(r - Math.abs(h)) < tol) return { r: Math.abs(h), mesh: { rack: l.id, at: [f.a[0] + f.e[0] * xi, f.a[1] + f.e[1] * xi], side: h > 0 ? 1 : -1 } };
    }
    return null;
  }

  /** A rack's pitch line: start, unit direction and length. */
  rackLine(l: DLink) {
    const a = this.app.locate.pos(l.a);
    const b = this.app.locate.pos(l.b);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    return { a, e: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] as Vec, L };
  }

  /**
   * While drawing a rack from `from` towards `to`: if its pitch line passes close to a gear's
   * pitch circle, turn it about `from` so that it is exactly tangent, which makes them mesh.
   */
  rackTangentAt(from: Vec, to: Vec): { to: Vec; mesh: MeshTarget } | null {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (len < 1e-6) return null;
    const u: Vec = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
    for (const g of this.app.doc.design.gears) {
      if (g.wheel) continue;
      const c = this.app.locate.pos(g.center);
      const rc: Vec = [c[0] - from[0], c[1] - from[1]];
      const d = Math.hypot(rc[0], rc[1]);
      if (d <= g.radius + 1e-6) continue;
      const h = u[0] * rc[1] - u[1] * rc[0]; // > 0: the gear is on the rack's left
      if (Math.abs(Math.abs(h) - g.radius) > 14 / this.app.viewport.view.scale) continue;
      const ang = Math.atan2(rc[1], rc[0]) - Math.sign(h) * Math.asin(g.radius / d);
      const e: Vec = [Math.cos(ang), Math.sin(ang)];
      const xi = rc[0] * e[0] + rc[1] * e[1];
      if (xi <= 0 || xi >= len) continue;
      return { to: [from[0] + e[0] * len, from[1] + e[1] * len], mesh: { gear: g.id, at: [from[0] + e[0] * xi, from[1] + e[1] * xi], side: h > 0 ? 1 : -1 } };
    }
    return null;
  }

  /** Finish drawing a bar, a spring, a gear or a wheel. */
  finish() {
    const d = this.drawing;
    this.drawing = null;
    if (!d || (d.toId !== null && d.toId === d.fromId)) return;
    const length = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]);
    if (length < 1e-6) return;
    if (d.kind === 'bar' || d.kind === 'rack' || d.kind === 'spring') return this.finishSegment(d, length);
    if (length < 0.03) return;
    this.app.doc.pushUndo();
    const id = nextId(this.app.doc.design.gears);
    ({ gear: () => this.addGear(d, length, id), propeller: () => this.addPropeller(d, length, id), wheel: () => this.addWheel(d, length, id) })[d.kind]();
    this.app.selModel.current = { kind: 'gear', id };
    this.app.designChanged();
  }

  /**
   * A gear: on the joint it was drawn from, else on a fixed axle in empty space, or riding on the
   * gear it was drawn inside; in mesh with what it touches, with its tooth pitch.
   */
  private addGear(d: Drawing, r: number, id: number) {
    const center = d.fromId ?? (this.app.locate.gear(d.from) ? this.app.editor.newJoint(d.from) : this.app.editor.addPoint(d.from, 'fixed'));
    const other = this.app.doc.design.gears.find((g) => g.id === d.mesh?.gear);
    const rack = this.app.doc.design.links.find((l) => l.id === d.mesh?.rack && l.rack);
    this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth: this.teeth(r, other, rack), mass: +Math.max(0.1, 25 * r * r).toFixed(2), locked: false });
    this.app.sfx(other || rack ? 'mesh' : 'gear');
    if (other) this.app.doc.design.meshes.push({ id: nextId(this.app.doc.design.meshes), a: other.id, b: id });
    if (rack) this.app.editor.addRackMesh(id, rack, d.mesh?.side);
  }

  /** A gear's teeth: the tooth pitch of the gear or rack it meshes with, else the usual for its radius. */
  private teeth(r: number, other: { teeth: number; radius: number } | undefined, rack: DLink | undefined): number {
    if (other) return Math.max(6, Math.round((other.teeth * r) / other.radius));
    return rack ? Math.max(6, Math.round((2 * Math.PI * r) / rackPitch(this.app.doc.design, rack.id))) : teethForRadius(r);
  }

  /** A propeller: in empty space its centre is a free joint, a free body of four coordinates (x, y, θ, φ); its blade line as drawn. */
  private addPropeller(d: Drawing, r: number, id: number) {
    const center = d.fromId ?? this.app.editor.addPoint(d.from);
    const angle = +Math.atan2(d.to[1] - d.from[1], d.to[0] - d.from[0]).toFixed(6);
    this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth: 2, mass: +Math.max(0.02, 2 * r * r).toFixed(3), locked: false, propeller: { angle, blades: 2 } });
    this.app.sfx('propeller');
  }

  /** A wheel: in empty space it turns on a free axle (it drops and rolls); on a joint about that joint; inside a gear or wheel it rides on it. */
  private addWheel(d: Drawing, r: number, id: number) {
    const center = d.fromId ?? this.app.editor.newJoint(d.from);
    this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth: teethForRadius(r), mass: +Math.max(0.1, 25 * r * r).toFixed(2), locked: false, wheel: true });
    this.app.sfx('wheel');
  }

  /** A bar, rack or spring between its ends (not a second one between the same joints). */
  private finishSegment(d: Drawing, length: number) {
    const spring = d.kind === 'spring';
    const list = spring ? this.app.doc.design.springs : this.app.doc.design.links;
    const same = (l: { a: number; b: number }) => (l.a === d.fromId && l.b === d.toId) || (l.a === d.toId && l.b === d.fromId);
    if (d.fromId !== null && d.toId !== null && list.some(same)) return;
    this.app.doc.pushUndo();
    if (spring) this.addSpring(d, length);
    else this.addLink(d);
    this.app.designChanged();
  }

  /** A bar, or a rack (on its side, in mesh with the gear it was drawn tangent to). */
  private addLink(d: Drawing) {
    const a = d.fromId ?? this.app.editor.newJoint(d.from);
    const b = d.toId ?? this.app.editor.newJoint(d.to);
    const id = nextId(this.app.doc.design.links);
    const link: DLink = { id, a, b, mass: 1 };
    this.app.doc.design.links.push(link);
    this.app.sfx(d.kind === 'rack' ? (d.mesh?.gear !== undefined ? 'mesh' : 'rack') : 'bar');
    if (d.kind === 'rack') {
      link.rack = d.mesh?.side ?? 1;
      if (d.mesh?.gear !== undefined) this.app.editor.addRackMesh(d.mesh.gear, link, d.mesh.side);
    }
    this.app.selModel.current = { kind: 'link', id };
  }

  /**
   * A spring: an end drawn in empty space is anchored to the ground (an end on a gear is pinned
   * onto it). If both ends are new, the far end gets a 1 kg mass so the spring has something to move.
   */
  private addSpring(d: Drawing, length: number) {
    const a = d.fromId ?? this.app.editor.newJoint(d.from, 'fixed');
    const b = d.toId ?? (d.fromId === null ? this.app.editor.newJoint(d.to, 'free', 1) : this.app.editor.newJoint(d.to, 'fixed'));
    const id = nextId(this.app.doc.design.springs);
    this.app.doc.design.springs.push({ id, a, b, k: this.app.DEFAULT_SPRING_K, rest: +length.toFixed(4) });
    this.app.sfx('spring');
    this.app.selModel.current = { kind: 'spring', id };
  }

  /** A press with a drawing tool: start a part at a joint or a point (snapped in grid mode), or end it in click-click mode. */
  press(kind: DrawingKind, w: Vec, sp: Vec) {
    if (this.drawing?.clickMode) {
      this.finish();
      return;
    }
    const hit = this.app.locate.joint(w);
    const from = hit !== null ? this.app.locate.pos(hit) : this.app.snapper.point(w);
    this.drawing = { kind, mesh: null, fromId: hit, from, to: from, toId: null, downAt: sp, clickMode: false };
  }

  /** The part being drawn follows the mouse: its end, radius or blade line, snapping into mesh. */
  move(w: Vec) {
    const d = this.drawing;
    if (!d) return;
    if (d.kind === 'propeller') this.moveBladeLine(d, w);
    else if (d.kind === 'gear' || d.kind === 'wheel') this.moveRim(d, w);
    else this.moveEnd(d, w);
  }

  /** A propeller's edge point: its distance is the radius, its direction the blade line (15° steps with snap on). */
  private moveBladeLine(d: Drawing, w: Vec) {
    const r = this.app.snapper.length(Math.hypot(w[0] - d.from[0], w[1] - d.from[1]));
    let a = Math.atan2(w[1] - d.from[1], w[0] - d.from[0]);
    if (this.app.snapper.on()) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
    d.to = [d.from[0] + r * Math.cos(a), d.from[1] + r * Math.sin(a)];
    d.mesh = null;
    d.toId = null;
  }

  /** A gear's or wheel's rim towards the mouse (a gear snapping into mesh). */
  private moveRim(d: Drawing, w: Vec) {
    const free = Math.hypot(w[0] - d.from[0], w[1] - d.from[1]);
    const { r, mesh } = d.kind === 'gear' ? this.gearRadiusAt(d.from, w, d.fromId) : { r: this.app.snapper.length(free), mesh: null };
    const len = free || 1;
    d.to = [d.from[0] + ((w[0] - d.from[0]) / len) * r, d.from[1] + ((w[1] - d.from[1]) / len) * r];
    d.mesh = mesh;
    d.toId = null;
  }

  /** A bar's, rack's or spring's far end: on a joint, else the (snapped) point; a rack turned tangent to a gear it nears. */
  private moveEnd(d: Drawing, w: Vec) {
    const hit = this.app.locate.joint(w, d.fromId);
    d.toId = hit;
    d.to = hit !== null ? this.app.locate.pos(hit) : this.app.snapper.point(w);
    d.mesh = null;
    const t = d.kind === 'rack' && hit === null ? this.rackTangentAt(d.from, w) : null;
    if (t) [d.to, d.mesh] = [t.to, t.mesh];
  }

  /** Let go after a drag: the part ends here; after a click, the next click ends it. */
  release(sp: Vec) {
    if (this.drawing && !this.drawing.clickMode) {
      if (Math.hypot(sp[0] - this.drawing.downAt[0], sp[1] - this.drawing.downAt[1]) > 6) this.finish();
      else this.drawing.clickMode = true; // click-click mode: the next click ends the bar
    }
  }
}
