// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fakeCanvases } from '../../testing/canvas';
import { recordedCanvas } from '../../testing/plots';
import type { Measure } from '../../ui/measure';
import { Plotter } from './Plotter';
import { validGraphs } from './savedGraphs';
import { type Spectrum, spectrogram, spectrum } from './spectrum';
import { fittedFrequencies, gramColour, gramPicture, shown } from './spectrumPlot';
import { ANALYSE_MS, fittedGram, SPECTRUM_DEFAULTS, SpectrumView, type TimeWindow } from './SpectrumView';

fakeCanvases();
const m: Measure = { key: 'x', sym: 'x', name: 'x position', unit: 'm', value: () => 0 };
/** 20 s of frames 1/60 s apart: a 1.5 Hz sine of 0.3 m, and a 4 Hz one of 0.05 m. */
const t = Array.from({ length: 1200 }, (_, i) => i / 60);
const vals = t.map((x) => 0.3 * Math.sin(2 * Math.PI * 1.5 * x) + 0.05 * Math.sin(2 * Math.PI * 4 * x) + 2);
const all: TimeWindow = { i0: 600, i1: 1199, a: 10, b: t[1199], t0: 0, t1: t[1199] };

function view() {
  let span = 10;
  const changes: string[] = [];
  const v = new SpectrumView({ span: () => span, setSpan: (s) => (span = s), ink: () => null, changed: () => changes.push('changed') });
  return { v, changes, span: () => span };
}

describe('a graph’s spectrum', () => {
  it('worked out from the window shown: its peaks and readout; again for another window or setting, but no more than every ANALYSE_MS for the same', () => {
    const { v } = view();
    v.set({ mode: 'spectrum' });
    v.analyse(t, vals, all, true, 1000);
    expect(v.readout(m)).toBe('1.5 Hz · 0.3 m');
    const ch = v.spectrumChart(m, false, false)!;
    expect(ch.peaks.map((p) => +p.f.toFixed(2))).toEqual([1.5, 4]);
    expect(v.wanting).toBeNull();
    // the window moves on (a run going): not again at once; after ANALYSE_MS, yes
    const next = { ...all, i0: 601, i1: 1199 };
    v.analyse(t, vals, next, true, 1000 + ANALYSE_MS / 2);
    expect(v.spectrumChart(m, false, false)!.sp).toBe(ch.sp);
    v.analyse(t, vals, next, true, 1000 + ANALYSE_MS);
    expect(v.spectrumChart(m, false, false)!.sp).not.toBe(ch.sp);
    // a setting: at once
    const before = v.spectrumChart(m, false, false)!.sp;
    v.set({ window: 'flattop' });
    v.analyse(t, vals, next, true, 1000 + ANALYSE_MS + 1);
    expect(v.spectrumChart(m, false, false)!.sp).not.toBe(before);
    expect(v.readout({ ...m, unit: '', fmt: (x) => x.toFixed(2) })).toMatch(/^1\.5\d* Hz · 0\.30$/); // (the flat-top's frequency: to a fifth of a bin)
    v.cleared();
    expect([v.spectrumChart(m, false, false), v.wanting, v.readout(m)]).toEqual([null, null, '']);
  });

  it('too short to analyse: said so; a spectrogram has no readout', () => {
    const { v } = view();
    v.set({ mode: 'spectrum' });
    v.analyse(t, vals, { ...all, i0: 0, i1: 4 }, true, 0);
    expect(v.wanting).toContain('Too short');
    v.set({ mode: 'spectrogram' });
    v.analyse(t, vals, { ...all, i0: 0, i1: 9 }, true, 0);
    expect(v.wanting).toContain('Too short');
    v.analyse(t, vals, all, true, ANALYSE_MS);
    expect([v.wanting, v.readout(m), v.spectrumChart(m, false, false)]).toEqual([null, '', null]);
    const ch = v.gramChart(m, all, true, false)!;
    expect([ch.t, ch.record, ch.f[0]]).toEqual([[10, t[1199]], [0, t[1199]], 0]);
    expect(ch.pictured).toBeCloseTo(30, 9);
  });

  it('its controls: shown as the settings are, only for a graph that can be analysed; choosing in them sets them', () => {
    const { v, changes, span } = view();
    document.body.append(v.row);
    v.sync(false);
    expect(v.row.hidden).toBe(true);
    v.sync(true);
    const opts = v.row.querySelector<HTMLElement>('.g-opts')!;
    expect([v.row.hidden, opts.hidden]).toEqual([false, true]);
    v.row.querySelector<HTMLButtonElement>('[data-mode="spectrum"]')!.click();
    v.sync(true);
    expect([v.on, opts.hidden, v.row.querySelector('[data-mode="spectrum"]')!.classList.contains('on')]).toEqual([true, false, true]);
    const choose = (k: string, value: string) => {
      const el = v.row.querySelector<HTMLSelectElement>(`.g-${k}`)!;
      el.value = value;
      el.dispatchEvent(new Event('change'));
    };
    choose('window', 'none');
    choose('scale', 'psd');
    choose('trend', 'linear');
    choose('span', '60');
    const avg = v.row.querySelector<HTMLInputElement>('.g-avg input')!;
    avg.click();
    expect([v.settings, span()]).toEqual([{ mode: 'spectrum', window: 'none', scale: 'psd', trend: 'linear', average: true }, 60]);
    expect(changes.length).toBe(5);
    v.row.querySelector<HTMLButtonElement>('[data-mode="spectrogram"]')!.click();
    v.sync(true);
    expect([v.row.querySelector<HTMLElement>('.g-scale')!.hidden, v.row.querySelector<HTMLElement>('.g-avg')!.hidden]).toEqual([true, true]);
    v.set({ ...SPECTRUM_DEFAULTS });
    v.sync(true);
    expect([v.on, v.row.querySelector<HTMLSelectElement>('.g-span')!.value]).toEqual([false, '60']);
  });

  it('the mouse over a spectrum: frequencies zoomed and slid (kept to the record), values zoomed and slid, fitted again on a double click', () => {
    const { v } = view();
    v.set({ mode: 'spectrum' });
    v.analyse(t, vals, all, true, 0);
    const l = { a: 0, b: 10, t0: 0, t1: 30, lo: 0, hi: 0.4, L: 58, R: 10, T: 16, B: 22, W: 400, H: 200 };
    const wheel = (x: number, y: number, dy: number, dx = 0) => ({ offsetX: x, offsetY: y, deltaY: dy, deltaX: dx }) as WheelEvent;
    expect(v.wheel('plot', l, wheel(200, 100, -200))).toBe(false); // (not drawn yet)
    v.laidOut(l);
    expect(v.wheel(null, l, wheel(0, 0, 1))).toBe(false);
    v.wheel('plot', l, wheel(58 + 166, 100, -200));
    expect(v.f![1] - v.f![0]).toBeCloseTo(10 * Math.exp(-0.5), 6);
    expect(v.f![0] + (v.f![1] - v.f![0]) / 2).toBeCloseTo(5, 6); // (about the frequency under the mouse)
    v.laidOut({ ...l, a: v.f![0], b: v.f![1] });
    v.wheel('plot', l, wheel(200, 100, 0, -5000)); // sideways: slid, not past 0
    expect(v.f![0]).toBe(0);
    v.wheel('x', l, wheel(200, 100, 4000)); // out: at most the record's frequencies
    expect(v.f![0]).toBe(0);
    expect(v.f![1]).toBeCloseTo(30 * 1.05, 9);
    v.wheel('y', l, wheel(30, 16, 200));
    expect(v.y![1]).toBeCloseTo(0.4, 9);
    expect(v.press('y', l, 30, 100)).toBe(true);
    v.laidOut({ ...l, lo: 0, hi: 0.4 });
    v.move(30, 100 + 81); // (down half the plot: the values slide up half their range)
    expect(v.y![0]).toBeCloseTo(0.2, 9);
    expect(v.y![1]).toBeCloseTo(0.6, 9);
    v.endDrag();
    expect(v.move(0, 0)).toBe(false);
    v.laidOut(l);
    v.press('plot', l, 200, 100);
    v.move(200 - 166, 100);
    expect(v.f).toEqual([5, 15]);
    v.endDrag();
    v.doubleClick('x');
    expect([v.f, v.y === null]).toEqual([null, false]);
    v.doubleClick('plot');
    expect([v.f, v.y]).toEqual([null, null]);
    v.laidOut(null);
    expect(v.press('plot', l, 0, 0)).toBe(false);
  });

  it('the mouse over a spectrogram: only its frequency axis is its own (time is the graph’s)', () => {
    const { v } = view();
    v.set({ mode: 'spectrogram' });
    v.analyse(t, vals, all, true, 0);
    const l = { a: 10, b: 20, t0: 0, t1: 20, lo: 0, hi: 10, L: 58, R: 10, T: 16, B: 22, W: 400, H: 200 };
    v.laidOut(l);
    const wheel = { offsetX: 30, offsetY: 16 + 81, deltaY: -200, deltaX: 0 } as WheelEvent;
    expect([v.wheel('plot', l, wheel), v.press('x', l, 0, 0), v.doubleClick('plot')]).toEqual([false, false, false]);
    v.wheel('y', l, wheel);
    expect((v.f![0] + v.f![1]) / 2).toBeCloseTo(5, 6);
    v.laidOut({ ...l, lo: 0, hi: 10 });
    v.press('y', l, 30, 100);
    v.move(30, 100 + 81);
    expect(v.f).toEqual([5, 15]);
    v.doubleClick('y');
    expect(v.f).toBeNull();
  });
});

describe('drawing it', () => {
  const sp = spectrum({ x: Float64Array.from(vals.slice(600), (x) => x - 2), dt: 1 / 60, t0: 10 }, { window: 'hann', average: false });

  it('the values as shown, the frequencies fitted to what is there, a spectrogram’s too; its colours dark to bright', () => {
    const top = Math.max(...sp.amp);
    expect([shown(sp, 'amplitude', top, 5), shown(sp, 'db', top, sp.amp.indexOf(top))]).toEqual([sp.amp[5], 0]);
    expect(shown(sp, 'psd', top, 5)).toBeCloseTo(10 * Math.log10(sp.psd[5]), 9);
    expect(shown({ ...sp, psd: new Float64Array(sp.psd.length) } as Spectrum, 'psd', top, 5)).toBe(-3000);
    const [lo, hi] = fittedFrequencies(sp);
    expect([lo, hi > 4, hi < 10]).toEqual([0, true, true]);
    expect(fittedFrequencies({ ...sp, amp: new Float64Array(sp.amp.length) })).toEqual([0, sp.nyquist]); // (nothing there: all of it)
    const g = spectrogram({ x: Float64Array.from(vals), dt: 1 / 60, t0: 0 }, 'hann')!;
    expect(fittedGram(g)[1]).toBeLessThan(10);
    expect([gramColour(0, null), gramColour(1, null), gramColour(2, null)]).toEqual([[68, 1, 84], [253, 231, 37], [253, 231, 37]]);
    expect(gramColour(0.5, 'blueprint')).toHaveLength(3);
    const pic = gramPicture(g, 5, 'sketch');
    expect([pic.width, pic.height]).toEqual([g.cols.length, Math.ceil(5 / g.df) + 1]);
  });

  it('a spectrum and a spectrogram drawn in every style, hovered, zoomed, fitted, with nothing amiss', () => {
    for (const ink of [null, 'blueprint', 'sketch'] as const) {
      const p = new Plotter({ TRAIL_SECONDS: 2, uiInk: ink });
      const peaks = [{ f: 1.5, a: 0.3, i: 60 }, { f: 4, a: 0.05, i: 160 }];
      for (const scale of ['amplitude', 'db', 'psd'] as const)
        for (const [hover, f, y] of [[null, null, null], [58 + 64, null, null], [200, [0, 40], [0, 1]], [399, [3, 5], null], [58 + 0.15 * 332, [0, 10], null], [58 + 0.4 * 332, [0, 10], null]] as [number | null, [number, number] | null, [number, number] | null][]) {
          const { cv, rec } = recordedCanvas(400, 200);
          const l = p.drawSpectrum(cv, { sp: { ...sp, segments: 3 }, peaks, scale, m, f, y, span: [10, 20], scrolled: !!f, loading: !y }, hover);
          expect(l.b > l.a && l.hi > l.lo).toBe(true);
          expect(rec.calls.every((c) => c.args.every((a) => typeof a !== 'number' || Number.isFinite(a)))).toBe(true);
        }
      const g = spectrogram({ x: Float64Array.from(vals), dt: 1 / 60, t0: 0 }, 'hann')!;
      for (const hover of [null, [200, 100], [10, 10]] as ([number, number] | null)[]) {
        const { cv, rec } = recordedCanvas(400, 200);
        const l = p.drawSpectrogram(cv, { g, picture: gramPicture(g, g.nyquist, ink), pictured: g.nyquist, m, t: [5, 15], record: [0, 20], f: [0, 8], scrolled: true, loading: hover === null }, hover);
        expect([l.a, l.b, l.t0, l.t1, l.lo, l.hi]).toEqual([5, 15, 0, 20, 0, 8]);
        expect(rec.named('drawImage')).toHaveLength(1);
      }
      p.clear(recordedCanvas().cv);
    }
  });
});

describe('in a project', () => {
  const x = { kind: 'link', id: 2, key: 'xG', sym: 'x', name: 'x', unit: 'm' };
  it('a graph keeps its spectrum’s settings, each checked; none for time, a phase plot, or nonsense', () => {
    const g = { at: [0, 0], zoom: 1, series: [x] };
    const spec = { mode: 'spectrum', window: 'flattop', scale: 'db', trend: 'linear', average: true };
    expect(validGraphs([{ ...g, spectrum: spec }])[0].spectrum).toEqual(spec);
    expect(validGraphs([{ ...g, spectrum: { mode: 'spectrogram', window: 'x', scale: 3, average: 'yes' } }])[0].spectrum).toEqual({ ...SPECTRUM_DEFAULTS, mode: 'spectrogram' });
    for (const s of [{ ...spec, mode: 'time' }, { ...spec, mode: 'nope' }, null, 'spectrum']) expect(validGraphs([{ ...g, spectrum: s }])[0]).not.toHaveProperty('spectrum');
    expect(validGraphs([{ ...g, series: [x, x], spectrum: spec }])[0]).not.toHaveProperty('spectrum');
  });
});
