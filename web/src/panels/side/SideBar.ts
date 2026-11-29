/**
 * The side bar: the top block (Play, Step, Reset, Undo, Fit view, Clear), the tool buttons, the
 * foldable blocks and what their folded headings say, the equations panel's fold, the panels
 * that slide away, and the message bar's instruction for what is under way.
 *
 * @module
 */
import type { BeamAnalysis } from '../../app/BeamAnalysis';
import type { DesignDocument } from '../../app/DesignDocument';
import type { SelectionModel } from '../../app/SelectionModel';
import type { SimulationSession } from '../../app/SimulationSession';
import type { Viewport } from '../../app/Viewport';
import type { Cue } from '../../audio/sound';
import { clockText } from '../../background/background';
import { bodyName, chipLabel, emptyDesign, gearLabel } from '../../mechanics/model';
import type { FrictionSettings } from '../../mechanics/simulate';
import type { ConstrainTool } from '../../tools/ConstrainTool';
import type { DimensionTool } from '../../tools/DimensionTool';
import type { DuplicatePlacement } from '../../tools/DuplicatePlacement';
import type { GroundEditor } from '../../tools/GroundEditor';
import type { InitialStateTool } from '../../tools/InitialStateTool';
import type { JoinTool } from '../../tools/JoinTool';
import type { ToolController } from '../../tools/ToolController';
import type { ToolName } from '../../tools/types';
import type { WireTool } from '../../tools/WireTool';
import { autoHide, type AutoHide } from '../../ui/autohide';
import { $ } from '../../ui/dom';
import { RunStrip, type RunState } from './RunStrip';
import type { Messages } from '../../ui/messages';
import type { Command } from '../../ui/palette';
import { textOf, usable } from '../CommandPalette';
import type { BackgroundBlock } from './BackgroundBlock';
import { AdaptiveHideTiming, LocalAwayStore, type AdaptiveOptions } from '../../ui/hideTiming';

// ---- the side bar's blocks: each one folds to its heading (folded at first; remembered) ----
export const BLOCKS_KEY = 'linkage-lab:blocks';

// the equations panel: folded at first (remembered); like the side bar, it slides off its edge
// when the mouse has been away from it for 3 s, and back when the mouse comes to that edge's top
export const EOM_KEY = 'linkage-lab:eom-open';

/** What the side bar needs from the rest of the app. */
export interface SideBarApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly bgBlock: BackgroundBlock;
  readonly constrainTool: ConstrainTool;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly dimTool: DimensionTool;
  readonly doc: DesignDocument;
  readonly duplicator: DuplicatePlacement;
  readonly friction: FrictionSettings;
  readonly groundEd: GroundEditor;
  readonly initialTool: InitialStateTool;
  readonly inspectorEl: HTMLDivElement;
  inspectorPanel: AutoHide | undefined;
  readonly joinTool: JoinTool;
  readonly wireTool: WireTool;
  readonly messages: Messages;
  readonly pidPick: { gear: number } | null;
  readonly recordState: () => void;
  readonly renderInspector: () => void;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly statusEl: HTMLDivElement;
  readonly togglePlay: () => void;
  readonly toolCtl: ToolController;
  readonly undo: () => void;
  readonly viewport: Viewport;
}

/** The side bar and the page's panels. */
export class SideBar {
  readonly toolButtons: HTMLButtonElement[];
  readonly openBlocks: Record<string, boolean>;
  readonly playBtn: HTMLButtonElement;
  readonly stepBtn: HTMLButtonElement;
  readonly resetBtn: HTMLButtonElement;
  /** Whether it runs, Play / Pause and Reset, while the side bar is away. */
  readonly runStrip: RunStrip;
  readonly undoBtn: HTMLButtonElement;
  readonly clearBtn: HTMLButtonElement;
  readonly eomWrap: HTMLElement;
  readonly eomToggle: HTMLButtonElement;
  readonly hints: Record<ToolName, string>;

  constructor(private readonly app: SideBarApp) {
    this.toolButtons = [...document.querySelectorAll<HTMLButtonElement>('#tools button')];
    this.toolButtons.forEach((b) => b.addEventListener('click', () => this.app.toolCtl.setTool(b.dataset.tool as ToolName)));
    this.openBlocks = (() => {
      try {
        const v = JSON.parse(localStorage.getItem(BLOCKS_KEY) ?? '{}');
        return v && typeof v === 'object' ? v : {};
      } catch {
        return {};
      }
    })();
    document.querySelectorAll<HTMLElement>('#toolbar .collapsible').forEach((block) => {
      const key = block.dataset.block!;
      const head = block.querySelector<HTMLButtonElement>('.block-head')!;
      const show = (open: boolean) => {
        block.classList.toggle('collapsed', !open);
        head.setAttribute('aria-expanded', String(open));
      };
      show(!!this.openBlocks[key]);
      head.addEventListener('click', () => {
        const open = block.classList.contains('collapsed');
        show(open);
        this.openBlocks[key] = open;
        localStorage.setItem(BLOCKS_KEY, JSON.stringify(this.openBlocks));
      });
    });
    this.playBtn = $<HTMLButtonElement>('#play');
    this.stepBtn = $<HTMLButtonElement>('#step');
    this.resetBtn = $<HTMLButtonElement>('#reset');
    this.undoBtn = $<HTMLButtonElement>('#undo');
    this.clearBtn = $<HTMLButtonElement>('#clear');
    this.playBtn.addEventListener('click', this.app.togglePlay);
    this.resetBtn.addEventListener('click', () => this.reset());
    this.runStrip = new RunStrip({ togglePlay: () => this.app.togglePlay(), reset: () => this.reset() });
    this.stepBtn.addEventListener('click', () => {
      if (!this.app.session.sim) {
        this.app.session.start();
        this.app.session.running = false;
      }
      this.app.session.advance(1 / 60);
      this.app.recordState();
      this.app.session.checkBreaks();
      this.refreshControls();
    });
    this.undoBtn.addEventListener('click', this.app.undo);
    this.clearBtn.addEventListener('click', () => {
      this.app.session.stop();
      this.app.doc.pushUndo();
      this.app.doc.design = emptyDesign();
      this.app.selModel.current = null;
      this.app.selModel.multi = null;
      this.app.constrainTool.active = null;
      this.app.groundEd.selected = null;
      this.app.groundEd.syncUI();
      this.app.designChanged();
    });
    $<HTMLButtonElement>('#fit').addEventListener('click', () => this.app.viewport.fit());
    this.eomWrap = $<HTMLElement>('#eom-wrap');
    this.eomToggle = $<HTMLButtonElement>('#eom-toggle');
    this.showEomFolded(localStorage.getItem(EOM_KEY) !== 'true');
    this.eomToggle.addEventListener('click', () => {
      const folded = !this.eomWrap.classList.contains('collapsed');
      this.showEomFolded(folded);
      localStorage.setItem(EOM_KEY, String(!folded));
    });
    // the panels used with the mouse (the side bar, equations, inspector, lever dock) learn when to go from how long this user stays away from them
    // (ui/hideTiming.ts); the inspector is read without the mouse too, so never sooner than 3 s;
    // the message bar and status bar, only read, keep 3 s
    const learned = (name: string, o: Partial<AdaptiveOptions> = {}) => new AdaptiveHideTiming(new LocalAwayStore(`linkage-lab:away:${name}`), o);
    autoHide(this.eomWrap, 'right', { part: 'start', timing: learned('equations') });
    autoHide($<HTMLElement>('#toolbar'), 'left', { timing: learned('side-bar') });
    autoHide($<HTMLElement>('#levers'), 'bottom', { part: 'span', timing: learned('levers') }); // the lever dock: down, off the bottom edge alongside it
    // the status bar (down, off the bottom edge) and the inspector (the bottom of the right edge)
    autoHide(this.app.statusEl, 'bottom');
    this.app.inspectorPanel = autoHide(this.app.inspectorEl, 'right', { part: 'end', timing: learned('inspector', { min: 3 }) });
    this.hints = {
      select: 'Drag joints to reshape (hold Alt / Option to move on the grid), or drag on empty space to box-select. Ctrl/⌘+D duplicates; Ctrl/⌘+C and V copy and paste.',
      bar: 'Drag, or click twice, to draw a bar. Start or end on an existing joint to pin bars together.',
      rack: 'Drag to draw a rack (a toothed bar). Pass along a gear and it snaps tangent and meshes. Lock its joints on rails to make it slide.',
      spring: 'Drag, or click twice, to draw a spring between joints. An end in empty space is anchored to the ground.',
      gear: 'Click a centre and drag out the radius. Touch another gear or a rack to mesh with it. Bars drawn on a gear are pinned to it.',
      wheel: 'Click a centre and drag out the radius. A wheel has no teeth: it meshes with nothing but rolls on the ground with friction. Start on a joint to mount it there (in empty space its axle is free, so it drops and rolls). Bars drawn on it are pinned to it.',
      pin: 'Click a joint, then the bar, rack or gear to pin it on (it moves with that body), or empty space to pin it to the ground.',
      slider: 'Click a joint, then the body its rail is on (or empty space for a ground rail), then set the rail\'s direction.',
    
      free: 'Click a joint to remove its constraint: a pin, a rail, or a pin on a body.',
      delete: 'Click a joint, bar, rack, spring or gear to delete it.',
      mass: 'Click a joint to hang a 1 kg mass on it (click again to remove). Click on a gear to pin a weight to it, or in empty space for a free mass.',
      lockGear: 'Click a gear or wheel to lock it so it cannot turn (a braked wheel). Click again to unlock it.',
      motor: 'Click a gear or wheel to put a motor on it (1 N·m, 60 rpm no-load); set its torque in the inspector. Click again to remove it.',
      dimension: 'Click a bar, rack or spring to show its length, a gear, wheel or propeller for its radius, or a joint for its position; click again to hide it. Press on a dimension (or its part) and drag to move it nearer or farther. Hold Alt / Option for three decimals, Shift for one.',
      initial: 'Click a part to set its initial state: pick one of its coordinates (or a rate) from the list, move the mouse to set it while everything else follows, and click to settle. Esc cancels.',
      pid: 'Click a motor (or a gear, which gets a motor) to put a PID controller on it, in place of a lever. Then click what it should measure (a joint, bar, rack, gear, wheel or propeller) and pick the quantity. Click the motor again to remove it.',
      propeller: 'Click the centre, then the edge of a blade: the blades turn out of the page about an axis square to that line, and push along it (the arrow). In empty space it is a free body; start on a joint to mount it there. Give it a motor (O) to spin it.',
      lever: 'Click a motor (or a gear, which gets a motor) to give it a control lever; its control appears at the bottom right. Drag the control up or down to set the torque, even while it runs. Click the motor again to remove the lever.',
      join: 'Click two bodies (bars, racks or gears) to join them into one. Click the same pair again to separate them.',
      chip: 'Click a bar, rack, gear, wheel, propeller or motor housing to put a chip on it (it moves with it, and has no mass), or empty space to put it on the ground. Then wire it with the Wire tool (T).',
      wire: 'Click a chip, then what its wire goes to: a motor\'s housing (the chip drives it), a PID controller (the chip sets its target), or a joint, bar, rack, gear, wheel or propeller to sense. A wire snaps if the motion stretches it past its length.',
    };
  }

  /** What a folded block's heading says of it: the tool in use, the beam analysis that is on, friction and ground. */
  blockSummaries() {
    const put = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const b = this.toolButtons.find((x) => x.dataset.tool === this.app.toolCtl.tool);
    const toolName = b ? [...b.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim() : '';
    put('sum-tools', this.app.session.sim ? 'while running: pull parts' : toolName);
    const colour = this.app.beamAnalysis.colour.q === 'off' ? '' : { N: 'tension', V: 'shear', M: 'bending', w: 'deflection' }[this.app.beamAnalysis.colour.q];
    put('sum-beams', [colour, this.app.beamAnalysis.deflect.on && 'deflection drawn', this.app.session.breaking.on && `break ≥ ${this.app.session.breaking.at} N·m`].filter(Boolean).join(' · '));
    put('sum-physics', [this.app.friction.enabled && 'friction', this.app.doc.design.ground && 'ground'].filter(Boolean).join(' · '));
    const bgScene = this.app.bgBlock.backgroundScene();
    const bgAnim = this.app.bgBlock.backdrop.state.anim.on;
    put('sum-background', [this.app.bgBlock.backdrop.name, bgAnim && bgScene?.cycle && clockText(this.app.bgBlock.backdrop.hour), bgAnim && bgScene?.weather && this.app.bgBlock.backdrop.weather.name.toLowerCase()].filter(Boolean).join(' · '));
    if (!$<HTMLElement>('#bg-time-row').hidden) this.app.bgBlock.showBackgroundTime();
    if (!$<HTMLElement>('#bg-trigger-row').hidden) this.app.bgBlock.showWeatherTrigger();
  }

  showEomFolded(folded: boolean) {
    this.eomWrap.classList.toggle('collapsed', folded);
    this.eomToggle.textContent = folded ? '+' : '–';
    this.eomToggle.title = folded ? 'Expand' : 'Collapse';
  }

  /** Reset: stop the run and go back to editing (the button here and the run strip's). */
  reset() {
    if (this.app.session.sim) this.app.sfx('reset');
    this.app.session.stop();
  }

  refreshControls() {
    this.app.dimTool.box.checked = this.app.session.sim ? this.app.dimTool.shown.play : this.app.dimTool.shown.edit; // the choice for running, or for editing
    this.toolButtons.forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === this.app.toolCtl.tool && !this.app.session.sim);
      b.disabled = !!this.app.session.sim;
    });
    this.playBtn.textContent = this.app.session.running ? 'Pause' : this.app.session.sim ? 'Resume' : 'Play';
    this.resetBtn.disabled = !this.app.session.sim;
    const s = this.app.session;
    const state: RunState = !s.sim ? 'editing' : s.replay ? (s.running ? 'replaying' : 'replay-paused') : s.running ? 'running' : 'paused';
    this.runStrip.render(state);
    this.undoBtn.disabled = !!this.app.session.sim;
    this.clearBtn.disabled = !!this.app.session.sim;
    this.app.messages.instruct(this.app.bgBlock.bgEditor.active
      ? 'Editing the background: drag an image to move it, its corner to resize it; set how far away each is in the panel (farther moves slower as the view pans). Right-drag to pan, Esc or Done when finished.'
      : this.app.session.sim
      ? this.app.session.running
        ? 'Drag a bar, joint or gear to pull it (red arrow = force); it is measured in the inspector. Click a chip to see its console and ROS graph. Pause to pick parts to measure.'
        : 'Paused: click a part to measure it (again, or on empty space, to let it go), or drag it to set up a pull: keep holding and press Space to let it act. Click a quantity to graph it over time.'
      : this.app.initialTool.active
          ? this.app.initialTool.active.rate
            ? `Setting ${this.app.initialTool.active.label}: move the mouse to set the speed (the arrow shows the motion over half a second); the rest follows. Click to settle, Esc to cancel.`
            : `Setting ${this.app.initialTool.active.label}: the part is pulled towards the mouse; ${this.app.initialTool.active.ed.dragFree.length > 1 ? `it and the ${this.app.initialTool.active.ed.dragFree.length - 1} coordinate${this.app.initialTool.active.ed.dragFree.length === 2 ? '' : 's'} tied to it move` : 'only it moves'}, the rest is held. Click to settle, Esc to cancel.`
          : this.app.duplicator.active
          ? this.app.duplicator.active.label
            ? `Importing ${this.app.duplicator.active.label}: move to where it should go and click to place it (Esc to cancel).`
            : `Duplicating ${this.app.duplicator.active.frag.points.length} joint${this.app.duplicator.active.frag.points.length === 1 ? '' : 's'} and what is on them: move to where the copy should go and click to place it (Esc to cancel).`
          : this.app.pidPick
          ? `Now click what the PID controller on motor M${gearLabel(this.app.pidPick.gear)} should measure: a joint, bar, rack, gear, wheel or propeller (Esc to leave it without a sensor).`
          : this.app.constrainTool.active
          ? this.app.constrainTool.hint()
          : this.app.toolCtl.tool === 'wire' && this.app.wireTool.from !== null
          ? `Wiring chip ${chipLabel(this.app.wireTool.from)}: click a motor's housing, a PID controller, or a part to sense. Click the chip again, or press Esc, when done.`
          : this.app.toolCtl.tool === 'join' && this.app.joinTool.first
          ? `Now click the body to join to ${bodyName(this.app.doc.design, this.app.joinTool.first)} (or ${bodyName(this.app.doc.design, this.app.joinTool.first)} again to cancel).`
          : this.hints[this.app.toolCtl.tool]);
    this.app.renderInspector();
  }

  /** The right-click list's entries for the top block and the equations panel: undo, fit, clear, fold. */
  commands(): Command[] {
    const out: Command[] = [];
      for (const [id, group, hint] of [['#undo', 'Edit', 'Ctrl Z'], ['#fit', 'View', ''], ['#clear', 'Edit', '']] as const) {
        const b = $<HTMLButtonElement>(id);
        if (usable(b)) out.push({ label: textOf(b), group, hint: hint || undefined, keywords: b.title, run: () => b.click() });
      }
      const eom = $<HTMLButtonElement>('#eom-toggle');
      out.push({ label: `Equations panel: ${eom.textContent === '–' ? 'collapse' : 'expand'}`, group: 'View', run: () => eom.click() });
    return out;
  }
}
