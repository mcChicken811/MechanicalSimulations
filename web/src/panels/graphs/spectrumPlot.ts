/**
 * Drawing a quantity's spectrum and its spectrogram on a graph's canvas (`Plotter.drawSpectrum`,
 * `drawSpectrogram`), with the same pieces as its graph over time: gridlines, the cursor and its
 * tooltip, notes along the top.
 *
 * Spectrum: amplitude (linear, or in dB below the strongest peak) or power spectral density (in dB)
 * against frequency, its strongest peaks dotted and labelled, the frequency the record holds up to
 * (half its sample rate) dashed. Spectrogram: amplitude by colour (60 dB, from the strongest) against
 * time across and frequency up.
 *
 * @module
 */
import { inkStressColor, type InkStyleName, parseColor } from '../../render/inkstyle';
import type { Measure } from '../../ui/measure';
import type { GraphLayout } from './Plotter';
import { besideCursor, type Box, clipTo, cursorLine, dot, down, niceStep, note, Pen, tickLabel, tooltip, xGrid, yGrid, yScale } from './plotting';
import { halfPower, type Peak, type Spectrogram, type Spectrum } from './spectrum';

export type SpectrumScale = 'amplitude' | 'db' | 'psd';

/** What the spectrum chart shows: the spectrum, its peaks, the scale, the frequencies and values across and up (null: fitted), and what the notes say. */
export interface SpectrumChart {
  sp: Spectrum;
  peaks: Peak[];
  scale: SpectrumScale;
  m: Measure;
  f: [number, number] | null;
  y: [number, number] | null;
  /** The time it is of (s), and whether that is scrolled back from now. */
  span: [number, number];
  scrolled: boolean;
  loading: boolean;
}

/** The dB range drawn below the strongest. */
const DB_RANGE = 100;
/** A spectrogram's colours span this many dB below its strongest. */
const GRAM_RANGE = 60;

/** A value of the spectrum as drawn, at bin k: amplitude, dB below `top` (the strongest amplitude), or the PSD in dB re 1 unit²/Hz. */
export function shown(sp: Spectrum, scale: SpectrumScale, top: number, k: number): number {
  if (scale === 'amplitude') return sp.amp[k];
  if (scale === 'db') return 20 * Math.log10(Math.max(sp.amp[k], top * 1e-12) / top);
  return 10 * Math.log10(Math.max(sp.psd[k], 1e-300));
}

/** The frequencies to show at first: from 0 to a little past the highest with 1 % of the strongest amplitude, at least 10 resolution steps, at most the record's limit. */
export function fittedFrequencies(sp: Spectrum): [number, number] {
  let [top, last] = [0, 0];
  for (const v of sp.amp) top = Math.max(top, v);
  for (let k = sp.amp.length - 1; k > 0; k--)
    if (sp.amp[k] >= top * 0.01) {
      last = sp.f[k];
      break;
    }
  const hi = Math.max(1.25 * last, 10 * sp.resolution);
  const step = niceStep(hi, 5);
  return [0, Math.min(sp.nyquist, step * Math.ceil(hi / step))];
}

/** The strongest amplitude in a spectrum. */
const strongest = (sp: Spectrum) => sp.amp.reduce((a, b) => Math.max(a, b), 0);

/** The bins from…to (inclusive) showing frequencies f0…f1. */
function binsOf(sp: Spectrum, [f0, f1]: [number, number]): [number, number] {
  const df = sp.f[1] - sp.f[0];
  return [Math.max(0, Math.floor(f0 / df)), Math.min(sp.f.length - 1, Math.ceil(f1 / df))];
}

/** The values to show up the chart, fitted: from 0 (amplitude) or the strongest less the dB range, to a little above the highest. */
function fittedValues(sp: Spectrum, scale: SpectrumScale, top: number, bins: [number, number]): [number, number] {
  let hi = -Infinity;
  for (let k = bins[0]; k <= bins[1]; k++) hi = Math.max(hi, shown(sp, scale, top, k));
  if (!Number.isFinite(hi)) return [0, 1];
  if (scale === 'amplitude') return [0, hi > 0 ? hi * 1.12 : 1];
  return [hi - DB_RANGE, hi + 6];
}

/** What the values up the chart are in. */
const valueUnit = (scale: SpectrumScale, unit: string) => (scale === 'amplitude' ? unit : scale === 'db' ? 'dB below the peak' : `dB re 1 ${unit || 'unit'}²/Hz`);

/** A frequency as text: to 4 figures. */
const hz = (f: number) => `${+f.toPrecision(4)} Hz`;

/** A peak's period and damping as text. */
function peakText(sp: Spectrum, p: Peak, m: Measure): string {
  const z = halfPower(sp, p);
  const zeta = z === null ? '' : 'zeta' in z ? `   ζ ≈ ${+z.zeta.toPrecision(2)}` : `   ζ < ${+z.below.toPrecision(2)}`;
  return `${hz(p.f)} (T ${+(1 / p.f).toPrecision(4)} s)   ${(m.fmt ?? fmt)(p.a)} ${m.unit}${zeta}`;
}

const fmt = (v: number) => (Number.isFinite(v) ? `${+v.toPrecision(4)}` : '–');

/** The chart's scales: frequency across, value up. */
interface Axes {
  X: (f: number) => number;
  Y: (v: number) => number;
  f: [number, number];
  y: [number, number];
  top: number;
}

/** Gridlines with frequencies under them. */
function frequencyGrid(c: CanvasRenderingContext2D, box: Box, ax: Axes) {
  const [f0, f1] = ax.f;
  const step = niceStep(f1 - f0, Math.max(2, Math.floor((box.W - box.L - box.R) / 70)));
  xGrid(c, box, ax.X, { first: Math.ceil(f0 / step) * step, step, more: (f) => f <= f1 + 1e-9, label: (f) => `${tickLabel(f, step)} Hz`, dy: 4 });
}

/** The spectrum's line over the bins shown, at most two points per pixel column. */
function spectrumLine(c: CanvasRenderingContext2D, box: Box, ch: SpectrumChart, ax: Axes, bins: [number, number]) {
  clipTo(c, box);
  c.strokeStyle = '#3b6ea8';
  c.lineWidth = 1.4;
  c.beginPath();
  const pen = new Pen(c);
  const per = Math.max(1, Math.floor((bins[1] - bins[0] + 1) / (2 * Math.max(1, box.W - box.L - box.R))));
  for (let k = bins[0]; k <= bins[1]; k += per) {
    let [lo, hi] = [Infinity, -Infinity];
    for (let j = k; j < Math.min(bins[1] + 1, k + per); j++) [lo, hi] = [Math.min(lo, shown(ch.sp, ch.scale, ax.top, j)), Math.max(hi, shown(ch.sp, ch.scale, ax.top, j))];
    pen.to(ax.X(ch.sp.f[k]), ax.Y(hi));
    if (lo < hi) pen.to(ax.X(ch.sp.f[k]), ax.Y(lo));
  }
  c.stroke();
  c.restore();
}

/** Where a peak is drawn: at its refined frequency and height. */
function peakAt(ch: SpectrumChart, ax: Axes, p: Peak): [number, number] {
  const v = ch.scale === 'amplitude' ? p.a : ch.scale === 'db' ? 20 * Math.log10(p.a / ax.top) : shown(ch.sp, ch.scale, ax.top, p.i);
  return [ax.X(p.f), ax.Y(v)];
}

/** The peaks in view: a dot, and its frequency above it. */
function peakMarks(c: CanvasRenderingContext2D, box: Box, ch: SpectrumChart, ax: Axes) {
  c.font = '600 10px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'bottom';
  for (const p of ch.peaks) {
    const [x, y] = peakAt(ch, ax, p);
    if (x < box.L || x > box.W - box.R || !down(box, y)) continue;
    dot(c, x, y, 3);
    c.fillStyle = '#2b2d31';
    c.fillText(hz(p.f), x, Math.max(box.T + 12, y - 5));
  }
}

/** The frequency the record holds up to, dashed, if it is in view. */
function limitLine(c: CanvasRenderingContext2D, box: Box, ch: SpectrumChart, ax: Axes) {
  const x = Math.round(ax.X(ch.sp.nyquist)) + 0.5;
  if (x < box.L || x > box.W - box.R + 1) return;
  c.strokeStyle = '#b0563a';
  c.setLineDash([4, 3]);
  c.beginPath();
  c.moveTo(x, box.T);
  c.lineTo(x, box.H - box.B);
  c.stroke();
  c.setLineDash([]);
}

/** Along the top: the time it is of, the window and averaging, what the values are in; the record's limit; working out. */
function chartNotes(c: CanvasRenderingContext2D, box: Box, ch: SpectrumChart) {
  const avg = ch.sp.segments > 1 ? ` · ${ch.sp.segments} averaged` : '';
  const left = ch.loading ? 'working out…' : `${ch.span[0].toFixed(1)}–${ch.span[1].toFixed(1)} s${ch.scrolled ? ' (scrolled back)' : ''} · ${valueUnit(ch.scale, ch.m.unit)}${avg}`;
  note(c, box, left, box.L + 4, 'left', ch.loading ? '#9a9ca3' : '#7b7e86');
  note(c, box, `the record holds to ${hz(ch.sp.nyquist)}`, box.W - box.R - 2, 'right', '#b0563a');
}

/** The cursor over the chart at x: the frequency and value there, or the nearest peak's frequency, period, amplitude and damping. */
function chartHover(c: CanvasRenderingContext2D, box: Box, ch: SpectrumChart, ax: Axes, x: number) {
  const near = ch.peaks.find((p) => Math.abs(peakAt(ch, ax, p)[0] - x) < 6);
  if (near) {
    const [px, py] = peakAt(ch, ax, near);
    cursorLine(c, box, px);
    return tooltip(c, `peak ${peakText(ch.sp, near, ch.m)}`, besideCursor(box, px, py), '#e07b39');
  }
  cursorLine(c, box, x);
  const f = ax.f[0] + ((x - box.L) / (box.W - box.L - box.R)) * (ax.f[1] - ax.f[0]);
  const k = Math.min(ch.sp.f.length - 1, Math.max(0, Math.round(f / (ch.sp.f[1] - ch.sp.f[0]))));
  const v = shown(ch.sp, ch.scale, ax.top, k);
  const text = `${hz(ch.sp.f[k])}   ${ch.scale === 'amplitude' ? `${(ch.m.fmt ?? fmt)(v)} ${ch.m.unit}` : `${v.toFixed(1)} dB`}`;
  tooltip(c, text, besideCursor(box, x, ax.Y(v)), '#e07b39');
}

/** The spectrum chart on a W × H canvas; its layout (frequencies across, values up), for the mouse. */
export function spectrumChart(c: CanvasRenderingContext2D, W: number, H: number, ch: SpectrumChart, hoverX: number | null): GraphLayout {
  const box: Box = { L: 58, R: 10, T: 16, B: 22, W, H };
  const top = strongest(ch.sp) || 1;
  const f = ch.f ?? fittedFrequencies(ch.sp);
  const bins = binsOf(ch.sp, f);
  const y = ch.y ?? fittedValues(ch.sp, ch.scale, top, bins);
  const ax: Axes = { X: (v) => box.L + ((v - f[0]) / (f[1] - f[0])) * (W - box.L - box.R), Y: yScale(box, y[0], y[1]), f, y, top };
  yGrid(c, box, ax.Y, y[0], y[1]);
  frequencyGrid(c, box, ax);
  spectrumLine(c, box, ch, ax, bins);
  limitLine(c, box, ch, ax);
  peakMarks(c, box, ch, ax);
  chartNotes(c, box, ch);
  if (hoverX !== null && hoverX >= box.L && hoverX <= W - box.R) chartHover(c, box, ch, ax, hoverX);
  return { a: f[0], b: f[1], t0: 0, t1: ch.sp.nyquist, lo: y[0], hi: y[1], ...box };
}

/** Colours from dark to bright for 0…1: perceptually even (viridis's stops), or the drawing style's own ramp. */
const VIRIDIS: [number, number, number][] = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];

export function gramColour(x: number, ink: InkStyleName | null): [number, number, number] {
  const u = Math.min(1, Math.max(0, x));
  if (ink) return parseColor(inkStressColor(u, ink)).slice(0, 3) as [number, number, number];
  const s = u * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(s));
  return VIRIDIS[i].map((v, k) => Math.round(v + (VIRIDIS[i + 1][k] - v) * (s - i))) as [number, number, number];
}

/** A spectrogram as a picture: a column of pixels per stretch, a row per bin up to f1, coloured by dB below the strongest. */
export function gramPicture(g: Spectrogram, f1: number, ink: InkStyleName | null): HTMLCanvasElement {
  const rows = Math.max(1, Math.min(g.cols[0].length, Math.ceil(f1 / g.df) + 1));
  let top = 0;
  for (const col of g.cols) for (let k = 1; k < rows; k++) top = Math.max(top, col[k]);
  const cv = document.createElement('canvas');
  [cv.width, cv.height] = [g.cols.length, rows];
  const c = cv.getContext('2d')!;
  const img = c.createImageData(cv.width, rows);
  g.cols.forEach((col, i) =>
    col.subarray(0, rows).forEach((a, k) => {
      const db = 20 * Math.log10(Math.max(a, 1e-300) / (top || 1));
      const [r, gg, b] = gramColour(1 + db / GRAM_RANGE, ink);
      img.data.set([r, gg, b, 255], ((rows - 1 - k) * cv.width + i) * 4);
    }),
  );
  c.putImageData(img, 0, 0);
  return cv;
}

/** What the spectrogram shows: its stretches, and its picture (made once per analysis); the time window and frequencies; what the notes say. */
export interface GramChart {
  g: Spectrogram;
  picture: HTMLCanvasElement;
  /** The frequencies its picture covers (Hz), from 0. */
  pictured: number;
  m: Measure;
  /** The time window shown (s), and the record's first and last times. */
  t: [number, number];
  record: [number, number];
  f: [number, number];
  scrolled: boolean;
  loading: boolean;
}

/** The spectrogram's cursor at (x, y): the time, frequency and amplitude there. */
function gramHover(c: CanvasRenderingContext2D, box: Box, ch: GramChart, x: number, y: number) {
  cursorLine(c, box, x);
  const t = ch.t[0] + ((x - box.L) / (box.W - box.L - box.R)) * (ch.t[1] - ch.t[0]);
  const f = ch.f[1] - ((y - box.T) / (box.H - box.T - box.B)) * (ch.f[1] - ch.f[0]);
  let i = 0;
  ch.g.t.forEach((ti, j) => Math.abs(ti - t) < Math.abs(ch.g.t[i] - t) && (i = j));
  const k = Math.min(ch.g.cols[i].length - 1, Math.max(0, Math.round(f / ch.g.df)));
  tooltip(c, `t = ${t.toFixed(2)} s   ${hz(k * ch.g.df)}   ${(ch.m.fmt ?? fmt)(ch.g.cols[i][k])} ${ch.m.unit}`, besideCursor(box, x, y), '#e07b39');
}

/** The spectrogram on a W × H canvas; its layout (time across, frequencies up), for the mouse. */
export function gramChart(c: CanvasRenderingContext2D, W: number, H: number, ch: GramChart, hover: [number, number] | null): GraphLayout {
  const box: Box = { L: 58, R: 10, T: 16, B: 22, W, H };
  const [a, b] = ch.t;
  const [f0, f1] = ch.f;
  const pw = W - box.L - box.R;
  const X = (t: number) => box.L + ((t - a) / (b - a)) * pw;
  const Y = yScale(box, f0, f1);
  clipTo(c, box);
  const dt = ch.g.t.length > 1 ? ch.g.t[1] - ch.g.t[0] : 1;
  c.imageSmoothingEnabled = true;
  // the picture: column i centred at its stretch's time, row k at bin k (half a bin either side)
  const [x0, x1] = [X(ch.g.t[0] - dt / 2), X(ch.g.t[ch.g.t.length - 1] + dt / 2)];
  const [yTop, yBottom] = [Y(ch.pictured + ch.g.df / 2), Y(-ch.g.df / 2)];
  c.drawImage(ch.picture, x0, yTop, x1 - x0, yBottom - yTop);
  c.restore();
  c.globalAlpha = 0.5;
  yGrid(c, box, Y, f0, f1);
  const step = niceStep(b - a, Math.max(2, Math.floor(pw / 70)));
  xGrid(c, box, X, { first: Math.ceil(a / step) * step, step, more: (t) => t <= b + 1e-9, label: (t) => `${+t.toPrecision(4)} s`, dy: 4 });
  c.globalAlpha = 1;
  note(c, box, ch.loading ? 'working out…' : `Hz up · colour: amplitude, ${GRAM_RANGE} dB · ${ch.g.len}-sample stretches${ch.scrolled ? ' · scrolled back' : ''}`, box.L + 4, 'left', '#7b7e86');
  note(c, box, `the record holds to ${hz(ch.g.nyquist)}`, box.W - box.R - 2, 'right', '#b0563a');
  if (hover && hover[0] >= box.L && hover[0] <= W - box.R && down(box, hover[1])) gramHover(c, box, ch, hover[0], hover[1]);
  return { a, b, t0: ch.record[0], t1: ch.record[1], lo: f0, hi: f1, ...box };
}
