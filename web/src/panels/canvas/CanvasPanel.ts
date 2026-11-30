/**
 * A panel in the drawing (a chip's program window, a graph): its corner is a point of the world
 * and it is drawn at the zoom now over the zoom it opened at, so it pans and zooms with the
 * machine and opens at its default size (the CSS's, in px). Drawn small it keeps its size but
 * shows only its title (below DETAIL_FULL), then nothing (below DETAIL_TITLE). Its title bar (all
 * of it, collapsed or drawn small) is its handle: press and move DRAG_START px to drag it, release
 * before that to collapse it to its title bar or open it out. Its corner resizes it; ⤢ enlarges it
 * in the middle of the screen (⤡ puts it back); × closes it. `CanvasPanels` places, selects and
 * stacks them.
 *
 * What it holds goes in `body`; `info` (beside the title) and `buttons` (before ⤢ ×) are the
 * kind's own. A kind overrides `folded`, `zoomed` and `targets` to follow those. Stamped
 * (`setStale`), it is deprecated: what it shows is no longer of the drawing. One pinned from the side
 * (`onAway`) goes away while it is far out of the view during a run, and shows at the side instead.
 *
 * @module
 */
import type { Vec } from '../../render/render';
import { DRAG_START } from '../../tools/SelectTool';
import type { Placement } from './savedPlacement';

/** What a canvas panel needs from the rest of the app. */
export interface CanvasPanelApp {
  /** World ↔ screen (px), with the view as it is now. */
  readonly toScreen: (v: Vec) => Vec;
  readonly toWorld: (p: Vec) => Vec;
  /** The view's zoom (px per m). */
  readonly zoom: () => number;
}

/** Below this scale (on screen over its own size) a panel shows only its title: its content would read under 8 px. */
export const DETAIL_FULL = 0.6;
/** Below this scale a panel is a blank panel. */
export const DETAIL_TITLE = 0.25;

/** How much of a panel shows, drawn at scale k: everything, its title, or nothing. */
export type Detail = 'full' | 'title' | 'blank';

/** How much of a panel drawn at scale k shows. */
export function detailAt(k: number): Detail {
  return k >= DETAIL_FULL ? 'full' : k >= DETAIL_TITLE ? 'title' : 'blank';
}

/** An enlarged panel's size on screen (px): 84 % of the window, at most 960 × 600. */
export function enlargedSize(): Vec {
  return [Math.min(960, innerWidth * 0.84), Math.min(600, innerHeight * 0.74)];
}

/** Whether something in el is being typed in. */
export function typingIn(el: HTMLElement): boolean {
  const a = document.activeElement;
  return !!a && el.contains(a) && a.matches('input:not([type="checkbox"]):not([type="range"]), textarea');
}

/** One panel in the drawing. */
export class CanvasPanel {
  readonly el: HTMLDivElement;
  /** What the panel holds. */
  readonly body: HTMLDivElement;
  /** The panel's top-left corner, in the world (m). */
  at: Vec;
  /** The zoom it is drawn at its own size at (px per m): the zoom it opened (or was enlarged) at. */
  openedAt: number;
  collapsed = false;
  /** How much of it shows at the scale it is drawn at (set as the view zooms). */
  detail: Detail = 'full';
  /** Its size as laid out (px, before its scale), kept by a ResizeObserver so placing it never reads the layout. */
  size: Vec = [0, 0];
  /** Why it is deprecated (its stamp's tooltip), or null while it is not. */
  stale: string | null = null;
  /** While enlarged, where it was and how big, to put it back. */
  private before: { at: Vec; openedAt: number; width: string; height: string } | null = null;
  /** Called on every press in the panel (bring it forward and select it; set by `CanvasPanels`). */
  activate: (p: CanvasPanel) => void = () => {};
  /** Whether it is away: not on the drawing for now (its size and place kept). */
  away = false;
  /** It went away (it is at the side instead), or is back; null for a panel that never does. */
  onAway: ((away: boolean) => void) | null = null;
  /** Whether what it shows is in use at the side, so that it is not to come back yet. */
  busy: () => boolean = () => false;
  /** Called when its × is pressed. */
  onClose: (() => void) | null = null;
  private readonly resize = new ResizeObserver(([e]) => {
    if (this.away) return; // (its size is kept)
    const b = e.borderBoxSize?.[0];
    this.size = b ? [b.inlineSize, b.blockSize] : [this.el.offsetWidth, this.el.offsetHeight];
  });

  constructor(
    protected readonly app: CanvasPanelApp,
    at: Vec,
    opts: { className: string; info?: string; buttons?: string },
  ) {
    this.at = at;
    this.openedAt = app.zoom();
    this.el = document.createElement('div');
    this.el.className = `canvas-panel panel ${opts.className}`;
    const tip = 'Drag to move; click to collapse or open out';
    this.el.innerHTML = `
      <div class="cp-head" title="${tip}"><b class="cp-name"></b>${opts.info ?? ''}<span class="cp-buttons">${opts.buttons ?? ''}<button class="cp-big" title="Enlarge">⤢</button><button class="cp-close" title="Close">×</button></span></div>
      <div class="cp-body"></div>
      <div class="cp-label" title="${tip}"><span></span></div>`;
    this.body = this.el.querySelector('.cp-body')!;
    this.el.querySelector('.cp-big')!.addEventListener('click', () => this.enlarge(!this.before));
    this.el.querySelector('.cp-close')!.addEventListener('click', () => this.onClose?.());
    // (a quantity pressed, in an inspector or the status bar, goes to the graph selected: it stays so)
    this.el.addEventListener('pointerdown', (e) => (e.target as Element).closest('.m-row, [data-q]') || this.activate(this), { capture: true });
    this.el.addEventListener('pointerdown', (e) => this.press(e));
    this.resize.observe(this.el);
  }

  /** The title: as HTML on its title bar, as text where it is drawn small. */
  setTitle(html: string, text: string) {
    this.el.querySelector('.cp-name')!.innerHTML = html;
    this.el.querySelector('.cp-label span')!.textContent = text;
  }

  /** Collapse to the title bar, or open out again. */
  fold(collapsed: boolean) {
    this.collapsed = collapsed;
    this.el.classList.toggle('collapsed', collapsed);
    this.folded(collapsed);
  }

  /** It was collapsed or opened out (a kind's own reaction). */
  protected folded(_collapsed: boolean) {}

  /** The view zoomed: a kind whose content needs the scale (`scale()`) follows it. */
  zoomed() {}

  /** The points of the world it is linked to (its chip, its part). */
  targets(): Vec[] {
    return [];
  }

  /** Stamp it deprecated (why), or not (null). */
  setStale(why: string | null) {
    if (why === this.stale) return;
    this.stale = why;
    let stamp = this.body.querySelector<HTMLElement>(':scope > .cp-stamp');
    if (!stamp) {
      stamp = document.createElement('div');
      stamp.className = 'cp-stamp';
      stamp.textContent = 'Deprecated';
      this.body.append(stamp);
    }
    stamp.hidden = why === null;
    stamp.title = why ?? '';
    this.el.classList.toggle('stale', why !== null);
  }

  /** Take it off the drawing (it shows at the side instead), or put it back once it is not in use there. */
  setAway(away: boolean) {
    if (away === this.away || (!away && this.busy())) return;
    this.away = away;
    this.el.hidden = away;
    this.onAway?.(away);
  }

  /** How much it is scaled for the zoom now: 1 at the zoom it opened (or was enlarged) at. */
  scale(): number {
    return this.app.zoom() / this.openedAt;
  }

  /** Show as much of it as fits its scale; drawn small, the keyboard leaves it. */
  setDetail(d: Detail) {
    if (d === this.detail) return;
    this.detail = d;
    this.el.classList.toggle('detail-title', d === 'title');
    this.el.classList.toggle('detail-blank', d === 'blank');
    if (d !== 'full' && this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  /** Where it is drawn on screen (px): its corner, and its size as scaled. */
  rect(): { x: number; y: number; w: number; h: number } {
    const [x, y] = this.app.toScreen(this.at);
    const k = this.scale();
    return { x, y, w: this.size[0] * k, h: this.size[1] * k };
  }

  /** Where it is (enlarged: where it goes back to). */
  placement(): Placement {
    const { at, openedAt, width, height } = this.before ?? { at: this.at, openedAt: this.openedAt, width: this.el.style.width, height: this.el.style.height };
    return { at: [...at], zoom: openedAt, width: parseFloat(width) || undefined, height: parseFloat(height) || undefined, collapsed: this.collapsed, z: Number(this.el.style.zIndex) };
  }

  /** Put it where `placement` said it was. */
  setPlacement(p: Placement) {
    this.at = [...p.at];
    this.openedAt = p.zoom;
    this.el.style.width = p.width ? `${p.width}px` : '';
    this.el.style.height = p.height ? `${p.height}px` : '';
    if (p.z !== undefined) this.el.style.zIndex = String(p.z);
    this.fold(!!p.collapsed);
  }

  /** Enlarge it in the middle of the screen, at its own scale (1) whatever the zoom; or put it back where it was, at its size. */
  enlarge(on: boolean) {
    const b = this.el.querySelector<HTMLButtonElement>('.cp-big')!;
    [b.textContent, b.title] = on ? ['⤡', 'Shrink back'] : ['⤢', 'Enlarge'];
    this.el.classList.toggle('enlarged', on);
    if (on === !!this.before) return;
    if (!on) {
      const was = this.before!;
      this.before = null;
      [this.at, this.openedAt, this.el.style.width, this.el.style.height] = [was.at, was.openedAt, was.width, was.height];
      return;
    }
    this.before = { at: this.at, openedAt: this.openedAt, width: this.el.style.width, height: this.el.style.height };
    const [w, h] = enlargedSize();
    this.openedAt = this.app.zoom();
    [this.el.style.width, this.el.style.height] = [`${w}px`, `${h}px`];
    this.at = this.app.toWorld([(innerWidth - w) / 2, (innerHeight - h) / 2]);
    this.fold(false);
  }

  /** Whether a press on target takes the panel: its title bar, or anywhere while it shows no content (never its buttons). */
  private isHandle(target: HTMLElement): boolean {
    if (target.closest('button')) return false;
    return this.collapsed || this.detail !== 'full' || !!target.closest('.cp-head');
  }

  /**
   * A press on its handle: once the pointer has gone DRAG_START px it drags the panel (its corner
   * following the pointer, in the world); released before that, it collapses or opens out.
   */
  private press(e: PointerEvent) {
    if (e.button !== 0 || !this.isHandle(e.target as HTMLElement)) return;
    e.preventDefault();
    this.el.setPointerCapture(e.pointerId);
    const from: Vec = [e.clientX, e.clientY];
    const corner = this.app.toScreen(this.at);
    let dragging = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - from[0];
      const dy = m.clientY - from[1];
      dragging ||= Math.hypot(dx, dy) >= DRAG_START;
      if (dragging) this.at = this.app.toWorld([corner[0] + dx, corner[1] + dy]);
    };
    const end = (u: PointerEvent) => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('pointerup', end);
      this.el.removeEventListener('pointercancel', end);
      if (!dragging && u.type === 'pointerup') this.fold(!this.collapsed);
    };
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  }

  /** Take it out of the page. */
  dispose() {
    this.resize.disconnect();
    this.el.remove();
  }
}
