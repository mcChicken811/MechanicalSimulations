/**
 * The layer of panels in the drawing (`CanvasPanel`s: the chips' program windows, the graphs, and
 * what is pinned: inspectors, the equations, the status bar),
 * over the canvas and under the app's panels: each placed and scaled every frame as the view
 * moves, shown as much as its scale allows, and linked to what it is about (its `targets`). One
 * of them is selected, outlined: the one last pressed or opened; a press on the drawing selects
 * none (`select(null)`). A press brings a panel to the front.
 *
 * @module
 */
import type { Vec } from '../../render/render';
import { type CanvasPanel, detailAt } from './CanvasPanel';

const SVG = 'http://www.w3.org/2000/svg';

/** The nearest point of a rectangle to p (p itself if inside). */
export function nearestOnRect(p: Vec, r: { x: number; y: number; w: number; h: number }): Vec {
  return [Math.min(r.x + r.w, Math.max(r.x, p[0])), Math.min(r.y + r.h, Math.max(r.y, p[1]))];
}

/** The panels in the drawing. */
export class CanvasPanels {
  /** Their layer over the drawing (only the panels take the pointer). */
  readonly el: HTMLDivElement;
  private readonly pointers: SVGSVGElement;
  private readonly panels = new Set<CanvasPanel>();
  private readonly lines = new Map<CanvasPanel, SVGGElement[]>();
  private z = 0;
  /** The panel last pressed or opened, outlined; null for none. */
  selected: CanvasPanel | null = null;

  constructor(private readonly toScreen: (v: Vec) => Vec) {
    this.el = document.createElement('div');
    this.el.id = 'canvas-panels';
    this.pointers = document.createElementNS(SVG, 'svg');
    this.pointers.classList.add('cp-pointers');
    this.el.append(this.pointers);
  }

  /** Put a panel in the drawing, in front, selected. */
  add(p: CanvasPanel) {
    p.activate = (x) => this.activate(x);
    this.panels.add(p);
    this.el.append(p.el);
    this.activate(p);
  }

  /** Take a panel out (it is disposed). */
  remove(p: CanvasPanel) {
    if (this.selected === p) this.select(null);
    this.panels.delete(p);
    for (const g of this.lines.get(p) ?? []) g.remove();
    this.lines.delete(p);
    p.dispose();
  }

  /** Select a panel (outlined), or none. */
  select(p: CanvasPanel | null) {
    if (p === this.selected) return;
    this.selected?.el.classList.remove('selected');
    this.selected = p;
    p?.el.classList.add('selected');
  }

  /** Bring a panel to the front and select it. */
  activate(p: CanvasPanel) {
    if (p.el.style.zIndex !== String(this.z)) p.el.style.zIndex = String(++this.z);
    this.select(p);
  }

  /**
   * Place and scale the panels for the view as it is now, show as much of each as its scale
   * allows, and link each to its targets (every frame). It writes to the page only what changed,
   * and never reads its layout: either would make the page lay itself out again every frame, a
   * frame's delay for every key typed.
   */
  place() {
    for (const p of this.panels) {
      const r = p.rect();
      const t = `${Math.round(r.x)}px ${Math.round(r.y)}px`;
      if (p.el.style.translate !== t) p.el.style.translate = t;
      const k = p.scale().toFixed(4); // (CSS scales the panel by it)
      if (p.el.style.getPropertyValue('--k') !== k) {
        p.el.style.setProperty('--k', k);
        p.zoomed();
      }
      p.setDetail(detailAt(p.scale()));
      this.link(p, p.targets(), r);
    }
  }

  /** A panel's links, one to each of its targets. */
  private link(p: CanvasPanel, targets: Vec[], r: { x: number; y: number; w: number; h: number }) {
    const lines = this.lines.get(p) ?? [];
    this.lines.set(p, lines);
    while (lines.length < targets.length) lines.push(this.line());
    lines.forEach((g, i) => this.point(g, targets[i] ? this.toScreen(targets[i]) : null, r));
  }

  private line(): SVGGElement {
    const g = document.createElementNS(SVG, 'g');
    g.innerHTML = '<line class="cp-line"></line><circle class="cp-dot" r="4"></circle>';
    this.pointers.append(g);
    return g;
  }

  /** A link: from a panel's nearest edge to its target (none if the target is under it, or there is none). */
  private point(g: SVGGElement, to: Vec | null, r: { x: number; y: number; w: number; h: number }) {
    const q = to && nearestOnRect(to, r);
    const show = !!to && !!q && Math.hypot(to[0] - q[0], to[1] - q[1]) > 6;
    const key = show ? `${q[0].toFixed(1)},${q[1].toFixed(1)},${to[0].toFixed(1)},${to[1].toFixed(1)}` : 'none';
    if (g.dataset.at === key) return;
    g.dataset.at = key;
    g.style.display = show ? '' : 'none';
    if (!show) return;
    const [line, dot] = [g.children[0], g.children[1]];
    line.setAttribute('x1', q[0].toFixed(1));
    line.setAttribute('y1', q[1].toFixed(1));
    line.setAttribute('x2', to[0].toFixed(1));
    line.setAttribute('y2', to[1].toFixed(1));
    dot.setAttribute('cx', to[0].toFixed(1));
    dot.setAttribute('cy', to[1].toFixed(1));
  }
}
