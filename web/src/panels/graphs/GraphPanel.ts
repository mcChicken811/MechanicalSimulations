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
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        const g = this.current;
        const l = g?.layout;
        if (!g || !l) return;
        e.preventDefault();
        if (g.extra.length) return; // a phase plot has no time axis to scroll
        const zone = this.zone(e.offsetX, e.offsetY);
        if (g.beam && zone !== 'y') return; // a bar's diagram: its length is fixed, only the values zoom
        const f = Math.exp((e.deltaY || e.deltaX) * 0.0025);
        if (zone === 'y') {
          // zoom the value scale about the value under the mouse
          const v = l.hi - ((e.offsetY - l.T) / (l.H - l.T - l.B)) * (l.hi - l.lo);
          g.view = { ...g.view, yAuto: false, lo: v + (l.lo - v) * f, hi: v + (l.hi - v) * f };
        } else if (zone === 'x') {
          // zoom the time scale about the time under the mouse (keeping the latest in view while following)
          const t = l.a + ((e.offsetX - l.L) / (l.W - l.L - l.R)) * (l.b - l.a);
          const span = Math.min(Math.max(g.view.span * f, 0.05), 600);
          if (g.view.end === null) g.view.span = span;
          else {
            const end = t + (l.b - t) * (span / g.view.span);
            g.view.span = span;
            this.setEnd(end);
          }
        } else {
          // over the plot: scroll through time
          const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          this.setEnd(l.b + (d / (l.W - l.L - l.R)) * (l.b - l.a));
        }
      },
      { passive: false },
    );
    this.canvas.addEventListener('pointerdown', (e) => {
      const g = this.current;
      const l = g?.layout;
      if (!g || e.button !== 0) return;
      if (g.extra.length) {
        // a 3D phase plot: drag to turn it
        if (g.extra.length === 2) {
          this.canvas.setPointerCapture(e.pointerId);
          this.phaseDrag = { x: e.offsetX, y: e.offsetY, yaw: g.rot.yaw, pitch: g.rot.pitch };
        }
        return;
      }
      if (!l) return;
      const zone = this.zone(e.offsetX, e.offsetY);
      if (!zone || (g.beam && zone !== 'y')) return;
      this.canvas.setPointerCapture(e.pointerId);
      // the plot or the time axis: drag to move through time; the value axis: drag to slide the values
      g.drag = { mode: zone === 'y' ? 'y' : 'pan', x: e.offsetX, y: e.offsetY, end: l.b, lo: l.lo, hi: l.hi };
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const g = this.current;
      if (!g) return;
      g.hoverX = e.offsetX;
      g.hoverY = e.offsetY;
      if (g.extra.length) {
        this.canvas.style.cursor = cursorValue(g.extra.length === 2 ? (this.phaseDrag ? 'grabbing' : 'grab') : 'cross');
        if (this.phaseDrag) {
          g.rot = { yaw: this.phaseDrag.yaw + (e.offsetX - this.phaseDrag.x) * 0.01, pitch: Math.max(-1.5, Math.min(1.5, this.phaseDrag.pitch + (e.offsetY - this.phaseDrag.y) * 0.01)) };
        }
        return;
      }
      const l = g.layout;
      const zone = this.zone(e.offsetX, e.offsetY);
      this.canvas.style.cursor = cursorValue(g.drag ? (g.drag.mode === 'y' ? 'ns-resize' : 'grabbing') : zone === 'y' ? 'ns-resize' : zone === 'x' && !g.beam ? 'ew-resize' : 'cross');
      if (!g.drag || !l) return;
      const pw = l.W - l.L - l.R;
      if (g.drag.mode === 'pan') this.setEnd(g.drag.end - ((e.offsetX - g.drag.x) / pw) * (l.b - l.a)); // the plot moves with the mouse
      else {
        // drag the value axis: slide the range up and down
        const dv = ((e.offsetY - g.drag.y) / (l.H - l.T - l.B)) * (g.drag.hi - g.drag.lo);
        g.view = { ...g.view, yAuto: false, lo: g.drag.lo + dv, hi: g.drag.hi + dv };
      }
    });
    this.canvas.addEventListener('pointerup', () => this.endDrag());
    this.canvas.addEventListener('pointercancel', () => this.endDrag());
    this.canvas.addEventListener('pointerleave', () => {
      if (this.current) [this.current.hoverX, this.current.hoverY] = [null, null];
    });
    this.canvas.addEventListener('dblclick', (e) => {
      const g = this.current;
      if (!g) return;
      if (g.extra.length) {
        g.rot = { ...PHASE_ROT }; // a 3D phase plot: back to its first view
        return;
      }
      const zone = this.zone(e.offsetX, e.offsetY);
      if (g.beam) {
        // a bar's diagram: the value axis (and the colour scale) start again from what it carries now
        g.view.yAuto = true;
        [g.beam.lo, g.beam.hi] = [0, 0];
        return;
      }
      // double-click: the value axis fits the values again; the time axis (or the plot) comes back to the current time
      if (zone === 'y' || zone === 'plot') g.view.yAuto = true;
      if (zone === 'x' || zone === 'plot') g.view = { ...g.view, end: null };
    });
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
    const make = (sym: string, name: string, at: (i: number) => number) => ({ m: { key, sym, name, unit: 'J', value: none }, at });
    switch (key) {
      case 'E':
        return make('E', 'total energy T + V', (i) => h().e[i]);
      case 'W':
        return make('W', 'heat (energy lost to friction and impacts)', (i) => h().w[i]);
      case 'Wm':
        return make('W<sub>m</sub>', 'motor work', (i) => h().wm[i]);
      case 'Wa':
        return make('W<sub>a</sub>', 'air work', (i) => h().wa[i]);
      case 'phi':
        // tiny when all is well (round-off), so in scientific notation rather than to three decimals
        return { m: { key, sym: 'max|Φ|', name: 'largest constraint error', unit: '', value: none, fmt: (v: number) => (Number.isFinite(v) ? v.toExponential(2) : '–') }, at: (i) => h().phi[i] };
      case 'budget': {
        // named as the status bar shows it: only the terms this mechanism has
        const d = this.app.sim?.sys.derivation;
        const sym = `E${this.app.friction.enabled || (this.app.sim?.dissipated ?? 0) > 0 ? ' + W' : ''}${d?.motors.length ? ' − W<sub>m</sub>' : ''}${d?.propellers.length ? ' − W<sub>a</sub>' : ''}`;
        return make(sym, 'energy budget (constant if all is accounted for)', (i) => h().e[i] + h().w[i] - h().wm[i] - h().wa[i]);
      }
    }
    return null;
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
    if (x < l.L && y >= l.T && y <= l.H - l.B) return 'y';
    if (y > l.H - l.B && x >= l.L && x <= l.W - l.R) return 'x';
    if (x >= l.L && x <= l.W - l.R && y >= l.T && y <= l.H - l.B) return 'plot';
    return null;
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
    if (!this.current || !this.app.sim) return;
    this.place();
    if (this.current.beam) {
      this.updateBeam();
      return;
    }
    const { m } = this.current;
    const h = this.app.history;
    const n = h.t.length;
    const series = [this.current, ...this.current.extra];
    // only what is in view is worked out, a little each frame (the latest always, for the readout)
    const deadline = performance.now() + GRAPH_FILL_MS;
    for (const x of series) {
      if (x.vals.length < n) x.vals.length = n;
      if (n && x.vals[n - 1] === undefined) x.vals[n - 1] = x.at(n - 1);
    }
    let complete = true;
    if (n && this.current.extra.length) {
      // a phase plot: its path, as far back as a joint's trail
      let i0 = n - 1;
      while (i0 > 0 && h.t[i0 - 1] >= h.t[n - 1] - this.app.TRAIL_SECONDS) i0--;
      for (const x of series) complete = this.fillSeries(x, i0, n - 1, 1, deadline) && complete;
    } else if (n) {
      const w = graphWindow(h.t, n, this.current.view);
      // at most about four values per pixel of the plot
      const finest = Math.max(1, Math.floor((w.i1 - w.i0) / (4 * Math.max(50, this.canvas.clientWidth - 68))));
      complete = this.fillSeries(this.current, w.i0, w.i1, finest, deadline);
      // then half a window either side, ready for scrolling
      if (complete) {
        const margin = Math.round((w.i1 - w.i0) / 2);
        this.fillSeries(this.current, w.i0 - margin, w.i1 + margin, finest, deadline);
      }
    }
    const vals = m.angle ? unwrapDegrees(this.current.vals) : this.current.vals;
    const all = [this.current, ...this.current.extra].map((x) => ({ m: x.m, vals: x.m.angle ? unwrapDegrees(x.vals) : x.vals }));
    this.el.querySelector('.g-now')!.textContent = all
      .map((x) => (x.vals.length ? `${(x.m.fmt ?? fmt3)(x.vals[x.vals.length - 1])}${x.m.unit ? ` ${x.m.unit}` : ''}` : ''))
      .join(', ');
    if (this.current.extra.length) {
      this.current.layout = null;
      this.app.plotter.drawPhase(this.canvas, h.t, all, this.current.rot, this.current.hoverX, this.current.hoverY);
    } else this.current.layout = this.app.plotter.drawGraph(this.canvas, h.t, vals, m, this.current.view, this.current.hoverX, !complete);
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
    if (!d || !l) {
      nowEl.textContent = '';
      g.layout = null;
      bm.hoverS = null;
      this.canvas.getContext('2d')!.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const vals = d[bm.q];
    for (const v of vals) if (Number.isFinite(v)) [bm.lo, bm.hi] = [Math.min(bm.lo, v), Math.max(bm.hi, v)];
    const pk = peak(vals);
    nowEl.textContent = `peak ${fmt3(pk.v)} ${g.m.unit}`;
    g.layout = this.app.plotter.drawBeam(this.canvas, d, vals, g.m.unit, g.view, bm, this.app.beamScale(), g.hoverX, [pointLabel(l.a), pointLabel(l.b)]);
    const lay = g.layout;
    bm.hoverS = lay && g.hoverX !== null && g.hoverX >= lay.L && g.hoverX <= lay.W - lay.R ? ((g.hoverX - lay.L) / (lay.W - lay.L - lay.R)) * d.L : null;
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
