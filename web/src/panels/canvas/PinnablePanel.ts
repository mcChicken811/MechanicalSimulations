/**
 * A side panel that can be pinned on the drawing (a block of the side bar, the equations of motion,
 * the status bar): pinned, what it shows moves into a `CanvasPanel`, and the side panel does not
 * show; closing that panel (×) puts it back. What it shows is moved, not copied, so whatever writes
 * to it goes on. While its canvas panel is away (far out of the view during a run:
 * `CanvasPanel.setAway`) it shows at the side again, its pin not to be pressed, as it is pinned.
 *
 * @module
 */
import type { Vec } from '../../render/render';
import { esc } from '../../ui/dom';
import { CanvasPanel, type CanvasPanelApp, typingIn } from './CanvasPanel';
import type { CanvasPanels } from './CanvasPanels';
import { PIN_AWAY, PIN_TITLE } from './pinIcon';
import type { Placement } from './savedPlacement';

/** What is pinned. */
export interface Pinnable {
  title: string;
  /** As the right-click list calls it, after "the". */
  name: string;
  /** The canvas panel's class (its size is the stylesheet's). */
  className: string;
  /** The side panel: hidden while pinned. */
  side: HTMLElement;
  /** What it shows, moved to the drawing. */
  contents: HTMLElement[];
  /** Its pin button. */
  button: HTMLButtonElement;
  /** Where it opens (screen px), if not where the side panel is. */
  corner?: () => { left: number; top: number };
  /** The side panel was hidden or shown. */
  sideChanged?: () => void;
}

/** Where a panel of a size opens (screen px) to be at `r`, moved onto the screen if need be. */
export function cornerFor(r: { left: number; top: number }, [w, h]: Vec, [W, H]: Vec): Vec {
  return [Math.max(8, Math.min(r.left, W - w - 8)), Math.max(8, Math.min(r.top, H - h - 8))];
}

/** A side panel, and its place on the drawing while pinned. */
export class PinnablePanel {
  private panel: CanvasPanel | null = null;
  /** Where each of its contents belongs in the side panel. */
  private readonly homes: Comment[];
  /** A press that began in its contents is held. */
  private pressed = false;

  constructor(
    private readonly app: CanvasPanelApp,
    private readonly layer: CanvasPanels,
    private readonly what: Pinnable,
  ) {
    this.homes = what.contents.map((el) => {
      const home = document.createComment('pinned');
      el.before(home);
      el.addEventListener('pointerdown', () => (this.pressed = true));
      return home;
    });
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => this.pressed && setTimeout(() => (this.pressed = false)), true); // (after its click)
    what.button.addEventListener('click', () => this.pin());
  }

  get name(): string {
    return this.what.name;
  }

  get pinned(): boolean {
    return this.panel !== null;
  }

  /** Put it on the drawing: where it is, or at a place. */
  pin(place?: Placement) {
    if (this.panel) return;
    const { title, className, side, contents, corner } = this.what;
    const from = (corner ?? (() => side.getBoundingClientRect()))();
    const p = new CanvasPanel(this.app, this.app.toWorld([from.left, from.top]), { className: `pinned-panel ${className}` });
    p.setTitle(esc(title), title);
    p.el.querySelector('.cp-close')!.setAttribute('title', 'Unpin: back to the side');
    p.body.append(...contents);
    p.onClose = () => this.unpin();
    p.busy = () => this.pressed || contents.some(typingIn);
    p.onAway = (away) => this.goAway(away);
    this.panel = p;
    this.showSide(false);
    this.layer.add(p);
    if (place) p.setPlacement(place);
    else p.at = this.app.toWorld(cornerFor(from, [p.el.offsetWidth, p.el.offsetHeight], [innerWidth, innerHeight]));
    this.layer.place();
  }

  /** Back to the side. */
  unpin() {
    if (!this.panel) return;
    this.layer.remove(this.panel);
    this.goHome();
    this.panel = null;
  }

  /** Its place on the drawing while pinned, else null. */
  placement(): Placement | null {
    return this.panel?.placement() ?? null;
  }

  /** Its canvas panel went far out of the view in a run (it shows at the side meanwhile, not to be pinned again), or is back. */
  private goAway(away: boolean) {
    const { button, contents } = this.what;
    if (away) this.goHome();
    else {
      this.panel!.body.append(...contents);
      this.showSide(false);
    }
    button.disabled = away;
    button.title = away ? PIN_AWAY : PIN_TITLE;
  }

  /** What it shows, in the side panel, which shows. */
  private goHome() {
    this.what.contents.forEach((el, i) => this.homes[i].after(el));
    this.what.button.disabled = false;
    this.what.button.title = PIN_TITLE;
    this.showSide(true);
  }

  private showSide(show: boolean) {
    this.what.side.hidden = !show;
    this.what.sideChanged?.();
  }
}
