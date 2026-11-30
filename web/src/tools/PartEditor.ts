/**
 * Edits to the design that the tools share: adding and moving joints, removing gears and what
 * is left hanging, rack meshes, joining bodies, and the parts chosen together (copy, paste,
 * delete), and hanging masses.
 *
 * @module
 */
import { pruneChips } from '../mechanics/chips/wiring';
import { bodyExists, type DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import { emptyParts, extractParts, fragmentCentre, partCount, type PartSet, pasteParts } from '../mechanics/fragment';
import { type DBodyRef, type Design, type DGear, type DLink, type DPoint, motorTorque, nextId, pidTarget, type PointKind, sameBody } from '../mechanics/model';
import type { Messages } from '../ui/messages';
import type { Selection, Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { PartLocator } from './PartLocator';
import type { Snapper } from './Snapper';
import type { ToolName } from './types';

export const joinsOf = (d: Design) => (d.joins ??= []);

// ---- groups: box selection, copy and paste ------------------------------------------
export const partsKey = { point: 'points', link: 'links', spring: 'springs', gear: 'gears', lever: 'gears', pid: 'gears', chip: null, wire: null } as const; // a lever goes with its motor's gear; chips and wires go with their bodies

// a lever goes with its motor's gear
export const inParts = (s: PartSet, sel: Selection) => {
  const key = partsKey[sel.kind];
  return key !== null && s[key].has(sel.id);
};

/** What editing the design needs from the rest of the app. */
export interface PartEditorApp {
  readonly DEFAULT_MASS: number;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly mouseWorld: Vec;
  readonly rackLine: (l: DLink) => { a: Vec; e: Vec; L: number; };
  readonly renderInspector: () => void;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly setTool: (t: ToolName) => void;
  readonly sfx: (c: Cue) => void;
  readonly snapper: Snapper;
}

/** Dimensions of parts that are gone dropped (the list too, if none are left). */
function dropLostDimensions(d: Design) {
  if (!d.dimensions) return;
  const there = { point: d.points, link: d.links, spring: d.springs, gear: d.gears };
  d.dimensions = d.dimensions.filter((x) => there[x.kind].some((p) => p.id === x.id));
  if (!d.dimensions.length) delete d.dimensions;
}

/** Whether a sensed part (a joint, bar or gear) is still there. */
function partExists(d: Design, b: { kind: 'point' | 'link' | 'gear'; id: number }): boolean {
  return (b.kind === 'point' ? d.points : b.kind === 'link' ? d.links : d.gears).some((x) => x.id === b.id);
}

/** Whether a joint still holds something: a bar or spring, a gear on it, or a mass of its own (a particle, or a weight pinned on a gear). */
function jointHolds(d: Design, p: DPoint): boolean {
  return [...d.links, ...d.springs].some((l) => l.a === p.id || l.b === p.id) || d.gears.some((g) => g.center === p.id) || p.mass > 0;
}

/** Operations on the design, each one an undo step where it is a whole edit. */
export class PartEditor {
  constructor(private readonly app: PartEditorApp) {}

  addPoint([x, y]: Vec, kind: PointKind = 'free', mass = 0): number {
    const id = nextId(this.app.doc.design.points);
    this.app.doc.design.points.push({ id, x, y, kind, mass });
    return id;
  }

  /** A new joint at w: pinned onto the gear under it if there is one, otherwise of the given kind. */
  newJoint(w: Vec, kind: PointKind = 'free', mass = 0): number {
    const g = this.app.locate.gear(w);
    if (!g) return this.addPoint(w, kind, mass);
    const id = this.addPoint(w, 'free', mass);
    this.app.doc.design.points.find((p) => p.id === id)!.gear = g.id;
    return id;
  }

  /** Move a joint, carrying along everything pinned on gears centred there. */
  moveJoint(id: number, dx: number, dy: number, seen = new Set<number>()) {
    if (seen.has(id)) return;
    seen.add(id);
    const p = this.app.doc.design.points.find((q) => q.id === id);
    if (!p) return;
    p.x += dx;
    p.y += dy;
    for (const q of this.pinnedAround(id)) this.moveJoint(q, dx, dy, seen);
  }

  /** The joints pinned on gears centred at joint `id`. */
  private pinnedAround(id: number): number[] {
    const d = this.app.doc.design;
    const gears = new Set(d.gears.filter((g) => g.center === id).map((g) => g.id));
    return d.points.filter((q) => q.gear !== undefined && gears.has(q.gear)).map((q) => q.id);
  }

  /** Delete a gear: its meshes go too, and the joints pinned on it become ordinary joints. */
  removeGear(id: number) {
    this.app.doc.design.gears = this.app.doc.design.gears.filter((g) => g.id !== id);
    this.app.doc.design.meshes = this.app.doc.design.meshes.filter((m) => m.a !== id && m.b !== id);
    this.app.doc.design.rackMeshes = this.app.doc.design.rackMeshes.filter((m) => m.gear !== id);
    for (const p of this.app.doc.design.points) if (p.gear === id) delete p.gear;
  }

  /** Mesh a gear with a rack. A rack's first gear also decides which side its teeth are drawn on. */
  addRackMesh(gearId: number, rack: DLink, side?: 1 | -1) {
    if (side && !this.app.doc.design.rackMeshes.some((m) => m.rack === rack.id)) rack.rack = side;
    this.app.doc.design.rackMeshes.push({ id: nextId(this.app.doc.design.rackMeshes), gear: gearId, rack: rack.id });
  }

  /** Which side of a rack a gear's centre is on. */
  sideOfRack(rack: DLink, g: DGear): 1 | -1 {
    const f = this.app.rackLine(rack);
    const c = this.app.locate.pos(g.center);
    return (c[1] - f.a[1]) * f.e[0] - (c[0] - f.a[0]) * f.e[1] >= 0 ? 1 : -1;
  }

  /** Remove what refers to parts that are gone: dimensions, sensors, pins and rails, joins, chips and wires, rack meshes, and joints with nothing on them. */
  removeOrphans() {
    const d = this.app.doc.design;
    dropLostDimensions(d);
    for (const g of d.gears) if (g.motor?.pid?.sensor && !partExists(d, g.motor.pid.sensor.body)) g.motor.pid.sensor = null;
    for (const p of d.points) {
      if (p.pin && !bodyExists(d, p.pin)) delete p.pin;
      if (p.slide?.on && !bodyExists(d, p.slide.on)) delete p.slide;
    }
    d.joins = joinsOf(d).filter((j) => bodyExists(d, j.a) && bodyExists(d, j.b));
    pruneChips(d); // chips on bodies that are gone, wires to parts that are gone
    d.rackMeshes = d.rackMeshes.filter((m) => d.gears.some((g) => g.id === m.gear) && d.links.some((l) => l.id === m.rack && l.rack));
    d.points = d.points.filter((p) => jointHolds(d, p));
  }

  findJoin(a: DBodyRef, b: DBodyRef) {
    return joinsOf(this.app.doc.design).find((j) => (sameBody(j.a, a) && sameBody(j.b, b)) || (sameBody(j.a, b) && sameBody(j.b, a)));
  }

  /** Join two bodies into one, or separate them if they are already joined. */
  toggleJoin(a: DBodyRef, b: DBodyRef) {
    this.app.doc.pushUndo();
    const found = this.findJoin(a, b);
    if (found) this.app.doc.design.joins = joinsOf(this.app.doc.design).filter((j) => j !== found);
    else joinsOf(this.app.doc.design).push({ id: nextId(joinsOf(this.app.doc.design)), a: { ...a }, b: { ...b } });
    this.app.sfx(found ? 'unjoin' : 'join');
    this.app.designChanged();
  }

  /** The parts chosen together, without any that have since been deleted (null if none are left). */
  liveGroup(): PartSet | null {
    if (!this.app.selModel.multi) return null;
    const keep = (ids: Set<number>, items: readonly { id: number }[]) => new Set([...ids].filter((id) => items.some((x) => x.id === id)));
    this.app.selModel.multi = { points: keep(this.app.selModel.multi.points, this.app.doc.design.points), links: keep(this.app.selModel.multi.links, this.app.doc.design.links), springs: keep(this.app.selModel.multi.springs, this.app.doc.design.springs), gears: keep(this.app.selModel.multi.gears, this.app.doc.design.gears) };
    if (!partCount(this.app.selModel.multi)) this.app.selModel.multi = null;
    return this.app.selModel.multi;
  }

  /** What Copy, Cut and Delete act on: the parts chosen together, else the selected part. */
  currentParts(): PartSet | null {
    const group = this.liveGroup();
    if (group && !this.app.selModel.current) return group;
    if (!this.app.selModel.current) return null;
    const key = partsKey[this.app.selModel.current.kind];
    if (key === null) return null; // a chip or a wire is copied with its body
    const s = emptyParts();
    s[key].add(this.app.selModel.current.id);
    return s;
  }

  /** Show a short message in the hint bar. */
  
  copy(): boolean {
    const parts = this.currentParts();
    if (!parts) return false;
    this.app.selModel.clipboard = extractParts(this.app.doc.design, parts);
    const n = this.app.selModel.clipboard.points.length + this.app.selModel.clipboard.links.length + this.app.selModel.clipboard.springs.length + this.app.selModel.clipboard.gears.length;
    this.app.messages.notify(`Copied ${n} part${n === 1 ? '' : 's'}. Press Ctrl/⌘+V to paste them at the cursor.`);
    this.app.sfx('copy');
    this.app.renderInspector();
    return true;
  }

  /** Paste the copied parts centred on the cursor; they become the new selection, ready to drag. */
  paste() {
    if (!this.app.selModel.clipboard || this.app.session.sim) return;
    this.app.doc.pushUndo();
    const c = fragmentCentre(this.app.selModel.clipboard);
    let off: Vec = [this.app.mouseWorld[0] - c[0], this.app.mouseWorld[1] - c[1]];
    if (this.app.snapper.on()) off = [this.app.snapper.value(off[0]), this.app.snapper.value(off[1])];
    if (Math.hypot(off[0], off[1]) < 0.05) off = [0.2, -0.2]; // never exactly on top of the original
    this.app.setTool('select');
    this.app.selModel.current = null;
    this.app.selModel.multi = pasteParts(this.app.doc.design, this.app.selModel.clipboard, off[0], off[1]);
    this.app.sfx('paste');
    this.app.designChanged();
  }

  /** How each kind of part is deleted (what refers to it then goes in removeOrphans). */
  private readonly removers: Record<Selection['kind'], (id: number) => void> = {
    point: (id) => this.removeJoint(id),
    link: (id) => (this.app.doc.design.links = this.app.doc.design.links.filter((l) => l.id !== id)),
    spring: (id) => (this.app.doc.design.springs = this.app.doc.design.springs.filter((l) => l.id !== id)),
    gear: (id) => this.removeGear(id),
    lever: (id) => this.removeLever(id),
    pid: (id) => {
      const m = this.app.doc.design.gears.find((g) => g.id === id)?.motor;
      if (m) delete m.pid;
    },
    chip: (id) => (this.app.doc.design.chips = (this.app.doc.design.chips ?? []).filter((c) => c.id !== id)), // its wires go with it (removeOrphans)
    wire: (id) => (this.app.doc.design.wires = (this.app.doc.design.wires ?? []).filter((w) => w.id !== id)),
  };

  /** A joint, with the bars and springs ending at it and the gears centred on it. */
  private removeJoint(id: number) {
    const d = this.app.doc.design;
    d.links = d.links.filter((l) => l.a !== id && l.b !== id);
    d.springs = d.springs.filter((l) => l.a !== id && l.b !== id);
    for (const g of d.gears.filter((x) => x.center === id)) this.removeGear(g.id);
    d.points = d.points.filter((p) => p.id !== id);
  }

  /** A motor's lever (the motor keeping the torque it was giving), or its controller's (keeping the target it had set). */
  private removeLever(id: number) {
    const m = this.app.doc.design.gears.find((g) => g.id === id)?.motor;
    if (m?.lever) {
      m.torque = motorTorque(m);
      delete m.lever;
    } else if (m?.pid?.lever) {
      m.pid.offset = pidTarget(m.pid);
      delete m.pid.lever;
    }
  }

  /** Delete a group of parts, and the bars and springs attached to its joints. */
  deleteParts(parts: PartSet) {
    this.app.doc.pushUndo();
    this.app.sfx('delete');
    this.app.doc.design.links = this.app.doc.design.links.filter((l) => !parts.links.has(l.id) && !parts.points.has(l.a) && !parts.points.has(l.b));
    this.app.doc.design.springs = this.app.doc.design.springs.filter((l) => !parts.springs.has(l.id) && !parts.points.has(l.a) && !parts.points.has(l.b));
    for (const g of this.app.doc.design.gears.filter((x) => parts.gears.has(x.id) || parts.points.has(x.center))) this.removeGear(g.id);
    this.app.doc.design.points = this.app.doc.design.points.filter((p) => !parts.points.has(p.id));
    this.removeOrphans();
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.app.designChanged();
  }

  deletePart(sel: Selection | null) {
    if (!sel) return;
    this.app.doc.pushUndo();
    this.app.sfx('delete');
    this.removers[sel.kind](sel.id);
    this.removeOrphans();
    this.app.selModel.current = null;
    this.app.designChanged();
  }

  /**
   * Mass tool: on a joint, hang a mass there (or take it off again). In empty space, place a
   * free mass; on a gear, the new mass is a weight pinned to that gear.
   */
  toggleMass(w: Vec) {
    const pid = this.app.locate.joint(w);
    this.app.doc.pushUndo();
    this.app.sfx('mass');
    if (pid !== null) {
      const p = this.app.doc.design.points.find((q) => q.id === pid)!;
      p.mass = p.mass > 0 ? 0 : this.app.DEFAULT_MASS;
      this.removeOrphans();
      this.app.selModel.current = this.app.doc.design.points.some((q) => q.id === pid) ? { kind: 'point', id: pid } : null;
    } else {
      this.app.selModel.current = { kind: 'point', id: this.newJoint(this.app.snapper.point(w), 'free', this.app.DEFAULT_MASS) };
    }
    this.app.designChanged();
  }
}
