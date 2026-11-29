import { DesignDocument } from '../app/DesignDocument';
import { SelectionModel } from '../app/SelectionModel';
import { SimulationSession } from '../app/SimulationSession';
import type { Vec } from '../render/render';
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
    if (!this.app.session.running) {
      // paused: a part pressed is measured and grabbed, as while running (drag to set up a pull, Space
      // to let it act); a click on the part already measured lets it go (see pointerup)
      const hit = this.app.locate.at(w);
      this.pausePress = { at: sp, wasSelected: !!hit && hit.kind === this.app.selModel.current?.kind && hit.id === this.app.selModel.current?.id };
      if (hit && !this.pausePress.wasSelected) this.app.sfx('select');
    }
    const chip = this.app.locate.chip(w);
    const lv = chip ? null : this.app.locate.lever(w);
    const pc = chip || lv ? null : this.app.locate.pid(w);
    const pid = chip || lv || pc ? null : this.app.locate.joint(w, null, true);
    if (chip) {
      this.app.selModel.current = { kind: 'chip', id: chip.id }; // its console and ROS graph, while it runs
      this.app.renderInspector();
    } else if (lv) {
      this.app.selModel.current = { kind: 'lever', id: lv.id }; // worked from its control in the dock
      this.app.renderInspector();
    } else if (pc) {
      this.app.selModel.current = { kind: 'pid', id: pc.id }; // tunable while it runs
      this.app.renderInspector();
    } else if (pid !== null) {
      this.app.sfx('grab');
      this.grab = { a: pid, b: pid, s: 0 };
      this.app.selModel.current = { kind: 'point', id: pid }; // and draw its path
      this.app.renderInspector();
    } else {
      const l = this.app.locate.link(w);
      const link = l && this.app.doc.design.links.find((x) => x.id === l.id);
      const spr = this.app.locate.spring(w);
      const gr = this.app.locate.gear(w);
      const pr = this.app.locate.propeller(w);
      if (pr && sim.sys.pointIndex.has(pr.center)) {
        this.grab = { a: pr.center, b: pr.center, s: 0 }; // pulled by its centre
        this.app.selModel.current = { kind: 'gear', id: pr.id };
        this.app.renderInspector();
      } else if (l && link && sim.sys.pointIndex.has(link.a)) {
        this.grab = { a: link.a, b: link.b, s: l.s };
        this.app.selModel.current = { kind: 'link', id: link.id }; // and measure it
        this.app.renderInspector();
      } else if (spr) {
        this.app.selModel.current = { kind: 'spring', id: spr.id };
        this.app.renderInspector();
      } else if (gr && sim.sys.pointIndex.has(gr.center)) {
        // grab the gear disk at this material point, stored in the gear's own frame
        const c = this.app.locate.pos(gr.center);
        const a = this.app.locate.gearAngle(gr.id);
        const [dx, dy] = [w[0] - c[0], w[1] - c[1]];
        this.grab = { a: gr.center, b: gr.center, s: 0, gear: { id: gr.id, u: dx * Math.cos(a) + dy * Math.sin(a), v: -dx * Math.sin(a) + dy * Math.cos(a) } };
        this.app.selModel.current = { kind: 'gear', id: gr.id }; // its motor stays adjustable while it runs
        this.app.renderInspector();
      } else {
        this.app.selModel.current = null;
        this.app.renderInspector();
      }
    }
    if (this.app.session.replay) this.grab = null; // a replay is a record: parts are measured, not pulled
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
