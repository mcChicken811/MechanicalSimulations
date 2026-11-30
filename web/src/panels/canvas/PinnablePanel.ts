/**
 * A side panel that can be pinned on the drawing (the equations of motion, the status bar): pinned,
 * what it shows moves into a `CanvasPanel` where it was, and the side panel does not show; closing
 * that panel (×) puts it back. What it shows is moved, not copied, so whatever writes to it goes on.
 *
 * @module
 */
import type { Vec } from '../../render/render';
import { CanvasPanel, type CanvasPanelApp } from './CanvasPanel';
import type { CanvasPanels } from './CanvasPanels';

/** What is pinned. */
export interface Pinnable {
  title: string;
  /** The canvas panel's class (its size is the stylesheet's). */
  className: string;
  /** The side panel: hidden while pinned. */
  side: HTMLElement;
  /** What it shows, moved to the drawing. */
  contents: HTMLElement[];
  /** Its pin button. */
  button: HTMLElement;
  /** Its size as it opens on the drawing (px), to keep it on the screen. */
  size: Vec;
}

/** Where a panel of a size opens (screen px) to be where the side panel at `r` was: at its corner, moved onto the screen if need be. */
export function cornerFor(r: { left: number; top: number }, [w, h]: Vec, [W, H]: Vec): Vec {
  return [Math.max(8, Math.min(r.left, W - w - 8)), Math.max(8, Math.min(r.top, H - h - 8))];
}

/** A side panel, and its place on the drawing while pinned. */
export class PinnablePanel {
  private panel: CanvasPanel | null = null;
  /** Where each of its contents belongs in the side panel. */
  private readonly homes: Comment[];

  constructor(
    private readonly app: CanvasPanelApp,
    private readonly layer: CanvasPanels,
    private readonly what: Pinnable,
  ) {
    this.homes = what.contents.map((el) => {
      const home = document.createComment('pinned');
      el.before(home);
      return home;
    });
    what.button.addEventListener('click', () => this.pin());
  }

  get pinned(): boolean {
    return this.panel !== null;
  }

  /** Put it on the drawing, where it is. */
  pin() {
    if (this.panel) return;
    const { title, className, side, contents, size } = this.what;
    const at = cornerFor(side.getBoundingClientRect(), size, [innerWidth, innerHeight]);
    const p = new CanvasPanel(this.app, this.app.toWorld(at), { className: `pinned-panel ${className}` });
    p.setTitle(title, title);
    p.el.querySelector('.cp-close')!.setAttribute('title', 'Unpin: back to the side');
    p.body.append(...contents);
    p.onClose = () => this.unpin();
    this.panel = p;
    side.hidden = true;
    this.layer.add(p);
    this.layer.place();
  }

  /** Back to the side. */
  unpin() {
    if (!this.panel) return;
    this.what.contents.forEach((el, i) => this.homes[i].after(el));
    this.layer.remove(this.panel);
    this.panel = null;
    this.what.side.hidden = false;
  }
}
