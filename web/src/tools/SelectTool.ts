/**
 * The Select tool: click a part to inspect it (clicking again in the same spot steps through what
 * is there), drag joints, a group or a ground waypoint (once the cursor has gone 0.3 cm; on the
 * grid with Alt / Option), or drag on empty space for a selection box.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import { Viewport } from '../app/Viewport';
import { partCount, partsInBox, type PartSet } from '../mechanics/fragment';
import { Messages } from '../ui/messages';
import { type Selection, toWorld, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { GroundEditor } from './GroundEditor';
import { inParts, type PartEditor } from './PartEditor';
import { PartLocator } from './PartLocator';
import type { Snapper } from './Snapper';
import type { Tool } from './Tool';

/** How far the cursor must go before a press becomes a move: 0.3 cm on screen (CSS px, 96 per inch). */
export const DRAG_START = (0.3 / 2.54) * 96;

/** What the Select tool needs from the rest of the app. */
export interface SelectToolApp {
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly editor: PartEditor;
  readonly groundEd: GroundEditor;
  readonly selModel: SelectionModel;
  readonly snapper: Snapper;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly renderInspector: () => void;
  readonly sfx: (c: Cue) => void;
  readonly viewport: Viewport;
}

/** The Select tool: picking, dragging and box selection. */
export class SelectTool implements Tool {
  /** A dragged joint, or (`group`) the parts chosen together, moved by the snapped mouse offset. */
  /**
   * A part being moved with the Select tool: a joint (id) or the parts chosen together (group).
   * It only starts moving once the cursor is 0.3 cm (DRAG_START px) from where it was pressed
   * (`live`), and then moves continuously by the cursor's travel since then (from `at` = where
   * the joint was), or on the grid with Alt / Option.
   */
  dragging: { id: number; pushed: boolean; downSp: Vec; downW: Vec; at: Vec; live: boolean; group?: { start: Vec; applied: Vec } } | null = null;
  /** The selection box being dragged in Select mode. */
  boxSel: { from: Vec; to: Vec; downAt: Vec } | null = null;
  /** Where the last select-mode click landed, and what was under it, to cycle through on clicking there again. */
  lastPick: { at: Vec; under: string } | null = null;

  constructor(private readonly app: SelectToolApp) {}

  /**
   * Move what is being dragged to follow the cursor at w: nothing until the cursor is DRAG_START
   * px from where it was pressed, then continuously by the cursor's travel, or on the grid in grid
   * mode (a joint lands on a grid point; a group moves by whole grid steps, keeping grid-aligned
   * parts on the grid; a waypoint's height lands on a grid line).
   */
  applyDrags(w: Vec, sp: Vec) {
    const started = (d: { downSp: Vec; live: boolean }) => d.live || (d.live = Math.hypot(sp[0] - d.downSp[0], sp[1] - d.downSp[1]) >= DRAG_START);
    const wd = this.app.groundEd.drag;
    if (wd && this.app.doc.design.ground && started(wd)) this.dragWaypoint(wd, w);
    if (!this.dragging || !started(this.dragging)) return;
    const travel: Vec = [w[0] - this.dragging.downW[0], w[1] - this.dragging.downW[1]]; // the cursor's travel
    if (this.dragging.group && this.app.selModel.multi) this.dragGroup(this.dragging, this.dragging.group, this.app.selModel.multi, travel);
    else if (!this.dragging.group) this.dragJoint(this.dragging, travel);
  }

  /** The first change of a drag is undone in one step. */
  private pushOnce(d: { pushed: boolean }) {
    if (d.pushed) return;
    this.app.doc.pushUndo();
    d.pushed = true;
  }

  /** A ground waypoint dragged up or down (its height on a grid line in grid mode). */
  private dragWaypoint(d: NonNullable<GroundEditor['drag']>, w: Vec) {
    const y0 = d.at + (w[1] - d.downW[1]);
    this.pushOnce(d);
    this.app.groundEd.setWaypointHeight(d.index, this.app.snapper.on() ? this.app.snapper.value(y0) : y0);
  }

  /** The parts chosen together moved by the travel (by whole grid steps in grid mode, keeping grid-aligned parts on the grid). */
  private dragGroup(d: NonNullable<SelectTool['dragging']>, g: { applied: Vec }, multi: PartSet, [tx, ty]: Vec) {
    const off: Vec = this.app.snapper.on() ? [this.app.snapper.value(tx), this.app.snapper.value(ty)] : [tx, ty];
    const [dx, dy] = [off[0] - g.applied[0], off[1] - g.applied[1]];
    if (!dx && !dy) return;
    this.pushOnce(d);
    for (const p of this.app.doc.design.points) if (multi.points.has(p.id)) [p.x, p.y] = [p.x + dx, p.y + dy];
    g.applied = off;
    this.app.designChanged({ keepInspector: true });
  }

  /** A joint moved from where it was by the travel (onto a grid point in grid mode); joints pinned on a gear centred here move with it. */
  private dragJoint(d: NonNullable<SelectTool['dragging']>, [tx, ty]: Vec) {
    const p = this.app.doc.design.points.find((pt) => pt.id === d.id);
    if (!p) return;
    const [x, y] = this.app.snapper.point([d.at[0] + tx, d.at[1] + ty]);
    if (x === p.x && y === p.y) return;
    this.pushOnce(d);
    this.app.editor.moveJoint(p.id, x - p.x, y - p.y);
    this.app.designChanged({ keepInspector: true });
  }

  press(w: Vec, sp: Vec) {
    // the selected ground's waypoints come first: grab one to drag it up or down
    const wp = this.app.groundEd.waypointAt(w);
    if (wp !== null) return this.grabWaypoint(wp, w, sp);
    const { choice, again } = this.pickAt(w, sp);
    if (choice === 'ground') return this.selectGround();
    this.app.groundEd.selected = null;
    const group = this.app.editor.liveGroup();
    if (choice && group && inParts(group, choice) && !again) {
      // drag the whole group
      this.dragging = { id: -1, pushed: false, downSp: sp, downW: w, at: w, live: false, group: { start: w, applied: [0, 0] } };
      return;
    }
    this.select(choice, w, sp);
  }

  private grabWaypoint(wp: number, w: Vec, sp: Vec) {
    this.app.groundEd.selected = { waypoint: wp };
    this.app.groundEd.drag = { index: wp, pushed: false, downSp: sp, downW: w, at: this.app.doc.design.ground!.points[wp][1], live: false };
    this.app.renderInspector();
  }

  /**
   * What a click at w picks: the top thing there, or (clicking again in the same place) the next
   * one under it, wrapping round; saying which of how many when there are several.
   */
  private pickAt(w: Vec, sp: Vec): { choice: Selection | 'ground' | null; again: boolean } {
    const under = this.app.locate.allAt(w);
    const key = under.map((x) => (x === 'ground' ? 'ground' : `${x.kind}:${x.id}`)).join(',');
    const again = this.sameSpot(sp, key);
    this.lastPick = { at: sp, under: key };
    const current = this.currentIn(under);
    const choice = under.length === 0 ? null : again && current >= 0 ? under[(current + 1) % under.length] : under[0];
    if (choice && under.length > 1) this.app.messages.notify(`${this.app.locate.pickName(choice)}: ${under.indexOf(choice) + 1} of ${under.length} here (click again in the same spot for the next).`);
    return { choice, again };
  }

  /** Whether a click at sp is in the same place as the last, with the same things under it (`under`). */
  private sameSpot(sp: Vec, under: string): boolean {
    const last = this.lastPick;
    return last !== null && last.under === under && Math.hypot(sp[0] - last.at[0], sp[1] - last.at[1]) < 6;
  }

  /** Where what is selected now is among the things `under` a click (−1: not there). */
  private currentIn(under: (Selection | 'ground')[]): number {
    const sel = this.app.selModel.current;
    if (this.app.groundEd.selected && !sel) return under.indexOf('ground');
    return under.findIndex((x) => x !== 'ground' && x.kind === sel?.kind && x.id === sel.id);
  }

  /** The ground itself selected, showing its waypoints. */
  private selectGround() {
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.app.groundEd.selected = { waypoint: null };
    this.app.sfx('select');
    this.app.renderInspector();
  }

  /** A part selected (a joint ready to drag), or in empty space a selection box started. */
  private select(hit: Selection | null, w: Vec, sp: Vec) {
    this.app.selModel.multi = null;
    if (hit && (hit.kind !== this.app.selModel.current?.kind || hit.id !== this.app.selModel.current.id)) this.app.sfx('select');
    this.app.selModel.current = hit;
    if (hit?.kind === 'point') this.dragging = { id: hit.id, pushed: false, downSp: sp, downW: w, at: this.app.locate.pos(hit.id), live: false };
    if (!hit) this.boxSel = { from: w, to: w, downAt: sp };
    this.app.renderInspector();
  }

  /** The selection box and what is dragged follow the mouse. */
  move(w: Vec, sp: Vec) {
    if (this.boxSel) this.boxSel.to = w;
    this.applyDrags(w, sp);
  }

  /** Let go: a drag ends, and a selection box chooses what is inside it. */
  release(sp: Vec) {
    if (this.dragging) {
      this.dragging = null;
      this.app.renderInspector();
    }
    if (this.boxSel) {
      const box = this.boxSel;
      this.boxSel = null;
      if (Math.hypot(sp[0] - box.downAt[0], sp[1] - box.downAt[1]) > 4) {
        const parts = partsInBox(this.app.doc.design, box.from, toWorld(this.app.viewport.view, sp));
        const only = partCount(parts) === 1 && parts.points.size === 1 ? [...parts.points][0] : null;
        if (only !== null) this.app.selModel.current = { kind: 'point', id: only };
        else this.app.selModel.multi = partCount(parts) ? parts : null;
        this.app.renderInspector();
      }
    }
  }
}
