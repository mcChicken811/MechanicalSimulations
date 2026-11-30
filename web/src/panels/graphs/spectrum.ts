/**
 * Fourier analysis of a graph's quantity, from the run's record (one sample per drawn frame, at
 * whole integrator steps, so nearly but not exactly evenly spaced):
 *
 *   record (t, v) ─resample─▶ even samples ─detrend─▶ × window ─FFT─▶ |X|² ─scale─▶ amplitude, PSD
 *                                                                        └─▶ peaks (interpolated), ζ
 *
 *  - `resample`: onto an even grid at the mean frame interval, by cubic Hermite interpolation
 *    (linear would damp a component at a quarter of the sample rate by 19 %); values not known are
 *    bridged by their neighbours.
 *  - `spectrum`: one windowed FFT of all of it (zero-padded to twice the next power of two: a
 *    smoother curve, not finer resolution), or Welch's average of 50 %-overlapping segments (steadier,
 *    coarser). Amplitude is a sine's peak amplitude in the quantity's unit, corrected for the window's
 *    gain; power spectral density is in unit²/Hz, corrected for its noise bandwidth (Heinzel, Rüdiger,
 *    Schilling 2002).
 *  - `findPeaks`: the strongest local maxima, each refined between bins by a parabola through the
 *    logarithms of three bins (exact for a Gaussian peak; a Hann window's is close).
 *  - `halfPower`: a peak's damping ratio from its width where it falls to 1/√2, when it is wide enough
 *    against the window's own width to be measured; else only a bound.
 *  - `spectrogram`: amplitude spectra of short overlapping stretches, for frequencies that change.
 *
 * The record holds nothing above half its sample rate (`nyquist`): faster motion folds back below it.
 *
 * @module
 */

/** Evenly spaced samples: values every `dt` s from `t0`. */
export interface Sampled {
  x: Float64Array;
  dt: number;
  t0: number;
}

export type WindowName = 'hann' | 'flattop' | 'none';
export type Trend = 'mean' | 'linear' | 'none';

/** A spectrum: bins' frequencies (Hz), peak amplitude (unit) and power spectral density (unit²/Hz) in each, and what it was made from. */
export interface Spectrum {
  f: Float64Array;
  amp: Float64Array;
  psd: Float64Array;
  /** The sample rate (Hz), and the frequency the record holds up to (half of it). */
  fs: number;
  nyquist: number;
  /** The resolution: the sample rate over a segment's length (Hz); peaks closer than about twice this are not told apart. */
  resolution: number;
  /** Segments averaged (1: a single FFT of the whole). */
  segments: number;
  window: WindowName;
}

/** A peak: its frequency (Hz) and amplitude, refined between bins, and its bin. */
export interface Peak {
  f: number;
  a: number;
  i: number;
}

/** Each window's terms a₀ − a₁cos x + a₂cos 2x − …, x = 2πk/n (periodic: as the DFT sees it); the flat-top is MATLAB's (its peak height true to 0.01 dB). */
const TERMS: Record<WindowName, number[]> = {
  none: [1],
  hann: [0.5, 0.5],
  flattop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
};

/** Each window's own width at half power, in bins (of the sample rate over the segment's length). */
export const HALF_POWER_BINS: Record<WindowName, number> = { none: 0.89, hann: 1.44, flattop: 3.72 };

/**
 * How far each window's sidelobes reach, as a fraction of its peak (a local maximum below this beside a
 * stronger peak may be its sidelobe), and how many bins from a peak they run (its main lobe's half-width
 * and the first sidelobes).
 */
const SIDELOBES: Record<WindowName, { level: number; bins: number }> = { none: { level: 0.25, bins: 2 }, hann: { level: 0.04, bins: 3 }, flattop: { level: 0.01, bins: 6 } };

/** A window of n points. */
export function windowOf(name: WindowName, n: number): Float64Array {
  const a = TERMS[name];
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) for (let j = 0; j < a.length; j++) w[k] += (j % 2 ? -1 : 1) * a[j] * Math.cos((2 * Math.PI * j * k) / n);
  return w;
}

/** The smallest power of two at least n. */
export const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

const twiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>();

/** The cosines and sines a transform of n (a power of two) turns by, kept per size. */
function twiddlesOf(n: number) {
  let t = twiddles.get(n);
  if (!t) {
    t = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let k = 0; k < n / 2; k++) [t.cos[k], t.sin[k]] = [Math.cos((2 * Math.PI * k) / n), -Math.sin((2 * Math.PI * k) / n)];
    twiddles.set(n, t);
  }
  return t;
}

/** Put the points in bit-reversed order, as the butterflies take them. */
function bitReverse(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
}

/** The discrete Fourier transform X_k = Σ x_j e^(−2πi jk/n), in place (n a power of two; radix 2). */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  if (n & (n - 1)) throw new Error(`fft: ${n} is not a power of two`);
  bitReverse(re, im);
  const { cos, sin } = twiddlesOf(n);
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let start = 0; start < n; start += size)
      for (let k = 0; k < half; k++) {
        const [i, j] = [start + k, start + k + half];
        const [c, s] = [cos[k * step], sin[k * step]];
        const tr = re[j] * c - im[j] * s;
        const ti = re[j] * s + im[j] * c;
        [re[j], im[j]] = [re[i] - tr, im[i] - ti];
        re[i] += tr;
        im[i] += ti;
      }
  }
}

/** The known values among i0…i1 of a record: their times and values. */
function known(t: ArrayLike<number>, v: ArrayLike<number>, i0: number, i1: number) {
  const [T, V]: [number[], number[]] = [[], []];
  for (let i = Math.max(0, i0); i <= i1 && i < t.length; i++)
    if (Number.isFinite(v[i])) {
      T.push(t[i]);
      V.push(v[i]);
    }
  return { T, V };
}

/** The slope at point j of a curve through (T, V): of the parabola through it and its neighbours, however unevenly spaced (one-sided at the ends). */
function slope(T: number[], V: number[], j: number): number {
  if (j === 0 || j === T.length - 1) {
    const [a, b] = j ? [j - 1, j] : [0, 1];
    return (V[b] - V[a]) / (T[b] - T[a]);
  }
  const [h1, h2] = [T[j] - T[j - 1], T[j + 1] - T[j]];
  return (h1 * h1 * (V[j + 1] - V[j]) + h2 * h2 * (V[j] - V[j - 1])) / (h1 * h2 * (h1 + h2));
}

/** The cubic Hermite curve through (T, V) at time τ, in the interval from point j. */
function hermite(T: number[], V: number[], j: number, tau: number): number {
  const h = T[j + 1] - T[j];
  const s = (tau - T[j]) / h;
  const [s2, s3] = [s * s, s * s * s];
  return (2 * s3 - 3 * s2 + 1) * V[j] + (s3 - 2 * s2 + s) * h * slope(T, V, j) + (-2 * s3 + 3 * s2) * V[j + 1] + (s3 - s2) * h * slope(T, V, j + 1);
}

/**
 * A record's values at indices i0…i1 (times t), evenly spaced at its mean interval there; null with
 * fewer than 8 known.
 */
export function resample(t: ArrayLike<number>, v: ArrayLike<number>, i0: number, i1: number): Sampled | null {
  const { T, V } = known(t, v, i0, i1);
  if (T.length < 8 || !(T[T.length - 1] > T[0])) return null;
  const span = T[T.length - 1] - T[0];
  const dt = (t[Math.min(i1, t.length - 1)] - t[Math.max(0, i0)]) / (Math.min(i1, t.length - 1) - Math.max(0, i0));
  const n = Math.floor(span / dt + 1e-9) + 1;
  const x = new Float64Array(n);
  for (let k = 0, j = 0; k < n; k++) {
    const tau = T[0] + k * dt;
    while (j < T.length - 2 && T[j + 1] < tau) j++;
    x[k] = hermite(T, V, j, Math.min(tau, T[T.length - 1]));
  }
  return { x, dt, t0: T[0] };
}

/** x less its mean, or less its least-squares line, or as it is. */
export function detrend(x: Float64Array, trend: Trend): Float64Array {
  const n = x.length;
  if (trend === 'none' || !n) return x.slice();
  let [sx, sk, skk, skx] = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) [sx, sk, skk, skx] = [sx + x[k], sk + k, skk + k * k, skx + k * x[k]];
  const slopeOf = trend === 'linear' && n > 1 ? (n * skx - sk * sx) / (n * skk - sk * sk) : 0;
  const mean = (sx - slopeOf * sk) / n;
  return x.map((v, k) => v - mean - slopeOf * k);
}

/** Welch's segment length for n samples: a power of two about a quarter of them (seven half-overlapping segments), at least 32; n itself if too short. */
export function segmentLength(n: number, average: boolean): number {
  if (!average || n < 128) return n;
  return 2 ** Math.floor(Math.log2(n / 4));
}

/** The power |X_k|² of each bin 0…nfft/2 of x's windowed segments from `starts`, each `w.length` long, summed. */
function powerSum(x: Float64Array, w: Float64Array, starts: number[], nfft: number): Float64Array {
  const P = new Float64Array(nfft / 2 + 1);
  const [re, im] = [new Float64Array(nfft), new Float64Array(nfft)];
  for (const s of starts) {
    re.fill(0);
    im.fill(0);
    for (let k = 0; k < w.length; k++) re[k] = x[s + k] * w[k];
    fft(re, im);
    for (let k = 0; k < P.length; k++) P[k] += re[k] * re[k] + im[k] * im[k];
  }
  return P;
}

/** Where each segment of `len` starts in n samples, half overlapping, the last at the end. */
function segmentStarts(n: number, len: number): number[] {
  if (len >= n) return [0];
  const hop = len / 2;
  const out: number[] = [];
  for (let s = 0; s + len <= n; s += hop) out.push(s);
  return out;
}

/** The spectrum of evenly spaced samples (detrended already), through a window, alone or averaged (Welch). */
export function spectrum(s: Sampled, opts: { window: WindowName; average: boolean }): Spectrum {
  const len = segmentLength(s.x.length, opts.average);
  const w = windowOf(opts.window, len);
  const nfft = 2 * nextPow2(len);
  const starts = segmentStarts(s.x.length, len);
  const P = powerSum(s.x, w, starts, nfft);
  const fs = 1 / s.dt;
  let [sw, sw2] = [0, 0];
  for (const v of w) [sw, sw2] = [sw + v, sw2 + v * v];
  const n = P.length;
  const [f, amp, psd] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let k = 0; k < n; k++) {
    const side = k === 0 || k === n - 1 ? 1 : 2; // (one side: the negative frequencies' share added)
    const p = P[k] / starts.length;
    f[k] = (k * fs) / nfft;
    amp[k] = (side * Math.sqrt(p)) / sw;
    psd[k] = (side * p) / (fs * sw2);
  }
  return { f, amp, psd, fs, nyquist: fs / 2, resolution: fs / len, segments: starts.length, window: opts.window };
}

/** A peak at bin i refined by a parabola through the logarithms of its neighbours: its frequency and height. */
function refine(f: Float64Array, a: Float64Array, i: number): Peak {
  const [l, c, r] = [a[i - 1], a[i], a[i + 1]].map((v) => Math.log(Math.max(v, 1e-300)));
  const den = l - 2 * c + r;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0;
  return { f: f[i] + d * (f[1] - f[0]), a: Math.exp(c - 0.25 * (l - r) * d), i };
}

/**
 * The strongest peaks of a spectrum (at most `most`), strongest first: local maxima past the first
 * resolution step (the mean's), above the window's sidelobes of the strongest, and beyond the main lobe
 * and first sidelobes of each stronger one.
 */
export function findPeaks(sp: Spectrum, most = 3): Peak[] {
  const { level, bins } = SIDELOBES[sp.window];
  const { f, amp } = sp;
  const cands: number[] = [];
  for (let i = 1; i < amp.length - 1; i++) if (amp[i] > amp[i - 1] && amp[i] >= amp[i + 1] && f[i] >= sp.resolution) cands.push(i);
  cands.sort((x, y) => amp[y] - amp[x]);
  let top = 2 * amp[0]; // (the mean's bin too, on the same footing as the others: what leaks from it is no peak)
  for (const v of amp) top = Math.max(top, v);
  const out: Peak[] = [];
  for (const i of cands) {
    if (out.length >= most || amp[i] < top * level) break;
    const p = refine(f, amp, i);
    if (out.every((q) => Math.abs(q.f - p.f) >= bins * sp.resolution)) out.push(p);
  }
  return out;
}

/** Where the spectrum falls to `level` going from bin i by `dir` (Hz, interpolated); null if it rises again first, or runs out. */
function crossing(f: Float64Array, a: Float64Array, i: number, dir: 1 | -1, level: number): number | null {
  for (let k = i + dir; k >= 0 && k < a.length; k += dir) {
    if (a[k] <= level) return f[k] + ((level - a[k]) / (a[k - dir] - a[k])) * (f[k - dir] - f[k]);
    if (a[k] > a[k - dir]) return null;
  }
  return null;
}

/**
 * A peak's damping ratio ζ ≈ (f₂ − f₁)/(2f₀) from its half-power points (where its amplitude falls to
 * 1/√2), when it is at least four times as wide as the window makes a pure tone (else `below`: a bound,
 * ζ less than that); null where it cannot be told (it runs into another peak, or the spectrum's end).
 */
export function halfPower(sp: Spectrum, p: Peak): { zeta: number } | { below: number } | null {
  const level = p.a / Math.SQRT2;
  const [lo, hi] = [crossing(sp.f, sp.amp, p.i, -1, level), crossing(sp.f, sp.amp, p.i, 1, level)];
  if (lo === null || hi === null || !(p.f > 0)) return null;
  const own = HALF_POWER_BINS[sp.window] * sp.resolution;
  return hi - lo >= 4 * own ? { zeta: (hi - lo) / (2 * p.f) } : { below: (4 * own) / (2 * p.f) };
}

/** A spectrogram: amplitude spectra of stretches of `len` samples (centred at times `t`), bins `df` Hz apart. */
export interface Spectrogram {
  t: number[];
  cols: Float64Array[];
  df: number;
  nyquist: number;
  len: number;
}

/** A spectrogram's stretch length for n samples: a power of two giving about 48 stretches at a quarter's step, 16 to 1024. */
export const stretchLength = (n: number) => Math.min(1024, Math.max(16, 2 ** Math.round(Math.log2(n / 12))));

/** The spectrogram of evenly spaced samples: each stretch of `len` detrended (its mean), windowed and transformed, every quarter of it. */
export function spectrogram(s: Sampled, window: WindowName, len = stretchLength(s.x.length)): Spectrogram | null {
  if (s.x.length < len) return null;
  const w = windowOf(window, len);
  const sw = w.reduce((a, b) => a + b, 0);
  const out: Spectrogram = { t: [], cols: [], df: 1 / (s.dt * len), nyquist: 1 / (2 * s.dt), len };
  for (let start = 0; start + len <= s.x.length; start += len / 4) {
    const seg = detrend(s.x.subarray(start, start + len), 'mean');
    const P = powerSum(seg, w, [0], len);
    out.t.push(s.t0 + (start + len / 2) * s.dt);
    out.cols.push(P.map((p, k) => ((k === 0 || k === P.length - 1 ? 1 : 2) * Math.sqrt(p)) / sw));
  }
  return out;
}
