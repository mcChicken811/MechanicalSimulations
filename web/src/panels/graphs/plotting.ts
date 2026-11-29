/**
 * The pieces graphs are drawn from: a plot box and its scales, gridlines with labelled ticks, a
 * value range fitted to the data, a line drawn through points with holes, the cursor and its
 * tooltip. Shared by the plotter's graph, phase plot and bar diagram.
 *
 * @module
 */

/** A plot inside a canvas of W × H CSS px, its margins L, R, T, B (left, right, top, bottom). */
export interface Box {
  L: number;
  R: number;
  T: number;
  B: number;
  W: number;
  H: number;
}

/** The value → y scale of a box showing lo…hi (higher values up). */
export const yScale = (box: Box, lo: number, hi: number) => (v: number) => box.T + ((hi - v) / (hi - lo)) * (box.H - box.T - box.B);

/** Whether x (CSS px) is over the plot, between its left and right margins. */
export const across = (box: Box, x: number) => x >= box.L && x <= box.W - box.R;

/** Whether y (CSS px) is over the plot, between its top and bottom margins. */
export const down = (box: Box, y: number) => y >= box.T && y <= box.H - box.B;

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

/** A tick's label: its value to 4 figures, 0 shown as 0 (not a rounding error of the steps). */
export const tickLabel = (v: number, step: number) => (Math.abs(v) < step * 1e-6 ? '0' : `${+v.toPrecision(4)}`);

/** Values lo…hi with room around them: `f` of the range each side. */
export function padded([lo, hi]: readonly [number, number], f: number): [number, number] {
  const pad = (hi - lo) * f;
  return [lo - pad, hi + pad];
}

/** A flat range given some room, relative to its size (tiny values keep their own scale). */
function roomy(lo: number, hi: number): [number, number] {
  const mag = Math.max(Math.abs(lo), Math.abs(hi));
  if (hi - lo > mag * 1e-6) return [lo, hi];
  const d = mag > 0 ? mag * 0.05 : 1e-3;
  return [lo - d, hi + d];
}

/** The range of the known values from…to (inclusive; holes skipped), with room, padded by `f`; −1…1 when none are known. */
export function fitted(vals: number[], from: number, to: number, f: number): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = from; i <= to; i++) if (Number.isFinite(vals[i])) [lo, hi] = [Math.min(lo, vals[i]), Math.max(hi, vals[i])];
  if (!Number.isFinite(lo)) [lo, hi] = [-1, 1];
  return padded(roomy(lo, hi), f);
}

/** Gridlines across the plot at round values of lo…hi, labelled on the left. */
export function yGrid(c: CanvasRenderingContext2D, box: Box, Y: (v: number) => number, lo: number, hi: number) {
  c.font = '10px system-ui, sans-serif';
  c.strokeStyle = '#e8e8e2';
  c.fillStyle = '#7b7e86';
  c.lineWidth = 1;
  const ys = niceStep(hi - lo, 4);
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  for (let v = Math.ceil(lo / ys) * ys; v <= hi; v += ys) {
    const y = Math.round(Y(v)) + 0.5;
    seg(c, [box.L, y], [box.W - box.R, y]);
    c.fillText(tickLabel(v, ys), box.L - 5, y);
  }
}

/** Where the ticks along the bottom go: from `first`, every `step`, while `more`; each one's label (none: unlabelled), `dy` below the plot. */
export interface Ticks {
  first: number;
  step: number;
  more: (v: number) => boolean;
  label: (v: number, x: number) => string | null;
  dy: number;
}

/** Gridlines up the plot at the ticks along the bottom, labelled under it. */
export function xGrid(c: CanvasRenderingContext2D, box: Box, X: (v: number) => number, ticks: Ticks) {
  c.textAlign = 'center';
  c.textBaseline = 'top';
  for (let v = ticks.first; ticks.more(v); v += ticks.step) {
    const x = Math.round(X(v)) + 0.5;
    seg(c, [x, box.T], [x, box.H - box.B]);
    const text = ticks.label(v, x);
    if (text) c.fillText(text, x, box.H - box.B + ticks.dy);
  }
}

/** The line across the plot at y = Y(0), in `colour`. */
export function zeroLine(c: CanvasRenderingContext2D, box: Box, Y: (v: number) => number, colour: string) {
  c.strokeStyle = colour;
  const y = Math.round(Y(0)) + 0.5;
  seg(c, [box.L, y], [box.W - box.R, y]);
}

/** Drawing from here on clipped to the plot (until restored). */
export function clipTo(c: CanvasRenderingContext2D, box: Box) {
  c.save();
  c.beginPath();
  c.rect(box.L, box.T, box.W - box.L - box.R, box.H - box.T - box.B);
  c.clip();
}

/** A filled dot of radius r at (x, y), in the cursor's colour. */
export function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.fillStyle = '#e07b39';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

/** The cursor: a line up the plot at x. */
export function cursorLine(c: CanvasRenderingContext2D, box: Box, x: number) {
  c.strokeStyle = '#e07b39';
  c.lineWidth = 1;
  seg(c, [x, box.T], [x, box.H - box.B]);
}

/** A note at the top of the plot: at x, aligned there, in `colour`. */
export function note(c: CanvasRenderingContext2D, box: Box, text: string, x: number, align: CanvasTextAlign, colour: string) {
  c.font = '600 10px system-ui, sans-serif';
  c.textAlign = align;
  c.textBaseline = 'top';
  c.fillStyle = colour;
  c.fillText(text, x, box.T + 2);
}

/**
 * A box of text, `place` putting it (top left, for its width w); its edge in `edge`, or in the
 * stroke colour already set.
 */
export function tooltip(c: CanvasRenderingContext2D, text: string, place: (w: number) => [number, number], edge: string | null) {
  c.font = '600 11px system-ui, sans-serif';
  const w = c.measureText(text).width + 12;
  const [bx, by] = place(w);
  c.fillStyle = 'rgba(255,255,255,0.94)';
  if (edge) c.strokeStyle = edge;
  c.beginPath();
  c.roundRect(bx, by, w, 20, 5);
  c.fill();
  c.stroke();
  c.fillStyle = '#2b2d31';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(text, bx + 6, by + 10);
}

/** A tooltip's place beside the cursor at x, above the value drawn at y (the top when there is none), kept in the plot. */
export const besideCursor = (box: Box, x: number, y: number) => (w: number): [number, number] => [
  Math.min(Math.max(x + 8, box.L), box.W - box.R - w),
  Math.max(box.T, Math.min((Number.isFinite(y) ? y : box.T) - 26, box.H - box.B - 22)),
];

/** A line drawn point by point: it starts at the first point given, then joins the rest. */
export class Pen {
  private down = false;
  constructor(private readonly c: CanvasRenderingContext2D) {}

  to(x: number, y: number) {
    if (this.down) this.c.lineTo(x, y);
    else this.c.moveTo(x, y);
    this.down = true;
  }
}
