/**
 * A training run's learning curve on a canvas: the recent episodes' mean return at each update (a
 * line) and each evaluation's return (dots), against the training step.
 *
 * @module
 */
import type { MetricRow } from '../../training/RunSource';

/** Round tick spacing for a range: 1, 2 or 5 times a power of ten, about `count` ticks. */
function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
}

/** A step count, short: 300000 → "300k". */
function short(v: number): string {
  const a = Math.abs(v);
  return a >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : `${+v.toFixed(2)}`;
}

/** The plot: its box on the canvas (CSS px), its colours, and the step → x and return → y scales. */
interface Plot {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  ink: string;
  muted: string;
  X: (v: number) => number;
  Y: (v: number) => number;
  x1: number;
  y0: number;
  y1: number;
}

const [L, R, T, B] = [52, 12, 12, 26];

/** The returns' range, padded (a flat one given room). */
function returnRange(ys: number[]): [number, number] {
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  if (y1 - y0 < 1e-9) [y0, y1] = [y0 - 1, y1 + 1];
  const pad = 0.06 * (y1 - y0);
  return [y0 - pad, y1 + pad];
}

/** Draw the curve on the canvas at its CSS size (sharp on high-density screens). */
export function drawLearningCurve(canvas: HTMLCanvasElement, rows: readonly MetricRow[]) {
  const dpr = window.devicePixelRatio || 1;
  const [w, h] = [canvas.clientWidth || 520, canvas.clientHeight || 200];
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const css = getComputedStyle(canvas);
  const ink = css.color || '#2b2d31';
  const muted = css.getPropertyValue('--muted').trim() || '#7b7e86';
  const train = rows.filter((r) => r.return !== undefined);
  const evals = rows.filter((r) => r.eval_return !== undefined);
  ctx.font = '11px system-ui, sans-serif';
  if (!train.length && !evals.length) {
    ctx.fillStyle = muted;
    ctx.fillText('No metrics yet.', 12, h / 2);
    return;
  }
  const x1 = Math.max(...rows.map((m) => m.step), 1);
  const [y0, y1] = returnRange([...train.map((m) => m.return!), ...evals.map((m) => m.eval_return!)].filter(Number.isFinite));
  const X = (v: number) => L + ((v - 0) / (x1 - 0)) * (w - L - R);
  const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (h - T - B);
  const p: Plot = { ctx, w, h, ink, muted, X, Y, x1, y0, y1 };
  axes(p);
  curves(p, train, evals);
  legend(p);
}

/** Gridlines across at round returns, labelled; the steps labelled below. */
function axes({ ctx, w, h, muted, X, Y, x1, y0, y1 }: Plot) {
  ctx.strokeStyle = muted;
  ctx.fillStyle = muted;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.35;
  const ys0 = niceStep(y1 - y0, 4);
  for (let v = Math.ceil(y0 / ys0) * ys0; v <= y1; v += ys0) {
    ctx.beginPath();
    ctx.moveTo(L, Y(v));
    ctx.lineTo(w - R, Y(v));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let v = Math.ceil(y0 / ys0) * ys0; v <= y1; v += ys0) ctx.fillText(short(v), L - 6, Y(v));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xs0 = niceStep(x1 - 0, 5);
  for (let v = 0; v <= x1; v += xs0) ctx.fillText(short(v), X(v), h - B + 6);
}

/** The training curve, then the evaluations as dots (those that are numbers). */
function curves({ ctx, ink, X, Y }: Plot, train: readonly MetricRow[], evals: readonly MetricRow[]) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  train.forEach((m, i) => (i ? ctx.lineTo(X(m.step), Y(m.return!)) : ctx.moveTo(X(m.step), Y(m.return!))));
  ctx.stroke();
  ctx.fillStyle = '#e07b39';
  for (const m of evals.filter((e) => Number.isFinite(e.eval_return!))) {
    ctx.beginPath();
    ctx.arc(X(m.step), Y(m.eval_return!), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** What the line and the dots are. */
function legend({ ctx, ink }: Plot) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillRect(L + 8, T + 6, 14, 2);
  ctx.fillText('return of recent training episodes, by training step', L + 26, T + 7);
  ctx.fillStyle = '#e07b39';
  ctx.beginPath();
  ctx.arc(L + 15, T + 21, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.fillText('evaluation', L + 26, T + 21);
}
