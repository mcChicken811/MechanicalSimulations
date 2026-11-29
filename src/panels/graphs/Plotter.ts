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

/** A straight line on a canvas. */
export function seg(c: CanvasRenderingContext2D, p: [number, number], q: [number, number]) {
  c.beginPath();
  c.moveTo(p[0], p[1]);
  c.lineTo(q[0], q[1]);
  c.stroke();
}

/** A round step for about `n` ticks across `span`. */
export function niceStep(span: number, n: number): number {
  const raw = span / n;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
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

  /**
   * A bar's diagram: the internal force along it (m from its end A to B), filled to the zero line in
   * the bar's colours (green, yellow, red as its size nears `scale`), steps at the point loads
   * (their places dashed), and the value under the mouse. Returns the layout, for the mouse.
   */
  drawBeam(cv: HTMLCanvasElement, d: BeamDiagram, vals: number[], unit: string, view: GraphView, seen: { lo: number; hi: number }, scale: number, hoverX: number | null, ends: [string, string]): GraphLayout | null {
    const dpr = window.devicePixelRatio || 1;
    const [W, H] = [cv.clientWidth, cv.clientHeight];
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) [cv.width, cv.height] = [Math.round(W * dpr), Math.round(H * dpr)];
    const c = this.graphInk(cv.getContext('2d')!);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const [L, R, T, B] = [58, 12, 8, 22];
    const len = d.L;
    // the value range: what it has reached since it opened (and zero), unless set by the user
    let [lo, hi] = [view.lo, view.hi];
    if (view.yAuto) {
      [lo, hi] = [Math.min(0, seen.lo), Math.max(0, seen.hi)];
      if (hi - lo < 1e-9) [lo, hi] = [-1e-3, 1e-3];
      const pad = (hi - lo) * 0.08;
      [lo, hi] = [lo - pad, hi + pad];
    }
    const pw = W - L - R;
    const X = (s: number) => L + (s / len) * pw;
    const Y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    c.font = '10px system-ui, sans-serif';
    c.strokeStyle = '#e8e8e2';
    c.fillStyle = '#7b7e86';
    c.lineWidth = 1;
    const ys = niceStep(hi - lo, 4);
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (let v = Math.ceil(lo / ys) * ys; v <= hi; v += ys) {
      const y = Math.round(Y(v)) + 0.5;
      c.beginPath();
      c.moveTo(L, y);
      c.lineTo(W - R, y);
      c.stroke();
      c.fillText(Math.abs(v) < ys * 1e-6 ? '0' : `${+v.toPrecision(4)}`, L - 5, y);
    }
    // distance along it, and the joints at its ends
    const xs = niceStep(len, Math.max(2, Math.floor(pw / 70)));
    c.textAlign = 'center';
    c.textBaseline = 'top';
    for (let s = Math.ceil(1e-9 / xs) * xs; s < len - 1e-9; s += xs) {
      const x = Math.round(X(s)) + 0.5;
      c.beginPath();
      c.moveTo(x, T);
      c.lineTo(x, H - B);
      c.stroke();
      if (x - L > 24 && W - R - x > 24) c.fillText(`${+s.toPrecision(4)} m`, x, H - B + 4);
    }
    c.font = '600 10px system-ui, sans-serif';
    c.fillStyle = '#2b2d31';
    c.fillText(ends[0], X(0), H - B + 4);
    c.fillText(ends[1], X(len), H - B + 4);
    c.save();
    c.beginPath();
    c.rect(L, T, pw, H - T - B);
    c.clip();
    // where the point loads act
    c.strokeStyle = '#c9c9c0';
    c.setLineDash([3, 3]);
    for (const s of d.at) {
      const x = Math.round(X(s)) + 0.5;
      c.beginPath();
      c.moveTo(x, T);
      c.lineTo(x, H - B);
      c.stroke();
    }
    c.setLineDash([]);
    // the area to the zero line, coloured by size along it
    const y0 = Math.min(H - B, Math.max(T, Y(0)));
    const grad = c.createLinearGradient(L, 0, W - R, 0);
    d.s.forEach((s, k) => grad.addColorStop(Math.min(1, Math.max(0, s / len)), stressColor(Number.isFinite(vals[k]) ? Math.min(1, Math.abs(vals[k]) / scale) : 0, this.app.uiInk)));
    c.beginPath();
    c.moveTo(X(0), y0);
    d.s.forEach((s, k) => c.lineTo(X(s), Y(Number.isFinite(vals[k]) ? vals[k] : 0)));
    c.lineTo(X(len), y0);
    c.closePath();
    c.globalAlpha = 0.45;
    c.fillStyle = grad;
    c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = '#9a9a92';
    c.beginPath();
    c.moveTo(L, Math.round(Y(0)) + 0.5);
    c.lineTo(W - R, Math.round(Y(0)) + 0.5);
    c.stroke();
    c.strokeStyle = '#3b6ea8';
    c.lineWidth = 1.6;
    c.beginPath();
    d.s.forEach((s, k) => (k ? c.lineTo(X(s), Y(vals[k])) : c.moveTo(X(s), Y(vals[k]))));
    c.stroke();
    c.restore();
    // the value under the mouse
    if (hoverX !== null && hoverX >= L && hoverX <= W - R) {
      const s = ((hoverX - L) / pw) * len;
      const v = valueAt(d, vals, s);
      c.strokeStyle = '#e07b39';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(hoverX, T);
      c.lineTo(hoverX, H - B);
      c.stroke();
      const py = Y(v);
      if (Number.isFinite(v) && py >= T && py <= H - B) {
        c.fillStyle = '#e07b39';
        c.beginPath();
        c.arc(hoverX, py, 3.5, 0, Math.PI * 2);
        c.fill();
      }
      const text = `s = ${s.toFixed(3)} m   ${fmt3(v)} ${unit}`;
      c.font = '600 11px system-ui, sans-serif';
      const w = c.measureText(text).width + 12;
      const bx = Math.min(Math.max(hoverX + 8, L), W - R - w);
      const by = Math.max(T, Math.min((Number.isFinite(py) ? py : T) - 26, H - B - 22));
      c.fillStyle = 'rgba(255,255,255,0.94)';
      c.strokeStyle = '#e07b39';
      c.beginPath();
      c.roundRect(bx, by, w, 20, 5);
      c.fill();
      c.stroke();
      c.fillStyle = '#2b2d31';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(text, bx + 6, by + 10);
    }
    return { a: 0, b: len, t0: 0, t1: len, lo, hi, L, R, T, B, W, H };
  }

  /**
   * A phase plot: the path the quantities have traced over the last TRAIL_SECONDS (as long as a
   * joint's trail), fading with age, and a dot at the state now. Two quantities: x against y, on
   * axes with gridlines. Three: a turnable 3D box (drag to turn), each axis scaled to the path.
   * Hovering shows the time and the values at the nearest point of the path.
   */
  drawPhase(cv: HTMLCanvasElement, t: number[], series: { m: Measure; vals: number[] }[], rot: { yaw: number; pitch: number }, hx: number | null, hy: number | null) {
    const dpr = window.devicePixelRatio || 1;
    const [W, H] = [cv.clientWidth, cv.clientHeight];
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) [cv.width, cv.height] = [Math.round(W * dpr), Math.round(H * dpr)];
    const c = this.graphInk(cv.getContext('2d')!);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const n = Math.min(t.length, ...series.map((x) => x.vals.length));
    if (n < 1) return;
    const tNow = t[n - 1];
    let i0 = n - 1;
    while (i0 > 0 && t[i0 - 1] >= tNow - this.app.TRAIL_SECONDS) i0--;
    // each axis's range over the path shown
    const ranges = series.map((x) => {
      let [lo, hi] = [Infinity, -Infinity];
      for (let i = i0; i < n; i++) if (Number.isFinite(x.vals[i])) [lo, hi] = [Math.min(lo, x.vals[i]), Math.max(hi, x.vals[i])];
      if (!Number.isFinite(lo)) [lo, hi] = [-1, 1];
      const mag = Math.max(Math.abs(lo), Math.abs(hi));
      if (hi - lo <= mag * 1e-6) {
        const d = mag > 0 ? mag * 0.05 : 1e-3;
        [lo, hi] = [lo - d, hi + d];
      }
      const pad = (hi - lo) * 0.06;
      return [lo - pad, hi + pad] as const;
    });
    const three = series.length === 3;
    let project: (i: number) => [number, number];
    c.font = '10px system-ui, sans-serif';
    if (!three) {
      const [L, R, T, B] = [58, 12, 10, 34];
      const [[xl, xh], [yl, yh]] = ranges;
      const X = (v: number) => L + ((v - xl) / (xh - xl)) * (W - L - R);
      const Y = (v: number) => T + ((yh - v) / (yh - yl)) * (H - T - B);
      project = (i) => [X(series[0].vals[i]), Y(series[1].vals[i])];
      // gridlines and labels
      c.strokeStyle = '#e8e8e2';
      c.fillStyle = '#7b7e86';
      c.lineWidth = 1;
      const ys = niceStep(yh - yl, 4);
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      for (let v = Math.ceil(yl / ys) * ys; v <= yh; v += ys) {
        const y = Math.round(Y(v)) + 0.5;
        c.beginPath();
        c.moveTo(L, y);
        c.lineTo(W - R, y);
        c.stroke();
        c.fillText(Math.abs(v) < ys * 1e-6 ? '0' : `${+v.toPrecision(4)}`, L - 5, y);
      }
      const xs = niceStep(xh - xl, Math.max(2, Math.floor((W - L - R) / 70)));
      c.textAlign = 'center';
      c.textBaseline = 'top';
      for (let v = Math.ceil(xl / xs) * xs; v <= xh; v += xs) {
        const x = Math.round(X(v)) + 0.5;
        c.beginPath();
        c.moveTo(x, T);
        c.lineTo(x, H - B);
        c.stroke();
        c.fillText(Math.abs(v) < xs * 1e-6 ? '0' : `${+v.toPrecision(4)}`, x, H - B + 3);
      }
      c.fillStyle = '#2b2d31';
      c.font = 'italic 600 10.5px system-ui, sans-serif';
      c.fillText(phaseLabel(series[0].m), (L + W - R) / 2, H - 13);
      c.save();
      c.translate(10, (T + H - B) / 2);
      c.rotate(-Math.PI / 2);
      c.textBaseline = 'middle';
      c.fillText(phaseLabel(series[1].m), 0, 0);
      c.restore();
    } else {
      // a unit cube, each axis scaled to its range, turned by yaw and pitch, seen straight on
      const norm = (k: number, v: number) => (2 * (v - ranges[k][0])) / (ranges[k][1] - ranges[k][0]) - 1;
      const [cy, sy, cp, sp] = [Math.cos(rot.yaw), Math.sin(rot.yaw), Math.cos(rot.pitch), Math.sin(rot.pitch)];
      const size = Math.min(W, H) * 0.3;
      const [ox, oy] = [W / 2, H / 2 + 4];
      // the world's z is up on screen: turn about it (yaw), then tilt towards the viewer (pitch)
      const P = (x: number, y: number, z: number): [number, number] => {
        const [x1, y1] = [x * cy - y * sy, x * sy + y * cy];
        const [y2, z2] = [y1 * cp - z * sp, y1 * sp + z * cp];
        void y2;
        return [ox + x1 * size, oy - z2 * size];
      };
      project = (i) => P(norm(0, series[0].vals[i]), norm(1, series[1].vals[i]), norm(2, series[2].vals[i]));
      c.strokeStyle = '#e2e2dc';
      c.lineWidth = 1;
      const corners = [-1, 1];
      for (const a of corners)
        for (const b of corners) {
          for (const [p, q] of [
            [P(-1, a, b), P(1, a, b)],
            [P(a, -1, b), P(a, 1, b)],
            [P(a, b, -1), P(a, b, 1)],
          ])
            seg(c, p, q);
        }
      // the three axes from the low corner, labelled at their ends with their ranges
      const axes: [string, [number, number, number], number][] = [
        [phaseLabel(series[0].m), [1, -1, -1], 0],
        [phaseLabel(series[1].m), [-1, 1, -1], 1],
        [phaseLabel(series[2].m), [-1, -1, 1], 2],
      ];
      const o = P(-1, -1, -1);
      c.strokeStyle = '#9a9ca3';
      c.lineWidth = 1.4;
      for (const [label, end, k] of axes) {
        const e = P(...end);
        seg(c, o, e);
        c.fillStyle = '#2b2d31';
        c.font = 'italic 600 10.5px system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const [dx, dy] = [e[0] - o[0], e[1] - o[1]];
        const d = Math.hypot(dx, dy) || 1;
        c.fillText(label, e[0] + (dx / d) * 16, e[1] + (dy / d) * 12);
        c.fillStyle = '#7b7e86';
        c.font = '9.5px system-ui, sans-serif';
        c.fillText(`${+ranges[k][1].toPrecision(3)}`, e[0] - (dy / d) * 10, e[1] + (dx / d) * 10);
      }
      c.fillStyle = '#7b7e86';
      c.font = '9.5px system-ui, sans-serif';
      c.textAlign = 'right';
      c.fillText('drag to turn · double-click to reset', W - 6, H - 8);
    }
    // the path, fading with age, at most a few thousand points
    const step = Math.max(1, Math.floor((n - i0) / 3000));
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
      let first = true;
      for (let i = a; i <= b; i = i + step > b && i < b ? b : i + step) {
        const [x, y] = project(i);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (first) c.moveTo(x, y);
        else c.lineTo(x, y);
        first = false;
      }
      c.stroke();
    }
    // now
    const [nx, ny] = project(n - 1);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      c.fillStyle = '#e07b39';
      c.beginPath();
      c.arc(nx, ny, 4, 0, Math.PI * 2);
      c.fill();
    }
    // hover: the nearest point of the path, its time and values
    if (hx !== null && hy !== null) {
      let [best, bd] = [-1, 14];
      for (let i = i0; i < n; i += step) {
        const [x, y] = project(i);
        const d = Math.hypot(x - hx, y - hy);
        if (d < bd) [best, bd] = [i, d];
      }
      if (best >= 0) {
        const [x, y] = project(best);
        c.strokeStyle = '#e07b39';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(x, y, 5, 0, Math.PI * 2);
        c.stroke();
        const text = `t = ${t[best].toFixed(3)} s   ${series.map((sr) => `${(sr.m.fmt ?? fmt3)(sr.vals[best])}`).join(', ')}`;
        c.font = '600 11px system-ui, sans-serif';
        const w = c.measureText(text).width + 12;
        const bx = Math.min(Math.max(x + 10, 4), W - w - 4);
        const by = Math.max(4, Math.min(y - 28, H - 26));
        c.fillStyle = 'rgba(255,255,255,0.94)';
        c.beginPath();
        c.roundRect(bx, by, w, 20, 5);
        c.fill();
        c.stroke();
        c.fillStyle = '#2b2d31';
        c.textAlign = 'left';
        c.textBaseline = 'middle';
        c.fillText(text, bx + 6, by + 10);
      }
    }
  }

  /**
   * The graph: value against time over the view's window (the latest seconds while following),
   * with gridlines and labels, and a cursor line where the mouse is. Returns the layout, for the
   * mouse.
   */
  drawGraph(cv: HTMLCanvasElement, t: number[], vals: number[], m: Measure, view: GraphView, hoverX: number | null, loading = false): GraphLayout | null {
    const dpr = window.devicePixelRatio || 1;
    const [W, H] = [cv.clientWidth, cv.clientHeight];
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) [cv.width, cv.height] = [Math.round(W * dpr), Math.round(H * dpr)];
    const c = this.graphInk(cv.getContext('2d')!);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const [L, R, T, B] = [58, 10, 8, 22];
    const n = Math.min(t.length, vals.length);
    if (n < 1) return null;
    const { a, b, t0, t1, find, i0, i1 } = graphWindow(t, n, view);
    // the value range: fitted to what is visible, unless set by the user
    let [lo, hi] = [view.lo, view.hi];
    if (view.yAuto) {
      [lo, hi] = [Infinity, -Infinity];
      for (let i = i0; i <= i1; i++) if (Number.isFinite(vals[i])) [lo, hi] = [Math.min(lo, vals[i]), Math.max(hi, vals[i])];
      if (!Number.isFinite(lo)) [lo, hi] = [-1, 1];
      // a flat line gets some room, relative to its size (tiny values such as max|Φ| keep their own scale)
      const mag = Math.max(Math.abs(lo), Math.abs(hi));
      if (hi - lo <= mag * 1e-6) {
        const d = mag > 0 ? mag * 0.05 : 1e-3;
        [lo, hi] = [lo - d, hi + d];
      }
      const pad = (hi - lo) * 0.08;
      [lo, hi] = [lo - pad, hi + pad];
    }
    const pw = W - L - R;
    const X = (tt: number) => L + ((tt - a) / (b - a)) * pw;
    const Y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    // gridlines and labels
    c.font = '10px system-ui, sans-serif';
    c.strokeStyle = '#e8e8e2';
    c.fillStyle = '#7b7e86';
    c.lineWidth = 1;
    const ys = niceStep(hi - lo, 4);
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (let v = Math.ceil(lo / ys) * ys; v <= hi; v += ys) {
      const y = Math.round(Y(v)) + 0.5;
      c.beginPath();
      c.moveTo(L, y);
      c.lineTo(W - R, y);
      c.stroke();
      c.fillText(Math.abs(v) < ys * 1e-6 ? '0' : `${+v.toPrecision(4)}`, L - 5, y);
    }
    const xs = niceStep(b - a, Math.max(2, Math.floor(pw / 70)));
    c.textAlign = 'center';
    c.textBaseline = 'top';
    for (let tt = Math.ceil(a / xs) * xs; tt <= b + 1e-9; tt += xs) {
      const x = Math.round(X(tt)) + 0.5;
      c.beginPath();
      c.moveTo(x, T);
      c.lineTo(x, H - B);
      c.stroke();
      c.fillText(`${+tt.toPrecision(4)} s`, x, H - B + 4);
    }
    if (lo < 0 && hi > 0) {
      c.strokeStyle = '#c9c9c0';
      c.beginPath();
      c.moveTo(L, Math.round(Y(0)) + 0.5);
      c.lineTo(W - R, Math.round(Y(0)) + 0.5);
      c.stroke();
    }
    // the curve, clipped to the plot: at most two points per pixel column (its lowest and highest)
    c.save();
    c.beginPath();
    c.rect(L, T, pw, H - T - B);
    c.clip();
    c.strokeStyle = '#3b6ea8';
    c.lineWidth = 1.6;
    c.beginPath();
    let started = false;
    const per = Math.max(1, Math.floor((i1 - i0 + 1) / (2 * Math.max(1, pw))));
    for (let i = i0; i <= i1; i += per) {
      // (values not worked out yet are holes: skipped, the line joins the known ones)
      let [imin, imax] = [-1, -1];
      for (let j = i; j < Math.min(i1 + 1, i + per); j++) {
        if (!Number.isFinite(vals[j])) continue;
        if (imin < 0 || vals[j] < vals[imin]) imin = j;
        if (imax < 0 || vals[j] > vals[imax]) imax = j;
      }
      if (imin < 0) continue;
      for (const j of imin < imax ? [imin, imax] : [imax, imin]) {
        if (!Number.isFinite(vals[j])) continue;
        if (!started) c.moveTo(X(t[j]), Y(vals[j]));
        else c.lineTo(X(t[j]), Y(vals[j]));
        started = true;
      }
    }
    c.stroke();
    c.restore();
    // still working out the values in view (a long run's joint forces): say so
    if (loading) {
      c.font = '600 10px system-ui, sans-serif';
      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.fillStyle = '#9a9ca3';
      c.fillText('working out…', L + 4, T + 2);
    }
    // scrolled back from the current time: say so, at the top right
    if (view.end !== null) {
      c.font = '600 10px system-ui, sans-serif';
      c.textAlign = 'right';
      c.textBaseline = 'top';
      c.fillStyle = '#3b6ea8';
      c.fillText('◂ scrolled back · double-click for now', W - R - 2, T + 2);
    }
    // the cursor line: the value at the time under the mouse (else the latest shown)
    let k = Math.min(i1, n - 1);
    if (hoverX !== null && hoverX >= L && hoverX <= W - R) {
      const tt = a + ((hoverX - L) / pw) * (b - a);
      const j = find(tt);
      k = j + 1 < n && Math.abs(t[j + 1] - tt) < Math.abs(t[j] - tt) ? j + 1 : j;
      c.strokeStyle = '#e07b39';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(hoverX, T);
      c.lineTo(hoverX, H - B);
      c.stroke();
    }
    // the nearest value worked out, if that one is not yet
    for (let d = 0; !Number.isFinite(vals[k]) && d <= i1 - i0; d++) {
      if (k - d >= i0 && Number.isFinite(vals[k - d])) k -= d;
      else if (k + d <= i1 && Number.isFinite(vals[k + d])) k += d;
    }
    const [px, py] = [X(t[k]), Y(vals[k])];
    if (Number.isFinite(vals[k]) && px >= L - 1 && px <= W - R + 1 && py >= T && py <= H - B) {
      c.fillStyle = '#e07b39';
      c.beginPath();
      c.arc(px, py, 3.5, 0, Math.PI * 2);
      c.fill();
    }
    if (hoverX !== null && hoverX >= L && hoverX <= W - R && Number.isFinite(vals[k])) {
      const text = `t = ${t[k].toFixed(3)} s   ${(m.fmt ?? fmt3)(vals[k])} ${m.unit}`;
      c.font = '600 11px system-ui, sans-serif';
      const w = c.measureText(text).width + 12;
      const bx = Math.min(Math.max(hoverX + 8, L), W - R - w);
      const by = Math.max(T, Math.min((Number.isFinite(py) ? py : T) - 26, H - B - 22));
      c.fillStyle = 'rgba(255,255,255,0.94)';
      c.strokeStyle = '#e07b39';
      c.beginPath();
      c.roundRect(bx, by, w, 20, 5);
      c.fill();
      c.stroke();
      c.fillStyle = '#2b2d31';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(text, bx + 6, by + 10);
    }
    return { a, b, t0, t1, lo, hi, L, R, T, B, W, H };
  }
}
