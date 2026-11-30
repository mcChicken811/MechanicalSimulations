/**
 * A graph panel's Fourier analysis of its quantity (one quantity over time; not a phase plot or a
 * bar's diagram): its spectrum or its spectrogram in place of the graph over time, and the row of
 * controls that chooses them (Time · Spectrum · Spectrogram; the time analysed, the window, the
 * scale, the trend taken off, averaging).
 *
 * It analyses the time window the graph shows (its span, ending now or where it was scrolled back to),
 * from the record's values there (panels/graphs/spectrum), again when that or a setting changes; while
 * the run goes, at most every ANALYSE_MS. Over a spectrum the mouse zooms and slides frequencies and
 * values; over a spectrogram, time as on the graph (`GraphPanel`) and frequencies up its side.
 *
 * @module
 */
import type { InkStyleName } from '../../render/inkstyle';
import type { Measure } from '../../ui/measure';
import type { GraphLayout } from './Plotter';
import { detrend, findPeaks, type Peak, resample, type Spectrogram, type Spectrum, spectrogram, spectrum, type Trend, type WindowName } from './spectrum';
import { fittedFrequencies, gramPicture, type GramChart, type SpectrumChart, type SpectrumScale } from './spectrumPlot';

export type GraphMode = 'time' | 'spectrum' | 'spectrogram';

/** How a graph panel shows its quantity, and how its spectrum is worked out. */
export interface SpectrumSettings {
  mode: GraphMode;
  window: WindowName;
  scale: SpectrumScale;
  trend: Trend;
  average: boolean;
}

export const SPECTRUM_DEFAULTS: SpectrumSettings = { mode: 'time', window: 'hann', scale: 'amplitude', trend: 'mean', average: false };

/** Each setting's choices, as the controls offer them and a project file is checked against. */
export const CHOICES = {
  mode: ['time', 'spectrum', 'spectrogram'],
  window: ['hann', 'flattop', 'none'],
  scale: ['amplitude', 'db', 'psd'],
  trend: ['mean', 'linear', 'none'],
} as const;

/** The spans the controls offer (s); 600 is the whole record (it keeps 5½ minutes at most). */
const SPANS = [2, 5, 10, 20, 30, 60, 120, 600];

/** While the run goes, a spectrum is worked out again at most this often (ms). */
export const ANALYSE_MS = 200;

/** The time window a graph shows: the record's indices and times. */
export interface TimeWindow {
  i0: number;
  i1: number;
  a: number;
  b: number;
  t0: number;
  t1: number;
}

/** What the panel gives the analysis. */
export interface SpectrumHost {
  /** The graph's span (s), and setting it. */
  span(): number;
  setSpan(s: number): void;
  /** The drawing style the page is in. */
  ink(): InkStyleName | null;
  /** A setting changed (the title and the readout follow). */
  changed(): void;
}

/** What was worked out, for which window and settings, and when. */
interface Result {
  key: string;
  settings: string;
  at: number;
  span: [number, number];
  sp: Spectrum | null;
  peaks: Peak[];
  gram: Spectrogram | null;
  picture: HTMLCanvasElement | null;
}

/** A setting's choices as options. */
const options = (names: readonly string[], labels: string[]) => names.map((v, i) => `<option value="${v}">${labels[i]}</option>`).join('');

/** The frequencies to show up a spectrogram at first: to a little past the highest with 1 % of the strongest anywhere. */
export function fittedGram(g: Spectrogram): [number, number] {
  const bins = g.cols[0].length;
  const most = new Float64Array(bins);
  for (const col of g.cols) col.forEach((v, k) => (most[k] = Math.max(most[k], k ? v : 0)));
  const f = Float64Array.from({ length: bins }, (_, k) => k * g.df);
  return fittedFrequencies({ f, amp: most, psd: most, fs: 2 * g.nyquist, nyquist: g.nyquist, resolution: g.df, segments: 1, window: 'hann' });
}

/** A range zoomed by f about v, kept within lo…hi and at least `least` wide. */
function zoomed([a, b]: [number, number], v: number, f: number, [lo, hi]: [number, number], least: number): [number, number] {
  const w = Math.max(least, Math.min(hi - lo, (b - a) * f));
  const start = Math.min(hi - w, Math.max(lo, v - (v - a) * (w / (b - a))));
  return [start, start + w];
}

/** A range slid by d, kept within lo…hi. */
function slid([a, b]: [number, number], d: number, [lo, hi]: [number, number]): [number, number] {
  const s = Math.min(hi - (b - a), Math.max(lo, a + d));
  return [s, s + (b - a)];
}

/** A graph panel's spectrum and spectrogram. */
export class SpectrumView {
  settings: SpectrumSettings = { ...SPECTRUM_DEFAULTS };
  /** The frequencies across a spectrum or up a spectrogram, and the values up a spectrum, as set with the mouse (null: fitted). */
  f: [number, number] | null = null;
  y: [number, number] | null = null;
  readonly row: HTMLDivElement;
  private result: Result | null = null;
  private drag: { axis: 'f' | 'y'; from: number; range: [number, number]; per: number } | null = null;
  /** The ranges as last drawn: what the mouse works from. */
  private drawn: { f: [number, number]; y: [number, number]; nyquist: number; df: number } | null = null;

  constructor(private readonly host: SpectrumHost) {
    this.row = document.createElement('div');
    this.row.className = 'g-modes';
    this.row.innerHTML = `
      <span class="g-seg">${CHOICES.mode.map((m, i) => `<button type="button" data-mode="${m}">${['Time', 'Spectrum', 'Spectrogram'][i]}</button>`).join('')}</span>
      <span class="g-opts">
        <select class="g-span" title="The time analysed: this much, up to where the graph ends (scroll it back in Time)">${SPANS.map((s) => `<option value="${s}">${s === 600 ? 'whole run' : `${s} s`}</option>`).join('')}</select>
        <select class="g-window" title="The window each stretch is multiplied by: Hann to tell peaks apart, flat-top to read their heights true, none for a whole number of periods">${options(CHOICES.window, ['Hann', 'Flat-top', 'No window'])}</select>
        <select class="g-scale" title="Amplitude (a sine's, in its unit), the same in dB below the strongest peak, or power spectral density (for broadband motion)">${options(CHOICES.scale, ['Amplitude', 'Amplitude, dB', 'Power density'])}</select>
        <select class="g-trend" title="What is taken off first: the mean, or the straight line through it (something that drifts or keeps turning)">${options(CHOICES.trend, ['Less the mean', 'Less a line', 'As it is'])}</select>
        <label class="g-avg" title="Welch: the average of half-overlapping segments, each a quarter as long: steadier, but four times coarser"><input type="checkbox"> Average</label>
      </span>`;
    this.row.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => this.set({ mode: b.dataset.mode as GraphMode })));
    for (const k of ['window', 'scale', 'trend'] as const) this.select(k).addEventListener('change', (e) => this.set({ [k]: (e.target as HTMLSelectElement).value }));
    this.select('span').addEventListener('change', (e) => this.host.setSpan(Number((e.target as HTMLSelectElement).value)));
    this.row.querySelector<HTMLInputElement>('.g-avg input')!.addEventListener('change', (e) => this.set({ average: (e.target as HTMLInputElement).checked }));
    this.row.addEventListener('pointerdown', (e) => e.stopPropagation()); // (its controls, not the panel's handle)
  }

  private select(k: string) {
    return this.row.querySelector<HTMLSelectElement>(`.g-${k}`)!;
  }

  /** Whether it shows a spectrum or a spectrogram (not the graph over time). */
  get on(): boolean {
    return this.settings.mode !== 'time';
  }

  /** Change settings: worked out again at once, frequencies fitted again for another mode. */
  set(s: Partial<SpectrumSettings>) {
    if (s.mode && s.mode !== this.settings.mode) [this.f, this.y] = [null, null];
    if (s.scale && s.scale !== this.settings.scale) this.y = null;
    this.settings = { ...this.settings, ...s };
    this.host.changed();
  }

  /** Show the controls as the settings are; the row only if the graph can be analysed (`available`). */
  sync(available: boolean) {
    const { mode, window, scale, trend, average } = this.settings;
    const show = (el: Element, on: boolean) => ((el as HTMLElement).hidden = !on);
    show(this.row, available);
    if (!available) return;
    this.row.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    show(this.row.querySelector('.g-opts')!, this.on);
    show(this.select('scale'), mode === 'spectrum');
    show(this.row.querySelector('.g-avg')!, mode === 'spectrum');
    for (const [k, v] of [['window', window], ['scale', scale], ['trend', trend], ['span', String(this.spanChoice())]] as const) if (this.select(k).value !== v) this.select(k).value = v;
    this.row.querySelector<HTMLInputElement>('.g-avg input')!.checked = average;
  }

  /** The span offered nearest the graph's own. */
  private spanChoice(): number {
    const s = this.host.span();
    return SPANS.reduce((best, x) => (Math.abs(Math.log(x / s)) < Math.abs(Math.log(best / s)) ? x : best));
  }

  /** The record was cleared: nothing worked out stands. */
  cleared() {
    this.result = null;
  }

  /**
   * Work out the spectrum or spectrogram of `vals` (times t) over window w, if the window or the
   * settings changed (a new window only every ANALYSE_MS: it moves on every frame of a run).
   */
  analyse(t: number[], vals: number[], w: TimeWindow, complete: boolean, now = performance.now()) {
    const settings = JSON.stringify(this.settings);
    const key = `${settings}|${w.i0}|${w.i1}|${complete}`;
    if (this.fresh(key, settings, now)) return;
    const s = resample(t, vals, w.i0, w.i1);
    const x = s && { ...s, x: detrend(s.x, this.settings.trend) };
    this.result = { key, settings, at: now, span: [w.a, w.b], sp: null, peaks: [], gram: null, picture: null };
    if (x && this.settings.mode === 'spectrum') this.withSpectrum(spectrum(x, this.settings));
    if (x && this.settings.mode === 'spectrogram') this.withGram(spectrogram(x, this.settings.window));
  }

  /** Whether what was worked out stands: for this key, or for these settings less than ANALYSE_MS ago. */
  private fresh(key: string, settings: string, now: number): boolean {
    const r = this.result;
    return !!r && (r.key === key || (r.settings === settings && now - r.at < ANALYSE_MS));
  }

  private withSpectrum(sp: Spectrum) {
    Object.assign(this.result!, { sp, peaks: findPeaks(sp) });
  }

  private withGram(gram: Spectrogram | null) {
    Object.assign(this.result!, { gram, picture: gram && gramPicture(gram, gram.nyquist, this.host.ink()) });
  }

  /** Why nothing can be shown, or null. */
  get wanting(): string | null {
    const r = this.result;
    if (!r) return null;
    return (this.settings.mode === 'spectrum' ? r.sp : r.gram) ? null : 'Too short to analyse: let it run longer, or show more time.';
  }

  /** The strongest peak as the readout shows it: its frequency and amplitude. */
  readout(m: Measure): string {
    const p = this.settings.mode === 'spectrum' ? this.result?.peaks[0] : undefined;
    return p ? `${+p.f.toPrecision(4)} Hz · ${(m.fmt ?? ((v: number) => `${+v.toPrecision(4)}`))(p.a)}${m.unit ? ` ${m.unit}` : ''}` : '';
  }

  /** The spectrum chart to draw, if there is one. */
  spectrumChart(m: Measure, scrolled: boolean, loading: boolean): SpectrumChart | null {
    const r = this.result;
    if (!r?.sp) return null;
    return { sp: r.sp, peaks: r.peaks, scale: this.settings.scale, m, f: this.f, y: this.y, span: r.span, scrolled, loading };
  }

  /** The spectrogram chart to draw over window w, if there is one. */
  gramChart(m: Measure, w: TimeWindow, scrolled: boolean, loading: boolean): GramChart | null {
    const r = this.result;
    if (!r?.gram || !r.picture) return null;
    return { g: r.gram, picture: r.picture, pictured: r.gram.nyquist, m, t: [w.a, w.b], record: [w.t0, w.t1], f: this.f ?? fittedGram(r.gram), scrolled, loading };
  }

  /** The chart was drawn with layout l: its ranges, for the mouse. */
  laidOut(l: GraphLayout | null) {
    const r = this.result;
    const nyquist = r?.sp?.nyquist ?? r?.gram?.nyquist;
    if (!l || !nyquist) return void (this.drawn = null);
    const df = r!.sp ? r!.sp.f[1] - r!.sp.f[0] : r!.gram!.df;
    this.drawn = this.settings.mode === 'spectrum' ? { f: [l.a, l.b], y: [l.lo, l.hi], nyquist, df } : { f: [l.lo, l.hi], y: [l.lo, l.hi], nyquist, df };
  }

  /** The frequencies a range may span: 0 to a little past the record's limit, at least 5 bins. */
  private fLimits(): { within: [number, number]; least: number } {
    const d = this.drawn!;
    return { within: [0, d.nyquist * 1.05], least: 5 * d.df };
  }

  /**
   * The wheel over a spectrum (zone of layout l, at x, y): the values zoomed over their axis, else the
   * frequencies (sideways: slid); over a spectrogram, its frequencies over their axis. Whether it took it.
   */
  wheel(zone: 'plot' | 'x' | 'y' | null, l: GraphLayout, e: WheelEvent): boolean {
    if (!this.drawn || !zone) return false;
    const f = Math.exp((e.deltaY || e.deltaX) * 0.0025);
    if (this.settings.mode === 'spectrogram') {
      if (zone !== 'y') return false;
      return this.zoomF(f, l.hi - ((e.offsetY - l.T) / (l.H - l.T - l.B)) * (l.hi - l.lo));
    }
    if (zone === 'y') {
      const v = l.hi - ((e.offsetY - l.T) / (l.H - l.T - l.B)) * (l.hi - l.lo);
      this.y = zoomed(this.drawn.y, v, f, [-Infinity, Infinity], 1e-12);
      return true;
    }
    const at = l.a + ((e.offsetX - l.L) / (l.W - l.L - l.R)) * (l.b - l.a);
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return this.slideF((e.deltaX / (l.W - l.L - l.R)) * (l.b - l.a));
    return this.zoomF(f, at);
  }

  private zoomF(f: number, at: number): boolean {
    const { within, least } = this.fLimits();
    this.f = zoomed(this.drawn!.f, at, f, within, least);
    return true;
  }

  private slideF(d: number): boolean {
    this.f = slid(this.drawn!.f, d, this.fLimits().within);
    return true;
  }

  /** A press (zone of layout l, at x, y): on a spectrum, the plot or frequencies slide the frequencies, its value axis the values; on a spectrogram, its frequency axis. Whether it took it. */
  press(zone: 'plot' | 'x' | 'y' | null, l: GraphLayout, x: number, y: number): boolean {
    if (!this.drawn || !zone || (this.settings.mode === 'spectrogram' && zone !== 'y')) return false;
    const freqUp = this.settings.mode === 'spectrogram';
    if (zone === 'y' && !freqUp) this.drag = { axis: 'y', from: y, range: this.drawn.y, per: (this.drawn.y[1] - this.drawn.y[0]) / (l.H - l.T - l.B) };
    else if (freqUp) this.drag = { axis: 'f', from: y, range: this.drawn.f, per: (this.drawn.f[1] - this.drawn.f[0]) / (l.H - l.T - l.B) }; // (dragged down: the picture follows, higher frequencies come in)
    else this.drag = { axis: 'f', from: x, range: this.drawn.f, per: -(this.drawn.f[1] - this.drawn.f[0]) / (l.W - l.L - l.R) };
    return true;
  }

  /** The mouse moved to (x, y): a drag carried on. Whether one is under way. */
  move(x: number, y: number): boolean {
    const d = this.drag;
    if (!d) return false;
    const moved = d.axis === 'y' || this.settings.mode === 'spectrogram' ? y - d.from : x - d.from;
    if (d.axis === 'y') this.y = slid(d.range, moved * d.per, [-Infinity, Infinity]);
    else this.f = slid(d.range, moved * d.per, this.fLimits().within);
    return true;
  }

  endDrag() {
    this.drag = null;
  }

  /** A double click (zone): fitted again: a spectrum's values (its value axis), frequencies (its frequency axis), or both (the plot); a spectrogram's frequencies (its frequency axis). Whether it took it. */
  doubleClick(zone: 'plot' | 'x' | 'y' | null): boolean {
    if (this.settings.mode === 'spectrogram') {
      if (zone !== 'y') return false;
      this.f = null;
      return true;
    }
    if (zone !== 'x') this.y = null;
    if (zone !== 'y') this.f = null;
    return true;
  }
}
