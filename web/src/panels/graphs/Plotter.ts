/**
 * Drawing graphs on a canvas: a quantity over time, a 2D or 3D phase plot, and a diagram along a
 * bar, all in the page's drawing style; and the helpers they share with the graph panel (the time
 * window a graph shows, number formatting).
 *
 * @module
 */
import { type BeamDiagram, valueAt } from '../../mechanics/beam';
import { stressColor } from '../../render/render';
import { type Measure } from '../../ui/measure';
import { inkedContext, type InkStyleName } from '../../render/inkstyle';
import { gramChart, type GramChart, spectrumChart, type SpectrumChart } from './spectrumPlot';
import { across, besideCursor, type Box, clipTo, cursorLine, dot, down, fitted, niceStep, note, padded, Pen, seg, tickLabel, tooltip, xGrid, yGrid, yScale, zeroLine } from './plotting';

export { niceStep, seg } from './plotting';

export const fmt3 = (v: number) => (Number.isFinite(v) ? (Object.is(+v.toFixed(3), -0) ? '0.000' : v.toFixed(3)) : '–');

/**
 * The graph's view: a window of `span` seconds ending at `end` (null: following the latest
 * time), and the value range (fitted to what is visible unless the user set it, `yAuto` false).
 */
export interface GraphView {
  span: number;
  end: number | null;
  yAuto: boolean;
  lo: number;
  hi: number;
}

/** Where the last drawing put things, for the mouse: the window, value range and plot box (CSS px). */
export interface GraphLayout {
  a: number;
  b: number;
  t0: number;
  t1: number;
  lo: number;
  hi: number;
  L: number;
  R: number;
  T: number;
  B: number;
  W: number;
  H: number;
}

/** The time window a graph shows (s, a…b) and the history indices covering it (i0…i1). */
export function graphWindow(t: number[], n: number, view: GraphView) {
  const [t0, t1] = [t[0], t[n - 1]];
  // `span` seconds ending at the latest time (following) or where it was scrolled to; early in a
  // run it starts at the beginning, the rest still to fill
  let b = view.end ?? t1;
  let a = b - view.span;
  if (a < t0) [a, b] = [t0, t0 + view.span];
  const find = (tt: number) => {
    let [lo, hi] = [0, n - 1];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] < tt) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  return { a, b, t0, t1, find, i0: Math.max(0, find(a)), i1: Math.min(n - 1, find(b) + 1) };
}

/** Axis label for a phase plot: the quantity's symbol (plain text) and unit. */
export const phaseLabel = (m: Measure) => `${m.sym.replace(/<sub>(.*?)<\/sub>/g, '$1').replace(/<[^>]+>/g, '')}${m.unit ? ` (${m.unit})` : ''}`;

/** A plot being drawn: its canvas, box and scales (x along it, values up it). */
interface Plot {
  c: CanvasRenderingContext2D;
  box: Box;
  X: (v: number) => number;
  Y: (v: number) => number;
}

/** A bar diagram's value range: what it has reached since it opened, and zero, padded. */
function beamRange(seen: { lo: number; hi: number }): [number, number] {
  let [lo, hi] = [Math.min(0, seen.lo), Math.max(0, seen.hi)];
  if (hi - lo < 1e-9) [lo, hi] = [-1e-3, 1e-3];
  return padded([lo, hi], 0.08);
}

/** How near a value is to breaking the bar, 0…1 (a value not worked out: 0). */
const strain = (v: number, scale: number) => (Number.isFinite(v) ? Math.min(1, Math.abs(v) / scale) : 0);

/** Distance along a bar (len m), and the joints at its ends named under them. */
function beamAxis({ c, box, X }: Plot, len: number, ends: [string, string]) {
  const { L, R, W } = box;
  const xs = niceStep(len, Math.max(2, Math.floor((W - L - R) / 70)));
  xGrid(c, box, X, {
    first: Math.ceil(1e-9 / xs) * xs,
    step: xs,
    more: (s) => s < len - 1e-9,
    label: (s, x) => (x - L > 24 && W - R - x > 24 ? `${+s.toPrecision(4)} m` : null),
    dy: 4,
  });
  c.font = '600 10px system-ui, sans-serif';
  c.fillStyle = '#2b2d31';
  c.fillText(ends[0], X(0), box.H - box.B + 4);
  c.fillText(ends[1], X(len), box.H - box.B + 4);
}

/** Dashed lines up a bar's diagram where the point loads act (m along it). */
function loadPlaces({ c, box, X }: Plot, at: number[]) {
  c.strokeStyle = '#c9c9c0';
  c.setLineDash([3, 3]);
  for (const s of at) {
    const x = Math.round(X(s)) + 0.5;
    seg(c, [x, box.T], [x, box.H - box.B]);
  }
  c.setLineDash([]);
}

/** The line of a bar's diagram, through every value (holes left to the canvas). */
function beamLine({ c, X, Y }: Plot, d: BeamDiagram, vals: number[]) {
  c.strokeStyle = '#3b6ea8';
  c.lineWidth = 1.6;
  c.beginPath();
  d.s.forEach((s, k) => (k ? c.lineTo(X(s), Y(vals[k])) : c.moveTo(X(s), Y(vals[k]))));
  c.stroke();
}

/** The value of a bar's diagram under the mouse at x: the cursor, a dot on the line and the place and value. */
function beamHover({ c, box, Y }: Plot, d: BeamDiagram, vals: number[], unit: string, x: number) {
  const s = ((x - box.L) / (box.W - box.L - box.R)) * d.L;
  const v = valueAt(d, vals, s);
  cursorLine(c, box, x);
  const py = Y(v);
  if (Number.isFinite(v) && down(box, py)) dot(c, x, py, 3.5);
  tooltip(c, `s = ${s.toFixed(3)} m   ${fmt3(v)} ${unit}`, besideCursor(box, x, py), '#e07b39');
}

/** The first and the last of from…to-1 whose values are the lowest and highest known (−1, −1: none known). */
function extremes(vals: number[], from: number, to: number): [number, number] {
  let [imin, imax] = [-1, -1];
  for (let j = from; j < to; j++) {
    if (!Number.isFinite(vals[j])) continue;
    if (imin < 0 || vals[j] < vals[imin]) imin = j;
    if (imax < 0 || vals[j] > vals[imax]) imax = j;
  }
  return [imin, imax];
}

/**
 * A graph's curve over history i0…i1, clipped to the plot: at most two points per pixel column
 * (its lowest and highest). Values not worked out yet are holes: skipped, the line joins the known ones.
 */
function graphCurve({ c, box, X, Y }: Plot, t: number[], vals: number[], i0: number, i1: number) {
  clipTo(c, box);
  c.strokeStyle = '#3b6ea8';
  c.lineWidth = 1.6;
  c.beginPath();
  const pen = new Pen(c);
  const per = Math.max(1, Math.floor((i1 - i0 + 1) / (2 * Math.max(1, box.W - box.L - box.R))));
  for (let i = i0; i <= i1; i += per) {
    const [imin, imax] = extremes(vals, i, Math.min(i1 + 1, i + per));
    if (imin < 0) continue;
    for (const j of imin < imax ? [imin, imax] : [imax, imin]) pen.to(X(t[j]), Y(vals[j]));
  }
  c.stroke();
  c.restore();
}

/** Notes on a graph: still working out the values in view (a long run's joint forces); scrolled back from the current time. */
function graphNotes(c: CanvasRenderingContext2D, box: Box, loading: boolean, scrolled: boolean) {
  if (loading) note(c, box, 'working out…', box.L + 4, 'left', '#9a9ca3');
  if (scrolled) note(c, box, '◂ scrolled back · double-click for now', box.W - box.R - 2, 'right', '#3b6ea8');
}

type Window = ReturnType<typeof graphWindow>;

/** The history index nearest the time under the mouse at x. */
function nearestTime(box: Box, t: number[], n: number, w: Window, x: number) {
  const tt = w.a + ((x - box.L) / (box.W - box.L - box.R)) * (w.b - w.a);
  const j = w.find(tt);
  return j + 1 < n && Math.abs(t[j + 1] - tt) < Math.abs(t[j] - tt) ? j + 1 : j;
}

/** The nearest index to k within i0…i1 whose value is worked out (k itself if it is; else k). */
function nearestKnown(vals: number[], k: number, i0: number, i1: number) {
  for (let d = 0; !Number.isFinite(vals[k]) && d <= i1 - i0; d++) {
    if (k - d >= i0 && Number.isFinite(vals[k - d])) k -= d;
    else if (k + d <= i1 && Number.isFinite(vals[k + d])) k += d;
  }
  return k;
}

/** Whether a point is on the plot (a pixel's grace left and right). */
const onPlot = (box: Box, x: number, y: number) => x >= box.L - 1 && x <= box.W - box.R + 1 && down(box, y);

/** A graph's cursor: the value at the time under the mouse at x (else the latest shown), dotted, and told when hovered. */
function graphCursor({ c, box, X, Y }: Plot, t: number[], vals: number[], m: Measure, w: Window, n: number, x: number | null) {
  const hovered = x !== null && across(box, x);
  let k = Math.min(w.i1, n - 1);
  if (hovered) {
    k = nearestTime(box, t, n, w, x);
    cursorLine(c, box, x);
  }
  k = nearestKnown(vals, k, w.i0, w.i1);
  const [px, py] = [X(t[k]), Y(vals[k])];
  if (Number.isFinite(vals[k]) && onPlot(box, px, py)) dot(c, px, py, 3.5);
  if (hovered && Number.isFinite(vals[k])) tooltip(c, `t = ${t[k].toFixed(3)} s   ${(m.fmt ?? fmt3)(vals[k])} ${m.unit}`, besideCursor(box, x, py), '#e07b39');
}

/** A phase plot's quantities: each one's measure and history. */
type Series = { m: Measure; vals: number[] }[];

/** The path a phase plot draws: history i0…n-1, every step-th point, and where point i is drawn. */
interface Trail {
  i0: number;
  n: number;
  step: number;
  project: (i: number) => [number, number];
}

/** Where a path's trail starts: the earliest index within `seconds` of the last of n. */
function trailStart(t: number[], n: number, seconds: number) {
  const tNow = t[n - 1];
  let i0 = n - 1;
  while (i0 > 0 && t[i0 - 1] >= tNow - seconds) i0--;
  return i0;
}

/** A 2D phase plot's axes, with gridlines and labels; where point i is drawn. */
function flatAxes(c: CanvasRenderingContext2D, box: Box, series: Series, ranges: [number, number][]) {
  const [[xl, xh], [yl, yh]] = ranges;
  const pw = box.W - box.L - box.R;
  const X = (v: number) => box.L + ((v - xl) / (xh - xl)) * pw;
  const Y = yScale(box, yl, yh);
  yGrid(c, box, Y, yl, yh);
  const xs = niceStep(xh - xl, Math.max(2, Math.floor(pw / 70)));
  xGrid(c, box, X, { first: Math.ceil(xl / xs) * xs, step: xs, more: (v) => v <= xh, label: (v) => tickLabel(v, xs), dy: 3 });
  c.fillStyle = '#2b2d31';
  c.font = 'italic 600 10.5px system-ui, sans-serif';
  c.fillText(phaseLabel(series[0].m), (box.L + box.W - box.R) / 2, box.H - 13);
  c.save();
  c.translate(10, (box.T + box.H - box.B) / 2);
  c.rotate(-Math.PI / 2);
  c.textBaseline = 'middle';
  c.fillText(phaseLabel(series[1].m), 0, 0);
  c.restore();
  return (i: number): [number, number] => [X(series[0].vals[i]), Y(series[1].vals[i])];
}

type Projection = (x: number, y: number, z: number) => [number, number];

/**
 * A unit cube on a W × H canvas, turned by yaw and pitch, seen straight on: the world's z is up on
 * screen, turned about it (yaw), then tilted towards the viewer (pitch).
 */
function cubeView(W: number, H: number, rot: { yaw: number; pitch: number }): Projection {
  const [cy, sy, cp, sp] = [Math.cos(rot.yaw), Math.sin(rot.yaw), Math.cos(rot.pitch), Math.sin(rot.pitch)];
  const size = Math.min(W, H) * 0.3;
  const [ox, oy] = [W / 2, H / 2 + 4];
  return (x, y, z) => {
    const [x1, y1] = [x * cy - y * sy, x * sy + y * cy];
    return [ox + x1 * size, oy - (y1 * sp + z * cp) * size];
  };
}

/** The cube's twelve edges. */
function cubeEdges(c: CanvasRenderingContext2D, P: Projection) {
  c.strokeStyle = '#e2e2dc';
  c.lineWidth = 1;
  const corners = [-1, 1];
  for (const a of corners)
    for (const b of corners) {
      seg(c, P(-1, a, b), P(1, a, b));
      seg(c, P(a, -1, b), P(a, 1, b));
      seg(c, P(a, b, -1), P(a, b, 1));
    }
}

/** The three axes from the cube's low corner, labelled at their ends with the quantities and their highest values. */
function cubeAxes(c: CanvasRenderingContext2D, P: Projection, series: Series, ranges: [number, number][]) {
  const ends: [number, number, number][] = [[1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  const o = P(-1, -1, -1);
  c.strokeStyle = '#9a9ca3';
  c.lineWidth = 1.4;
  ends.forEach((end, k) => {
    const e = P(...end);
    seg(c, o, e);
    c.fillStyle = '#2b2d31';
    c.font = 'italic 600 10.5px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const [dx, dy] = [e[0] - o[0], e[1] - o[1]];
    const d = Math.hypot(dx, dy) || 1;
    c.fillText(phaseLabel(series[k].m), e[0] + (dx / d) * 16, e[1] + (dy / d) * 12);
    c.fillStyle = '#7b7e86';
    c.font = '9.5px system-ui, sans-serif';
    c.fillText(`${+ranges[k][1].toPrecision(3)}`, e[0] - (dy / d) * 10, e[1] + (dx / d) * 10);
  });
}

/** A 3D phase plot's turnable box, each axis scaled to its range; where point i is drawn. */
function cube(c: CanvasRenderingContext2D, W: number, H: number, series: Series, ranges: [number, number][], rot: { yaw: number; pitch: number }) {
  c.font = '10px system-ui, sans-serif';
  const P = cubeView(W, H, rot);
  cubeEdges(c, P);
  cubeAxes(c, P, series, ranges);
  c.fillStyle = '#7b7e86';
  c.font = '9.5px system-ui, sans-serif';
  c.textAlign = 'right';
  c.fillText('drag to turn · double-click to reset', W - 6, H - 8);
  const norm = (k: number, v: number) => (2 * (v - ranges[k][0])) / (ranges[k][1] - ranges[k][0]) - 1;
  return (i: number) => P(norm(0, series[0].vals[i]), norm(1, series[1].vals[i]), norm(2, series[2].vals[i]));
}

/** The next point of a path after i, every step-th, ending on b. */
const nextIndex = (i: number, step: number, b: number) => (i + step > b && i < b ? b : i + step);

/** The path, in 24 pieces fading with age (points not drawable skipped). */
function phasePath(c: CanvasRenderingContext2D, { i0, n, step, project }: Trail) {
  const chunks = 24;
  const len = n - i0;
  c.lineWidth = 1.6;
  c.lineJoin = 'round';
  for (let k = 0; k < chunks; k++) {
    const a = i0 + Math.floor((len * k) / chunks);
    const b = Math.min(n - 1, i0 + Math.floor((len * (k + 1)) / chunks));
    if (b <= a) continue;
    c.strokeStyle = `rgba(59,110,168,${0.12 + 0.88 * ((k + 1) / chunks) ** 1.4})`;
    c.beginPath();
    const pen = new Pen(c);
    for (let i = a; i <= b; i = nextIndex(i, step, b)) {
      const [x, y] = project(i);
      if (Number.isFinite(x) && Number.isFinite(y)) pen.to(x, y);
    }
    c.stroke();
  }
}

/** The point of the path nearest (hx, hy), within 14 px (−1: none). */
function nearestOnTrail({ i0, n, step, project }: Trail, hx: number, hy: number) {
  let [best, bd] = [-1, 14];
  for (let i = i0; i < n; i += step) {
    const [x, y] = project(i);
    const d = Math.hypot(x - hx, y - hy);
    if (d < bd) [best, bd] = [i, d];
  }
  return best;
}

/** Hovering a phase plot of W × H at (hx, hy): the nearest point of the path ringed, its time and values. */
function phaseHover(c: CanvasRenderingContext2D, W: number, H: number, t: number[], series: Series, trail: Trail, hx: number, hy: number) {
  const best = nearestOnTrail(trail, hx, hy);
  if (best < 0) return;
  const [x, y] = trail.project(best);
  c.strokeStyle = '#e07b39';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(x, y, 5, 0, Math.PI * 2);
  c.stroke();
  const text = `t = ${t[best].toFixed(3)} s   ${series.map((sr) => `${(sr.m.fmt ?? fmt3)(sr.vals[best])}`).join(', ')}`;
  tooltip(c, text, (w) => [Math.min(Math.max(x + 10, 4), W - w - 4), Math.max(4, Math.min(y - 28, H - 26))], null);
}

/** What the plotter needs from the app: the page's drawing style, and how far back a phase plot's path goes (s). */
export interface PlotterApp {
  readonly TRAIL_SECONDS: number;
  readonly uiInk: InkStyleName | null;
}

/** Draws graphs in the page's drawing style. */
export class Plotter {
  constructor(private readonly app: PlotterApp) {}

  /** A graph's canvas, drawn in the page's style (its lines true: no pencil wobble on data). */
  private graphInk(c: CanvasRenderingContext2D): CanvasRenderingContext2D {
    return this.app.uiInk ? inkedContext(c, { style: this.app.uiInk, paper: this.app.uiInk === 'blueprint' ? '#1e4882' : '#fbf8ef' }, { wobble: false }) : c;
  }

  /** The canvas sized to its place on the page (in device pixels, times its panel's scale: `data-k`) and cleared; its context in the page's style, in CSS px. */
  private begin(cv: HTMLCanvasElement) {
    const dpr = (window.devicePixelRatio || 1) * (Number(cv.dataset.k) || 1);
    const [W, H] = [cv.clientWidth, cv.clientHeight];
    const [w, h] = [Math.round(W * dpr), Math.round(H * dpr)];
    if (cv.width !== w || cv.height !== h) [cv.width, cv.height] = [w, h];
    const c = this.graphInk(cv.getContext('2d')!);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    return { c, W, H };
  }

  /** The area of a bar's diagram to its zero line, coloured along it by how near each value is to `scale`. */
  private beamArea({ c, box, X, Y }: Plot, d: BeamDiagram, vals: number[], scale: number) {
    const { L, R, T, B, W, H } = box;
    const y0 = Math.min(H - B, Math.max(T, Y(0)));
    const grad = c.createLinearGradient(L, 0, W - R, 0);
    d.s.forEach((s, k) => grad.addColorStop(Math.min(1, Math.max(0, s / d.L)), stressColor(strain(vals[k], scale), this.app.uiInk)));
    c.beginPath();
    c.moveTo(X(0), y0);
    d.s.forEach((s, k) => c.lineTo(X(s), Y(Number.isFinite(vals[k]) ? vals[k] : 0)));
    c.lineTo(X(d.L), y0);
    c.closePath();
    c.globalAlpha = 0.45;
    c.fillStyle = grad;
    c.fill();
    c.globalAlpha = 1;
  }

  /**
   * A bar's diagram: the internal force along it (m from its end A to B), filled to the zero line in
   * the bar's colours (green, yellow, red as its size nears `scale`), steps at the point loads
   * (their places dashed), and the value under the mouse. Returns the layout, for the mouse.
   */
  drawBeam(cv: HTMLCanvasElement, d: BeamDiagram, vals: number[], unit: string, view: GraphView, seen: { lo: number; hi: number }, scale: number, hoverX: number | null, ends: [string, string]): GraphLayout | null {
    const { c, W, H } = this.begin(cv);
    const box: Box = { L: 58, R: 12, T: 8, B: 22, W, H };
    const len = d.L;
    // the value range: what it has reached since it opened (and zero), unless set by the user
    const [lo, hi] = view.yAuto ? beamRange(seen) : [view.lo, view.hi];
    const pw = W - box.L - box.R;
    const p: Plot = { c, box, X: (s) => box.L + (s / len) * pw, Y: yScale(box, lo, hi) };
    yGrid(c, box, p.Y, lo, hi);
    beamAxis(p, len, ends);
    clipTo(c, box);
    loadPlaces(p, d.at);
    this.beamArea(p, d, vals, scale);
    zeroLine(c, box, p.Y, '#9a9a92');
    beamLine(p, d, vals);
    c.restore();
    if (hoverX !== null && across(box, hoverX)) beamHover(p, d, vals, unit, hoverX);
    return { a: 0, b: len, t0: 0, t1: len, lo, hi, ...box };
  }

  /**
   * A phase plot: the path the quantities have traced over the last TRAIL_SECONDS (as long as a
   * joint's trail), fading with age, and a dot at the state now. Two quantities: x against y, on
   * axes with gridlines. Three: a turnable 3D box (drag to turn), each axis scaled to the path.
   * Hovering shows the time and the values at the nearest point of the path.
   */
  drawPhase(cv: HTMLCanvasElement, t: number[], series: Series, rot: { yaw: number; pitch: number }, hx: number | null, hy: number | null) {
    const { c, W, H } = this.begin(cv);
    const n = Math.min(t.length, ...series.map((x) => x.vals.length));
    if (n < 1) return;
    const i0 = trailStart(t, n, this.app.TRAIL_SECONDS);
    // each axis's range over the path shown
    const ranges = series.map((x) => fitted(x.vals, i0, n - 1, 0.06));
    const project = series.length === 3 ? cube(c, W, H, series, ranges, rot) : flatAxes(c, { L: 58, R: 12, T: 10, B: 34, W, H }, series, ranges);
    // the path, at most a few thousand points
    const trail: Trail = { i0, n, step: Math.max(1, Math.floor((n - i0) / 3000)), project };
    phasePath(c, trail);
    // now
    const [nx, ny] = project(n - 1);
    if (Number.isFinite(nx) && Number.isFinite(ny)) dot(c, nx, ny, 4);
    if (hx !== null && hy !== null) phaseHover(c, W, H, t, series, trail, hx, hy);
  }

  /** A quantity's spectrum (panels/graphs/spectrumPlot); the layout, for the mouse. */
  drawSpectrum(cv: HTMLCanvasElement, ch: SpectrumChart, hoverX: number | null): GraphLayout {
    const { c, W, H } = this.begin(cv);
    return spectrumChart(c, W, H, ch, hoverX);
  }

  /** A quantity's spectrogram, in the page's drawing style's colours; the layout, for the mouse. */
  drawSpectrogram(cv: HTMLCanvasElement, ch: GramChart, hover: [number, number] | null): GraphLayout {
    const { c, W, H } = this.begin(cv);
    return gramChart(c, W, H, ch, hover);
  }

  /** Nothing to draw: the canvas cleared. */
  clear(cv: HTMLCanvasElement) {
    this.begin(cv);
  }

  /**
   * The graph: value against time over the view's window (the latest seconds while following),
   * with gridlines and labels, and a cursor line where the mouse is. Returns the layout, for the
   * mouse.
   */
  drawGraph(cv: HTMLCanvasElement, t: number[], vals: number[], m: Measure, view: GraphView, hoverX: number | null, loading = false): GraphLayout | null {
    const { c, W, H } = this.begin(cv);
    const box: Box = { L: 58, R: 10, T: 8, B: 22, W, H };
    const n = Math.min(t.length, vals.length);
    if (n < 1) return null;
    const w = graphWindow(t, n, view);
    const { a, b } = w;
    // the value range: fitted to what is visible, unless set by the user
    const [lo, hi] = view.yAuto ? fitted(vals, w.i0, w.i1, 0.08) : [view.lo, view.hi];
    const pw = W - box.L - box.R;
    const p: Plot = { c, box, X: (tt) => box.L + ((tt - a) / (b - a)) * pw, Y: yScale(box, lo, hi) };
    yGrid(c, box, p.Y, lo, hi);
    const xs = niceStep(b - a, Math.max(2, Math.floor(pw / 70)));
    xGrid(c, box, p.X, { first: Math.ceil(a / xs) * xs, step: xs, more: (tt) => tt <= b + 1e-9, label: (tt) => `${+tt.toPrecision(4)} s`, dy: 4 });
    if (lo < 0 && hi > 0) zeroLine(c, box, p.Y, '#c9c9c0');
    graphCurve(p, t, vals, w.i0, w.i1);
    graphNotes(c, box, loading, view.end !== null);
    graphCursor(p, t, vals, m, w, n, hoverX);
    return { a, b, t0: w.t0, t1: w.t1, lo, hi, ...box };
  }
}
