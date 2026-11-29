/**
 * How much time each animation frame stands for. The screen shows frames on a fixed grid (its
 * refresh period), but the timestamp a frame is handed is when its callback ran: in WebKit
 * (Safari) that is rounded to whole milliseconds and wanders with the main thread, so at 60 Hz
 * consecutive stamps are 15–18 ms apart, now and then 4 or 27 ms, while the frames still appear
 * every 16.7 ms. Stepping the simulation by those differences moves a part 10–60 % too far or too
 * short in one frame and the reverse in the next: the faster it moves, the more it visibly jumps.
 *
 * So the clock learns the refresh period and keeps an ideal frame time locked to it (a
 * phase-locked loop): each frame is a whole number of periods (more than one when frames were
 * skipped), nudged a little toward the real time so it never drifts from it ("frame-time
 * snapping": T. Glaiel, "How to make your game run at 60fps", 2018).
 *
 * @module
 */

/** Recent frame intervals the period is checked against (a median of this many). */
const WINDOW = 15;

/** The frame clock's tuning. */
export interface FrameClockOptions {
  /** The share of the gap to real time closed each frame (0–1): the phase lock. */
  lock: number;
  /** How fast the period follows intervals near it (0–1). */
  learn: number;
  /** Further from real time than this many periods (a stall, the tab hidden): jump to it. */
  resync: number;
  /** The most one frame stands for (ms): after a stall it is let go, not caught up. */
  cap: number;
}

export const FRAME_CLOCK_DEFAULTS: FrameClockOptions = { lock: 0.05, learn: 0.02, resync: 4, cap: 50 };

/** The time each frame stands for, on the display's grid rather than the callback's stamp. */
export class FrameClock {
  /** The display's refresh period as learned (ms). */
  period = 1000 / 60;
  private readonly o: FrameClockOptions;
  /** The ideal time of the last frame, and its raw stamp (ms), or null before the first. */
  private ideal: number | null = null;
  private last = 0;
  /** The last WINDOW raw intervals (a ring), and scratch to take their median in. */
  private readonly recent = new Float64Array(WINDOW);
  private readonly sorted = new Float64Array(WINDOW);
  private count = 0;

  constructor(options: Partial<FrameClockOptions> = {}) {
    this.o = { ...FRAME_CLOCK_DEFAULTS, ...options };
  }

  /** The frame stamped `now` (ms): the time it stands for (s). The first frame stands for none. */
  tick(now: number): number {
    if (this.ideal === null) {
      this.ideal = this.last = now;
      return 0;
    }
    const raw = now - this.last;
    this.last = now;
    if (raw > 0) this.learn(raw);
    const P = this.period;
    let next = this.ideal + Math.max(1, Math.round((now - this.ideal) / P)) * P;
    next += this.o.lock * (now - next);
    if (Math.abs(now - next) > this.o.resync * P) next = now;
    const dt = next - this.ideal;
    this.ideal = next;
    return Math.min(Math.max(dt, 0), this.o.cap) / 1000;
  }

  /**
   * Intervals within a quarter of the period refine it (their mean is the period, though each is
   * rounded to 1 ms); when the median of the recent ones is further off (another display, frames
   * halved under load) the period becomes that median.
   */
  private learn(raw: number) {
    this.recent[this.count++ % WINDOW] = raw;
    const P = this.period;
    if (Math.abs(raw - P) < 0.25 * P) this.period += this.o.learn * (raw - P);
    else if (this.count >= WINDOW) {
      const m = this.median();
      if (Math.abs(m - P) >= 0.25 * P) this.period = m;
    }
  }

  private median(): number {
    const s = this.sorted;
    s.set(this.recent);
    for (let i = 1; i < WINDOW; i++) {
      const v = s[i];
      let j = i - 1;
      for (; j >= 0 && s[j] > v; j--) s[j + 1] = s[j];
      s[j + 1] = v;
    }
    return s[WINDOW >> 1];
  }
}
