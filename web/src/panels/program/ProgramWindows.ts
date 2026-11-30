/**
 * The chips' program windows, one per chip, in the drawing: each window's corner is a point of the
 * world, placed and scaled on screen every frame as the view moves, with a pointer from the window
 * to the chip that runs its program (wherever the chip has moved to). The window last pressed or
 * opened is the selected one, outlined; a press on the drawing selects none.
 *
 * @module
 */
import type { ChipError } from '../../mechanics/chips/runtime';
import type { DChip } from '../../mechanics/model';
import type { Vec } from '../../render/render';
import { detailAt, ProgramWindow, type ProgramWindowApp } from './ProgramWindow';

/** What the program windows need from the rest of the app. */
export interface ProgramWindowsApp extends ProgramWindowApp {
  /** Where a chip is now (world, as drawn), or null if its body is gone. */
  readonly chipAt: (chip: DChip) => Vec | null;
}

const SVG = 'http://www.w3.org/2000/svg';

/** The nearest point of a rectangle to p (p itself if inside). */
export function nearestOnRect(p: Vec, r: { x: number; y: number; w: number; h: number }): Vec {
  return [Math.min(r.x + r.w, Math.max(r.x, p[0])), Math.min(r.y + r.h, Math.max(r.y, p[1]))];
}

/** The program windows. */
export class ProgramWindows {
  /** Their layer over the drawing (only the windows take the pointer). */
  readonly el: HTMLDivElement;
  private readonly pointers: SVGSVGElement;
  private readonly windows = new Map<number, ProgramWindow>();
  private readonly lines = new Map<number, SVGGElement>();
  private z = 0;
  /** The window last pressed or opened, outlined; null for none. */
  selected: ProgramWindow | null = null;

  constructor(private readonly app: ProgramWindowsApp) {
    this.el = document.createElement('div');
    this.el.id = 'program-windows';
    this.pointers = document.createElementNS(SVG, 'svg');
    this.pointers.classList.add('pw-pointers');
    this.el.append(this.pointers);
  }

  /** The chips whose windows are open. */
  get open(): number[] {
    return [...this.windows.keys()];
  }

  /** Open a chip's program in its window (or bring its window forward, opened out). */
  async show(chip: number) {
    const existing = this.windows.get(chip);
    if (existing) {
      existing.fold(false);
      this.activate(existing);
      return;
    }
    const c = this.app.chips().find((x) => x.id === chip);
    if (!c) return;
    // beside the chip, up and to the right, kept on screen; at its default size, whatever the zoom
    const p = this.app.chipAt(c) ?? this.app.toWorld([innerWidth / 2, innerHeight / 2]);
    const s = this.app.toScreen(p);
    const corner: Vec = [Math.min(Math.max(16, s[0] + 60), innerWidth - 580), Math.min(Math.max(70, s[1] - 300), innerHeight - 480)];
    const w = new ProgramWindow(this.app, chip, this.app.toWorld(corner), (x) => this.activate(x));
    w.onClose = () => this.close(chip);
    this.windows.set(chip, w);
    this.el.append(w.el);
    this.activate(w);
    this.place();
    if (!(await w.load())) this.close(chip);
  }

  /** Close a chip's window, keeping its edits. */
  close(chip: number) {
    if (this.selected === this.windows.get(chip)) this.select(null);
    this.windows.get(chip)?.dispose();
    this.windows.delete(chip);
    this.lines.get(chip)?.remove();
    this.lines.delete(chip);
  }

  /** Select a window (outlined), or none. */
  select(w: ProgramWindow | null) {
    if (w === this.selected) return;
    this.selected?.el.classList.remove('selected');
    this.selected = w;
    w?.el.classList.add('selected');
  }

  /**
   * Place and scale the windows for the view as it is now, show as much of each as its scale
   * allows, and point each at its chip (every frame). It
   * writes to the page only what changed, and never reads its layout: either would make the page
   * lay itself out again every frame, a frame's delay for every key typed.
   */
  place() {
    for (const [chip, w] of this.windows) {
      const r = w.rect();
      const t = `${Math.round(r.x)}px ${Math.round(r.y)}px`;
      if (w.el.style.translate !== t) w.el.style.translate = t;
      const k = w.scale().toFixed(4); // (CSS scales the window by it)
      if (w.el.style.getPropertyValue('--k') !== k) {
        w.el.style.setProperty('--k', k);
        w.zoomed();
      }
      w.setDetail(detailAt(w.scale()));
      const c = this.app.chips().find((x) => x.id === chip);
      const at = c && this.app.chipAt(c);
      this.point(chip, at ? this.app.toScreen(at) : null, r);
    }
  }

  /** A chip's console changed. */
  consoleChanged(chip: number) {
    this.windows.get(chip)?.consoleChanged();
  }

  /** A chip's program stopped with an error. */
  stopped(e: ChipError) {
    this.windows.get(e.chip)?.stopped(e);
  }

  /** A run started or stopped. */
  runChanged() {
    for (const w of this.windows.values()) w.runChanged();
  }

  /** The drawing changed: windows follow their programs, and close when their chips or programs go. */
  designChanged() {
    for (const [chip, w] of this.windows) if (!w.designChanged()) this.close(chip);
  }

  /** Bring a window forward and select it. */
  private activate(w: ProgramWindow) {
    if (w.el.style.zIndex !== String(this.z)) w.el.style.zIndex = String(++this.z);
    this.select(w);
  }

  /** A window's pointer: from its nearest edge to the chip (none if the chip is under the window, or gone). */
  private point(chip: number, p: Vec | null, r: { x: number; y: number; w: number; h: number }) {
    let g = this.lines.get(chip);
    if (!g) {
      g = document.createElementNS(SVG, 'g');
      g.innerHTML = '<line class="pw-line"></line><circle class="pw-dot" r="4"></circle>';
      this.pointers.append(g);
      this.lines.set(chip, g);
    }
    const q = p && nearestOnRect(p, r);
    const show = !!p && !!q && Math.hypot(p[0] - q[0], p[1] - q[1]) > 6;
    const key = show ? `${q[0].toFixed(1)},${q[1].toFixed(1)},${p[0].toFixed(1)},${p[1].toFixed(1)}` : 'none';
    if (g.dataset.at === key) return;
    g.dataset.at = key;
    g.style.display = show ? '' : 'none';
    if (!show) return;
    const [line, dot] = [g.children[0], g.children[1]];
    line.setAttribute('x1', q[0].toFixed(1));
    line.setAttribute('y1', q[1].toFixed(1));
    line.setAttribute('x2', p[0].toFixed(1));
    line.setAttribute('y2', p[1].toFixed(1));
    dot.setAttribute('cx', p[0].toFixed(1));
    dot.setAttribute('cy', p[1].toFixed(1));
  }
}
