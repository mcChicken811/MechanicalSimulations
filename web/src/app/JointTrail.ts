/**
 * The path a selected joint moves along while it runs: the last 20 s, a point added each time
 * the joint moves about a pixel, the oldest end fading out.
 *
 * @module
 */
import { Simulator } from '../mechanics/simulate';
import type { SelectionModel } from './SelectionModel';
import type { SimulationSession } from './SimulationSession';
import type { Viewport } from './Viewport';

// ---- path of the selected joint ---------------------------------------------------
/** Points kept in the path; the oldest are dropped first. */
export const TRAIL_MAX = 24000;

/** How far back a path is traced (s): a selected joint's trail, and a phase plot's path. */
export const TRAIL_SECONDS = 20;

/** What the path needs from the rest of the app. */
export interface JointTrailApp {
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly viewport: Viewport;
}

/** The selected joint's path, kept as a ring of points. */
export class JointTrail {
  readonly path: { id: number; xs: Float64Array<ArrayBuffer>; ys: Float64Array<ArrayBuffer>; ts: Float64Array<ArrayBuffer>; start: number; n: number; };

  constructor(private readonly app: JointTrailApp) {
    this.path = { id: -1, xs: new Float64Array(TRAIL_MAX), ys: new Float64Array(TRAIL_MAX), ts: new Float64Array(TRAIL_MAX), start: 0, n: 0 };
  }

  /** The joint whose path is drawn: the selected joint, while a simulation exists. */
  target(): number {
    return this.app.session.sim && this.app.selModel.current?.kind === 'point' && this.app.session.sim.sys.pointIndex.has(this.app.selModel.current.id) ? this.app.selModel.current.id : -1;
  }

  reset(id = -1) {
    this.path.id = id;
    this.path.start = 0;
    this.path.n = 0;
    if (id >= 0 && this.app.session.sim) this.record(this.app.session.sim);
  }

  /** Append the joint's current position, skipping moves smaller than about a pixel. */
  record(s: Simulator) {
    const p = s.jointPosition(this.path.id);
    if (!p || this.nearLast(p)) return;
    const k = (this.path.start + this.path.n) % TRAIL_MAX;
    this.path.xs[k] = p[0];
    this.path.ys[k] = p[1];
    this.path.ts[k] = s.t;
    if (this.path.n < TRAIL_MAX) this.path.n++;
    else this.path.start = (this.path.start + 1) % TRAIL_MAX;
    this.dropBefore(s.t - TRAIL_SECONDS); // the last TRAIL_SECONDS only
  }

  /** Whether p is within about a pixel of the trail's last point. */
  private nearLast(p: [number, number]): boolean {
    if (!this.path.n) return false;
    const k = (this.path.start + this.path.n - 1) % TRAIL_MAX;
    return Math.hypot(p[0] - this.path.xs[k], p[1] - this.path.ys[k]) < 1.5 / this.app.viewport.view.scale;
  }

  /** The trail's points before time t dropped (the last kept). */
  private dropBefore(t: number) {
    while (this.path.n > 1 && this.path.ts[this.path.start] < t) {
      this.path.start = (this.path.start + 1) % TRAIL_MAX;
      this.path.n--;
    }
  }
}
