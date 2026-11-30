/**
 * Input on the drawing: routes presses, moves and releases to what is under way (background
 * editing, setting the initial state, placing a copy, choosing a sensor), to the run (while it runs
 * or is paused) or to the tool in use; pans with the right or middle button and zooms with the
 * wheel; and the keyboard: tool keys, Space, R, Esc, Delete, undo, copy and paste.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { Follower } from '../app/Follower';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import type { CommandPalette } from '../panels/CommandPalette';
import type { GalleryController } from '../panels/GalleryController';
import type { BackgroundEditor } from '../background/bgeditor';
import type { Messages } from '../ui/messages';
import { toWorld, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { ChipTool } from './ChipTool';
import type { CursorForm } from '../panels/cursor/cursorArt';
import type { ConstrainTool } from './ConstrainTool';
import type { CursorPolicy } from './CursorPolicy';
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
import { Shortcuts } from './Shortcuts';
import type { Tool } from './Tool';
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
  /** The drawing's cursor, set here to the form `cursorPolicy` gives for what a press would do. */
  readonly cursor: { set(form: CursorForm): void };
  readonly cursorPolicy: CursorPolicy;
  readonly dimTool: DimensionTool;
  readonly doc: DesignDocument;
  readonly drawTool: DrawTool;
  readonly duplicator: DuplicatePlacement;
  readonly editor: PartEditor;
  readonly follower: Follower;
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
    // choosing what the view follows, whatever the tool, editing or running
    { active: () => this.app.follower.picking, press: (w) => this.app.follower.pickAt(w) },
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
        this.updateCursor(); // (a part grabbed)
        return;
      }
    
      this.toolClick(w, sp);
      this.updateCursor();
    });
    this.app.canvas.addEventListener('pointermove', (e) => {
      const sp = this.screenOf(e);
      const w = toWorld(this.app.viewport.view, sp);
      this.mouseWorld = w;
      this.app.initialTool.mouseScreen = sp;
      if (this.app.bgEditor.active && this.app.bgEditor.pointerMove(sp)) return;
      if (this.panning) return this.pan(sp);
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
      this.updateCursor();
    });
    this.app.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const sp = this.screenOf(e);
        const w = toWorld(this.app.viewport.view, sp);
        this.app.viewport.view.scale = Math.min(20000, Math.max(25, this.app.viewport.view.scale * Math.exp(-e.deltaY * 0.0015)));
        this.app.viewport.placeAt(w, sp);
      },
      { passive: false },
    );
    this.toolKeys = { v: 'select', i: 'initial', u: 'dimension', b: 'bar', k: 'rack', s: 'spring', g: 'gear', w: 'wheel', p: 'propeller', m: 'mass', l: 'lockGear', o: 'motor', e: 'lever', c: 'pid', j: 'join', f: 'pin', x: 'slider', n: 'free', d: 'delete', h: 'chip', t: 'wire' };
    const shortcuts = new Shortcuts(this.app, this);
    window.addEventListener('keydown', (e) => {
      if (shortcuts.handle(e)) this.updateCursor(); // (a copy started or cancelled, a run started or stopped)
    });
  }

  /** The view panned with the pointer; a right press is a click (the search list) until it moves a few pixels. */
  private pan(sp: Vec) {
    const p = this.panning!;
    if (!p.moved) {
      if (Math.hypot(sp[0] - p.start[0], sp[1] - p.start[1]) < 4) return;
      p.moved = true;
      this.app.commands.palette.close();
    }
    this.app.viewport.view.ox += sp[0] - p.last[0];
    this.app.viewport.view.oy += sp[1] - p.last[1];
    p.last = sp;
  }

  /** Set the drawing's cursor to what a press at the pointer would do now (on pointer events, keys, tool changes and each frame). */
  updateCursor() {
    this.app.cursor.set(this.app.cursorPolicy.at(this.lastPointer?.sp ?? [-1e6, -1e6])); // (no pointer yet: the tool's own)
  }

  screenOf(e: PointerEvent | WheelEvent): Vec {
    return [e.offsetX, e.offsetY];
  }

  /** What a click with the current tool does at w (screen point sp), editing; also run by the right-click list's actions on a part. */
  toolClick(w: Vec, sp: Vec) {
    this.byName[this.tool].press(w, sp);
  }

  setTool(t: ToolName) {
    if (this.app.follower.picking) this.app.follower.cancelPick();
    if (this.app.pidPick) this.app.cancelSensorPick();
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.duplicator.active = null;
    this.app.constrainTool.active = null;
    this.app.groundEd.selected = null;
    if (t !== 'select') this.app.selModel.multi = null;
    this.tool = t;
    this.updateCursor();
    this.app.joinTool.first = null;
    this.app.wireTool.cancel();
    this.app.drawTool.drawing = null;
    this.app.refreshControls();
  }
}
