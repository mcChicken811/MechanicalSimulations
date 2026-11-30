/**
 * The frame loop: once per animation frame, in this order, the simulation is advanced in real
 * time and recorded, bars are checked for breaking, the machine and the background are heard,
 * the measurements and graph are brought up to date, the background is drawn (WebGL), then the
 * machine, then the status bar. Whatever goes wrong in a frame, the next one still comes. The time
 * a frame stands for is the frame clock's (on the display's grid), not the callback's stamp.
 *
 * @module
 */
import { type FrictionSettings, Simulator } from '../mechanics/simulate';
import type { ChipSession } from './ChipSession';
import type { StatusBar } from '../panels/StatusBar';
import type { GraphPanels } from '../panels/graphs/GraphPanels';
import type { Inspector } from '../panels/inspector/Inspector';
import type { BackgroundBlock } from '../panels/side/BackgroundBlock';
import type { SideBar } from '../panels/side/SideBar';
import type { ConstrainTool } from '../tools/ConstrainTool';
import type { DimensionTool } from '../tools/DimensionTool';
import type { DrawTool } from '../tools/DrawTool';
import type { DuplicatePlacement } from '../tools/DuplicatePlacement';
import type { GroundEditor } from '../tools/GroundEditor';
import type { InitialStateTool } from '../tools/InitialStateTool';
import type { PartEditor } from '../tools/PartEditor';
import type { PartLocator } from '../tools/PartLocator';
import type { PidControllers } from '../tools/PidControllers';
import type { RunTool } from '../tools/RunTool';
import type { SelectTool } from '../tools/SelectTool';
import type { Snapper } from '../tools/Snapper';
import type { ToolController } from '../tools/ToolController';
import type { GLPainter } from '../background/backdropgl';
import { inkFor } from '../background/background';
import { drawScene, PAGE_COLOR, type Scene, type Vec } from '../render/render';
import { FrameClock } from './FrameClock';
import type { MachineState, SoundEngine } from '../audio/sound';
import type { BeamAnalysis } from './BeamAnalysis';
import { errorText } from './Deriver';
import type { DesignDocument } from './DesignDocument';
import type { ForceAnalysis } from './ForceAnalysis';
import type { History } from './History';
import type { JointTrail } from './JointTrail';
import type { SelectionModel } from './SelectionModel';
import type { SimulationSession } from './SimulationSession';
import type { Viewport } from './Viewport';

/** What the frame loop reads and drives in the rest of the app. */
export interface FrameLoopApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly chips: ChipSession;
  /** The chips' program windows, placed in the drawing each frame. */
  readonly canvasPanels: { place(): void };
  readonly bgBlock: BackgroundBlock;
  readonly bgGL: GLPainter | null;
  readonly constrainTool: ConstrainTool;
  readonly ctx: CanvasRenderingContext2D;
  readonly dimTool: DimensionTool;
  readonly doc: DesignDocument;
  readonly drawTool: DrawTool;
  readonly duplicator: DuplicatePlacement;
  readonly editor: PartEditor;
  readonly forceAnalysis: ForceAnalysis;
  readonly friction: FrictionSettings;
  readonly graphs: GraphPanels;
  readonly groundEd: GroundEditor;
  readonly history: History;
  readonly initialTool: InitialStateTool;
  readonly inspectorEl: HTMLDivElement;
  readonly inspectorView: Inspector;
  readonly jointTrail: JointTrail;
  readonly locate: PartLocator;
  readonly pids: PidControllers;
  readonly recordState: () => void;
  readonly runTool: RunTool;
  readonly selModel: SelectionModel;
  readonly selectTool: SelectTool;
  readonly session: SimulationSession;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
  readonly sideBar: SideBar;
  readonly simSpinRate: (id: number) => number | null;
  readonly snapper: Snapper;
  readonly sound: SoundEngine;
  readonly statusBar: StatusBar;
  readonly toolCtl: ToolController;
  readonly viewport: Viewport;
}

const DRAWING_TOOLS = ['bar', 'rack', 'spring', 'gear', 'wheel', 'propeller'];

/** What editing shows, while it runs: none of it. */
const NOT_EDITING = { groundSelected: null, multi: null, arrows: null, cursorLabel: null, ghost: null, railPreview: null } as const;

/** The animation frame loop, and the scene it draws each frame. */
export class FrameLoop {
  readonly clock: FrameClock = new FrameClock();
  /** The grab spring's pull on the grabbed point this frame (N), shown by the arrow and status bar. */
  grabPull: Vec;

  /**
   * Until when (ms, the frame clock's) a key typed in an editor (a program window) holds the drawing
   * still: redrawing the canvases every frame delayed each typed character (measured, Chromium on
   * screen, mean from key to screen: 49 ms; 42 ms holding the drawing and its background still;
   * 35 ms for CodeMirror on a page of its own).
   */
  private typingUntil = 0;

  constructor(private readonly app: FrameLoopApp) {
    this.grabPull = [0, 0];
    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.target as HTMLElement | null)?.closest?.('[data-own-keys]')) this.typingUntil = performance.now() + 250;
      },
      { capture: true },
    );
  }

  /** Whether this frame can leave the canvases as they are: typing in an editor, nothing running (an animated background pauses). */
  private stillWhileTyping(now: number): boolean {
    if (now >= this.typingUntil) return false;
    const s = this.app.session;
    return !(s.sim && s.running) && !this.app.initialTool.active;
  }

  /** What the running mechanism sounds like now: its motors, propellers, gear teeth, contacts and speed. */
  machineState(s: Simulator): MachineState {
    const d = s.sys.derivation;
    // the fastest mesh: its pitch speed and how often a tooth passes (pitch speed / tooth pitch)
    let mesh: MachineState['mesh'] = null;
    if (d.meshes.length) {
      s.meshSpeeds().forEach((v, k) => {
        const g = this.app.doc.design.gears.find((x) => x.id === d.meshes[k].a);
        if (!g || (mesh && Math.abs(v) <= mesh.speed)) return;
        mesh = { speed: Math.abs(v), rate: (Math.abs(v) * g.teeth) / (2 * Math.PI * g.radius) };
      });
    }
    return {
      motors: s.motorStates(),
      propellers: d.propellers.map((pr) => ({ id: pr.id, spin: pr.spin >= 0 ? s.qd[pr.spin] : 0, thrust: s.thrust.get(pr.id) ?? 0, blades: this.app.doc.design.gears.find((g) => g.id === pr.id)?.propeller?.blades ?? 2 })),
      mesh,
      rolling: s.contactMotion.rolling,
      slip: s.contactMotion.slip,
      scrape: s.contactMotion.scrape,
      wind: s.maxJointSpeed(),
      friction: this.app.friction.enabled ? s.power.reduce((a, b) => a + b, 0) : 0,
      events: s.events,
    };
  }

  frame(now: number) {
    // whatever goes wrong in a frame, the next one still comes (else the whole page stops)
    try {
      this.drawFrame(now);
    } catch (e) {
      console.error(e);
      if (this.app.session.sim && this.app.session.running) {
        this.app.session.running = false;
        this.app.session.error = `Something went wrong while it ran (${errorText(e)}). Press Reset to edit.`;
        this.app.sideBar.refreshControls();
      }
    }
    requestAnimationFrame(this.frame.bind(this));
  }

  drawFrame(now: number) {
    const dt = this.clock.tick(now);
    this.stepFrame(dt);
    const grabScene = this.grabScene();
    if (this.stillWhileTyping(now)) {
      // (an animated background pauses too: drawing it cost half a frame per key, measured)
      this.app.canvasPanels.place();
      this.app.statusBar.render();
      return;
    }
    // the background first, on its own canvas behind (WebGL), if it can be
    if (this.app.bgGL) this.app.bgBlock.backdrop.drawGL(this.app.bgGL, this.app.viewport.W, this.app.viewport.H, this.app.viewport.view);
    drawScene(this.app.ctx, this.app.viewport.W, this.app.viewport.H, this.app.viewport.view, { ...this.machineScene(), ...this.editingScene(), ...this.lookScene(), grab: grabScene });
    this.app.canvasPanels.place();
    this.app.statusBar.render();
    this.app.sideBar.blockSummaries();
    this.app.toolCtl.updateCursor(); // (parts move under a still pointer)
  }

  /** What moves on each frame: the run, its record and breaks, the view following it, the sounds, the measures, setting the initial state, a PID controller's live line, the graphs. */
  private stepFrame(dt: number) {
    const target = this.app.jointTrail.target();
    if (target !== this.app.jointTrail.path.id) this.app.jointTrail.reset(target);
    const sim = this.app.session.sim;
    const running = !!sim && this.app.session.running;
    if (running) this.runOn(dt);
    this.app.sound.update(running ? this.machineState(sim!) : null);
    this.app.sound.ambient(this.app.bgBlock.backgroundHeard() ? this.app.bgBlock.backdrop.soundscape : null);
    if (sim) this.measuring();
    else if (this.app.initialTool.active) this.app.initialTool.step(dt);
    this.app.graphs.update(); // (after the run too: they show its record)
  }

  /** The run carried on by dt (at the chosen speed): recorded, checked for breaks, the view following it if asked. */
  private runOn(dt: number) {
    this.app.session.advance(dt * this.app.settings.speed);
    this.app.recordState();
    this.app.session.checkBreaks();
    if (this.app.settings.follow) this.app.viewport.follow();
  }

  /** While there is a run: the inspector's measures and a PID controller's live line. */
  private measuring() {
    this.app.inspectorView.updateMeasures();
    if (this.app.selModel.current?.kind === 'pid') this.pidLiveLine(this.app.selModel.current.id);
  }

  private pidLiveLine(gear: number) {
    const live = this.app.inspectorEl.querySelector('#i-plive');
    const g = this.app.doc.design.gears.find((x) => x.id === gear);
    if (live && g?.motor?.pid) live.textContent = this.app.pids.liveText(g);
  }

  /**
   * The pull while it runs, for the drawing: from where it holds to the cursor, with the force it
   * applies as recorded for this frame (spring and damper: the free-body diagram's "your pull" is
   * the very same; drawn there to its own scale, not twice). Null if nothing is pulled.
   */
  private grabScene(): Scene['grab'] {
    this.grabPull = [0, 0];
    const fbd = this.app.forceAnalysis.arrowsNow();
    this.fbd = fbd;
    const g = this.app.runTool.grab;
    if (!this.app.session.sim || !g) return null;
    const [a, b] = [this.app.locate.pos(g.a), this.app.locate.pos(g.b)];
    const gr = g.gear && this.app.doc.design.gears.find((x) => x.id === g.gear!.id);
    let at: Vec = gr ? this.app.locate.gearPoint(gr, g.gear!.u, g.gear!.v) : [a[0] + (b[0] - a[0]) * g.s, a[1] + (b[1] - a[1]) * g.s];
    const pull = this.app.session.running ? this.app.history.loads[this.app.history.loads.length - 1]?.points.find((p) => p.type === 'pull') : undefined;
    if (pull) [this.grabPull, at] = [[pull.F[0], pull.F[1]], [pull.at[0], pull.at[1]]];
    return { at, to: this.app.toolCtl.mouseWorld, force: this.app.forceAnalysis.fbdHasPull ? ([0, 0] as Vec) : this.grabPull };
  }

  /** The free-body diagram's arrows this frame (worked out with the pull, before it). */
  private fbd: Scene['forceArrows'] = null;

  /** The machine as it is now: its pose, turns, spins, thrust, heat, wires and chips, its trail, forces and beams. */
  private machineScene(): Omit<Scene, 'grab' | 'preview'> {
    const { session, locate, chips } = this.app;
    const sim = session.sim;
    return {
      design: this.app.doc.design,
      pos: locate.pos.bind(locate),
      selection: this.app.selModel.current,
      hover: this.app.selModel.hover,
      gearAngle: locate.gearAngle.bind(locate),
      motorAngle: locate.motorAngle.bind(locate),
      spinAngle: (id: number) => (sim ? (session.spinAngles.get(id) ?? 0) : 0),
      spinRate: (id: number) => this.app.simSpinRate(id) ?? 0,
      thrust: (id: number) => (sim ? (sim.thrust.get(id) ?? 0) : undefined),
      heat: sim ? session.heat : null,
      wireStretch: (id: number) => chips.wireStretch(id),
      chipStatus: (id: number) => chips.status(id),
      simulating: !!sim,
      ground: this.app.doc.design.ground ? this.app.doc.design.ground.points : null,
      trail: this.app.jointTrail.path.n > 1 ? this.app.jointTrail.path : null,
      forceArrows: this.fbd,
      beamShades: this.app.beamAnalysis.shadesNow(),
      bends: this.app.beamAnalysis.bendsNow(),
    };
  }

  /** What editing adds: the part being drawn, the ground's handles, a group, the box, arrows, the readout, the grid where things snap, a copy being placed, a rail being set. */
  private editingScene(): Partial<Scene> & Pick<Scene, 'preview'> {
    const box = this.app.selectTool.boxSel;
    const shared = { preview: this.drawingPreview(), box: box ? { from: box.from, to: box.to } : null, grid: this.app.snapper.on() && this.snapping() };
    return this.app.session.sim ? { ...shared, ...NOT_EDITING } : { ...shared, ...this.editingOnly() };
  }

  /** The part being drawn, if one is. */
  private drawingPreview(): Scene['preview'] {
    const d = this.app.drawTool.drawing;
    return d ? { from: d.from, to: d.to, kind: d.kind, meshAt: d.mesh?.at ?? null, side: d.mesh?.side } : null;
  }

  /** What only editing shows (not while it runs): the ground's handles, a group, arrows, the readout, a copy being placed, a rail being set. */
  private editingOnly(): Partial<Scene> {
    const { initialTool, duplicator } = this.app;
    const copy = duplicator.active;
    return {
      groundSelected: this.app.doc.design.ground ? this.app.groundEd.selected : null,
      multi: this.app.editor.liveGroup(),
      arrows: initialTool.arrows(),
      cursorLabel: initialTool.active ? { at: initialTool.mouseScreen, text: initialTool.active.readout } : null,
      ghost: copy ? (([dx, dy]) => ({ design: copy.frag, dx, dy }))(duplicator.offset()) : null,
      railPreview: this.railPreview(),
    };
  }

  /** Whether something is being placed that snaps to the grid (dragged, drawn, copied, a rail's ends), or a drawing tool is in use. */
  private snapping(): boolean {
    const a = this.app;
    return !!a.selectTool.dragging || !!a.groundEd.drag || !!a.drawTool.drawing || !!a.duplicator.active || !!a.constrainTool.active?.ends || DRAWING_TOOLS.includes(a.toolCtl.tool);
  }

  /** The rail being set with the Slider tool: through its joint, at its angle, with the ends chosen and the one at the mouse. */
  private railPreview(): Scene['railPreview'] {
    const c = this.app.constrainTool.active;
    if (!c || c.body === undefined) return null;
    const p = this.app.doc.design.points.find((pt) => pt.id === c.joint);
    if (!p) return null;
    const ends = c.ends ? [...c.ends, this.app.constrainTool.railTravel(this.app.toolCtl.mouseWorld)] : undefined;
    return { at: [p.x, p.y] as Vec, angle: c.angle, ends };
  }

  /** How it looks: labels, dimensions, the background (in WebGL behind, or drawn here), the drawing style, the background editor's overlay. */
  private lookScene(): Partial<Scene> {
    const { bgGL, bgBlock, settings } = this.app;
    return {
      labels: settings.labels,
      dimensionDigits: this.app.dimTool.digits(),
      backdrop: bgGL ? null : (c, w, h, v) => bgBlock.backdrop.draw(c, w, h, v),
      clear: !!bgGL, // (the page and background show through, from behind)
      ink: inkFor(bgBlock.backdrop.state, PAGE_COLOR),
      overlay: bgBlock.bgEditor.active ? (c, w, h, v) => bgBlock.bgEditor.drawOverlay(c, w, h, v) : null,
    };
  }

}
