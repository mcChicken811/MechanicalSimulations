import { describe, expect, it } from 'vitest';
import { ADAPTIVE_DEFAULTS, AdaptiveHideTiming, bestDelay, FixedHideTiming, MemoryAwayStore } from './hideTiming';

const o = ADAPTIVE_DEFAULTS;
const even = (n: number) => Array.from({ length: n }, () => 1);

describe('the best delay for given away times (rent or buy)', () => {
  it('just past the returns that come back soon, when the rest are long gone', () => {
    // back within 2 s four times out of five, else away a minute: worth waiting the 2 s
    const times = [1.2, 1.8, 0.9, 1.5, 60, 1.1, 1.9, 1.4, 60, 1.6];
    const T = bestDelay(times, even(times.length), o);
    expect(T).toBeGreaterThanOrEqual(1.9);
    expect(T).toBeLessThan(2.5);
  });
  it('as short as allowed when the user never comes back soon', () => {
    const times = [30, 60, 45, 60, 20, 60];
    expect(bestDelay(times, even(times.length), o)).toBe(o.min);
  });
  it('long when the user comes back after a while, but before hiding would be worth it', () => {
    // back after 5–6 s: waiting 6 s costs less than hiding and the 3 s of coming back
    const times = [5, 5.5, 6, 5.2, 5.8, 5.4];
    const T = bestDelay(times, even(times.length), o);
    expect(T).toBeGreaterThan(6);
    expect(T).toBeLessThanOrEqual(6.25);
  });
  it('weights decide: recent habits win', () => {
    const times = [...Array(10).fill(60), ...Array(10).fill(2)]; // used to leave; now comes back in 2 s
    const recent = times.map((_, i) => 0.5 ** ((times.length - 1 - i) / 3));
    expect(bestDelay(times, recent, o)).toBeGreaterThan(2);
    const old = times.map((_, i) => 0.5 ** (i / 3));
    expect(bestDelay(times, old, o)).toBe(o.min);
  });
  it('the fallback with nothing to go on', () => {
    expect(bestDelay([], [], o)).toBe(o.fallback);
  });
});

describe('the adaptive timing', () => {
  /** n away periods of x s each, starting every 100 s. */
  const live = (t: AdaptiveHideTiming, n: number, x: number, hidden = false, start = 0) => {
    for (let i = 0; i < n; i++) {
      const t0 = start + i * 100_000;
      t.away(t0);
      t.back(t0 + x * 1000, hidden);
    }
  };
  it('keeps the fallback until it has seen enough, then follows the user', () => {
    const t = new AdaptiveHideTiming(new MemoryAwayStore());
    expect(t.delay()).toBe(3000);
    live(t, o.minSamples - 1, 5);
    expect(t.delay()).toBe(3000);
    live(t, 1, 5);
    expect(t.delay()).toBeGreaterThan(5000); // comes back after 5 s: worth staying
  });
  it('hides sooner for a user who leaves for good, never sooner than its minimum', () => {
    const t = new AdaptiveHideTiming(new MemoryAwayStore(), { min: 3 });
    live(t, 20, 50, true);
    expect(t.delay()).toBe(3000);
    const u = new AdaptiveHideTiming(new MemoryAwayStore());
    live(u, 20, 50, true);
    expect(u.delay()).toBe(o.min * 1000);
  });
  it('remembers between visits, and keeps only the latest', () => {
    const store = new MemoryAwayStore();
    live(new AdaptiveHideTiming(store), 80, 5);
    const again = new AdaptiveHideTiming(store);
    expect(again.history.length).toBe(o.keep);
    expect(again.delay()).toBeGreaterThan(5000);
  });
  it('counts an away period past the cap as the cap, and passing jitter not at all', () => {
    const t = new AdaptiveHideTiming(new MemoryAwayStore());
    t.away(0);
    t.away(70_000); // left at 0 and never came back: closed at the cap as the next one starts
    expect(t.history).toEqual([o.cap]);
    t.back(70_100, false); // 0.1 s: the pointer at the border
    expect(t.history).toEqual([o.cap]);
    t.away(80_000);
    t.away(81_000); // left again without coming back: still the period from 80 s
    t.back(83_000, false);
    expect(t.history).toEqual([o.cap, 3]);
  });
  it('a fixed timing is just that', () => {
    const f = new FixedHideTiming(2500);
    f.away(0);
    f.back(100, true);
    expect(f.delay()).toBe(2500);
  });
});
