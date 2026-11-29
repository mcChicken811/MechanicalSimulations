/**
 * Grid mode: while Alt (Option on a Mac) is held, joints, radii, rail ends and paste offsets
 * snap to the grid as shown (its spacing follows the zoom, 1 m down to 1 mm). Pressing or
 * letting go of Alt moves what is being dragged onto the grid, or off it, at once.
 *
 * @module
 */
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import { gridStep, type Vec } from '../render/render';

/** What grid mode needs from the rest of the app. */
export interface SnapperApp {
  readonly applyDrags: (w: Vec, sp: Vec) => void;
  readonly lastPointer: { w: Vec; sp: Vec } | null;
  readonly session: SimulationSession;
  readonly viewport: Viewport;
}

/** Whether grid mode is on, and snapping to the grid. */
export class Snapper {
  altHeld: boolean = false;

  constructor(private readonly app: SnapperApp) {
    // Alt (Option) pressed or let go: grid mode on or off, at once, for whatever is being moved
    for (const ev of ['keydown', 'keyup'] as const)
      window.addEventListener(ev, (e) => {
        if (e.key !== 'Alt') return;
        if (ev === 'keydown') e.preventDefault(); // not the browser's menu bar (Windows)
        if (this.altHeld === (ev === 'keydown')) return;
        this.altHeld = ev === 'keydown';
        if (this.app.lastPointer && !this.app.session.sim) this.app.applyDrags(this.app.lastPointer.w, this.app.lastPointer.sp);
      });
    window.addEventListener('blur', () => (this.altHeld = false));
    // a pointer event knows too (Alt pressed while the window was elsewhere)
    for (const ev of ['pointerdown', 'pointermove'] as const) window.addEventListener(ev, (e) => (this.altHeld = e.altKey), { capture: true });
  }

  /** Whether moves and drawing snap to the grid now (Alt / Option held, while editing). */
  on() {
    return this.altHeld && !this.app.session.sim;
  }

  /** A coordinate on the grid as shown. */
  value(v: number) {
    const st = gridStep(this.app.viewport.view);
    return +(Math.round(v / st) * st).toFixed(6);
  }

  /** A length (radius, rail end) on the grid in grid mode: to half the grid's spacing, at least that. */
  length(r: number) {
    if (!this.on()) return r;
    const half = gridStep(this.app.viewport.view) / 2;
    return Math.max(half, Math.round(r / half) * half);
  }

  point(w: Vec): Vec {
    return this.on() ? [this.value(w[0]), this.value(w[1])] : w;
  }
}
