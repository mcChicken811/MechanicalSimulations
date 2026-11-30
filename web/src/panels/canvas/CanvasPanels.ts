/**
 * The layer of panels in the drawing (`CanvasPanel`s: the chips' program windows, the graphs, and
 * what is pinned: inspectors, the side bar's blocks, the equations, the status bar),
 * over the canvas and under the app's panels: each placed and scaled every frame as the view
 * moves, shown as much as its scale allows, and linked to what it is about (its `targets`). One
 * of them is selected, outlined: the one last pressed or opened; a press on the drawing selects
 * none (`select(null)`). A press brings a panel to the front. During a run, one that can go away
 * does once it is far out of the view (`AWAY`).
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

/** What the layer needs from the rest of the app. */
export interface CanvasPanelsApp {
  readonly toScreen: (v: Vec) => Vec;
  /** The view's size (px). */
  readonly size: () => Vec;
  /** Whether a run is in progress (going or paused). */
  readonly running: () => boolean;
}

/** During a run, a panel wholly outside this many times the view (about its middle) goes away… */
export const AWAY = 2;
/** …and is back once some of it is within this many times the view (nearer, not to come and go at the edge). */
export const BACK = 1.5;

/** Whether a rectangle (screen px) is wholly outside `times` the view of size [W, H], about its middle. */
export function outside(r: { x: number; y: number; w: number; h: number }, [W, H]: Vec, times: number): boolean {
  const [mx, my] = [((times - 1) / 2) * W, ((times - 1) / 2) * H];
  return r.x > W + mx || r.x + r.w < -mx || r.y > H + my || r.y + r.h < -my;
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

  constructor(private readonly app: CanvasPanelsApp) {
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
    const was = this.selected;
    was?.el.classList.remove('selected');
    this.selected = p;
    p?.el.classList.add('selected');
    was?.deselected(); // (popped up: back as it was)
  }

  /** Bring a panel to the front and select it. */
  activate(p: CanvasPanel) {
    if (p.el.style.zIndex !== String(this.z)) p.el.style.zIndex = String(++this.z);
    this.select(p);
  }

  /** Put the panels in front of one another by the order they now have, those that have the same as they were opened. */
  restack() {
    const order = [...this.panels].sort((a, b) => Number(a.el.style.zIndex) - Number(b.el.style.zIndex));
    order.forEach((p, i) => (p.el.style.zIndex = String(i + 1)));
    this.z = order.length;
  }

  /**
   * Place and scale the panels for the view as it is now, show as much of each as its scale
   * allows, and link each to its targets (every frame). It writes to the page only what changed,
   * and never reads its layout: either would make the page lay itself out again every frame, a
   * frame's delay for every key typed.
   */
  place() {
    const running = this.app.running();
    for (const p of this.panels) {
      const r = p.rect();
      if (p.onAway) this.sendAway(p, running && outside(r, this.app.size(), p.away ? BACK : AWAY));
      const t = `${Math.round(r.x)}px ${Math.round(r.y)}px`;
      if (p.el.style.translate !== t) p.el.style.translate = t;
      const k = p.scale().toFixed(4); // (CSS scales the panel by it)
      if (p.el.style.getPropertyValue('--k') !== k) {
        p.el.style.setProperty('--k', k);
        p.zoomed();
      }
      p.setDetail(detailAt(p.scale()));
      this.link(p, p.away ? [] : p.targets(), r);
    }
  }

  private sendAway(p: CanvasPanel, away: boolean) {
    p.setAway(away);
    if (p.away && this.selected === p) this.select(null);
  }

  /** A panel's links, one to each of its targets. */
  private link(p: CanvasPanel, targets: Vec[], r: { x: number; y: number; w: number; h: number }) {
    const lines = this.lines.get(p) ?? [];
    this.lines.set(p, lines);
    while (lines.length < targets.length) lines.push(this.line());
    lines.forEach((g, i) => this.point(g, targets[i] ? this.app.toScreen(targets[i]) : null, r));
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
