/**
 * Dimensions: the Dimension tool shows a part's length, radius or position on the drawing, and
 * its dimension can be dragged as in CAD. Show dimensions (remembered apart for editing and
 * running), and the decimals: two, three with Alt / Option, one with Shift.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import type { DDimension } from '../mechanics/model';
import { $ } from '../ui/dom';
import type { Messages } from '../ui/messages';
import { dimensionAt, dimNormal, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { PartLocator } from './PartLocator';
import { DRAG_START } from './SelectTool';
import type { Snapper } from './Snapper';

// Dimensions show by default while editing and not while running; each choice is remembered.
export const DIMS_KEY = 'linkage-lab-dimensions';

/** What dimensions need from the rest of the app. */
export interface DimensionToolApp {
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly refreshControls: () => void;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly snapper: Snapper;
  readonly viewport: Viewport;
}

/** The Dimension tool, dragging dimensions, and whether and how they show. */
export class DimensionTool {
  readonly shown: { edit: boolean; play: boolean };
  readonly box: HTMLInputElement;
  shiftHeld: boolean = false;
  /**
   * A press with the Dimension tool: on a dimension (its line or text) or on a part. Let go
   * without moving and it shows or hides that part's dimension; drag (past DRAG_START) and the
   * dimension follows the cursor (made first if it was not shown), as in CAD: a length's line
   * slides nearer or farther, on either side; a radius swings round with its text out along it;
   * a position label moves beside its joint.
   */
  pressing: { target: DDimension; downSp: Vec; live: boolean } | null = null;

  constructor(private readonly app: DimensionToolApp) {
    this.shown = (() => {
      try {
        return { edit: true, play: false, ...JSON.parse(localStorage.getItem(DIMS_KEY) ?? '{}') };
      } catch {
        return { edit: true, play: false };
      }
    })();
    this.box = $<HTMLInputElement>('#dims');
    this.box.addEventListener('change', () => {
      this.shown[this.app.session.sim ? 'play' : 'edit'] = this.box.checked;
      localStorage.setItem(DIMS_KEY, JSON.stringify(this.shown));
    });
    for (const ev of ['keydown', 'keyup'] as const) window.addEventListener(ev, (e) => e.key === 'Shift' && (this.shiftHeld = ev === 'keydown'));
    window.addEventListener('blur', () => (this.shiftHeld = false));
    for (const ev of ['pointerdown', 'pointermove'] as const) window.addEventListener(ev, (e) => (this.shiftHeld = e.shiftKey), { capture: true });
  }

  /** Decimals for dimensions: 2, 3 with Alt / Option, 1 with Shift; null when they are hidden. */
  digits() {
    return ((this.app.session.sim ? this.shown.play : this.shown.edit) && this.app.doc.design.dimensions?.length ? (this.shiftHeld ? 1 : this.app.snapper.altHeld ? 3 : 2) : null);
  }

  scene() {
    return ({ design: this.app.doc.design, pos: this.app.locate.pos.bind(this.app.locate), gearAngle: this.app.locate.gearAngle.bind(this.app.locate) });
  }

  press(w: Vec, sp: Vec) {
    const k = this.digits() !== null ? dimensionAt(this.app.viewport.view, this.scene(), sp) : null;
    if (k !== null) {
      const d = this.app.doc.design.dimensions![k];
      this.pressing = { target: { kind: d.kind, id: d.id }, downSp: sp, live: false };
      return;
    }
    const hit = this.app.locate.at(w);
    if (!hit || hit.kind === 'lever' || hit.kind === 'pid' || hit.kind === 'chip' || hit.kind === 'wire') return;
    this.pressing = { target: { kind: hit.kind, id: hit.id }, downSp: sp, live: false };
  }

  /** Drag the pressed dimension so it passes through w. */
  drag(w: Vec, sp: Vec) {
    if (!this.pressing) return;
    if (!this.pressing.live) {
      if (Math.hypot(sp[0] - this.pressing.downSp[0], sp[1] - this.pressing.downSp[1]) < DRAG_START) return;
      this.startDrag(this.pressing);
    }
    const t = this.pressing.target;
    const d = this.app.doc.design.dimensions?.find((x) => x.kind === t.kind && x.id === t.id);
    if (d) this.moveTo(d, w);
    this.app.doc.saveSoon();
  }

  /** A drag begins: a dimension not shown is dragged out, and dragging one shows them all. */
  private startDrag(pr: NonNullable<DimensionTool['pressing']>) {
    pr.live = true;
    this.app.doc.pushUndo();
    const t = pr.target;
    const list = (this.app.doc.design.dimensions ??= []);
    if (!list.some((x) => x.kind === t.kind && x.id === t.id)) {
      list.push({ kind: t.kind, id: t.id });
      this.app.sfx('tick');
    }
    if (this.shown.edit) return;
    this.shown.edit = true;
    localStorage.setItem(DIMS_KEY, JSON.stringify(this.shown));
    this.app.refreshControls();
  }

  /** A dimension through w: a length's line offset from its part, a radius's angle and text distance, a position's label. */
  private moveTo(d: DDimension, w: Vec) {
    if (d.kind === 'link' || d.kind === 'spring') this.moveLength(d, w);
    else if (d.kind === 'gear') this.moveRadius(d, w);
    else {
      const p = this.app.locate.pos(d.id);
      [d.dx, d.dy] = [+(w[0] - p[0]).toFixed(5), +(w[1] - p[1]).toFixed(5)];
    }
  }

  /** A length's line through w: its offset from the bar or spring, square to it. */
  private moveLength(d: DDimension, w: Vec) {
    const design = this.app.doc.design;
    const seg = (d.kind === 'link' ? design.links : design.springs).find((x) => x.id === d.id);
    if (!seg) return;
    const [pa, pb] = [this.app.locate.pos(seg.a), this.app.locate.pos(seg.b)];
    const n = dimNormal(pa, pb);
    d.offset = +((w[0] - pa[0]) * n[0] + (w[1] - pa[1]) * n[1]).toFixed(5);
  }

  /** A radius's text at w: its angle and distance from the gear's centre. */
  private moveRadius(d: DDimension, w: Vec) {
    const g = this.app.doc.design.gears.find((x) => x.id === d.id);
    if (!g) return;
    const c = this.app.locate.pos(g.center);
    d.angle = +Math.atan2(w[1] - c[1], w[0] - c[0]).toFixed(5);
    d.dist = +Math.hypot(w[0] - c[0], w[1] - c[1]).toFixed(5);
  }

  /** Let go: a click (no drag) shows or hides the pressed part's dimension. */
  release() {
    const pr = this.pressing;
    this.pressing = null;
    if (!pr || pr.live) return;
    this.toggle(pr.target);
  }

  /** Show or hide a part's dimension. */
  toggle(hit: { kind: DDimension['kind']; id: number }) {
    const kind = hit.kind;
    this.app.doc.pushUndo();
    const list = (this.app.doc.design.dimensions ??= []);
    const i = list.findIndex((x) => x.kind === kind && x.id === hit.id);
    if (i >= 0) list.splice(i, 1);
    else list.push({ kind, id: hit.id });
    if (!list.length) delete this.app.doc.design.dimensions;
    this.app.sfx(i >= 0 ? 'free' : 'tick');
    if (i < 0 && !this.shown.edit) this.app.messages.notify('Dimensions are hidden: tick Show dimensions to see them.');
    this.app.designChanged();
  }
}
