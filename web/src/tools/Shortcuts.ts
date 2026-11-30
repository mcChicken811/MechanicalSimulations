/**
 * The keyboard on the drawing: an ordered list of shortcuts, each with when it applies and what it
 * does; the first that applies to a key runs (undo, play, reset, copy and cut, duplicate, paste,
 * save, select all, finishing a rail, removing a waypoint, Esc, Delete, then the tool keys).
 *
 * @module
 */
import { shortcutKey } from '../app/ChipKeyboard';
import { allParts } from '../mechanics/fragment';
import type { ToolControllerApp } from './ToolController';
import type { ToolName } from './types';

interface Shortcut {
  applies: (k: string, e: KeyboardEvent) => boolean;
  run: (k: string, e: KeyboardEvent) => void;
}

/** What the shortcuts need of the input routing: the tool keys, the tool in use, and changing it. */
export interface ToolSwitch {
  readonly toolKeys: Record<string, ToolName>;
  readonly tool: ToolName;
  setTool(t: ToolName): void;
}

const command = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

export class Shortcuts {
  private readonly list: Shortcut[];

  constructor(
    private readonly app: ToolControllerApp,
    private readonly tools: ToolSwitch,
  ) {
    const editing = () => !this.app.session.sim;
    const deleting = (k: string) => (k === 'delete' || k === 'backspace') && editing();
    this.list = [
      { applies: (k, e) => command(e) && k === 'z', run: (_, e) => (e.preventDefault(), this.app.undo()) },
      { applies: (k) => k === ' ', run: (_, e) => (e.preventDefault(), this.app.togglePlay()) },
      { applies: (k) => k === 'r', run: () => this.reset() },
      { applies: (k, e) => command(e) && (k === 'c' || k === 'x') && editing(), run: (k, e) => this.copy(k === 'x', e) },
      { applies: (k, e) => command(e) && k === 'd', run: (_, e) => this.duplicate(e) },
      { applies: (k, e) => command(e) && k === 'v' && editing(), run: (_, e) => (e.preventDefault(), this.app.editor.paste()) },
      { applies: (k, e) => command(e) && k === 's', run: (_, e) => (e.preventDefault(), void this.app.saveProject()) }, // (not the browser's Save Page)
      { applies: (k, e) => command(e) && k === 'a' && editing(), run: (_, e) => this.selectAll(e) },
      { applies: (k) => k === 'enter' && !!this.app.constrainTool.active?.ends, run: () => this.app.constrainTool.finishSlider() }, // the ends chosen so far; none makes an unlimited rail
      { applies: (k) => deleting(k) && this.waypointChosen(), run: () => this.deleteWaypoint() },
      { applies: (k) => k === 'escape', run: () => this.escape() },
      { applies: (k) => deleting(k), run: () => this.deleteSelection() },
      { applies: (k, e) => !!this.tools.toolKeys[k] && editing() && !command(e), run: (k) => this.tools.setTool(this.tools.toolKeys[k]) },
    ];
  }

  /** A key on the page: the first shortcut that applies to it, unless a field, an editor, the gallery or a dialog has the keys (or the background editor took it); false then. */
  handle(e: KeyboardEvent): boolean {
    if (this.fieldHas(e)) return false;
    if (this.app.galleryCtl.gallery.isOpen || document.querySelector('.dialog-backdrop')) return false; // the gallery and dialogs have their own keys
    if (this.app.bgEditor.active) {
      if (this.app.bgEditor.key(e)) e.preventDefault(); // Esc leaves, Delete removes the chosen image
      if (e.key !== ' ') return false; // (Space still plays: the parallax shows on a moving view too)
    }
    const k = shortcutKey(e).toLowerCase(); // (with Option, the physical key: the shortcuts while the keys go to the chips)
    this.list.find((x) => x.applies(k, e))?.run(k, e);
    return true;
  }

  /** Whether a field or an editor has the key: an editor (its own keys), or a field but for Ctrl/⌘ S, which takes what is in it and saves. */
  private fieldHas(e: KeyboardEvent): boolean {
    const at = e.target as HTMLElement;
    if (at.closest('[data-own-keys]')) return true;
    const field = at.closest<HTMLElement>('input, select, textarea');
    if (!field) return false;
    if (!command(e) || e.key.toLowerCase() !== 's' || this.app.galleryCtl.gallery.isOpen || document.querySelector('.dialog-backdrop')) return true;
    field.blur();
    return false;
  }

  private reset() {
    if (this.app.session.sim) this.app.sfx('reset');
    this.app.session.stop();
  }

  /** Copy (or cut) the parts chosen; not while text on the page is selected, as when copying the equations. */
  private copy(cut: boolean, e: KeyboardEvent) {
    if (window.getSelection()?.toString() || !this.app.editor.copy()) return;
    e.preventDefault();
    if (cut) this.app.editor.deleteParts(this.app.editor.currentParts()!);
  }

  private duplicate(e: KeyboardEvent) {
    e.preventDefault(); // not the browser's bookmark
    if (!this.app.session.sim && !this.app.duplicator.start()) this.app.messages.notify('Select something to duplicate first (click a part, or drag a box around several).');
  }

  private selectAll(e: KeyboardEvent) {
    e.preventDefault();
    this.tools.setTool('select');
    this.app.selModel.current = null;
    this.app.selModel.multi = allParts(this.app.doc.design);
    this.app.renderInspector();
  }

  /** A ground waypoint chosen, with no part selected. */
  private waypointChosen(): boolean {
    return this.app.groundEd.selected?.waypoint != null && !!this.app.doc.design.ground && !this.app.selModel.current;
  }

  /** Remove the chosen waypoint (a ground needs at least two). */
  private deleteWaypoint() {
    const ground = this.app.doc.design.ground!;
    if (ground.points.length <= 2) return this.app.messages.notify('The ground needs at least two waypoints.');
    this.app.doc.pushUndo();
    ground.points.splice(this.app.groundEd.selected!.waypoint!, 1);
    this.app.groundEd.selected = { waypoint: null };
    this.app.groundEd.changed();
    this.app.renderInspector();
  }

  /** Whether something is under way that Esc cancels. */
  private underway(): boolean {
    const a = this.app;
    return !!(a.initialTool.active || !a.initialTool.menu.hidden || a.duplicator.active || a.pidPick || a.follower.picking || a.drawTool.drawing || a.constrainTool.active || a.joinTool.first || a.selectTool.boxSel || a.wireTool.from !== null);
  }

  /** Esc cancels what is under way; with nothing under way, it goes back to the Select tool. Either way the selection goes. */
  private escape() {
    const a = this.app;
    if (!this.underway() && this.tools.tool !== 'select' && !a.session.sim) this.tools.setTool('select');
    if (a.initialTool.active || !a.initialTool.menu.hidden) a.initialTool.cancel();
    if (a.duplicator.active) a.duplicator.cancel();
    if (a.pidPick) a.cancelSensorPick();
    if (a.follower.picking) a.follower.cancelPick();
    a.wireTool.cancel();
    a.joinTool.first = null;
    a.drawTool.drawing = null;
    a.constrainTool.active = null;
    a.groundEd.selected = null;
    a.selModel.current = null;
    a.selModel.multi = null;
    a.selectTool.boxSel = null;
    a.renderInspector();
  }

  /** Delete the parts chosen together (the selection among them aside), or the selected part. */
  private deleteSelection() {
    const group = this.app.editor.liveGroup();
    if (group && !this.app.selModel.current) this.app.editor.deleteParts(group);
    else this.app.editor.deletePart(this.app.selModel.current);
  }
}
