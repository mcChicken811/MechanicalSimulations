/**
 * Input on the drawing: routes presses, moves and releases to what is under way (background
 * editing, setting the initial state, placing a copy, choosing a sensor), to the run (while it runs
 * or is paused) or to the tool in use; pans with the right or middle button and zooms with the
 * wheel; and the keyboard: tool keys, Space, R, Esc, Delete, undo, copy and paste.
 *
 * @module
 */
import { shortcutKey } from '../app/ChipKeyboard';
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import { allParts } from '../mechanics/fragment';
import type { CommandPalette } from '../panels/CommandPalette';
import type { GalleryController } from '../panels/GalleryController';
import type { ToolTag } from '../panels/ToolTag';
import type { BackgroundEditor } from '../background/bgeditor';
import type { Messages } from '../ui/messages';
import { dimensionAt, toWorld, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { ChipTool } from './ChipTool';
import type { ConstrainTool } from './ConstrainTool';
import type { DimensionTool } from './DimensionTool';
import type { DrawTool } from './DrawTool';
import type { DuplicatePlacement } from './DuplicatePlacement';
import type { GroundEditor } from './GroundEditor';
import type { InitialStateTool } from './InitialStateTool';
import type { JoinTool } from './JoinTool';
import type { PartEditor } from './PartEditor';
import type { PartLocator } from './PartLocator';
import type { PartTools } from './PartTools';
import type { RunTool } from './RunTool';
import type { SelectTool } from './SelectTool';
import type { Tool } from './Tool';
import type { ToolCursor, ToolIcon } from './ToolCursor';
import type { ToolName } from './types';
import type { WireTool } from './WireTool';

/** What input routing needs from the rest of the app. */
export interface ToolControllerApp {
  readonly bgEditor: BackgroundEditor;
  readonly chipTool: ChipTool;
  readonly wireTool: WireTool;
  readonly cancelSensorPick: () => void;
  readonly canvas: HTMLCanvasElement;
  readonly commands: CommandPalette;
  readonly constrainTool: ConstrainTool;
  /** Each tool's cursor on the drawing, and its toolbar icon, name and key. */
  readonly cursors: ToolCursor;
  readonly toolIcon: (t: ToolName) => ToolIcon | null;
  /** The tool's name shown beside the cursor when the tool changes. */
  readonly toolTag: ToolTag;
  readonly dimTool: DimensionTool;
  readonly doc: DesignDocument;
  readonly drawTool: DrawTool;
  readonly duplicator: DuplicatePlacement;
  readonly editor: PartEditor;
  readonly galleryCtl: GalleryController;
  readonly groundEd: GroundEditor;
  readonly initialTool: InitialStateTool;
  readonly joinTool: JoinTool;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly pickSensorAt: (w: Vec, sp: Vec) => void;
  readonly pidPick: { gear: number } | null;
  readonly refreshControls: () => void;
  readonly renderInspector: () => void;
  readonly saveProject: () => Promise<boolean>;
  readonly selModel: SelectionModel;
  readonly selectTool: SelectTool;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly partTools: PartTools;
  readonly runTool: RunTool;
  readonly togglePlay: () => void;
  readonly undo: () => void;
  readonly viewport: Viewport;
}

/** Routes pointer and key input to the tools. */
export class ToolController {
  /** The tool in use: Select at first, and what everything goes back to (Reset, an example, Esc). */
  tool: ToolName = 'select';
  lastPointer: { w: Vec; sp: Vec } | null = null;
  /** A middle- or right-button drag panning the view; a right press that does not move opens the search list. */
  panning: { last: Vec; start: Vec; right: boolean; moved: boolean } | null = null;
  mouseWorld: Vec;
  readonly toolKeys: Record<string, ToolName>;
  /** The canvas's cursor as last set (reading it back gives the browser's spelling). */
  private cursorSet = '';
  /** The tool before this task's first change, while its tag waits to be shown (null: none waiting). */
  private tagFrom: ToolName | null = null;

  /** Each tool by name (looked up when used: the tools are made after this). */
  private readonly byName: Record<ToolName, Tool> = {
    bar: { press: (w, sp) => this.app.drawTool.press('bar', w, sp) },
    rack: { press: (w, sp) => this.app.drawTool.press('rack', w, sp) },
    spring: { press: (w, sp) => this.app.drawTool.press('spring', w, sp) },
    gear: { press: (w, sp) => this.app.drawTool.press('gear', w, sp) },
    wheel: { press: (w, sp) => this.app.drawTool.press('wheel', w, sp) },
    propeller: { press: (w, sp) => this.app.drawTool.press('propeller', w, sp) },
    select: { press: (w, sp) => this.app.selectTool.press(w, sp) },
    initial: { press: (w, sp) => this.app.initialTool.pick(w, sp) },
    dimension: { press: (w, sp) => this.app.dimTool.press(w, sp) },
    join: { press: (w) => this.app.joinTool.press(w) },
    pin: { press: (w) => this.app.constrainTool.click(w) },
    slider: { press: (w) => this.app.constrainTool.click(w) },
    delete: { press: (w) => this.app.partTools.delete(w) },
    mass: { press: (w) => this.app.partTools.mass(w) },
    motor: { press: (w) => this.app.partTools.motor(w) },
    lever: { press: (w) => this.app.partTools.lever(w) },
    pid: { press: (w) => this.app.partTools.pid(w) },
    lockGear: { press: (w) => this.app.partTools.lockGear(w) },
    free: { press: (w) => this.app.partTools.free(w) },
    chip: { press: (w) => this.app.chipTool.press(w) },
    wire: { press: (w, sp) => this.app.wireTool.press(w, sp) },
  };

  /**
   * What is under way and takes a press before the tool does, in this order. A mode's press
   * returns false to let the press go on to the tool.
   */
  private readonly modes: { active: () => boolean; press: (w: Vec, sp: Vec) => boolean | void }[] = [
    // editing the background: presses move its images, nothing else
    { active: () => this.app.bgEditor.active, press: (_w, sp) => this.app.bgEditor.pointerDown(sp) },
    // setting the initial state: a click settles it
    { active: () => !this.app.session.sim && !!this.app.initialTool.active, press: () => this.app.initialTool.settle() },
    // a click elsewhere closes the initial state's menu (and may pick again)
    { active: () => !this.app.session.sim && !this.app.initialTool.menu.hidden, press: () => ((this.app.initialTool.menu.hidden = true), false) },
    // placing a copy
    { active: () => !this.app.session.sim && !!this.app.duplicator.active, press: () => this.app.duplicator.place() },
    // choosing what a PID controller measures, whatever the tool
    { active: () => !this.app.session.sim && !!this.app.pidPick, press: (w, sp) => this.app.pickSensorAt(w, sp) },
  ];

  constructor(private readonly app: ToolControllerApp) {
    this.mouseWorld = [0, 0];
    this.app.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.app.canvas.addEventListener('selectstart', (e) => e.preventDefault()); // the drawing is not text
    this.app.canvas.addEventListener('pointerdown', (e) => {
      // A selection left in a code editor would make Safari's right-click select from it across the page.
      window.getSelection()?.removeAllRanges();
      this.app.canvas.setPointerCapture(e.pointerId);
      const sp = this.screenOf(e);
      const w = toWorld(this.app.viewport.view, sp);
      this.mouseWorld = w;
      if (e.button === 1 || e.button === 2) {
        this.panning = { last: sp, start: sp, right: e.button === 2, moved: false };
        return;
      }
      if (e.button !== 0 || this.app.commands.palette.dismissedBy(e)) return; // a click that closed the search list does only that
      for (const m of this.modes) if (m.active() && m.press(w, sp) !== false) return;
      if (this.app.session.sim) {
        this.app.runTool.press(w, sp);
        return;
      }
    
      this.toolClick(w, sp);
    });
    this.app.canvas.addEventListener('pointermove', (e) => {
      const sp = this.screenOf(e);
      const w = toWorld(this.app.viewport.view, sp);
      this.mouseWorld = w;
      this.app.initialTool.mouseScreen = sp;
      if (this.app.bgEditor.active && this.app.bgEditor.pointerMove(sp)) return;
      if (this.panning) {
        // a right press is a click (the search list) until it moves a few pixels: then it pans
        if (!this.panning.moved) {
          if (Math.hypot(sp[0] - this.panning.start[0], sp[1] - this.panning.start[1]) < 4) return;
          this.panning.moved = true;
          this.app.commands.palette.close();
        }
        this.app.viewport.view.ox += sp[0] - this.panning.last[0];
        this.app.viewport.view.oy += sp[1] - this.panning.last[1];
        this.panning.last = sp;
        return;
      }
      if (this.app.initialTool.active && !this.app.session.sim) this.app.initialTool.chase(w);
      this.app.drawTool.move(w);
      this.lastPointer = { w, sp };
      this.app.selectTool.move(w, sp);
      this.app.dimTool.drag(w, sp);
      this.app.constrainTool.move(w);
      this.app.selModel.hover = this.app.selectTool.dragging || this.app.runTool.grab ? this.app.selModel.hover : this.app.locate.at(w);
      this.updateCursor();
    });
    this.app.canvas.addEventListener('pointerup', (e) => {
      const sp = this.screenOf(e);
      if (this.app.bgEditor.active) this.app.bgEditor.pointerUp();
      this.app.dimTool.release();
      this.app.groundEd.release();
      if (this.panning) {
        const click = this.panning.right && !this.panning.moved;
        const at = this.panning.start;
        this.panning = null;
        if (click) this.app.commands.open(e.clientX, e.clientY, at); // right-click: the search list, here (a part's own, on a part)
        return;
      }
      this.app.drawTool.release(sp);
      this.app.selectTool.release(sp);
      this.app.runTool.release(sp);
    });
    this.app.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const sp = this.screenOf(e);
        const [wx, wy] = toWorld(this.app.viewport.view, sp);
        this.app.viewport.view.scale = Math.min(20000, Math.max(25, this.app.viewport.view.scale * Math.exp(-e.deltaY * 0.0015)));
        this.app.viewport.view.ox = sp[0] - wx * this.app.viewport.view.scale;
        this.app.viewport.view.oy = sp[1] + wy * this.app.viewport.view.scale;
      },
      { passive: false },
    );
    this.toolKeys = { v: 'select', i: 'initial', u: 'dimension', b: 'bar', k: 'rack', s: 'spring', g: 'gear', w: 'wheel', p: 'propeller', m: 'mass', l: 'lockGear', o: 'motor', e: 'lever', c: 'pid', j: 'join', f: 'pin', x: 'slider', n: 'free', d: 'delete', h: 'chip', t: 'wire' };
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, select, textarea, [data-own-keys]')) return; // (an editor's keys are its own)
      if (this.app.galleryCtl.gallery.isOpen || document.querySelector('.dialog-backdrop')) return; // the gallery and dialogs have their own keys
      if (this.app.bgEditor.active) {
        if (this.app.bgEditor.key(e)) e.preventDefault(); // Esc leaves, Delete removes the chosen image
        if (e.key !== ' ') return; // (Space still plays: the parallax shows on a moving view too)
      }
      const k = shortcutKey(e).toLowerCase(); // (with Option, the physical key: the shortcuts while the keys go to the chips)
      if ((e.metaKey || e.ctrlKey) && k === 'z') {
        e.preventDefault();
        this.app.undo();
      } else if (k === ' ') {
        e.preventDefault();
        this.app.togglePlay();
      } else if (k === 'r') {
        if (this.app.session.sim) this.app.sfx('reset');
        this.app.session.stop();
      } else if ((e.metaKey || e.ctrlKey) && (k === 'c' || k === 'x') && !this.app.session.sim) {
        if (window.getSelection()?.toString()) return; // copying text from the page, e.g. the equations
        if (!this.app.editor.copy()) return;
        e.preventDefault();
        if (k === 'x') this.app.editor.deleteParts(this.app.editor.currentParts()!);
      } else if ((e.metaKey || e.ctrlKey) && k === 'd') {
        e.preventDefault(); // not the browser's bookmark
        if (!this.app.session.sim && !this.app.duplicator.start()) this.app.messages.notify('Select something to duplicate first (click a part, or drag a box around several).');
      } else if ((e.metaKey || e.ctrlKey) && k === 'v' && !this.app.session.sim) {
        e.preventDefault();
        this.app.editor.paste();
      } else if ((e.metaKey || e.ctrlKey) && k === 's') {
        e.preventDefault(); // not the browser's Save Page
        void this.app.saveProject();
      } else if ((e.metaKey || e.ctrlKey) && k === 'a' && !this.app.session.sim) {
        e.preventDefault();
        this.setTool('select');
        this.app.selModel.current = null;
        this.app.selModel.multi = allParts(this.app.doc.design);
        this.app.renderInspector();
      } else if (k === 'enter' && this.app.constrainTool.active?.ends) {
        this.app.constrainTool.finishSlider(); // the ends chosen so far; none makes an unlimited rail
      } else if ((k === 'delete' || k === 'backspace') && !this.app.session.sim && this.app.groundEd.selected?.waypoint != null && this.app.doc.design.ground && !this.app.selModel.current) {
        // remove the selected waypoint (a ground needs at least two)
        if (this.app.doc.design.ground.points.length > 2) {
          this.app.doc.pushUndo();
          this.app.doc.design.ground.points.splice(this.app.groundEd.selected.waypoint, 1);
          this.app.groundEd.selected = { waypoint: null };
          this.app.groundEd.changed();
          this.app.renderInspector();
        } else this.app.messages.notify('The ground needs at least two waypoints.');
      } else if (k === 'escape') {
        // Esc cancels what is under way; with nothing under way, it goes back to the Select tool
        const underway = !!(this.app.initialTool.active || !this.app.initialTool.menu.hidden || this.app.duplicator.active || this.app.pidPick || this.app.drawTool.drawing || this.app.constrainTool.active || this.app.joinTool.first || this.app.selectTool.boxSel || this.app.wireTool.from !== null);
        if (!underway && this.tool !== 'select' && !this.app.session.sim) this.setTool('select');
        if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
        if (this.app.duplicator.active) this.app.duplicator.cancel();
        if (this.app.pidPick) this.app.cancelSensorPick();
        this.app.wireTool.cancel();
        this.app.drawTool.drawing = null;
        this.app.constrainTool.active = null;
        this.app.groundEd.selected = null;
        this.app.selModel.current = null;
        this.app.selModel.multi = null;
        this.app.selectTool.boxSel = null;
        this.app.renderInspector();
      } else if ((k === 'delete' || k === 'backspace') && !this.app.session.sim) {
        const group = this.app.editor.liveGroup();
        if (group && !this.app.selModel.current) this.app.editor.deleteParts(group);
        else this.app.editor.deletePart(this.app.selModel.current);
      } else if (this.toolKeys[k] && !this.app.session.sim && !e.metaKey && !e.ctrlKey) {
        this.setTool(this.toolKeys[k]);
      }
    });
  }

  /** Set the drawing's cursor for what the pointer would do now: the tool's own while editing. */
  updateCursor() {
    const c = this.cursorNow();
    if (c === this.cursorSet) return;
    this.cursorSet = c;
    this.app.canvas.style.cursor = c;
  }

  private cursorNow(): string {
    const { session, runTool, selModel, dimTool, duplicator } = this.app;
    if (session.sim) return runTool.grab ? 'grabbing' : selModel.hover?.kind === 'spring' ? 'pointer' : selModel.hover ? 'grab' : 'default';
    if (duplicator.active) return 'copy';
    if (this.tool === 'dimension' && this.lastPointer && (dimTool.pressing?.live || (dimTool.digits() !== null && dimensionAt(this.app.viewport.view, dimTool.scene(), this.lastPointer.sp) !== null))) return 'move';
    return this.app.cursors.of(this.tool);
  }

  screenOf(e: PointerEvent | WheelEvent): Vec {
    return [e.offsetX, e.offsetY];
  }

  /** What a click with the current tool does at w (screen point sp), editing; also run by the right-click list's actions on a part. */
  toolClick(w: Vec, sp: Vec) {
    this.byName[this.tool].press(w, sp);
  }

  setTool(t: ToolName) {
    if (this.app.pidPick) this.app.cancelSensorPick();
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.duplicator.active = null;
    this.app.constrainTool.active = null;
    this.app.groundEd.selected = null;
    if (t !== 'select') this.app.selModel.multi = null;
    if (this.tagFrom === null && t !== this.tool) {
      // shown once the task is done, if the tool is still another (the right-click list uses one and goes back)
      this.tagFrom = this.tool;
      queueMicrotask(() => {
        const from = this.tagFrom;
        this.tagFrom = null;
        const icon = this.app.toolIcon(this.tool);
        if (this.tool !== from && icon) this.app.toolTag.show(icon.label, icon.key);
      });
    }
    this.tool = t;
    this.updateCursor();
    this.app.joinTool.first = null;
    this.app.wireTool.cancel();
    this.app.drawTool.drawing = null;
    this.app.refreshControls();
  }
}
