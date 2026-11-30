/**
 * Inspectors pinned on the drawing: each a `CanvasPanel` with the inspector of one part, whatever is
 * selected, linked to the part (dashed, as a program window to its chip). The side inspector goes on
 * showing the selected part, or, for one that is pinned, where it is.
 *
 * A pinned inspector is an `Inspector` of its own, given its own element and its part as the
 * selection. It is drawn again when the drawing or the run changes, once no press or typing in it is
 * under way, and its measurements every frame.
 *
 * It is deprecated (stamped, as it last was, not to be worked) once its part is removed, or another
 * drawing is opened. Parts' numbers are used again, so it comes back only for the same part: in its
 * own drawing (Undo, or the same one opened again), and after a removal, as it was. A project keeps
 * the pinned inspectors and their places (`saved`, `restore`), not those deprecated.
 *
 * One far out of the view during a run is away (`CanvasPanel.setAway`): the side inspector shows its
 * part meanwhile, as any other, but not to be pinned again.
 *
 * @module
 */
import type { DesignDocument } from '../../app/DesignDocument';
import type { Design } from '../../mechanics/model';
import type { Selection, Vec } from '../../render/render';
import { CanvasPanel, type CanvasPanelApp, typingIn } from '../canvas/CanvasPanel';
import type { CanvasPanels } from '../canvas/CanvasPanels';
import { Inspector, type InspectorApp } from './Inspector';
import type { SavedPin } from './savedPins';

/** What the pinned inspectors need from the rest of the app. */
export interface PinnedInspectorsApp extends CanvasPanelApp {
  readonly layer: CanvasPanels;
  readonly doc: DesignDocument;
  /** What an inspector needs (each gets its own element and selection). */
  readonly inspector: InspectorApp;
  /** A part was picked in a pinned inspector (a chip's wire, a motor's lever): the side inspector shows it. */
  readonly picked: () => void;
  /** Where a part is now (world), or null if it is not in the drawing. */
  readonly placeOf: (kind: Selection['kind'], id: number) => Vec | null;
  readonly sfx: InspectorApp['sfx'];
}

/** A part's own data in a design (a lever's and a PID controller's: their motor's), or undefined. */
export function partOf(d: Design, s: Selection): object | undefined {
  const motor = () => d.gears.find((g) => g.id === s.id)?.motor;
  switch (s.kind) {
    case 'lever':
      return motor()?.lever ?? motor()?.pid?.lever;
    case 'pid':
      return motor()?.pid;
    default:
      return { point: d.points, link: d.links, spring: d.springs, gear: d.gears, chip: d.chips ?? [], wire: d.wires ?? [] }[s.kind].find((x) => x.id === s.id);
  }
}

/** Whether a pinned part is still there, and is the same part: told apart from another with its number. */
export class PartWatch {
  /** The part as it last was. */
  private last: string;
  private removed = false;

  constructor(
    private readonly doc: DesignDocument,
    readonly part: Selection,
  ) {
    this.last = JSON.stringify(partOf(doc.design, part));
    this.drawing = doc.drawing;
  }

  private readonly drawing: number;

  /** Why the part is no longer there, or null while it is. */
  gone(): 'removed' | 'another drawing' | null {
    if (this.doc.drawing !== this.drawing) return 'another drawing';
    const now = JSON.stringify(partOf(this.doc.design, this.part));
    this.removed = now === undefined || (this.removed && now !== this.last);
    if (this.removed) return 'removed';
    this.last = now;
    return null;
  }
}

/** One part's inspector, on the drawing. */
class PinnedInspector extends CanvasPanel {
  readonly content: HTMLDivElement;
  readonly view: Inspector;
  readonly watch: PartWatch;
  /** The drawing or the run changed since it was drawn. */
  dirty = true;
  private pressed = false;

  constructor(
    protected override readonly app: PinnedInspectorsApp,
    readonly part: Selection,
    at: Vec,
    refreshOthers: (but: PinnedInspector) => void,
  ) {
    super(app, at, { className: 'pinned-inspector' });
    this.watch = new PartWatch(app.doc, part);
    this.content = document.createElement('div');
    this.content.className = 'inspector-body';
    this.body.append(this.content);
    const picked = (v: Selection | null) => {
      if (!v) return; // (its part has gone: it is stamped instead)
      app.inspector.selModel.current = v;
      app.picked();
    };
    const selModel = Object.create(app.inspector.selModel, { current: { get: () => part, set: picked }, multi: { get: () => null, set: () => {} } });
    const designChanged: InspectorApp['designChanged'] = (opts) => {
      app.inspector.designChanged({ ...opts, pinned: true });
      if (opts?.keepInspector) refreshOthers(this);
    };
    this.view = new Inspector(Object.create(app.inspector, { inspectorEl: { value: this.content }, selModel: { value: selModel }, designChanged: { value: designChanged }, pins: { value: null } }) as InspectorApp);
    // once its part has gone nothing in it works: not even a box's last change, as it loses the keyboard
    for (const ev of ['change', 'input', 'click']) this.content.addEventListener(ev, (e) => this.watch.gone() && e.stopPropagation(), { capture: true });
    this.el.addEventListener('pointerdown', () => (this.pressed = true));
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, this.letGo, true);
  }

  /** The press is over (after its click has been dealt with). */
  private readonly letGo = () => {
    if (this.pressed) setTimeout(() => (this.pressed = false));
  };

  /** Draw it again, the folds in it as they were. */
  draw() {
    this.dirty = false;
    const open = [...this.content.querySelectorAll('details')].map((d) => d.open);
    this.view.render();
    this.content.querySelectorAll('details').forEach((d, i) => (d.open = open[i] ?? d.open));
    const h = this.content.querySelector('h4');
    if (h) this.setTitle(h.innerHTML, h.textContent!.trim());
  }

  /** Whether something in it is in use: a press, or a box being typed in. */
  private inUse(): boolean {
    const a = document.activeElement;
    return this.pressed || (!!a && this.content.contains(a) && a.matches('input:not([type="checkbox"]), textarea'));
  }

  /** Bring it up to date (every frame). */
  update() {
    const gone = this.watch.gone();
    this.setStale(gone && `Deprecated: ${this.name()} ${gone === 'removed' ? 'has been removed' : 'is in another drawing'}.`);
    if (this.content.inert !== (gone !== null)) this.content.inert = gone !== null;
    if (gone || this.away) {
      this.dirty = true; // (drawn afresh when it is back)
      return;
    }
    if (this.dirty && !this.inUse()) this.draw();
    this.view.updateMeasures();
    this.view.live();
  }

  /** What it is of, from its title. */
  private name(): string {
    return this.el.querySelector('.cp-label span')!.textContent!.replace(/ measured$/, '');
  }

  override targets(): Vec[] {
    const at = this.stale === null ? this.app.placeOf(this.part.kind, this.part.id) : null;
    return at ? [at] : [];
  }

  override dispose() {
    for (const ev of ['pointerup', 'pointercancel']) window.removeEventListener(ev, this.letGo, true);
    super.dispose();
  }
}

/** The inspectors pinned on the drawing. */
export class PinnedInspectors {
  private readonly panels: PinnedInspector[] = [];

  constructor(private readonly app: PinnedInspectorsApp) {}

  /** A part's pinned inspector, if it has one (not one left from another drawing, or of a part removed). */
  private find(s: Selection): PinnedInspector | undefined {
    return this.panels.find((p) => p.part.kind === s.kind && p.part.id === s.id && p.watch.gone() === null);
  }

  has(s: Selection): boolean {
    return !!this.find(s);
  }

  /** Whether a part's inspector is on the drawing: pinned, and not away. */
  shown(s: Selection): boolean {
    return this.find(s)?.away === false;
  }

  /** Pin a part's inspector, beside the side inspector at `beside`; or bring forward the one it has. */
  pin(s: Selection, beside: DOMRect) {
    if (this.has(s)) return this.show(s);
    const step = 28 * (this.panels.length % 6);
    const at: Vec = [Math.max(8, beside.left - 300 - 16 - step), Math.max(8, Math.min(beside.top, innerHeight - 380) - step)];
    this.add(s, this.app.toWorld(at));
    this.app.layer.place();
    this.app.sfx('select');
    this.app.picked();
  }

  private add(s: Selection, at: Vec): PinnedInspector {
    const p = new PinnedInspector(this.app, { ...s }, at, (but) => this.refresh(but));
    p.onClose = () => this.close(p);
    const atSide = () => s.kind === this.app.inspector.selModel.current?.kind && s.id === this.app.inspector.selModel.current.id;
    p.busy = () => atSide() && typingIn(this.app.inspector.inspectorEl);
    p.onAway = () => atSide() && this.app.picked();
    this.panels.push(p);
    this.app.layer.add(p);
    p.draw();
    return p;
  }

  /** The pinned inspectors as a project keeps them. */
  saved(): SavedPin[] {
    return this.panels.filter((p) => p.watch.gone() === null).map((p) => ({ ...p.placement(), part: p.part }));
  }

  /** The pinned inspectors of a project in place of those open (those whose parts are in the drawing). */
  restore(saved: SavedPin[]) {
    for (const p of [...this.panels]) this.remove(p);
    for (const s of saved) if (partOf(this.app.doc.design, s.part)) this.add(s.part, s.at).setPlacement(s);
    this.app.picked();
  }

  /** A part's pinned inspector, opened out and brought forward (into view, if it is out of it). */
  show(s: Selection) {
    const p = this.find(s);
    if (!p) return;
    p.fold(false);
    const r = p.rect();
    if (r.x > innerWidth - 60 || r.y > innerHeight - 40 || r.x + r.w < 60 || r.y + r.h < 40) p.at = this.app.toWorld([(innerWidth - r.w) / 2, (innerHeight - r.h) / 2]);
    this.app.layer.activate(p);
    this.app.layer.place();
  }

  private remove(p: PinnedInspector) {
    this.panels.splice(this.panels.indexOf(p), 1);
    this.app.layer.remove(p);
  }

  private close(p: PinnedInspector) {
    this.remove(p);
    this.app.picked(); // (its part, if selected, shows at the side again)
  }

  /** The drawing, the selection or the run changed: drawn again at the next frame (but one that keeps itself current). */
  refresh(but?: PinnedInspector) {
    for (const p of this.panels) if (p !== but) p.dirty = true;
  }

  /** A run ended: their measurements first at the next. */
  stopped() {
    for (const p of this.panels) p.view.inspectSettings = false;
    this.refresh();
  }

  /** Bring them up to date (every frame). */
  update() {
    for (const p of this.panels) p.update();
  }

  /** Each pinned inspector, as an inspector. */
  get views(): Inspector[] {
    return this.panels.map((p) => p.view);
  }

  /** The inspector pinned for a part, if it is on the drawing. */
  viewOf(s: Selection | null): Inspector | null {
    return s && this.shown(s) ? this.find(s)!.view : null;
  }

  /** The measurements shown, each with the element they are in. */
  measureViews(): { el: HTMLElement; view: NonNullable<Inspector['measureView']> }[] {
    return this.panels.flatMap((p) => (p.view.measureView ? [{ el: p.content, view: p.view.measureView }] : []));
  }
}
