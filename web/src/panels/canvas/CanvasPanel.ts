/**
 * A panel in the drawing (a chip's program window, a graph): its corner is a point of the world
 * and it is drawn at the zoom now over the zoom it opened at, so it pans and zooms with the
 * machine and opens at its default size (the CSS's, in px). Drawn small it keeps its size but
 * shows only its title (below DETAIL_FULL), then nothing (below DETAIL_TITLE). Its title bar (all
 * of it, collapsed or drawn small) is its handle: press and move DRAG_START px to drag it, release
 * before that to collapse it to its title bar or open it out; drawn small, a click instead pops it
 * up (`popUp`) at its own size, until it is no longer selected (`deselected`) unless kept (`keep`,
 * its ✓ button, or moving or resizing it); drawn smaller, a click does nothing. Enlarged (⤢), it stands
 * in the middle of the screen at its own scale whatever the view does, its button the one that
 * shrinks it back (as does a click anywhere else; the view still pans about it). Its corner (`.cp-grip`) resizes it at
 * its scale; past its smallest size it scales down with the pointer instead, its shape kept, and
 * dragged back it scales up again first, to the scale it had (`resized`). ⤢ enlarges it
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

/**
 * A panel's size after its corner was dragged: from `start` (px at its own scale) by d, at most as
 * small as `min`; past that it keeps its shape and is scaled by r < 1, so that on screen it follows the
 * pointer all the same.
 */
export function resized(start: Vec, d: Vec, min: Vec): { size: Vec; r: number } {
  const [w, h] = [Math.max(1, start[0] + d[0]), Math.max(1, start[1] + d[1])];
  const r = Math.min(1, w / (min[0] || w), h / (min[1] || h));
  return { size: [w / r, h / r], r };
}

/** The enlarge and shrink buttons' icons: corners out, corners in. */
const ICONS = {
  enlarge: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shrink: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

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
  private before: { at: Vec; openedAt: number; width: string; height: string; own: number | null } | null = null;
  /** While its corner has scaled it down past its smallest: the zoom it is drawn at its own size at, to scale back up to. */
  private own: number | null = null;
  /** While popped up from being drawn small: how it was, to go back to when it is no longer selected. */
  private popped: { at: Vec; openedAt: number; width: string; height: string; own: number | null; collapsed: boolean } | null = null;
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
    const small = 'Drag to move; click to see it at its own size';
    this.el.innerHTML = `
      <div class="cp-head" title="${tip}"><b class="cp-name"></b>${opts.info ?? ''}<span class="cp-buttons">${opts.buttons ?? ''}<button class="cp-keep" title="Keep it at this size and scale">✓</button><button class="cp-big" title="Enlarge">${ICONS.enlarge}</button><button class="cp-close" title="Close">×</button></span></div>
      <div class="cp-body"></div>
      <div class="cp-label" title="${small}"><span></span></div>
      <div class="cp-grip" title="Drag to resize; past its smallest, it scales down"></div>`;
    this.body = this.el.querySelector('.cp-body')!;
    this.el.querySelector('.cp-big')!.addEventListener('click', () => this.enlarge(!this.before));
    this.el.querySelector('.cp-close')!.addEventListener('click', () => this.onClose?.());
    this.el.querySelector('.cp-keep')!.addEventListener('click', () => this.keep());
    // (a quantity pressed, in an inspector or the status bar, goes to the graph selected: it stays so)
    this.el.addEventListener('pointerdown', (e) => (e.target as Element).closest('.m-row, [data-q]') || this.activate(this), { capture: true });
    this.el.addEventListener('pointerdown', (e) => this.press(e));
    this.el.querySelector('.cp-grip')!.addEventListener('pointerdown', (e) => this.startResize(e as PointerEvent));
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
    return this.before ? 1 : this.app.zoom() / this.openedAt; // (enlarged: its own, whatever the zoom)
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
    if (this.before) return { x: (innerWidth - this.size[0]) / 2, y: (innerHeight - this.size[1]) / 2, w: this.size[0], h: this.size[1] }; // (enlarged: in the middle of the screen)
    const [x, y] = this.app.toScreen(this.at);
    const k = this.scale();
    return { x, y, w: this.size[0] * k, h: this.size[1] * k };
  }

  /** Where it is (enlarged, or popped up: where it goes back to). */
  placement(): Placement {
    const { at, openedAt, width, height, own } = this.before ?? this.popped ?? { at: this.at, openedAt: this.openedAt, width: this.el.style.width, height: this.el.style.height, own: this.own };
    const collapsed = this.popped?.collapsed ?? this.collapsed;
    return { at: [...at], zoom: openedAt, width: parseFloat(width) || undefined, height: parseFloat(height) || undefined, collapsed, z: Number(this.el.style.zIndex), ...(own && { own }) };
  }

  /** Put it where `placement` said it was. */
  setPlacement(p: Placement) {
    this.at = [...p.at];
    this.openedAt = p.zoom;
    this.own = p.own ?? null;
    this.el.style.width = p.width ? `${p.width}px` : '';
    this.el.style.height = p.height ? `${p.height}px` : '';
    if (p.z !== undefined) this.el.style.zIndex = String(p.z);
    this.fold(!!p.collapsed);
  }

  /**
   * Enlarge it: in the middle of the screen, at its own scale (1), whatever the view does (`rect`,
   * `scale`), until its shrink button or a click anywhere else; or put it back where it was, at its size.
   */
  enlarge(on: boolean) {
    const b = this.el.querySelector<HTMLButtonElement>('.cp-big')!;
    [b.innerHTML, b.title] = on ? [ICONS.shrink, 'Shrink back'] : [ICONS.enlarge, 'Enlarge'];
    this.el.classList.toggle('enlarged', on);
    if (on === !!this.before) return;
    if (!on) {
      const was = this.before!;
      this.before = null;
      [this.at, this.openedAt, this.el.style.width, this.el.style.height, this.own] = [was.at, was.openedAt, was.width, was.height, was.own];
      window.removeEventListener('pointerdown', this.pressElsewhere, true);
      return;
    }
    this.before = { at: this.at, openedAt: this.openedAt, width: this.el.style.width, height: this.el.style.height, own: this.own };
    this.own = null;
    const [w, h] = enlargedSize();
    [this.el.style.width, this.el.style.height] = [`${w}px`, `${h}px`];
    this.size = [w, h]; // (its place in the middle at once: the observer is a frame late)
    this.fold(false);
    window.addEventListener('pointerdown', this.pressElsewhere, true);
  }

  /** While enlarged: a click anywhere but on it (a primary press: the others pan the view) shrinks it back. */
  private readonly pressElsewhere = (e: PointerEvent) => {
    if (e.button === 0 && !this.el.contains(e.target as Node)) this.enlarge(false);
  };

  /** Whether a press on target takes the panel: its title bar, or anywhere while it shows no content (never its buttons). */
  private isHandle(target: HTMLElement): boolean {
    if (target.closest('button') || this.before) return false; // (enlarged: it stays in the middle, open)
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
      if (!dragging && Math.hypot(dx, dy) >= DRAG_START) {
        dragging = true;
        this.keep(); // (moved: kept where it is put)
      }
      if (dragging) this.at = this.app.toWorld([corner[0] + dx, corner[1] + dy]);
    };
    const end = (u: PointerEvent) => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('pointerup', end);
      this.el.removeEventListener('pointercancel', end);
      if (!dragging && u.type === 'pointerup') this.clicked();
    };
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  }

  /** A click on its handle: drawn small, it pops up; drawn smaller, nothing (there is too little of it to open); else it collapses or opens out. */
  private clicked() {
    if (this.detail === 'title') this.popUp();
    else if (this.detail === 'full') this.fold(!this.collapsed);
  }

  /** Show it at its own size and scale for the zoom now (as one opened now would be), open, centred where it was and on the screen; until it is no longer selected, unless kept. */
  popUp() {
    const r = this.rect();
    this.popped ??= { at: this.at, openedAt: this.openedAt, width: this.el.style.width, height: this.el.style.height, own: this.own, collapsed: this.collapsed };
    [this.el.style.width, this.el.style.height, this.own, this.openedAt] = ['', '', null, this.app.zoom()];
    this.fold(false);
    const [w, h] = [this.el.offsetWidth, this.el.offsetHeight];
    const x = Math.max(8, Math.min(innerWidth - w - 8, r.x + (r.w - w) / 2));
    const y = Math.max(8, Math.min(innerHeight - h - 8, r.y + (r.h - h) / 2));
    this.at = this.app.toWorld([x, y]);
    this.el.classList.add('popped');
  }

  /** Keep it as it popped up (its ✓, or moved or resized). */
  keep() {
    this.popped = null;
    this.el.classList.remove('popped');
  }

  /** It is no longer selected: popped up and not kept, it goes back to how it was. */
  deselected() {
    const p = this.popped;
    if (!p) return;
    this.keep();
    [this.at, this.openedAt, this.el.style.width, this.el.style.height, this.own] = [p.at, p.openedAt, p.width, p.height, p.own];
    this.fold(p.collapsed);
  }

  /** A press on its corner: dragging resizes it (see `resized`), its top-left corner staying put. */
  private startResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation(); // (not a drag of the panel)
    this.keep();
    const grip = e.target as HTMLElement;
    grip.setPointerCapture(e.pointerId);
    const cs = getComputedStyle(this.el);
    const base = this.own ?? this.openedAt;
    const k = base / this.openedAt; // (how far it is scaled down now)
    const start: Vec = [parseFloat(cs.width) * k, parseFloat(cs.height) * k];
    const min: Vec = [parseFloat(cs.minWidth) || 0, parseFloat(cs.minHeight) || 0];
    const [x0, y0, scale] = [e.clientX, e.clientY, this.app.zoom() / base];
    const move = (m: PointerEvent) => this.setSize(resized(start, [(m.clientX - x0) / scale, (m.clientY - y0) / scale], min), base);
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      this.resizedByHand();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  /** Its size (px at the scale it is drawn at), scaled down by r from its own scale (that of zoom `base`). */
  private setSize({ size, r }: { size: Vec; r: number }, base: number) {
    [this.el.style.width, this.el.style.height] = [`${size[0]}px`, `${size[1]}px`];
    this.openedAt = base / r;
    this.own = r < 1 ? base : null;
  }

  /** It was resized by its corner (a kind's own reaction). */
  protected resizedByHand() {}

  /** Take it out of the page. */
  dispose() {
    window.removeEventListener('pointerdown', this.pressElsewhere, true);
    this.resize.disconnect();
    this.el.remove();
  }
}
