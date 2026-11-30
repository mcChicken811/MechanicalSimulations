/**
 * What the view follows during a run, when it is asked to (`settings.follow`): the whole mechanism,
 * its moving joints' centre kept in the middle (`Viewport.follow`); or one rigid body (a bar or rack,
 * a gear, wheel or propeller, a motor's housing), which the view moves and turns with, so that the body
 * stays as it was on the screen and the rest of the world moves about it. The body is picked on the
 * drawing (`startPick`), or in its right-click list.
 *
 * Following a body, the view is turned by as much as the body has turned since it was first followed,
 * and eased until the body is in the middle of the free canvas. It is turned back once it follows no
 * body, at once when the run ends.
 *
 * @module
 */
import { bodyName, type DBodyRef } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import { toScreen, type Selection, type Vec } from '../render/render';
import { wrapAngle } from '../render/turned';
import type { PartLocator } from '../tools/PartLocator';
import type { Messages } from '../ui/messages';
import type { DesignDocument } from './DesignDocument';
import type { SimulationSession } from './SimulationSession';
import type { Viewport } from './Viewport';

/** A body's frame: its origin (m) and turn (rad), as a place and a direction in the world. */
export interface BodyFrame {
  x: number;
  y: number;
  turn: number;
}

/** What following needs from the rest of the app. */
export interface FollowerApp {
  readonly doc: DesignDocument;
  readonly editingBackground: () => boolean;
  readonly locate: Pick<PartLocator, 'allAt' | 'pos' | 'gearAngle' | 'motorAngle'>;
  readonly messages: Pick<Messages, 'notify'>;
  readonly session: SimulationSession;
  readonly settings: { follow: boolean };
  readonly viewport: Viewport;
  /** What is followed, or whether it is being picked, changed. */
  readonly changed: () => void;
}

/** A body in a project file, or null if it is not one. */
export function validBody(v: unknown): DBodyRef | null {
  const r = v as Partial<DBodyRef> | null | undefined;
  return r && ['link', 'gear', 'motor'].includes(r.kind!) && Number.isInteger(r.id) ? { kind: r.kind!, id: r.id! } : null;
}

/** What the view follows. */
export class Follower {
  /** The body followed; null for the whole mechanism. */
  target: DBodyRef | null = null;
  /** The next press on the drawing picks what to follow. */
  picking = false;
  /** The view's turn plus the body's, constant while it is followed; null until it is. */
  private base: number | null = null;
  /** The body's middle as the view last showed it; null if it is to start from where it is. */
  private last: Vec | null = null;
  /** The drawing the body is of. */
  private drawing = -1;

  constructor(private readonly app: FollowerApp) {}

  /** What is followed, in words. */
  get name(): string {
    return this.target ? bodyName(this.app.doc.design, this.target) : 'the mechanism';
  }

  /** What is followed as text, '' unless it is a body: a joint's path is drawn in its frame. */
  get key(): string {
    return this.app.settings.follow && this.target ? `${this.target.kind}:${this.target.id}` : '';
  }

  /** Follow a body, or (null) the whole mechanism. */
  follow(body: DBodyRef | null) {
    this.picking = false;
    this.app.settings.follow = true;
    this.set(body);
  }

  /** Follow nothing. */
  stop() {
    this.app.settings.follow = false;
    this.app.changed();
  }

  /** The body to follow when the view follows (from a project, or none for an example). */
  set(body: DBodyRef | null) {
    if (body?.kind !== this.target?.kind || body?.id !== this.target?.id) this.base = this.last = null;
    this.target = body && this.exists(body) ? { kind: body.kind, id: body.id } : null;
    this.drawing = this.app.doc.drawing;
    this.app.changed();
  }

  /** Whether a body is the one followed. */
  follows(body: DBodyRef): boolean {
    return this.app.settings.follow && this.target?.kind === body.kind && this.target.id === body.id;
  }

  /** Pick what to follow: the next press on the drawing says; again, or Esc, and it is as it was. */
  startPick() {
    this.picking = !this.picking;
    this.app.changed();
  }

  cancelPick() {
    this.picking = false;
    this.app.changed();
  }

  /** A press at w while picking: the body there, or on empty space the whole mechanism; on what is no body (a spring, a joint alone), still picking. */
  pickAt(w: Vec) {
    const hits = this.app.locate.allAt(w).filter((x): x is Selection => x !== 'ground');
    const bodies = hits.map((s) => this.bodyOf(s)).filter((b) => b !== null);
    if (hits.length && !bodies.length) return this.app.messages.notify('Click a bar, rack, gear, wheel or propeller to follow it, or empty space for the whole mechanism (Esc to leave it as it was).');
    this.follow(bodies[0] ?? null);
    this.app.messages.notify(`The view follows ${this.name}${this.target ? ', turning with it,' : ''} while it runs.`);
  }

  /** The body a part is, or is fixed on (a chip's, a lever's or controller's housing); null if none. */
  bodyOf(s: Selection): DBodyRef | null {
    const gear = (id: number) => this.app.doc.design.gears.find((g) => g.id === id);
    switch (s.kind) {
      case 'link':
      case 'gear':
        return { kind: s.kind, id: s.id };
      case 'lever':
      case 'pid':
        return { kind: gear(s.id)?.propeller ? 'gear' : 'motor', id: s.id }; // (a propeller's motor is its hub)
      case 'chip':
        return this.app.doc.design.chips?.find((c) => c.id === s.id)?.on ?? null;
      default:
        return null;
    }
  }

  private exists(b: DBodyRef): boolean {
    const d = this.app.doc.design;
    if (b.kind === 'link') return d.links.some((l) => l.id === b.id);
    return d.gears.some((g) => g.id === b.id && (b.kind === 'gear' || !!g.motor));
  }

  /** The drawing changed: a body no longer in it, or of another drawing, is no longer followed. */
  designChanged() {
    if (this.target && (this.drawing !== this.app.doc.drawing || !this.exists(this.target))) this.set(null);
  }

  /** The followed body's frame as drawn, or as the simulator has it now; null with none. */
  frame(sim?: Simulator): BodyFrame | null {
    if (!this.key || !this.exists(this.target!)) return null;
    const { kind, id } = this.target!;
    const at = (p: number): Vec => sim?.jointPosition(p) ?? this.app.locate.pos(p);
    if (kind === 'link') {
      const l = this.app.doc.design.links.find((x) => x.id === id)!;
      const [a, b] = [at(l.a), at(l.b)];
      return { x: a[0], y: a[1], turn: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    const [x, y] = at(this.app.doc.design.gears.find((g) => g.id === id)!.center);
    const turns = sim && (kind === 'gear' ? sim.gearAngles() : sim.motorAngles());
    const { locate } = this.app;
    return { x, y, turn: turns?.get(id) ?? (kind === 'gear' ? locate.gearAngle(id) : locate.motorAngle(id)) };
  }

  /** The followed body's middle as drawn: a bar's, or a gear's centre. */
  private middle(f: BodyFrame): Vec {
    const l = this.target!.kind === 'link' && this.app.doc.design.links.find((x) => x.id === this.target!.id);
    if (!l) return [f.x, f.y];
    const [bx, by] = this.app.locate.pos(l.b);
    return [(f.x + bx) / 2, (f.y + by) / 2];
  }

  /** The run goes on with another mechanism (bars broke): the body's middle may be elsewhere on it. */
  rebuilt() {
    this.last = null;
  }

  /** The run ended: the view upright, what is followed where it was on the screen. */
  ended() {
    const at = this.last && toScreen(this.app.viewport.view, this.last);
    const f = this.frame();
    this.app.viewport.turnTo(0);
    if (at && f) this.app.viewport.placeAt(this.middle(f), at);
    this.base = this.last = null;
  }

  /** Follow on (every frame of a run): `running`, or paused, when the view is the user's to pan. */
  update(running: boolean) {
    const { viewport, settings } = this.app;
    if (this.app.editingBackground()) return viewport.turnTo(0); // (its images are placed on an upright view)
    const f = this.frame();
    if (f) return this.lock(f, running);
    this.base = this.last = null;
    if (running && settings.follow) viewport.follow();
    viewport.straighten();
  }

  /** The view turned with the body, and the body's middle where it was on the screen, eased to the middle of the free canvas. */
  private lock(f: BodyFrame, running: boolean) {
    const { viewport } = this.app;
    const p = this.middle(f);
    this.base ??= (viewport.view.rot ?? 0) + f.turn;
    const at = toScreen(viewport.view, this.last ?? p);
    const to = viewport.middle();
    const k = running ? 0.08 : 0;
    viewport.view.rot = wrapAngle(this.base - f.turn);
    viewport.placeAt(p, [at[0] + (to[0] - at[0]) * k, at[1] + (to[1] - at[1]) * k]);
    this.last = p;
  }
}
