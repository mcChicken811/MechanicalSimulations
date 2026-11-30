/**
 * The view of the drawing: its scale and origin (screen = origin + scale · world, y up), the
 * window's size, fitting the mechanism into the area the panels leave, and following a
 * mechanism that travels. While it follows a body (`Follower`) it is turned too (`View.rot`).
 *
 * @module
 */
import { anchorAt, chipAnchor, drawnPose } from '../mechanics/chips/anchors';
import { type Design, groundHeight } from '../mechanics/model';
import { toScreen, toWorld, type Vec, type View } from '../render/render';
import { turnedArea } from '../render/turned';
import type { DesignDocument } from './DesignDocument';
import type { SimulationSession } from './SimulationSession';

/** What the view needs from the rest of the app: the canvases it sizes, and what it fits or follows. */
export interface ViewportApp {
  readonly bgCanvas: HTMLCanvasElement;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly doc: DesignDocument;
  readonly session: SimulationSession;
}

/** What a mechanism can reach: its joints and chips, and the square round the circle each bar sweeps about a fixed joint at its end. */
function reachOf(d: Design): Vec[] {
  const pts: Vec[] = d.points.map((p) => [p.x, p.y]);
  const pose = drawnPose(d);
  for (const c of d.chips ?? []) {
    const an = chipAnchor(d, c);
    if (an) pts.push(anchorAt(an, pose));
  }
  const at = new Map(d.points.map((p) => [p.id, p]));
  for (const l of d.links) {
    const [a, b] = [at.get(l.a), at.get(l.b)];
    if (!a || !b) continue;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    for (const p of [a, b].filter((x) => x.kind === 'fixed')) pts.push([p.x - L, p.y - L], [p.x + L, p.y + L]);
  }
  return pts;
}

/** Below this turn (rad, about 0.06°) a view being turned back is upright. */
const UPRIGHT = 1e-3;

/** The view: scale, origin and the window's size. */
export class Viewport {
  // kg, for the mass tool
  
  W: number = 0;
  H: number = 0;
  readonly view: View;

  constructor(private readonly app: ViewportApp) {
    this.view = { scale: 170, ox: 0, oy: 0 };
  }

  /** Pan the view smoothly so the moving joints' centre stays in the middle of the free canvas. */
  follow() {
    let [cx, cy, k] = [0, 0, 0];
    for (const id of this.app.session.sim!.sys.derivation.joints.filter((j) => !j.ground).map((j) => j.id)) {
      const p = this.app.session.positions.get(id);
      if (p) [cx, cy, k] = [cx + p[0], cy + p[1], k + 1];
    }
    if (!k) return;
    const at = toScreen(this.view, [cx / k, cy / k]);
    const to = this.middle();
    this.view.ox += (to[0] - at[0]) * 0.08;
    this.view.oy += (to[1] - at[1]) * 0.08;
  }

  /** The middle of the free canvas (px): between the side bar and the equations panel. */
  middle(): Vec {
    return [(240 + (this.W > 900 ? this.W - 530 : this.W - 20)) / 2, this.H / 2];
  }

  /** Move the view so that w is at the screen point sp. */
  placeAt(w: Vec, sp: Vec) {
    const at = toScreen(this.view, w);
    this.view.ox += sp[0] - at[0];
    this.view.oy += sp[1] - at[1];
  }

  /** Turn the view to `rot`, about the middle of the window. */
  turnTo(rot: number) {
    if ((this.view.rot ?? 0) === rot) return;
    const mid: Vec = [this.W / 2, this.H / 2];
    const w = toWorld(this.view, mid);
    this.view.rot = rot;
    this.placeAt(w, mid);
  }

  /** Turn the view back upright, a little every frame. */
  straighten() {
    const { rot } = this.view;
    if (rot) this.turnTo(Math.abs(rot) < UPRIGHT ? 0 : rot * 0.88);
  }

  /** The view as it would be upright, the same point in the middle of the window. */
  upright(): { scale: number; ox: number; oy: number } {
    const { size, view } = turnedArea(this.view, this.W, this.H);
    return { scale: view.scale, ox: view.ox + (this.W - size) / 2, oy: view.oy + (this.H - size) / 2 };
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.app.canvas.width = Math.round(this.W * dpr);
    this.app.canvas.height = Math.round(this.H * dpr);
    this.app.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.app.bgCanvas.width = this.app.canvas.width;
    this.app.bgCanvas.height = this.app.canvas.height;
  }

  /** Fit the mechanism into the area between the toolbar and the equations panel. */
  /** Fit the mechanism in view, or the given box (an example's preferred view). */
  /**
   * Fit what the mechanism can reach: its joints and chips, and the circle each bar sweeps about a
   * fixed joint at its end (a pendulum swung up, an arm raised), for a design opened to run.
   */
  fitReach() {
    const pts = reachOf(this.app.doc.design);
    if (!pts.length) return this.fit();
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    this.fit({ x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] });
  }

  /** (Upright; a body followed turns it again.) */
  fit(box?: { x: [number, number]; y: [number, number] }) {
    const left = 240;
    const right = this.W > 900 ? this.W - 530 : this.W - 20;
    const top = 50;
    const bottom = this.H - 70;
    const pts = box ? ([[box.x[0], box.y[0]], [box.x[1], box.y[1]]] as Vec[]) : this.app.doc.design.points.map((p) => [p.x, p.y] as Vec);
    // with a ground, show the ground under the machine too
    const g = this.app.doc.design.ground;
    if (!box && g && pts.length) {
      const xs = pts.map((p) => p[0]);
      const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
      pts.push([lo, groundHeight(g, lo)], [hi, groundHeight(g, hi)], ...g.points.filter((p) => p[0] > lo && p[0] < hi));
    }
    const empty = !pts.length;
    if (empty) pts.push([0, 0]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // a margin in proportion to the mechanism, so a hand fills the view as a crane would
    const fit = (px: number, span: number) => px / (Math.max(span, 0.1) * 1.3 + 0.04);
    const scale = empty ? 170 : Math.min(fit(right - left, x1 - x0), fit(bottom - top, y1 - y0));
    this.view.rot = 0;
    this.view.scale = Math.min(20000, Math.max(25, scale));
    this.view.ox = (left + right) / 2 - ((x0 + x1) / 2) * this.view.scale;
    this.view.oy = (top + bottom) / 2 + ((y0 + y1) / 2) * this.view.scale;
  }
}
