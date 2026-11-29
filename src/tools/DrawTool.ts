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

/** The part being drawn, and adding it to the design. */
export class DrawTool {
  drawing: { kind: 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller'; mesh: MeshTarget | null; fromId: number | null; from: Vec; to: Vec; toId: number | null; downAt: Vec; clickMode: boolean } | null = null;

  constructor(private readonly app: DrawToolApp) {}

  /**
   * Radius for a gear centred at `c` with the pointer at `w`: snaps so that the pitch circle
   * touches a nearby gear's pitch circle, which also makes the two gears mesh.
   */
  gearRadiusAt(c: Vec, w: Vec, centerId: number | null): { r: number; mesh: MeshTarget | null } {
    const r = Math.hypot(w[0] - c[0], w[1] - c[1]);
    const tol = 14 / this.app.viewport.view.scale;
    for (const g of this.app.doc.design.gears) {
      if (g.center === centerId || g.wheel) continue; // a wheel has no teeth to mesh with
      const gc = this.app.locate.pos(g.center);
      const d = Math.hypot(gc[0] - c[0], gc[1] - c[1]);
      const touching = d - g.radius;
      if (touching > 0.03 && Math.abs(r - touching) < tol)
        return { r: touching, mesh: { gear: g.id, at: [c[0] + ((gc[0] - c[0]) * touching) / d, c[1] + ((gc[1] - c[1]) * touching) / d] } };
    }
    // touching a rack's pitch line: the gear rolls on the rack
    for (const l of this.app.doc.design.links) {
      if (!l.rack || l.a === centerId || l.b === centerId) continue;
      const f = this.rackLine(l);
      const rx = c[0] - f.a[0];
      const ry = c[1] - f.a[1];
      const xi = rx * f.e[0] + ry * f.e[1];
      const h = ry * f.e[0] - rx * f.e[1];
      if (xi > 0 && xi < f.L && Math.abs(h) > 0.03 && Math.abs(r - Math.abs(h)) < tol)
        return { r: Math.abs(h), mesh: { rack: l.id, at: [f.a[0] + f.e[0] * xi, f.a[1] + f.e[1] * xi], side: h > 0 ? 1 : -1 } };
    }
    return { r: this.app.snapper.length(r), mesh: null };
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
    if (!d) return;
    if (d.toId !== null && d.toId === d.fromId) return;
    const length = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]);
    if (length < 1e-6) return;
    if (d.kind === 'gear') {
      const r = length;
      if (r < 0.03) return;
      this.app.doc.pushUndo();
      // A gear centred in empty space turns on a fixed axle; inside another gear it rides on that gear.
      const center = d.fromId ?? (this.app.locate.gear(d.from) ? this.app.editor.newJoint(d.from) : this.app.editor.addPoint(d.from, 'fixed'));
      const other = this.app.doc.design.gears.find((g) => g.id === d.mesh?.gear);
      const rack = this.app.doc.design.links.find((l) => l.id === d.mesh?.rack && l.rack);
      // match the tooth pitch of what it meshes with
      const teeth = other
        ? Math.max(6, Math.round((other.teeth * r) / other.radius))
        : rack
          ? Math.max(6, Math.round((2 * Math.PI * r) / rackPitch(this.app.doc.design, rack.id)))
          : teethForRadius(r);
      const id = nextId(this.app.doc.design.gears);
      this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth, mass: +Math.max(0.1, 25 * r * r).toFixed(2), locked: false });
      this.app.sfx(other || rack ? 'mesh' : 'gear');
      if (other) this.app.doc.design.meshes.push({ id: nextId(this.app.doc.design.meshes), a: other.id, b: id });
      if (rack) this.app.editor.addRackMesh(id, rack, d.mesh?.side);
      this.app.selModel.current = { kind: 'gear', id };
      this.app.designChanged();
      return;
    }
    if (d.kind === 'propeller') {
      const r = length;
      if (r < 0.03) return;
      this.app.doc.pushUndo();
      // in empty space its centre is a free joint: a free body of four coordinates, x, y, θ and φ
      const center = d.fromId ?? this.app.editor.addPoint(d.from);
      const id = nextId(this.app.doc.design.gears);
      const angle = +Math.atan2(d.to[1] - d.from[1], d.to[0] - d.from[0]).toFixed(6);
      this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth: 2, mass: +Math.max(0.02, 2 * r * r).toFixed(3), locked: false, propeller: { angle, blades: 2 } });
      this.app.sfx('propeller');
      this.app.selModel.current = { kind: 'gear', id };
      this.app.designChanged();
      return;
    }
    if (d.kind === 'wheel') {
      const r = length;
      if (r < 0.03) return;
      this.app.doc.pushUndo();
      // A wheel drawn in empty space turns on a free axle (it drops and rolls); drawn on a joint it
      // turns about that joint, and inside a gear or wheel it rides on it.
      const center = d.fromId ?? this.app.editor.newJoint(d.from);
      const id = nextId(this.app.doc.design.gears);
      this.app.doc.design.gears.push({ id, center, radius: +r.toFixed(4), teeth: teethForRadius(r), mass: +Math.max(0.1, 25 * r * r).toFixed(2), locked: false, wheel: true });
      this.app.sfx('wheel');
      this.app.selModel.current = { kind: 'gear', id };
      this.app.designChanged();
      return;
    }
    const spring = d.kind === 'spring';
    const list = spring ? this.app.doc.design.springs : this.app.doc.design.links;
    const same = (l: { a: number; b: number }, a: number | null, b: number | null) => (l.a === a && l.b === b) || (l.a === b && l.b === a);
    if (d.fromId !== null && d.toId !== null && list.some((l) => same(l, d.fromId, d.toId))) return;
    this.app.doc.pushUndo();
    if (!spring) {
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
    } else {
      // A spring end drawn in empty space is anchored to the ground. If both ends are new,
      // the far end gets a 1 kg mass so the spring has something to move.
      // An end on a gear is pinned onto it.
      const a = d.fromId ?? this.app.editor.newJoint(d.from, 'fixed');
      const b = d.toId ?? (d.fromId === null ? this.app.editor.newJoint(d.to, 'free', 1) : this.app.editor.newJoint(d.to, 'fixed'));
      const id = nextId(this.app.doc.design.springs);
      this.app.doc.design.springs.push({ id, a, b, k: this.app.DEFAULT_SPRING_K, rest: +length.toFixed(4) });
      this.app.sfx('spring');
      this.app.selModel.current = { kind: 'spring', id };
    }
    this.app.designChanged();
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
    if (this.drawing?.kind === 'propeller') {
      // the edge point: its distance is the radius, its direction the blade line (15° steps with snap on)
      const r0 = Math.hypot(w[0] - this.drawing.from[0], w[1] - this.drawing.from[1]);
      const r = this.app.snapper.length(r0);
      let a = Math.atan2(w[1] - this.drawing.from[1], w[0] - this.drawing.from[0]);
      if (this.app.snapper.on()) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      this.drawing.to = [this.drawing.from[0] + r * Math.cos(a), this.drawing.from[1] + r * Math.sin(a)];
      this.drawing.mesh = null;
      this.drawing.toId = null;
    } else if (this.drawing?.kind === 'gear' || this.drawing?.kind === 'wheel') {
      const free = Math.hypot(w[0] - this.drawing.from[0], w[1] - this.drawing.from[1]);
      const { r, mesh } = this.drawing.kind === 'gear' ? this.gearRadiusAt(this.drawing.from, w, this.drawing.fromId) : { r: this.app.snapper.length(free), mesh: null };
      const len = Math.hypot(w[0] - this.drawing.from[0], w[1] - this.drawing.from[1]) || 1;
      this.drawing.to = [this.drawing.from[0] + ((w[0] - this.drawing.from[0]) / len) * r, this.drawing.from[1] + ((w[1] - this.drawing.from[1]) / len) * r];
      this.drawing.mesh = mesh;
      this.drawing.toId = null;
    } else if (this.drawing) {
      const hit = this.app.locate.joint(w, this.drawing.fromId);
      this.drawing.toId = hit;
      this.drawing.to = hit !== null ? this.app.locate.pos(hit) : this.app.snapper.point(w);
      this.drawing.mesh = null;
      if (this.drawing.kind === 'rack' && hit === null) {
        const t = this.rackTangentAt(this.drawing.from, w);
        if (t) [this.drawing.to, this.drawing.mesh] = [t.to, t.mesh];
      }
    }
  }

  /** Let go after a drag: the part ends here; after a click, the next click ends it. */
  release(sp: Vec) {
    if (this.drawing && !this.drawing.clickMode) {
      if (Math.hypot(sp[0] - this.drawing.downAt[0], sp[1] - this.drawing.downAt[1]) > 6) this.finish();
      else this.drawing.clickMode = true; // click-click mode: the next click ends the bar
    }
  }
}
