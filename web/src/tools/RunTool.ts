import { DesignDocument } from '../app/DesignDocument';
import { SelectionModel } from '../app/SelectionModel';
import { SimulationSession } from '../app/SimulationSession';
import type { Selection, Vec } from '../render/render';
import type { DGear } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import type { Cue } from '../audio/sound';
import { PartLocator } from './PartLocator';

/**
 * Working the mechanism while it runs or is paused. Pressing a part grabs it (a spring and damper
 * towards the cursor pull it) and measures it; a chip is selected (its inspector: console, ROS
 * graph); a lever or PID controller is selected to be worked or tuned; a spring is selected to
 * change its stiffness. Paused, a click on the part already measured lets it go.
 *
 * @module
 */

/** What working the running mechanism needs from the rest of the app. */
export interface RunToolApp {
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly renderInspector: () => void;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
}

/** Working the mechanism while it runs or is paused: pulling parts, and choosing what to measure. */
/** What a press takes hold of while running: the selection, and the pull (if it pulls). */
type RunTarget = { sel: Selection | null; grab?: RunTool['grab']; cue?: Cue };

/** The target f makes of what a lookup found; null if it found nothing. */
const mapNull = <T>(x: T | null | undefined, f: (x: T) => RunTarget | null): RunTarget | null => (x === null || x === undefined ? null : f(x));

export class RunTool {
  /** A press on the drawing while paused: where, and whether it was on the part already measured. */
  private pausePress: { at: Vec; wasSelected: boolean } | null = null;
  /** The part being pulled: joints a and b and how far along (s), or a material point of a gear in its own frame. */
  grab: { a: number; b: number; s: number; gear?: { id: number; u: number; v: number } } | null = null;

  constructor(private readonly app: RunToolApp) {}

  /**
   * A press while it runs or is paused: a chip is selected (it is drawn over everything), a lever or
   * PID controller is selected (worked from the dock or tuned), a joint, bar, gear or propeller is grabbed and measured (its pull a spring to the
   * cursor), a spring is selected. Paused, a press on the part already measured lets it go (see
   * release).
   */
  press(w: Vec, sp: Vec) {
    const sim = this.app.session.sim;
    if (!sim) return;
    if (!this.app.session.running) this.notePausePress(w, sp);
    const t = this.targetAt(w, sim);
    if (t.cue) this.app.sfx(t.cue);
    if (t.grab) this.grab = t.grab;
    this.app.selModel.current = t.sel;
    this.app.renderInspector();
    if (this.app.session.replay) this.grab = null; // a replay is a record: parts are measured, not pulled
  }

  /**
   * Paused: a part pressed is measured and grabbed, as while running (drag to set up a pull, Space
   * to let it act); a click on the part already measured lets it go (see release).
   */
  private notePausePress(w: Vec, sp: Vec) {
    const hit = this.app.locate.at(w);
    const cur = this.app.selModel.current;
    this.pausePress = { at: sp, wasSelected: !!hit && hit.kind === cur?.kind && hit.id === cur?.id };
    if (hit && !this.pausePress.wasSelected) this.app.sfx('select');
  }

  /** What a press can take hold of while running, first first: what it selects, and what it pulls. */
  private readonly targets: ((w: Vec, sim: Simulator) => RunTarget | null)[] = [
    (w) => mapNull(this.app.locate.chip(w), (c) => ({ sel: { kind: 'chip', id: c.id } })), // its console and ROS graph, while it runs
    (w) => mapNull(this.app.locate.lever(w), (g) => ({ sel: { kind: 'lever', id: g.id } })), // worked from its control in the dock
    (w) => mapNull(this.app.locate.pid(w), (g) => ({ sel: { kind: 'pid', id: g.id } })), // tunable while it runs
    (w) => mapNull(this.app.locate.joint(w, null, true), (pid) => ({ sel: { kind: 'point', id: pid }, grab: { a: pid, b: pid, s: 0 }, cue: 'grab' })), // and draw its path
    (w, sim) => mapNull(this.app.locate.propeller(w), (pr) => (sim.sys.pointIndex.has(pr.center) ? { sel: { kind: 'gear', id: pr.id }, grab: { a: pr.center, b: pr.center, s: 0 } } : null)), // pulled by its centre
    (w, sim) => this.barTarget(w, sim),
    (w) => mapNull(this.app.locate.spring(w), (sp) => ({ sel: { kind: 'spring', id: sp.id } })),
    (w, sim) => mapNull(this.app.locate.gear(w), (g) => (sim.sys.pointIndex.has(g.center) ? this.gearTarget(g, w) : null)),
  ];

  /** The first target found at w (nothing selected if none). */
  private targetAt(w: Vec, sim: Simulator): RunTarget {
    for (const f of this.targets) {
      const t = f(w, sim);
      if (t) return t;
    }
    return { sel: null };
  }

  /** A bar, pulled at the point pressed, and measured. */
  private barTarget(w: Vec, sim: Simulator): RunTarget | null {
    const l = this.app.locate.link(w);
    const link = l && this.app.doc.design.links.find((x) => x.id === l.id);
    if (!l || !link || !sim.sys.pointIndex.has(link.a)) return null;
    return { sel: { kind: 'link', id: link.id }, grab: { a: link.a, b: link.b, s: l.s } };
  }

  /** A gear's disk, grabbed at the material point pressed, kept in the gear's own frame (its motor stays adjustable while it runs). */
  private gearTarget(gr: DGear, w: Vec): RunTarget {
    const c = this.app.locate.pos(gr.center);
    const a = this.app.locate.gearAngle(gr.id);
    const [dx, dy] = [w[0] - c[0], w[1] - c[1]];
    return { sel: { kind: 'gear', id: gr.id }, grab: { a: gr.center, b: gr.center, s: 0, gear: { id: gr.id, u: dx * Math.cos(a) + dy * Math.sin(a), v: -dx * Math.sin(a) + dy * Math.cos(a) } } };
  }

  /** Let go: the pull ends; paused, a click (no drag) on the part already measured lets it go. */
  release(sp: Vec) {
    this.grab = null;
    if (this.app.session.sim) this.app.session.sim.grab = null;
    // paused: a click (no drag) on the part already measured lets it go
    if (this.pausePress) {
      const p = this.pausePress;
      this.pausePress = null;
      if (this.app.session.sim && p.wasSelected && Math.hypot(sp[0] - p.at[0], sp[1] - p.at[1]) < 4) {
        this.app.selModel.current = null;
        this.app.renderInspector();
      }
    }
  }
}
