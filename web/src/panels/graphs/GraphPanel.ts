/**
 * A graph panel: one quantity over time, a 2D or 3D phase plot of up to three, or a bar's internal
 * force along it, as a `CanvasPanel` in the drawing (it pans and zooms with it, shows less drawn
 * small, drags and collapses by its title bar, enlarges). It follows the latest time as the
 * simulation runs, scrolls and zooms with the mouse, and works out values only for the time in
 * view (see `fillSeries`), from the run's record: during the run, after it, and from a project that
 * keeps one. Or, for one quantity, its spectrum or spectrogram over the time window it shows
 * (`SpectrumView`). `GraphPanels` stamps it deprecated when the mechanism is no longer the one that ran (it
 * still shows the record, worked out with the mechanism that ran); it opens, selects and closes them.
 *
 * @module
 */
import { cursorValue } from '../cursor/cursorSet';
import type { History } from '../../app/History';
import { peak, type BeamQ, type BeamView } from '../../mechanics/beam';
import { pointLabel, type Design } from '../../mechanics/model';
import type { Simulator } from '../../mechanics/simulate';
import type { InkStyleName } from '../../render/inkstyle';
import type { Vec } from '../../render/render';
import { StateAt, unwrapDegrees, type Measure } from '../../ui/measure';
import { CanvasPanel, type CanvasPanelApp } from '../canvas/CanvasPanel';
import { beamOf, type SavedGraph, unmeasured } from './savedGraphs';
import { SpectrumView } from './SpectrumView';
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

/** Time spent working out graph values per animation frame (ms, all the graphs together): the rest of the frame stays smooth. */
export const GRAPH_FILL_MS = 6;

/** Seconds shown by default: the most recent 10. */
export const GRAPH_SPAN = 10;
/** A 3D phase plot's first view: turned about the vertical and tilted (rad). */
export const PHASE_ROT = { yaw: -0.6, pitch: 0.42 };
/** The canvas's resolution follows the panel's scale, within these (×, on top of the screen's pixel ratio). */
const RESOLUTION = [0.5, 3];

/** A quantity found again in a mechanism: its measure, and how its value at a frame is worked out if not by that. */
export interface Found {
  m?: Measure;
  at?: (i: number) => number;
}

/** The graph shown: its first quantity (a Series), and how it is shown. */
export interface GraphState extends Series {
  /** The second and third quantities (shift-clicked): a phase plot of the first against them. */
  extra: Series[];
  /** A 3D phase plot's view: turn about the vertical and tilt (rad). */
  rot: { yaw: number; pitch: number };
  hoverY: number | null;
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

/** What a graph panel reads from the rest of the app. */
export interface GraphPanelApp extends CanvasPanelApp {
  readonly BEAM_Q: Record<BeamQ, { sym: string; name: string; unit: string }>;
  readonly TRAIL_SECONDS: number;
  /** A bar's diagram at the record's latest frame. */
  readonly beamNow: (link: number) => BeamView | null;
  /** The size shown red on a graph's bar (its diagram's scale). */
  readonly beamScale: (g: GraphState) => number;
  /** The design the record is of (else the drawing). */
  readonly design: Design;
  readonly esc: (t: string) => string;
  readonly history: History;
  readonly partTitle: (kind: string, id: number) => string;
  /** Where a part is now (world), or null if it is not in the drawing. */
  readonly placeOf: (kind: Exclude<GraphKind, 'system'>, id: number) => Vec | null;
  readonly plotter: Plotter;
  /** The drawing style the page is in (a spectrogram's colours). */
  readonly uiInk: () => InkStyleName | null;
  /** The simulator the record is of: the run's, or after it the last run's. */
  readonly sim: Simulator | null;
}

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

/** HTML as text (a title drawn small). */
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A quantity's latest value as the readout shows it. */
const nowText = (x: { m: Measure; vals: number[] }) => (x.vals.length ? `${(x.m.fmt ?? fmt3)(x.vals[x.vals.length - 1])}${x.m.unit ? ` ${x.m.unit}` : ''}` : '');

/** One graph panel, and its mouse: one quantity at a time (or a phase plot), with a cursor line showing the value at a time. */
export class GraphPanel extends CanvasPanel {
  readonly canvas: HTMLCanvasElement;
  /** The graph shown. */
  current: GraphState | null = null;
  /** A 3D phase plot being turned by dragging. */
  private phaseDrag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  /** Its quantity's spectrum or spectrogram, and the controls choosing them. */
  readonly spectrum: SpectrumView;

  constructor(
    protected override readonly app: GraphPanelApp,
    at: Vec,
  ) {
    super(app, at, { className: 'graph-panel', info: '<span class="g-now"></span>' });
    this.body.innerHTML = '<canvas></canvas><div class="g-wait muted" hidden></div>';
    this.canvas = this.body.querySelector('canvas')!;
    this.spectrum = new SpectrumView({
      span: () => this.current?.view.span ?? GRAPH_SPAN,
      setSpan: (s) => this.current && (this.current.view.span = s),
      ink: () => app.uiInk(),
      changed: () => this.title(),
    });
    this.body.prepend(this.spectrum.row);
    this.canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => this.pressPlot(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', () => this.endDrag());
    this.canvas.addEventListener('pointercancel', () => this.endDrag());
    this.canvas.addEventListener('pointerleave', () => {
      if (this.current) [this.current.hoverX, this.current.hoverY] = [null, null];
    });
    this.canvas.addEventListener('dblclick', (e) => this.doubleClick(e));
  }

  /** Show one quantity (in place of what it showed): over time, or as its spectrum, as the panel shows it. */
  show(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number) {
    this.spectrum.set({});
    [this.spectrum.f, this.spectrum.y] = [null, null];
    this.spectrum.cleared();
    this.current = { kind, id, key: m.key, m, at: this.valueAt(m, at), vals: [], extra: [], rot: { ...PHASE_ROT }, hoverY: null, hoverX: null, view: { span: GRAPH_SPAN, end: null, yAuto: true, lo: 0, hi: 1 }, layout: null, drag: null };
    this.setStale(null);
    this.fold(false);
    this.title();
  }

  /** Show a bar's internal force along it (in place of what it showed). */
  showBeam(link: number, q: BeamQ, m: Measure) {
    this.show('link', link, m, () => NaN);
    this.current!.beam = { link, q, lo: 0, hi: 0, hoverS: null };
    this.title();
  }

  /**
   * Add a quantity, making a phase plot of the first quantity against it (x, y, then z); one
   * already there is taken out (the first out: the next becomes the first). A fourth replaces the
   * third. A bar's diagram makes no phase plot: the quantity replaces it. Whether anything is left.
   */
  addSeries(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number): boolean {
    const g = this.current;
    if (!g || g.beam) {
      this.show(kind, id, m, at);
      return true;
    }
    const same = (x: { kind: GraphKind; id: number; key: string }) => x.kind === kind && x.id === id && x.key === m.key;
    if (same(g)) {
      const next = g.extra.shift();
      if (!next) return false;
      Object.assign(g, { kind: next.kind, id: next.id, key: next.key, m: next.m, at: next.at, vals: next.vals });
    } else if (g.extra.some(same)) g.extra = g.extra.filter((x) => !same(x));
    else {
      const sr: Series = { kind, id, key: m.key, m, at: this.valueAt(m, at), vals: [] };
      if (g.extra.length < 2) g.extra.push(sr);
      else g.extra[1] = sr;
    }
    g.rot = { ...PHASE_ROT };
    this.title();
    return true;
  }

  /** How a quantity is worked out at history index i: given, the measure's own, or from the recorded state. */
  private valueAt(m: Measure, at?: (i: number) => number): (i: number) => number {
    return at ?? m.atHistory ?? ((i: number) => (this.app.sim ? m.value(new StateAt(this.app.sim.sys, this.app.history.q[i], this.app.history.qd[i])) : NaN));
  }

  /** The quantities in the graph: the first, then those of a phase plot. */
  series(): Series[] {
    return this.current ? [this.current, ...this.current.extra] : [];
  }

  /** Whether the graph shows its quantity's spectrum or spectrogram (one quantity over time, analysed). */
  get analysed(): boolean {
    return !!this.current && !this.current.extra.length && !this.current.beam && this.spectrum.on;
  }

  /** Whether a quantity is in the graph. */
  isGraphed(kind: GraphKind, id: number, key: string): boolean {
    return this.series().some((x) => x.kind === kind && x.id === id && x.key === key);
  }

  /**
   * Its quantities for the mechanism its record is of now: `find` gives each one's measure (none for
   * a force that does not act now: it keeps its label), and how it is worked out if not by the
   * measure; null if there is no such quantity.
   */
  remeasure(find: (kind: GraphKind, id: number, key: string) => Found | null) {
    for (const x of this.series()) {
      const f = find(x.kind, x.id, x.key);
      x.m = f?.m ?? x.m;
      x.at = f ? this.valueAt(x.m, f.at) : () => NaN;
    }
    this.title();
  }

  /** It as a project keeps it: its place and its quantities; null if it shows nothing. */
  saved(): SavedGraph | null {
    if (!this.current) return null;
    const series = this.series().map(({ kind, id, key, m }) => ({ kind, id, key, sym: m.sym, name: m.name, unit: m.unit, ...(m.angle && { angle: true }) }));
    return { ...this.placement(), series, ...(this.spectrum.on && { spectrum: { ...this.spectrum.settings } }) };
  }

  /** Show the quantities a project kept, to be found in a run (`remeasure`). */
  restore(g: SavedGraph) {
    const [first, ...rest] = g.series;
    const q = rest.length ? null : beamOf(first);
    if (q) this.showBeam(first.id, q, unmeasured(first));
    else this.show(first.kind, first.id, unmeasured(first));
    for (const s of rest) this.addSeries(s.kind, s.id, unmeasured(s));
    if (g.spectrum) this.spectrum.set(g.spectrum);
    this.setPlacement(g);
  }

  /** Say what it waits for (null: nothing). */
  private setWait(text: string | null) {
    const el = this.body.querySelector<HTMLElement>('.g-wait')!;
    if (el.textContent !== (text ?? '')) el.textContent = text;
    if (el.hidden !== (text === null)) el.hidden = text === null;
  }

  /** The record was cleared (a new run, or a break): its values go with it. */
  recordCleared() {
    if (this.current?.beam) [this.current.beam.lo, this.current.beam.hi] = [0, 0];
    for (const x of this.series()) x.vals = [];
    this.spectrum.cleared();
  }

  /** The record dropped `drop` frames from its front (it was full): the values' indices follow. */
  recordTrimmed(drop: number) {
    for (const x of this.series()) x.vals.splice(0, Math.min(drop, x.vals.length));
  }

  /** It is linked to the parts it graphs. */
  override targets(): Vec[] {
    const parts = new Map(this.series().map((x) => [`${x.kind}:${x.id}`, x]));
    return [...parts.values()].map((x) => (x.kind === 'system' ? null : this.app.placeOf(x.kind, x.id))).filter((v) => v !== null);
  }

  /** Its canvas drawn at a resolution that follows its scale, so it stays sharp zoomed in. */
  override zoomed() {
    this.canvas.dataset.k = String(Math.min(RESOLUTION[1], Math.max(RESOLUTION[0], this.scale())));
  }

  /** The graph's title: the quantity, or for a phase plot each quantity in order (x, y, z). */
  title() {
    const g = this.current;
    if (!g) return;
    const esc = this.app.esc;
    const where = (x: Series) => esc(this.app.partTitle(x.kind, x.id));
    let html: string;
    if (g.beam) {
      const l = this.app.design.links.find((x) => x.id === g.beam!.link);
      const q = this.app.BEAM_Q[g.beam.q];
      html = `<b>${q.sym}</b> ${esc(q.name)} <span class="muted">· along ${esc(this.app.partTitle('link', g.beam.link))}${l ? `, ${esc(pointLabel(l.a))} → ${esc(pointLabel(l.b))}` : ''}</span>`;
    } else if (!g.extra.length) html = `<b>${g.m.sym}</b> ${esc(g.m.name)} <span class="muted">· ${where(g)}${this.spectrum.on ? ` · ${this.spectrum.settings.mode}` : ''}</span>`;
    else html = `${g.extra.length + 1}D phase: ${this.series().map((x, i) => `<b>${x.m.sym}</b><span class="muted"> (${['x', 'y', 'z'][i]}, ${where(x)})</span>`).join(' · ')}`;
    this.setTitle(`<span class="g-title">${html}</span>`, plain(html));
  }

  /** Bring the graph's values up to date with the record, spending `ms` at most on it, and draw it (every frame). */
  update(ms: number) {
    const g = this.current;
    if (!g || this.collapsed || this.detail !== 'full') return;
    this.spectrum.sync(!g.extra.length && !g.beam);
    this.setWait(this.app.sim ? null : 'Play to fill this graph.');
    if (!this.app.sim) return;
    if (g.beam) return this.updateBeam(g);
    const h = this.app.history;
    const complete = this.fill(g, h.t.length, performance.now() + ms);
    const all = this.series().map((x) => ({ m: x.m, vals: x.m.angle ? unwrapDegrees(x.vals) : x.vals }));
    this.el.querySelector('.g-now')!.textContent = all.map(nowText).join(', ');
    if (this.analysed) return this.drawAnalysis(g, all[0].vals, complete);
    if (g.extra.length) {
      g.layout = null;
      this.app.plotter.drawPhase(this.canvas, h.t, all, g.rot, g.hoverX, g.hoverY);
    } else g.layout = this.app.plotter.drawGraph(this.canvas, h.t, all[0].vals, g.m, g.view, g.hoverX, !complete);
  }

  /** The spectrum or spectrogram of the quantity's values (unwrapped, for an angle) over the window shown: worked out if need be, drawn, the strongest peak read out. */
  private drawAnalysis(g: GraphState, vals: number[], complete: boolean) {
    const h = this.app.history;
    const w = graphWindow(h.t, Math.min(h.t.length, vals.length), g.view);
    const sv = this.spectrum;
    if (complete) sv.analyse(h.t, vals, w, complete);
    this.setWait(sv.wanting);
    const [scrolled, loading] = [g.view.end !== null, !complete];
    const sp = sv.settings.mode === 'spectrum' ? sv.spectrumChart(g.m, scrolled, loading) : null;
    const gram = sp ? null : sv.gramChart(g.m, w, scrolled, loading);
    if (sp) this.el.querySelector('.g-now')!.textContent = sv.readout(g.m);
    if (sp) g.layout = this.app.plotter.drawSpectrum(this.canvas, sp, g.hoverX);
    else if (gram) g.layout = this.app.plotter.drawSpectrogram(this.canvas, gram, g.hoverX === null || g.hoverY === null ? null : [g.hoverX, g.hoverY]);
    else [g.layout] = [null, this.app.plotter.clear(this.canvas)];
    sv.laidOut(g.layout);
  }

  // ---- the graph's mouse: scroll through time, and set either axis's scale ----

  /** The wheel: over the value axis, zoom the values; over the time axis, zoom the time; over the plot, scroll through time (a phase plot has no time axis; a bar's diagram only zooms its values). */
  private wheel(e: WheelEvent) {
    const g = this.current;
    const l = g?.layout;
    if (!g || !l) return;
    e.preventDefault();
    const zone = this.zone(e.offsetX, e.offsetY);
    if (!(this.analysed && this.spectrum.wheel(zone, l, e))) this.wheelTime(g, l, zone, e);
  }

  /** The wheel over a graph over time (or a spectrogram's time, or a bar diagram's value axis). */
  private wheelTime(g: GraphState, l: GraphLayout, zone: ReturnType<GraphPanel['zone']>, e: WheelEvent) {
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

  /** A press on the plot: a 3D phase plot starts turning; the plot or the time axis starts moving through time, the value axis sliding the values. */
  private pressPlot(e: PointerEvent) {
    const g = this.current;
    if (!g || e.button !== 0) return;
    if (g.extra.length) return this.startTurning(g, e);
    const zone = this.zone(e.offsetX, e.offsetY);
    if (!zone || (g.beam && zone !== 'y')) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.startDrag(g, g.layout!, zone, e);
  }

  /** A drag begins: the spectrum's own, or through time (the plot, the time axis) or the values (their axis). */
  private startDrag(g: GraphState, l: GraphLayout, zone: 'plot' | 'x' | 'y', e: PointerEvent) {
    if (this.analysed && this.spectrum.press(zone, l, e.offsetX, e.offsetY)) return;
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
    if (this.spectrum.move(e.offsetX, e.offsetY)) return;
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
    else if (this.analysed && this.spectrum.doubleClick(this.zone(e.offsetX, e.offsetY))) return;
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

  private endDrag() {
    this.spectrum.endDrag();
    if (this.current) this.current.drag = null;
    this.phaseDrag = null;
  }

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

  /**
   * The values to draw worked out, of n in the history: only what is in view, a little each frame
   * (the latest always, for the readout), until `deadline`. Whether all of them are.
   */
  private fill(g: GraphState, n: number, deadline: number): boolean {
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
    // (a spectrum takes every value: about four a pixel draw a graph over time)
    const finest = this.analysed ? 1 : Math.max(1, Math.floor((w.i1 - w.i0) / (4 * Math.max(50, this.canvas.clientWidth - 68))));
    const complete = this.fillSeries(g, w.i0, w.i1, finest, deadline);
    if (complete) {
      const margin = Math.round((w.i1 - w.i0) / 2);
      this.fillSeries(g, w.i0 - margin, w.i1 + margin, finest, deadline);
    }
    return complete;
  }

  /** A bar's diagram at the record's latest frame: the range seen so far grows with it. */
  private updateBeam(g: GraphState) {
    const bm = g.beam!;
    const l = this.app.design.links.find((x) => x.id === bm.link);
    const d = this.app.beamNow(bm.link);
    if (!d || !l) return this.clearBeam(g, bm);
    const vals = d[bm.q];
    for (const v of vals) if (Number.isFinite(v)) [bm.lo, bm.hi] = [Math.min(bm.lo, v), Math.max(bm.hi, v)];
    this.el.querySelector('.g-now')!.textContent = `peak ${fmt3(peak(vals).v)} ${g.m.unit}`;
    g.layout = this.app.plotter.drawBeam(this.canvas, d, vals, g.m.unit, g.view, bm, this.app.beamScale(g), g.hoverX, [pointLabel(l.a), pointLabel(l.b)]);
    bm.hoverS = placeAlong(g.layout, g.hoverX, d.L);
  }

  /** A bar's diagram with nothing to show (no forces worked out yet): cleared. */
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
          if (performance.now() >= deadline) return false;
          x.vals[i] = x.at(i);
        }
      if (stride <= Math.max(1, finest)) return true;
      stride = Math.max(Math.max(1, finest), stride / 2);
    }
  }
}
