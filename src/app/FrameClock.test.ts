import { describe, expect, it } from 'vitest';
import { FrameClock } from './FrameClock';

/** A repeatable uniform random number in [0, 1). */
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

/** Stamps as WebKit hands them: frames every `period` ms, the callback up to `late` ms after, rounded to 1 ms. */
const stamps = (n: number, period: number, late: number, seed = 1) => {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => Math.floor(1000 + i * period + r() * late));
};

describe('FrameClock', () => {
  it('steps every frame by the refresh period, whatever the jitter of its stamp', () => {
    const c = new FrameClock();
    const ts = stamps(600, 1000 / 60, 3);
    const dts = ts.map((t) => c.tick(t) * 1000);
    const raw = ts.slice(1).map((t, i) => t - ts[i]);
    expect(Math.max(...raw) - Math.min(...raw)).toBeGreaterThanOrEqual(4); // the stamps: 14–19 ms apart
    for (const dt of dts.slice(60)) expect(Math.abs(dt - 1000 / 60)).toBeLessThan(0.25);
  });

  it('keeps to real time over a long run', () => {
    const c = new FrameClock();
    const ts = stamps(3600, 1000 / 60, 3, 7);
    let sim = 0;
    for (const t of ts) sim += c.tick(t) * 1000;
    expect(Math.abs(sim - (ts[ts.length - 1] - ts[0]))).toBeLessThan(1000 / 60);
  });

  it('a skipped frame stands for two periods, and the next for one again', () => {
    const c = new FrameClock();
    const ts = stamps(120, 1000 / 60, 2);
    ts.splice(100, 1); // frame 100 never came
    const dts = ts.map((t) => c.tick(t) * 1000);
    expect(dts[100]).toBeCloseTo(2000 / 60, 0);
    expect(dts[101]).toBeCloseTo(1000 / 60, 0);
  });

  it('learns another refresh rate (120 Hz)', () => {
    const c = new FrameClock();
    const dts = stamps(300, 1000 / 120, 1.5).map((t) => c.tick(t) * 1000);
    expect(c.period).toBeCloseTo(1000 / 120, 1);
    for (const dt of dts.slice(120)) expect(Math.abs(dt - 1000 / 120)).toBeLessThan(0.25);
  });

  it('after a stall it lets the time go (at most 50 ms) and carries on in step', () => {
    const c = new FrameClock();
    const ts = stamps(60, 1000 / 60, 2);
    for (const t of ts) c.tick(t);
    const back = ts[ts.length - 1] + 2000;
    expect(c.tick(back)).toBeCloseTo(0.05, 6);
    const dts = stamps(60, 1000 / 60, 2, 3).map((t) => c.tick(back + t - 1000) * 1000);
    for (const dt of dts.slice(1)) expect(Math.abs(dt - 1000 / 60)).toBeLessThan(1); // (settling on the new grid)
    for (const dt of dts.slice(40)) expect(Math.abs(dt - 1000 / 60)).toBeLessThan(0.25);
  });

  it('the first frame stands for no time', () => {
    expect(new FrameClock().tick(12345)).toBe(0);
  });
});
