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
import type { GraphPanel } from '../panels/graphs/GraphPanel';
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
import { drawScene, PAGE_COLOR, type Vec } from '../render/render';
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
  readonly programWindows: { place(): void };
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
  readonly graphs: GraphPanel;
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
    const target = this.app.jointTrail.target();
    if (target !== this.app.jointTrail.path.id) this.app.jointTrail.reset(target);
    if (this.app.session.sim && this.app.session.running) {
      this.app.session.advance(dt * this.app.settings.speed);
      this.app.recordState();
      this.app.session.checkBreaks();
      if (this.app.settings.follow) this.app.viewport.follow();
    }
    this.app.sound.update(this.app.session.sim && this.app.session.running ? this.machineState(this.app.session.sim) : null);
    this.app.sound.ambient(this.app.bgBlock.backgroundHeard() ? this.app.bgBlock.backdrop.soundscape : null);
    if (this.app.session.sim) {
      this.app.inspectorView.updateMeasures();
      this.app.graphs.update();
    }
    if (this.app.initialTool.active && !this.app.session.sim) this.app.initialTool.step(dt);
    if (this.app.selModel.current?.kind === 'pid' && this.app.session.sim) {
      const live = this.app.inspectorEl.querySelector('#i-plive');
      const g = this.app.doc.design.gears.find((x) => x.id === this.app.selModel.current!.id);
      if (live && g?.motor?.pid) live.textContent = this.app.pids.liveText(g);
    }
  
    let grabScene = null;
    this.grabPull = [0, 0];
    const fbd = this.app.forceAnalysis.arrowsNow();
    if (this.app.session.sim && this.app.runTool.grab) {
      const a = this.app.locate.pos(this.app.runTool.grab.a);
      const b = this.app.locate.pos(this.app.runTool.grab.b);
      const gr = this.app.runTool.grab.gear && this.app.doc.design.gears.find((x) => x.id === this.app.runTool.grab!.gear!.id);
      let at: Vec = gr ? this.app.locate.gearPoint(gr, this.app.runTool.grab.gear!.u, this.app.runTool.grab.gear!.v) : [a[0] + (b[0] - a[0]) * this.app.runTool.grab.s, a[1] + (b[1] - a[1]) * this.app.runTool.grab.s];
      // the arrow is the force the pull applies, as recorded for this frame (spring and damper: the
      // free-body diagram's "your pull" is the very same); the dashed line runs to the cursor
      const pull = this.app.session.running ? this.app.history.loads[this.app.history.loads.length - 1]?.points.find((p) => p.type === 'pull') : undefined;
      if (pull) [this.grabPull, at] = [[pull.F[0], pull.F[1]], [pull.at[0], pull.at[1]]];
      // the measured part's free-body diagram draws it already, to its own scale: not twice
      grabScene = { at, to: this.app.toolCtl.mouseWorld, force: this.app.forceAnalysis.fbdHasPull ? ([0, 0] as Vec) : this.grabPull };
    }
    if (this.stillWhileTyping(now)) {
      // (an animated background pauses too: drawing it cost half a frame per key, measured)
      this.app.programWindows.place();
      this.app.statusBar.render();
      return;
    }
    // the background first, on its own canvas behind (WebGL), if it can be
    if (this.app.bgGL) this.app.bgBlock.backdrop.drawGL(this.app.bgGL, this.app.viewport.W, this.app.viewport.H, this.app.viewport.view);
    drawScene(this.app.ctx, this.app.viewport.W, this.app.viewport.H, this.app.viewport.view, {
      design: this.app.doc.design,
      pos: this.app.locate.pos.bind(this.app.locate),
      selection: this.app.selModel.current,
      hover: this.app.selModel.hover,
      preview: this.app.drawTool.drawing ? { from: this.app.drawTool.drawing.from, to: this.app.drawTool.drawing.to, kind: this.app.drawTool.drawing.kind, meshAt: this.app.drawTool.drawing.mesh?.at ?? null, side: this.app.drawTool.drawing.mesh?.side } : null,
      gearAngle: this.app.locate.gearAngle.bind(this.app.locate),
      motorAngle: this.app.locate.motorAngle.bind(this.app.locate),
      spinAngle: (id: number) => (this.app.session.sim ? (this.app.session.spinAngles.get(id) ?? 0) : 0),
      spinRate: (id: number) => this.app.simSpinRate(id) ?? 0,
      thrust: (id: number) => (this.app.session.sim ? (this.app.session.sim.thrust.get(id) ?? 0) : undefined),
      heat: this.app.session.sim ? this.app.session.heat : null,
      wireStretch: (id: number) => this.app.chips.wireStretch(id),
      chipStatus: (id: number) => this.app.chips.status(id),
      grab: grabScene,
      simulating: !!this.app.session.sim,
      labels: this.app.settings.labels,
      ground: this.app.doc.design.ground ? this.app.doc.design.ground.points : null,
      groundSelected: !this.app.session.sim && this.app.doc.design.ground ? this.app.groundEd.selected : null,
      multi: this.app.session.sim ? null : this.app.editor.liveGroup(),
      box: this.app.selectTool.boxSel ? { from: this.app.selectTool.boxSel.from, to: this.app.selectTool.boxSel.to } : null,
      arrows: this.app.session.sim ? null : this.app.initialTool.arrows(),
      cursorLabel: this.app.initialTool.active && !this.app.session.sim ? { at: this.app.initialTool.mouseScreen, text: this.app.initialTool.active.readout } : null,
      grid: this.app.snapper.on() && (!!this.app.selectTool.dragging || !!this.app.groundEd.drag || !!this.app.drawTool.drawing || !!this.app.duplicator.active || !!this.app.constrainTool.active?.ends || ['bar', 'rack', 'spring', 'gear', 'wheel', 'propeller'].includes(this.app.toolCtl.tool)), // only where things snap
      dimensionDigits: this.app.dimTool.digits(),
      ghost: this.app.duplicator.active && !this.app.session.sim ? (([dx, dy]) => ({ design: this.app.duplicator.active!.frag, dx, dy }))(this.app.duplicator.offset()) : null,
      railPreview:
        !this.app.session.sim && this.app.constrainTool.active && this.app.constrainTool.active.body !== undefined
          ? (() => {
              const p = this.app.doc.design.points.find((pt) => pt.id === this.app.constrainTool.active!.joint);
              if (!p) return null;
              const ends = this.app.constrainTool.active!.ends ? [...this.app.constrainTool.active!.ends, this.app.constrainTool.railTravel(this.app.toolCtl.mouseWorld)] : undefined;
              return { at: [p.x, p.y] as Vec, angle: this.app.constrainTool.active!.angle, ends };
            })()
          : null,
      trail: this.app.jointTrail.path.n > 1 ? this.app.jointTrail.path : null,
      forceArrows: fbd,
      backdrop: this.app.bgGL ? null : (c, w, h, v) => this.app.bgBlock.backdrop.draw(c, w, h, v),
      clear: !!this.app.bgGL, // (the page and background show through, from behind)
      ink: inkFor(this.app.bgBlock.backdrop.state, PAGE_COLOR),
      overlay: this.app.bgBlock.bgEditor.active ? (c, w, h, v) => this.app.bgBlock.bgEditor.drawOverlay(c, w, h, v) : null,
      beamShades: this.app.beamAnalysis.shadesNow(),
      bends: this.app.beamAnalysis.bendsNow(),
    });
    this.app.programWindows.place();
    this.app.statusBar.render();
    this.app.sideBar.blockSummaries();
    this.app.toolCtl.updateCursor(); // (parts move under a still pointer)
  }
}
