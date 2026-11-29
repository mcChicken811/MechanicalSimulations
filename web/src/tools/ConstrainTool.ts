/**
 * The Pin and Slider tools, in steps, and Free joint. Pin: a joint, then the body it is pinned
 * onto (or the ground). Slider: a joint, the body its rail is on (or the ground), the rail's
 * direction (15° steps, and the bar's own direction when close), then where the rail ends on
 * each side (Enter for none).
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { Viewport } from '../app/Viewport';
import { bodyName, clearConstraint, type DBodyRef, type DPoint, pointLabel } from '../mechanics/model';
import type { Messages } from '../ui/messages';
import { gridStep, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { PartLocator } from './PartLocator';
import type { Snapper } from './Snapper';
import type { ToolName } from './types';

/** What pinning and rails need from the rest of the app. */
export interface ConstrainToolApp {
  readonly bodyAt: (w: Vec) => DBodyRef | null;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly refreshControls: () => void;
  readonly selModel: SelectionModel;
  readonly sfx: (c: Cue) => void;
  readonly snapper: Snapper;
  readonly tool: ToolName;
  readonly viewport: Viewport;
}

/** A direction in degrees, folded to [0, 180). */
const fold = (a: number) => ((a % 180) + 180) % 180;

/**
 * A rail's stops from the ends chosen (m along it from the joint): both, or one on its side. The
 * joint must start inside its range: an end on the far side moves to the joint.
 */
function stopsOf(ends: number[]): { min: number | null; max: number | null } {
  let [lo, hi] = ends.length === 2 ? [Math.min(...ends), Math.max(...ends)] : ends[0] < 0 ? [ends[0], null] : [null, ends[0]];
  if (lo !== null && lo > 0) lo = 0;
  if (hi !== null && hi < 0) hi = 0;
  return { min: lo, max: hi };
}

/** The Pin and Slider tools: the step under way, and putting constraints on joints. */
export class ConstrainTool {
  /**
   * The Pin and Slider tools work in steps: the joint, then the body (or the ground), then for a
   * rail its direction.
   */
  active: { tool: 'pin' | 'slider'; joint: number; body?: DBodyRef | null; angle: number; ends?: number[] } | null = null;

  constructor(private readonly app: ConstrainToolApp) {}

  /** The hint bar while placing a pin or a rail. */
  hint(): string {
    const c = this.active!;
    const j = pointLabel(c.joint);
    if (c.body === undefined)
      return c.tool === 'pin'
        ? `Now click the bar, rack or gear to pin joint ${j} on, or empty space to pin it to the ground (joint ${j} again frees it).`
        : `Now click the body joint ${j} slides on, or empty space for a ground rail (joint ${j} again frees it).`;
    if (!c.ends) return `Move the mouse to set the direction of the rail ${c.body ? `on ${bodyName(this.app.doc.design, c.body)}` : 'on the ground'} (snaps to 15° and to the bar), then click. Esc cancels.`;
    return c.ends.length === 0
      ? `Click where the rail ends on one side, then on the other. Enter for a rail without ends.`
      : `Click where the rail ends on the other side. Enter for a stop on one side only.`;
  }

  /** Distance (m) along the rail being placed from its joint to the mouse, snapped like the grid. */
  railTravel(w: Vec): number {
    const c = this.active!;
    const p = this.app.doc.design.points.find((pt) => pt.id === c.joint)!;
    const a = (c.angle * Math.PI) / 180;
    const t = (w[0] - p.x) * Math.cos(a) + (w[1] - p.y) * Math.sin(a);
    return +(this.app.snapper.on() ? Math.round(t / (gridStep(this.app.viewport.view) / 2)) * (gridStep(this.app.viewport.view) / 2) : t).toFixed(4);
  }

  /** Put the joint on the rail being placed, with stops at the ends chosen (none, one or two). */
  finishSlider() {
    const c = this.active!;
    const p = this.app.doc.design.points.find((pt) => pt.id === c.joint);
    this.active = null;
    if (!p) return;
    this.app.doc.pushUndo();
    this.app.sfx('pin');
    clearConstraint(p);
    p.slide = { on: c.body ?? null, angle: c.angle };
    const ends = c.ends ?? [];
    if (ends.length) p.slide.range = { ...stopsOf(ends), restitution: 0.2 };
    if (ends.length === 2 && (Math.min(...ends) > 0 || Math.max(...ends) < 0)) this.app.messages.notify(`Both ends were on one side of joint ${pointLabel(p.id)}, so the nearer end is at the joint.`);
    this.app.designChanged();
    this.app.refreshControls();
  }

  /** Remove a joint's constraint (the Free joint tool). */
  freeJoint(id: number) {
    const p = this.app.doc.design.points.find((pt) => pt.id === id);
    if (!p) return;
    this.app.doc.pushUndo();
    this.app.sfx('free');
    clearConstraint(p);
    this.app.selModel.current = { kind: 'point', id };
    this.app.designChanged();
  }

  /** Whether a body already carries the joint (a bar ending at it, the gear it sits on). */
  carries(ref: DBodyRef, pid: number): boolean {
    const p = this.app.doc.design.points.find((pt) => pt.id === pid);
    if (ref.kind === 'link') return this.app.doc.design.links.some((l) => l.id === ref.id && (l.a === pid || l.b === pid));
    if (ref.kind === 'motor') return this.app.doc.design.gears.some((g) => g.id === ref.id && g.center === pid); // on its axle already
    return this.app.doc.design.gears.some((g) => g.id === ref.id && g.center === pid) || p?.gear === ref.id;
  }

  /** The rail direction (degrees) towards the mouse, snapped to 15° steps or to the body's own bar. */
  railAngle(joint: number, w: Vec, body: DBodyRef | null | undefined): number {
    const p = this.app.doc.design.points.find((pt) => pt.id === joint)!;
    const raw = (Math.atan2(w[1] - p.y, w[0] - p.x) * 180) / Math.PI;
    return (body?.kind === 'link' ? this.alongBar(body.id, raw) : null) ?? fold(Math.round(raw / 15) * 15);
  }

  /** A direction within 6° of a bar's own, or square to it: that direction (null if neither, or the bar is gone). */
  private alongBar(id: number, raw: number): number | null {
    const d = this.app.doc.design;
    const l = d.links.find((x) => x.id === id);
    const [a, b] = l ? [d.points.find((q) => q.id === l.a), d.points.find((q) => q.id === l.b)] : [undefined, undefined];
    if (!a || !b) return null;
    const along = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const diff = (x: number, y: number) => Math.min(Math.abs(fold(x) - fold(y)), 180 - Math.abs(fold(x) - fold(y)));
    const c = [along, along + 90].find((x) => diff(raw, x) < 6);
    return c === undefined ? null : +fold(c).toFixed(2);
  }

  /** One click of the Pin or Slider tool: the joint, then the body (or the ground), then for a rail its direction and ends. */
  click(w: Vec) {
    const t = this.app.tool as 'pin' | 'slider';
    if (!this.active) return this.chooseJoint(t, w);
    const p = this.app.doc.design.points.find((pt) => pt.id === this.active!.joint);
    if (!p) this.active = null;
    else if (this.active.body === undefined) this.chooseBody(t, p, w);
    else if (!this.active.ends) this.setDirection(p, w);
    else this.addEnd(w);
  }

  /** Step 1: the joint. */
  private chooseJoint(t: 'pin' | 'slider', w: Vec) {
    const pid = this.app.locate.joint(w);
    if (pid === null) return;
    this.active = { tool: t, joint: pid, angle: 0 };
    this.app.selModel.current = { kind: 'point', id: pid };
    this.app.refreshControls();
  }

  /** Step 2: the body, or the ground (empty space); the joint again frees it (or just cancels). A pin is then done. */
  private chooseBody(t: 'pin' | 'slider', p: DPoint, w: Vec) {
    if (this.app.locate.joint(w) === p.id) return this.again(p);
    const body = this.app.bodyAt(w);
    if (body && this.carries(body, p.id)) return this.app.messages.notify(`Joint ${pointLabel(p.id)} already moves with ${bodyName(this.app.doc.design, body)}. Pick another body, or empty space for the ground.`);
    if (t === 'pin') return this.pin(p, body);
    this.active!.body = body ? { ...body } : null;
    this.active!.angle = this.railAngle(p.id, w, this.active!.body);
    this.app.refreshControls();
  }

  /** The joint clicked again: freed if it was held, else nothing done. */
  private again(p: DPoint) {
    const constrained = p.kind !== 'free' || p.gear !== undefined || p.pin || p.slide;
    this.active = null;
    if (constrained) this.freeJoint(p.id);
    else this.app.refreshControls();
  }

  /** The joint pinned to the ground (no body), onto a gear, or onto a bar or housing. */
  private pin(p: DPoint, body: DBodyRef | null) {
    this.app.doc.pushUndo();
    clearConstraint(p);
    if (!body) p.kind = 'fixed';
    else if (body.kind === 'gear') p.gear = body.id;
    else p.pin = { ...body };
    this.app.sfx('pin');
    this.active = null;
    this.app.designChanged();
    this.app.refreshControls();
  }

  /** Step 3 (slider): the direction; then the two ends of its range. */
  private setDirection(p: DPoint, w: Vec) {
    this.active!.angle = this.railAngle(p.id, w, this.active!.body);
    this.active!.ends = [];
    this.app.refreshControls();
  }

  /** Steps 4 and 5: where the rail ends on one side, then the other. */
  private addEnd(w: Vec) {
    this.active!.ends!.push(this.railTravel(w));
    if (this.active!.ends!.length === 2) this.finishSlider();
    else this.app.refreshControls();
  }

  /** A rail's direction follows the mouse until it is set. */
  move(w: Vec) {
    if (this.active && this.active.body !== undefined && !this.active.ends) this.active.angle = this.railAngle(this.active.joint, w, this.active.body);
  }
}
