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
  const [l, r, t, b] = [52, 12, 12, 26];
  const xs = rows.map((m) => m.step);
  const ys = [...train.map((m) => m.return!), ...evals.map((m) => m.eval_return!)].filter(Number.isFinite);
  const [x0, x1] = [0, Math.max(...xs, 1)];
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  if (y1 - y0 < 1e-9) [y0, y1] = [y0 - 1, y1 + 1];
  const pad = 0.06 * (y1 - y0);
  [y0, y1] = [y0 - pad, y1 + pad];
  const X = (v: number) => l + ((v - x0) / (x1 - x0)) * (w - l - r);
  const Y = (v: number) => t + (1 - (v - y0) / (y1 - y0)) * (h - t - b);
  // axes and ticks
  ctx.strokeStyle = muted;
  ctx.fillStyle = muted;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.35;
  const ys0 = niceStep(y1 - y0, 4);
  for (let v = Math.ceil(y0 / ys0) * ys0; v <= y1; v += ys0) {
    ctx.beginPath();
    ctx.moveTo(l, Y(v));
    ctx.lineTo(w - r, Y(v));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let v = Math.ceil(y0 / ys0) * ys0; v <= y1; v += ys0) ctx.fillText(short(v), l - 6, Y(v));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xs0 = niceStep(x1 - x0, 5);
  for (let v = 0; v <= x1; v += xs0) ctx.fillText(short(v), X(v), h - b + 6);
  // the training curve, then the evaluations
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  train.forEach((m, i) => (i ? ctx.lineTo(X(m.step), Y(m.return!)) : ctx.moveTo(X(m.step), Y(m.return!))));
  ctx.stroke();
  ctx.fillStyle = '#e07b39';
  for (const m of evals) {
    if (!Number.isFinite(m.eval_return!)) continue;
    ctx.beginPath();
    ctx.arc(X(m.step), Y(m.eval_return!), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // legend
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillRect(l + 8, t + 6, 14, 2);
  ctx.fillText('return of recent training episodes, by training step', l + 26, t + 7);
  ctx.fillStyle = '#e07b39';
  ctx.beginPath();
  ctx.arc(l + 15, t + 21, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.fillText('evaluation', l + 26, t + 21);
}
