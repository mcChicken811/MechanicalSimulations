import { describe, expect, it } from 'vitest';
import { detrend, fft, findPeaks, halfPower, nextPow2, resample, type Sampled, segmentLength, spectrogram, spectrum, stretchLength, windowOf } from './spectrum';

/** Samples of f(t) every dt from 0. */
const sampled = (n: number, dt: number, f: (t: number) => number): Sampled => ({ x: Float64Array.from({ length: n }, (_, k) => f(k * dt)), dt, t0: 0 });

describe('the FFT', () => {
  it('is the DFT, for every power of two to 256', () => {
    for (let n = 1; n <= 256; n *= 2) {
      const x = Array.from({ length: n }, (_, k) => Math.sin(k * 1.7) + 0.3 * Math.cos(k * k * 0.01) + (k % 3));
      const [re, im] = [Float64Array.from(x), new Float64Array(n)];
      fft(re, im);
      for (let k = 0; k < n; k++) {
        let [r, i] = [0, 0];
        for (let j = 0; j < n; j++) [r, i] = [r + x[j] * Math.cos((2 * Math.PI * j * k) / n), i - x[j] * Math.sin((2 * Math.PI * j * k) / n)];
        expect(re[k]).toBeCloseTo(r, 9);
        expect(im[k]).toBeCloseTo(i, 9);
      }
    }
    expect(() => fft(new Float64Array(6), new Float64Array(6))).toThrow('not a power of two');
    expect([nextPow2(1), nextPow2(5), nextPow2(64), nextPow2(0)]).toEqual([1, 8, 64, 1]);
  });
});

describe('the record made even', () => {
  it('a smooth curve at frames 16 and 17 ms apart, resampled to a few parts in 10⁵; holes bridged', () => {
    const t: number[] = [0];
    for (let k = 1; k < 400; k++) t.push(t[k - 1] + (k % 3 ? 0.016 : 0.017));
    const f = (x: number) => Math.sin(2 * Math.PI * 1.3 * x) + 0.2 * x;
    const v = t.map(f);
    const s = resample(t, v, 0, t.length - 1)!;
    expect(s.dt).toBeCloseTo((t[399] - t[0]) / 399, 12);
    s.x.forEach((x, k) => expect(Math.abs(x - f(s.t0 + k * s.dt))).toBeLessThan(5e-5));
    v[100] = NaN;
    (v as (number | undefined)[])[200] = undefined;
    const holed = resample(t, v, 0, t.length - 1)!;
    holed.x.forEach((x, k) => expect(Math.abs(x - f(holed.t0 + k * holed.dt))).toBeLessThan(2e-4));
    const part = resample(t, v, 50, 120)!;
    expect([part.t0, part.x.length]).toEqual([t[50], 71]);
    expect(resample(t, v.map(() => NaN), 0, 399)).toBeNull();
    expect(resample(t, v, 0, 5)).toBeNull();
  });

  it('its trend taken off: the mean, or the line through it', () => {
    const x = Float64Array.from({ length: 50 }, (_, k) => 3 + 0.5 * k + Math.sin(k));
    const m = detrend(x, 'mean');
    expect(m.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
    const l = detrend(x, 'linear');
    expect(l.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
    expect(l.reduce((a, b, k) => a + b * k, 0)).toBeCloseTo(0, 6); // (no slope left)
    expect(detrend(x, 'none')).toEqual(x);
    expect(detrend(new Float64Array(0), 'linear')).toEqual(new Float64Array(0));
    expect(detrend(Float64Array.of(4), 'linear')).toEqual(Float64Array.of(0));
  });
});

describe('a spectrum', () => {
  const dt = 1 / 60;
  const tone = (f0: number, a: number) => (t: number) => a * Math.sin(2 * Math.PI * f0 * t + 0.4);

  it('windows: Hann and the flat-top as the DFT sees them, periodic', () => {
    const h = windowOf('hann', 8);
    expect([h[0], h[4]].map((x) => +x.toFixed(12))).toEqual([0, 1]);
    expect(windowOf('none', 4)).toEqual(Float64Array.of(1, 1, 1, 1));
    expect(Math.max(...windowOf('flattop', 64))).toBeCloseTo(1, 2);
  });

  it('a sine’s amplitude and frequency, between bins: to 0.3 % with the flat-top, 2 % with Hann; its frequency to a fifth of a bin with the flat-top, a twentieth with Hann', () => {
    const s = sampled(600, dt, tone(2.37, 3));
    for (const [window, tol, bins] of [['flattop', 0.003, 0.2], ['hann', 0.02, 0.05]] as const) {
      const sp = spectrum(s, { window, average: false });
      const [p] = findPeaks(sp);
      expect(Math.abs(p.a / 3 - 1)).toBeLessThan(tol);
      expect(Math.abs(p.f - 2.37)).toBeLessThan(bins * sp.resolution);
    }
    const sp = spectrum(s, { window: 'hann', average: false });
    expect([sp.fs, sp.nyquist, sp.segments, sp.f.length]).toEqual([60, 30, 1, 1025]);
    // a constant: its own size at 0 Hz (one side: no negative frequencies to fold in)
    expect(spectrum(sampled(64, dt, () => 2.5), { window: 'none', average: false }).amp[0]).toBeCloseTo(2.5, 12);
    expect(sp.resolution).toBeCloseTo(0.1, 12);
  });

  it('power spectral density: white noise of variance σ² is σ²/(fs/2) across, its integral the variance (Parseval)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * Math.sqrt(12); // variance 1
    const s = sampled(8192, dt, () => rnd());
    const sp = spectrum(s, { window: 'hann', average: true });
    expect(sp.segments).toBe(7);
    const df = sp.f[1] - sp.f[0];
    expect(sp.psd.reduce((a, b) => a + b, 0) * df).toBeCloseTo(1, 1);
    const mid = sp.psd.slice(10, -10);
    expect(mid.reduce((a, b) => a + b, 0) / mid.length).toBeCloseTo(1 / 30, 2);
  });

  it('Welch: segments a power of two about a quarter of the record; too short, the whole', () => {
    expect([segmentLength(1000, true), segmentLength(4096, true), segmentLength(100, true), segmentLength(1000, false)]).toEqual([128, 1024, 100, 1000]);
  });

  it('peaks: the strongest first; not a window’s sidelobes (below its level, or within them); none in a flat spectrum', () => {
    const s = sampled(1200, dt, (t) => tone(1.5, 1)(t) + tone(4.2, 0.4)(t) + tone(9, 0.001)(t));
    const ps = findPeaks(spectrum(s, { window: 'hann', average: false }), 5);
    expect(ps.map((p) => +p.f.toFixed(1))).toEqual([1.5, 4.2]);
    expect(findPeaks(spectrum(sampled(64, dt, () => 1), { window: 'none', average: false }))).toEqual([]);
    expect(findPeaks(spectrum(s, { window: 'hann', average: false }), 1)).toHaveLength(1);
    expect(findPeaks(spectrum(s, { window: 'none', average: false }), 5).map((p) => +p.f.toFixed(1))).toEqual([1.5, 4.2]);
    expect(findPeaks(spectrum(s, { window: 'flattop', average: false }), 5).map((p) => +p.f.toFixed(1))).toEqual([1.5, 4.2]);
  });
});

describe('damping from a peak', () => {
  const dt = 1 / 120;
  /** A damped oscillator's decay, ζ at f₀. */
  const decay = (zeta: number, f0: number) => (t: number) => Math.exp(-zeta * 2 * Math.PI * f0 * t) * Math.cos(2 * Math.PI * f0 * Math.sqrt(1 - zeta * zeta) * t);

  it('ζ from the half-power width when the peak is wide enough against the window; a bound when not', () => {
    const wide = spectrum(sampled(12000, dt, decay(0.05, 2)), { window: 'none', average: false });
    const w = halfPower(wide, findPeaks(wide)[0]);
    expect(w && 'zeta' in w && w.zeta).toBeCloseTo(0.05, 2);
    const sharp = spectrum(sampled(600, dt, (t) => Math.sin(2 * Math.PI * 2 * t)), { window: 'hann', average: false });
    const b = halfPower(sharp, findPeaks(sharp)[0]);
    // twice as wide as the window makes a tone: still a bound
    const twice = spectrum(sampled(1200, dt, decay((2 * 1.44 * 0.1) / (2 * 2), 2)), { window: 'hann', average: false });
    expect(halfPower(twice, findPeaks(twice)[0])).toHaveProperty('below');
    expect(b && 'below' in b && b.below).toBeCloseTo((4 * 1.44 * sharp.resolution) / 4, 4);
  });

  it('none where the peak runs into another, or off the end', () => {
    const sp = spectrum(sampled(600, dt, Math.sin), { window: 'none', average: false });
    const into = { ...sp, amp: Float64Array.of(0, 0.5, 1, 0.8, 0.9, 0.2), f: Float64Array.of(0, 1, 2, 3, 4, 5) };
    expect(halfPower(into, { f: 2, a: 1, i: 2 })).toBeNull();
    const edge = { ...sp, amp: Float64Array.of(0, 1, 0.9), f: Float64Array.of(0, 1, 2) };
    expect(halfPower(edge, { f: 1, a: 1, i: 1 })).toBeNull();
    expect(halfPower(edge, { f: 0, a: 1, i: 1 })).toBeNull();
  });
});

describe('a spectrogram', () => {
  it('a tone that changes frequency halfway: each stretch’s strongest bin follows it', () => {
    const dt = 1 / 60;
    const s = sampled(1200, dt, (t) => Math.sin(2 * Math.PI * (t < 10 ? 2 : 6) * t));
    const g = spectrogram(s, 'hann')!;
    expect(g.len).toBe(stretchLength(1200));
    const strongest = (c: Float64Array) => c.indexOf(Math.max(...c)) * g.df;
    expect(strongest(g.cols[2])).toBeCloseTo(2, 0);
    expect(strongest(g.cols[g.cols.length - 3])).toBeCloseTo(6, 0);
    expect(g.t[0]).toBeCloseTo((g.len / 2) * dt, 9);
    expect(spectrogram(sampled(10, dt, () => 0), 'hann')).toBeNull();
    expect([stretchLength(100), stretchLength(1e6), stretchLength(1200)]).toEqual([16, 1024, 128]);
  });
});
