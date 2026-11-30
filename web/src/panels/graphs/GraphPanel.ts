/**
 * The graph panel: one quantity over time, a 2D or 3D phase plot of up to three, or a bar's
 * internal force along it. It follows the latest time as the simulation runs, scrolls and zooms
 * with the mouse, and works out values only for the time in view (see `fillSeries`).
 *
 * @module
 */
import { cursorValue } from '../cursor/cursorSet';
import type { History } from '../../app/History';
import { peak, type BeamQ, type BeamView } from '../../mechanics/beam';
import { pointLabel, type Design } from '../../mechanics/model';
import type { FrictionSettings, Simulator } from '../../mechanics/simulate';
import { StateAt, unwrapDegrees, type Measure } from '../../ui/measure';
import type { Cue } from '../../audio/sound';
import { fmt3, graphWindow, type GraphLayout, type GraphView, type Plotter } from './Plotter';

export type GraphKind = 'point' | 'link' | 'gear' | 'spring' | 'system';

/**
 * A quantity in the graph: where it is from, what it is, its value at history index i, and its
 * values at the history's indices, worked out as they come into view (a hole: not yet; see
 * fillSeries). A joint force costs a force solve per frame, so a long run is never done all at once.
 */
export interface Series {
  kind: GraphKind;
  id: number;
  key: string;
  m: Measure;
  at: (i: number) => number;
  vals: number[];
}

/** Time spent working out graph values per animation frame (ms): the rest of the frame stays smooth. */
export const GRAPH_FILL_MS = 6;

/** Seconds shown by default: the most recent 10. */
export const GRAPH_SPAN = 10;
/** A 3D phase plot's first view: turned about the vertical and tilted (rad). */
export const PHASE_ROT = { yaw: -0.6, pitch: 0.42 };

/** The graph shown: its first quantity (a Series), and how it is shown. */
export interface GraphState extends Series {
  /** The second and third quantities (shift-clicked): a phase plot of the first against them. */
  extra: Series[];
  /** A 3D phase plot's view: turn about the vertical and tilt (rad). */
  rot: { yaw: number; pitch: number };
  hoverY: number | null;
  big: boolean;
  hoverX: number | null;
  view: GraphView;
  layout: GraphLayout | null;
  drag: { mode: 'pan' | 'y'; x: number; y: number; end: number; lo: number; hi: number } | null;
  /**
   * A bar's internal force along it instead of a quantity over time: which bar and force, the
   * range of values seen since it opened (the value axis, and the bar's colour scale), and the
   * place along it under the mouse (m from its end A).
   */
  beam?: { link: number; q: BeamQ; lo: number; hi: number; hoverS: number | null };
}

/** What the graph panel reads from the rest of the app. */
export interface GraphPanelApp {
  readonly BEAM_Q: Record<BeamQ, { sym: string; name: string; unit: string }>;
  readonly TRAIL_SECONDS: number;
  readonly beamNow: (link: number) => BeamView | null;
  readonly beamScale: () => number;
  readonly design: Design;
  readonly esc: (t: string) => string;
  readonly friction: FrictionSettings;
  readonly history: History;
  readonly inspectorEl: HTMLDivElement;
  readonly leverDock: HTMLDivElement;
  readonly measureView: { kind: 'point' | 'link' | 'gear' | 'spring'; id: number; measures: Measure[]; sig: string } | null;
  readonly partTitle: (kind: string, id: number) => string;
  readonly plotter: Plotter;
  readonly sfx: (c: Cue) => void;
  readonly sim: Simulator | null;
}

/** The energy figures that are a record of the history: their symbol, name and the history's list. */
const ENERGY: Record<string, [string, string, 'e' | 'w' | 'wm' | 'wa']> = {
  E: ['E', 'total energy T + V', 'e'],
  W: ['W', 'heat (energy lost to friction and impacts)', 'w'],
  Wm: ['W<sub>m</sub>', 'motor work', 'wm'],
  Wa: ['W<sub>a</sub>', 'air work', 'wa'],
};

/** A wheel's turn along its larger axis. */
const dominant = (e: WheelEvent) => (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);

/** The cursor over a graph: dragging (the values, or through time), over the value axis, over the time axis (not a bar's diagram's), else the cross. */
function graphCursor(g: GraphState, zone: 'plot' | 'y' | 'x' | null) {
  if (g.drag) return g.drag.mode === 'y' ? 'ns-resize' : 'grabbing';
  if (zone === 'y') return 'ns-resize';
  return zone === 'x' && !g.beam ? 'ew-resize' : 'cross';
}

/** The place along a bar (m from its end A, of `len`) under the mouse at x over its diagram; null if not over it. */
export function placeAlong(lay: GraphLayout | null, x: number | null, len: number): number | null {
  if (!lay || x === null || x < lay.L || x > lay.W - lay.R) return null;
  return ((x - lay.L) / (lay.W - lay.L - lay.R)) * len;
}

/** Which part of a graph laid out as `l` a point is over: the value axis left of the plot, the time axis below it, or the plot. */
export function zoneOf(l: GraphLayout, x: number, y: number): 'plot' | 'y' | 'x' | null {
  const across = x >= l.L && x <= l.W - l.R;
  const down = y >= l.T && y <= l.H - l.B;
  if (down) return x < l.L ? 'y' : across ? 'plot' : null;
  return y > l.H - l.B && across ? 'x' : null;
}

/** A quantity's latest value as the readout shows it. */
const nowText = (x: { m: Measure; vals: number[] }) => (x.vals.length ? `${(x.m.fmt ?? fmt3)(x.vals[x.vals.length - 1])}${x.m.unit ? ` ${x.m.unit}` : ''}` : '');

/** The graph panel, and its mouse: one quantity at a time, in real time, with a cursor line showing the value at a time. */
export class GraphPanel {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  /** The graph shown, if any. */
  current: GraphState | null = null;
  /** A 3D phase plot being turned by dragging. */
  private phaseDrag: { x: number; y: number; yaw: number; pitch: number } | null = null;

  constructor(private readonly app: GraphPanelApp) {
    this.el = document.createElement('div');
    this.el.id = 'graph';
    this.el.className = 'panel';
    this.el.hidden = true;
    this.el.innerHTML = `<header><span class="g-title"></span><span class="g-now"></span><button class="g-big" title="Enlarge">⤢</button><button class="g-close" title="Close">×</button></header><canvas></canvas>`;
    document.body.append(this.el);
    app.history.onCleared(() => {
      if (this.current?.beam) [this.current.beam.lo, this.current.beam.hi] = [0, 0];
      for (const x of this.series()) x.vals = [];
    });
    app.history.onTrimmed((drop) => {
      for (const x of this.series()) x.vals.splice(0, Math.min(drop, x.vals.length));
    });
    this.canvas = this.el.querySelector('canvas')!;
    this.el.querySelector('.g-close')!.addEventListener('click', this.close.bind(this));
    this.el.querySelector('.g-big')!.addEventListener('click', () => {
      if (!this.current) return;
      this.current.big = !this.current.big;
      this.el.classList.toggle('big', this.current.big);
      this.el.querySelector('.g-big')!.textContent = this.current.big ? '⤡' : '⤢';
      this.el.querySelector<HTMLButtonElement>('.g-big')!.title = this.current.big ? 'Shrink' : 'Enlarge';
    });
    this.canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => this.press(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', () => this.endDrag());
    this.canvas.addEventListener('pointercancel', () => this.endDrag());
    this.canvas.addEventListener('pointerleave', () => {
      if (this.current) [this.current.hoverX, this.current.hoverY] = [null, null];
    });
    this.canvas.addEventListener('dblclick', (e) => this.doubleClick(e));
  }

  /** The wheel: over the value axis, zoom the values; over the time axis, zoom the time; over the plot, scroll through time (a phase plot has no time axis; a bar's diagram only zooms its values). */
  private wheel(e: WheelEvent) {
    const g = this.current;
    const l = g?.layout;
    if (!g || !l) return;
    e.preventDefault();
    const zone = this.zone(e.offsetX, e.offsetY);
    if (g.extra.length || (g.beam && zone !== 'y')) return;
    const f = Math.exp((e.deltaY || e.deltaX) * 0.0025);
    if (zone === 'y') this.zoomValues(g, l, e.offsetY, f);
    else if (zone === 'x') this.zoomTime(g, l, e.offsetX, f);
    else this.setEnd(l.b + (dominant(e) / (l.W - l.L - l.R)) * (l.b - l.a));
  }

  /** The value scale zoomed by f about the value at y. */
  private zoomValues(g: GraphState, l: GraphLayout, y: number, f: number) {
    const v = l.hi - ((y - l.T) / (l.H - l.T - l.B)) * (l.hi - l.lo);
    g.view = { ...g.view, yAuto: false, lo: v + (l.lo - v) * f, hi: v + (l.hi - v) * f };
  }

  /** The time scale zoomed by f about the time at x (keeping the latest in view while following). */
  private zoomTime(g: GraphState, l: GraphLayout, x: number, f: number) {
    const t = l.a + ((x - l.L) / (l.W - l.L - l.R)) * (l.b - l.a);
    const span = Math.min(Math.max(g.view.span * f, 0.05), 600);
    if (g.view.end === null) {
      g.view.span = span;
      return;
    }
    const end = t + (l.b - t) * (span / g.view.span);
    g.view.span = span;
    this.setEnd(end);
  }

  /** A press: a 3D phase plot starts turning; the plot or the time axis starts moving through time, the value axis sliding the values. */
  private press(e: PointerEvent) {
    const g = this.current;
    if (!g || e.button !== 0) return;
    if (g.extra.length) return this.startTurning(g, e);
    const zone = this.zone(e.offsetX, e.offsetY);
    if (!zone || (g.beam && zone !== 'y')) return;
    const l = g.layout!;
    this.canvas.setPointerCapture(e.pointerId);
    g.drag = { mode: zone === 'y' ? 'y' : 'pan', x: e.offsetX, y: e.offsetY, end: l.b, lo: l.lo, hi: l.hi };
  }

  /** A 3D phase plot pressed: dragging turns it. */
  private startTurning(g: GraphState, e: PointerEvent) {
    if (g.extra.length !== 2) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.phaseDrag = { x: e.offsetX, y: e.offsetY, yaw: g.rot.yaw, pitch: g.rot.pitch };
  }

  /** The mouse moves: where it is (for the cursor line), the cursor's form, and a drag carried on. */
  private move(e: PointerEvent) {
    const g = this.current;
    if (!g) return;
    g.hoverX = e.offsetX;
    g.hoverY = e.offsetY;
    if (g.extra.length) return this.turn(g, e);
    this.canvas.style.cursor = cursorValue(graphCursor(g, this.zone(e.offsetX, e.offsetY)));
    const l = g.layout;
    if (!g.drag || !l) return;
    if (g.drag.mode === 'pan') this.setEnd(g.drag.end - ((e.offsetX - g.drag.x) / (l.W - l.L - l.R)) * (l.b - l.a)); // the plot moves with the mouse
    else {
      // drag the value axis: slide the range up and down
      const dv = ((e.offsetY - g.drag.y) / (l.H - l.T - l.B)) * (g.drag.hi - g.drag.lo);
      g.view = { ...g.view, yAuto: false, lo: g.drag.lo + dv, hi: g.drag.hi + dv };
    }
  }

  /** Over a phase plot: a 3D one turned while dragged (its tilt kept within ±1.5 rad). */
  private turn(g: GraphState, e: PointerEvent) {
    const d = this.phaseDrag;
    this.canvas.style.cursor = cursorValue(g.extra.length === 2 ? (d ? 'grabbing' : 'grab') : 'cross');
    if (d) g.rot = { yaw: d.yaw + (e.offsetX - d.x) * 0.01, pitch: Math.max(-1.5, Math.min(1.5, d.pitch + (e.offsetY - d.y) * 0.01)) };
  }

  /** A double click: a 3D phase plot back to its first view; a bar's diagram's range from what it carries now; else the value axis fitted again, the time axis (or the plot) back to the current time. */
  private doubleClick(e: MouseEvent) {
    const g = this.current;
    if (!g) return;
    if (g.extra.length) g.rot = { ...PHASE_ROT };
    else if (g.beam) {
      g.view.yAuto = true;
      [g.beam.lo, g.beam.hi] = [0, 0];
    } else this.backToNow(g, this.zone(e.offsetX, e.offsetY));
  }

  /** The value axis (or the plot) double-clicked: its values fitted again; the time axis (or the plot): back to the current time. */
  private backToNow(g: GraphState, zone: ReturnType<GraphPanel['zone']>) {
    if (zone === 'y' || zone === 'plot') g.view.yAuto = true;
    if (zone === 'x' || zone === 'plot') g.view = { ...g.view, end: null };
  }

  /** Whether a quantity is in the graph. */
  isGraphed(kind: GraphKind, id: number, key: string): boolean {
    return this.series().some((x) => x.kind === kind && x.id === id && x.key === key);
  }

  /** The quantities in the graph: the first, then those of a phase plot. */
  private series(): Series[] {
    return this.current ? [this.current, ...this.current.extra] : [];
  }

  private endDrag() {
    if (this.current) this.current.drag = null;
    this.phaseDrag = null;
  }

  /** The energy figures on the status bar, each one a quantity to graph (over the recorded history). */
  energySeries(key: string): { m: Measure; at: (i: number) => number } | null {
    const h = () => this.app.history;
    const none = () => NaN;
    if (key === 'phi') {
      // tiny when all is well (round-off), so in scientific notation rather than to three decimals
      return { m: { key, sym: 'max|Φ|', name: 'largest constraint error', unit: '', value: none, fmt: (v: number) => (Number.isFinite(v) ? v.toExponential(2) : '–') }, at: (i) => h().phi[i] };
    }
    const make = (sym: string, name: string, at: (i: number) => number) => ({ m: { key, sym, name, unit: 'J', value: none }, at });
    // the budget named as the status bar shows it: only the terms this mechanism has
    if (key === 'budget') return make(this.budgetSym(), 'energy budget (constant if all is accounted for)', (i) => h().e[i] + h().w[i] - h().wm[i] - h().wa[i]);
    const e = Object.hasOwn(ENERGY, key) ? ENERGY[key] : null;
    return e && make(e[0], e[1], (i) => h()[e[2]][i]);
  }

  /** The energy budget's symbol: E, with the heat, motor work and air work this mechanism has. */
  private budgetSym(): string {
    const sim = this.app.sim;
    const d = sim?.sys.derivation;
    const heat = this.app.friction.enabled || (sim?.dissipated ?? 0) > 0;
    return `E${heat ? ' + W' : ''}${d?.motors.length ? ' − W<sub>m</sub>' : ''}${d?.propellers.length ? ' − W<sub>a</sub>' : ''}`;
  }

  open(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number) {
    const value = at ?? m.atHistory ?? ((i: number) => (this.app.sim ? m.value(new StateAt(this.app.sim.sys, this.app.history.q[i], this.app.history.qd[i])) : NaN));
    this.current = { kind, id, key: m.key, m, at: value, vals: [], extra: [], rot: { ...PHASE_ROT }, hoverY: null, big: this.current?.big ?? false, hoverX: null, view: { span: GRAPH_SPAN, end: null, yAuto: true, lo: 0, hi: 1 }, layout: null, drag: null };
    this.el.hidden = false;
    this.el.classList.toggle('big', this.current.big);
    this.el.querySelector('.g-big')!.textContent = this.current.big ? '⤡' : '⤢';
    this.setTitle();
    this.app.sfx('select');
    this.markGraphed();
  }

  /** Highlight the graphed quantities in the inspector. */
  markGraphed() {
    const mv = this.app.measureView;
    this.app.inspectorEl.querySelectorAll<HTMLElement>('.m-row').forEach((b) => b.classList.toggle('on', !!mv && this.isGraphed(mv.kind, mv.id, b.dataset.key!)));
  }

  /** The graph's title: the quantity, or for a phase plot each quantity in order (x, y, z). */
  setTitle() {
    if (!this.current) return;
    if (this.current.beam) {
      const l = this.app.design.links.find((x) => x.id === this.current!.beam!.link);
      const q = this.app.BEAM_Q[this.current.beam.q];
      this.el.querySelector('.g-title')!.innerHTML = `<b>${q.sym}</b> ${this.app.esc(q.name)} <span class="muted">· along ${this.app.esc(this.app.partTitle('link', this.current.beam.link))}${l ? `, ${this.app.esc(pointLabel(l.a))} → ${this.app.esc(pointLabel(l.b))}` : ''}</span>`;
      return;
    }
    const parts = [this.current, ...this.current.extra];
    const where = (x: Series) => this.app.esc(this.app.partTitle(x.kind, x.id));
    this.el.querySelector('.g-title')!.innerHTML =
      parts.length === 1
        ? `<b>${this.current.m.sym}</b> ${this.app.esc(this.current.m.name)} <span class="muted">· ${where(this.current)}</span>`
        : `${parts.length}D phase: ${parts.map((x, i) => `<b>${x.m.sym}</b><span class="muted"> (${['x', 'y', 'z'][i]}, ${where(x)})</span>`).join(' · ')}`;
  }

  /**
   * Shift-click a quantity: add it to the graph, making a phase plot of the first quantity
   * against it (x, y, then z); shift-click one already there to take it out. A fourth replaces
   * the third.
   */
  addSeries(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number) {
    if (!this.current || this.current.beam) {
      // a bar's diagram makes no phase plot: the quantity replaces it
      this.open(kind, id, m, at);
      return;
    }
    const value = at ?? m.atHistory ?? ((i: number) => (this.app.sim ? m.value(new StateAt(this.app.sim.sys, this.app.history.q[i], this.app.history.qd[i])) : NaN));
    const same = (x: { kind: GraphKind; id: number; key: string }) => x.kind === kind && x.id === id && x.key === m.key;
    if (same(this.current)) {
      // the first one out: the next becomes the first
      const next = this.current.extra.shift();
      if (!next) {
        this.close();
        return;
      }
      Object.assign(this.current, { kind: next.kind, id: next.id, key: next.key, m: next.m, at: next.at, vals: next.vals });
    } else if (this.current.extra.some(same)) this.current.extra = this.current.extra.filter((x) => !same(x));
    else {
      const sr: Series = { kind, id, key: m.key, m, at: value, vals: [] };
      if (this.current.extra.length < 2) this.current.extra.push(sr);
      else this.current.extra[1] = sr;
    }
    this.current.rot = { ...PHASE_ROT };
    this.setTitle();
    this.markGraphed();
    this.app.sfx('select');
  }

  close() {
    this.current = null;
    this.el.hidden = true;
    this.markGraphed();
  }

  // ---- the graph's mouse: scroll through time, and set either axis's scale ----
  /** Which part of the graph a point (CSS px) is over: the plot, the value axis or the time axis. */
  zone(x: number, y: number): 'plot' | 'y' | 'x' | null {
    const l = this.current?.layout;
    if (!l) return null;
    return zoneOf(l, x, y);
  }

  /** Show the window ending at `end` (seconds), or follow the latest time if that reaches it. */
  setEnd(end: number) {
    const g = this.current!;
    const l = g.layout!;
    const latest = l.t1;
    const earliest = l.t0 + Math.min(g.view.span, latest - l.t0);
    g.view.end = end >= latest - 1e-9 ? null : Math.max(earliest, end); // at the latest: follow it again
  }

  /** Bring the graph's values up to date with the history, and draw it (every frame while open). */
  update() {
    const g = this.current;
    if (!g || !this.app.sim) return;
    this.place();
    if (g.beam) return this.updateBeam();
    const h = this.app.history;
    const complete = this.fill(g, h.t.length);
    const all = this.series().map((x) => ({ m: x.m, vals: x.m.angle ? unwrapDegrees(x.vals) : x.vals }));
    this.el.querySelector('.g-now')!.textContent = all.map(nowText).join(', ');
    if (g.extra.length) {
      g.layout = null;
      this.app.plotter.drawPhase(this.canvas, h.t, all, g.rot, g.hoverX, g.hoverY);
    } else g.layout = this.app.plotter.drawGraph(this.canvas, h.t, all[0].vals, g.m, g.view, g.hoverX, !complete);
  }

  /**
   * The values to draw worked out, of n in the history: only what is in view, a little each frame
   * (the latest always, for the readout). Whether all of them are.
   */
  private fill(g: GraphState, n: number): boolean {
    const deadline = performance.now() + GRAPH_FILL_MS;
    const series = this.series();
    for (const x of series) {
      if (x.vals.length < n) x.vals.length = n;
      if (n && x.vals[n - 1] === undefined) x.vals[n - 1] = x.at(n - 1);
    }
    if (!n) return true;
    return g.extra.length ? this.fillPhase(series, n, deadline) : this.fillWindow(g, n, deadline);
  }

  /** A phase plot's path, as far back as a joint's trail. */
  private fillPhase(series: Series[], n: number, deadline: number): boolean {
    const t = this.app.history.t;
    let i0 = n - 1;
    while (i0 > 0 && t[i0 - 1] >= t[n - 1] - this.app.TRAIL_SECONDS) i0--;
    let complete = true;
    for (const x of series) complete = this.fillSeries(x, i0, n - 1, 1, deadline) && complete;
    return complete;
  }

  /** A graph's window, at most about four values per pixel of the plot; then half a window either side, ready for scrolling. */
  private fillWindow(g: GraphState, n: number, deadline: number): boolean {
    const w = graphWindow(this.app.history.t, n, g.view);
    const finest = Math.max(1, Math.floor((w.i1 - w.i0) / (4 * Math.max(50, this.canvas.clientWidth - 68))));
    const complete = this.fillSeries(g, w.i0, w.i1, finest, deadline);
    if (complete) {
      const margin = Math.round((w.i1 - w.i0) / 2);
      this.fillSeries(g, w.i0 - margin, w.i1 + margin, finest, deadline);
    }
    return complete;
  }

  /** The graph panel's place: above the inspector, or beside it if the inspector is too tall. */
  place() {
    if (!this.current) return;
    if (!this.current.big) {
      const top = this.app.inspectorEl.getBoundingClientRect().top;
      if (top > 300) {
        this.el.style.right = '12px';
        this.el.style.bottom = `${window.innerHeight - top + 10}px`;
      } else {
        this.el.style.right = 'calc(var(--inspector-w) + 24px)';
        this.el.style.bottom = `${this.app.leverDock.hidden ? 12 : this.app.leverDock.getBoundingClientRect().height + 24}px`;
      }
    } else {
      this.el.style.right = '';
      this.el.style.bottom = '';
    }
  }

  /** A bar's diagram in the graph panel, as it is now: the range seen so far grows with it. */
  updateBeam() {
    const g = this.current!;
    const bm = g.beam!;
    const d = this.app.beamNow(bm.link);
    const l = this.app.design.links.find((x) => x.id === bm.link);
    const nowEl = this.el.querySelector('.g-now')!;
    if (!d || !l) return this.clearBeam(g, bm);
    const vals = d[bm.q];
    for (const v of vals) if (Number.isFinite(v)) [bm.lo, bm.hi] = [Math.min(bm.lo, v), Math.max(bm.hi, v)];
    const pk = peak(vals);
    nowEl.textContent = `peak ${fmt3(pk.v)} ${g.m.unit}`;
    g.layout = this.app.plotter.drawBeam(this.canvas, d, vals, g.m.unit, g.view, bm, this.app.beamScale(), g.hoverX, [pointLabel(l.a), pointLabel(l.b)]);
    bm.hoverS = placeAlong(g.layout, g.hoverX, d.L);
  }

  /** A bar's diagram with nothing to show (the bar gone, or no forces worked out): cleared. */
  private clearBeam(g: GraphState, bm: NonNullable<GraphState['beam']>) {
    this.el.querySelector('.g-now')!.textContent = '';
    g.layout = null;
    bm.hoverS = null;
    this.canvas.getContext('2d')!.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * Work out series x's values at history indices lo…hi that are not known yet, coarse to fine
   * (every 2ᵏ·finest-th first, then halving down to every finest-th), so the curve shows at once and
   * sharpens, until `deadline` (performance.now()). Whether all of them are done.
   */
  private fillSeries(x: Series, lo: number, hi: number, finest: number, deadline: number): boolean {
    lo = Math.max(0, lo);
    hi = Math.min(this.app.history.t.length - 1, hi);
    if (hi < lo) return true;
    let stride = Math.max(1, finest);
    while ((hi - lo) / stride > 64) stride *= 2;
    for (;;) {
      for (let i = Math.ceil(lo / stride) * stride; i <= hi; i += stride)
        if (x.vals[i] === undefined) {
          x.vals[i] = x.at(i);
          if (performance.now() > deadline) return false;
        }
      if (stride <= Math.max(1, finest)) return true;
      stride = Math.max(Math.max(1, finest), stride / 2);
    }
  }
}
