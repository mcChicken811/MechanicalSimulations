/**
 * When a sliding panel (ui/autohide.ts) should go: a fixed delay, or one learned from how long
 * this user stays away from it.
 *
 * Hiding is a rent-or-buy decision (Karlin et al., Algorithmica 1994): while the user is away a
 * shown panel costs a little all the time (it covers the drawing), and hiding it costs once if they
 * come back (moving to the edge, waiting for it to slide in). With the away times drawn from a
 * distribution, the best delay T minimises the expected cost
 *
 *     E[cost(T)] = c · E[min(X, T)] + B · P(X ≥ T)
 *
 * for an away time X, a cost c per second shown and B per return to a hidden panel (Krishnan, Long
 * and Vitter, "Learning to make rent-to-buy decisions with systems applications", ICML 1995).
 * The adaptive timing learns the distribution from the panel's recent away times, weighting the
 * latest most (habits drift: Douglis et al., USENIX MLICS 1995), and uses the fixed delay until it
 * has enough of them. With no knowledge, T = B / c is the best fixed choice (never worse than
 * twice the best in hindsight); the delay starts at 3 s, as it was before it learned.
 *
 * @module
 */

/** How long to wait before hiding a panel, and what it learns from. */
export interface HideTiming {
  /** The delay before hiding, now (ms). */
  delay(): number;
  /** The user stopped using the panel at time t (ms, performance.now()): an away period starts. */
  away(t: number): void;
  /** The user needed the panel again at time t; `hidden`: it had hidden by then. */
  back(t: number, hidden: boolean): void;
}

/** Always the same delay. */
export class FixedHideTiming implements HideTiming {
  constructor(private readonly ms = 3000) {}
  delay() {
    return this.ms;
  }
  away(_t: number) {}
  back(_t: number, _hidden: boolean) {}
}

/** One away period: how long (s), capped at the longest one counts as. */
export type AwayTime = number;

/** Where a panel's away times are kept between visits. */
export interface AwayStore {
  load(): AwayTime[];
  save(times: AwayTime[]): void;
}

/** Away times in the browser's storage, under one key per panel. */
export class LocalAwayStore implements AwayStore {
  constructor(private readonly key: string) {}
  load(): AwayTime[] {
    try {
      const v = JSON.parse(localStorage.getItem(this.key) ?? '[]');
      return Array.isArray(v) ? v.filter((x) => Number.isFinite(x) && x >= 0) : [];
    } catch {
      return [];
    }
  }
  save(times: AwayTime[]) {
    try {
      localStorage.setItem(this.key, JSON.stringify(times.map((x) => +x.toFixed(2))));
    } catch {
      /* no room: it learns again next time */
    }
  }
}

/** Away times kept in memory (for tests). */
export class MemoryAwayStore implements AwayStore {
  constructor(private times: AwayTime[] = []) {}
  load() {
    return [...this.times];
  }
  save(times: AwayTime[]) {
    this.times = [...times];
  }
}

/** The cost model and the bounds of the adaptive delay. */
export interface AdaptiveOptions {
  /** The delay until it has learned enough, and its starting point (s). */
  fallback: number;
  /** The shortest and longest delay it chooses (s). */
  min: number;
  max: number;
  /**
   * The cost of coming back to a hidden panel, in seconds of it shown (B / c): how long a panel
   * in the way is worth bearing to save summoning it once. 5 s: a panel vanishing just before it
   * is wanted annoys more than one waiting at the edge. It waits for a return within about
   * min + B, and hides early when the user stays away longer.
   */
  returnCost: number;
  /** Away periods needed before it uses what it learned. */
  minSamples: number;
  /** Away periods kept, and after how many an old one counts half. */
  keep: number;
  halfLife: number;
  /** The longest an away period counts as (s): longer ones (the user left) all mean "hiding was right". */
  cap: number;
}

/** Shorter away periods (s) are the pointer jittering at the panel's border, not left. */
const MIN_AWAY = 0.3;

export const ADAPTIVE_DEFAULTS: AdaptiveOptions = { fallback: 3, min: 1.5, max: 12, returnCost: 5, minSamples: 8, keep: 60, halfLife: 20, cap: 60 };

/**
 * The delay (s) with the least expected cost over weighted away times: for each candidate T on a
 * grid from min to max, Σ w (min(x, T) + B·[x ≥ T]) / Σ w. Ties go to the shorter delay (past
 * every return, a longer one only covers the drawing longer). With no times, the fallback.
 */
export function bestDelay(times: AwayTime[], weights: number[], o: Pick<AdaptiveOptions, 'min' | 'max' | 'returnCost' | 'fallback'>, step = 0.25): number {
  if (!times.length) return o.fallback;
  let best = o.fallback;
  let bestCost = Infinity;
  for (let T = o.min; T <= o.max + 1e-9; T += step) {
    let cost = 0;
    let total = 0;
    for (let i = 0; i < times.length; i++) {
      const x = times[i];
      cost += weights[i] * (Math.min(x, T) + (x >= T ? o.returnCost : 0));
      total += weights[i];
    }
    cost /= total;
    if (cost < bestCost - 1e-12) [best, bestCost] = [T, cost];
  }
  return best;
}

/**
 * A delay learned from the panel's away times (see the module): recorded as the user leaves and
 * comes back, kept between visits, the latest weighted most.
 */
export class AdaptiveHideTiming implements HideTiming {
  private readonly o: AdaptiveOptions;
  private times: AwayTime[];
  /** When the current away period started (ms), or null while the panel is in use. */
  private leftAt: number | null = null;
  private current: number;

  constructor(
    private readonly store: AwayStore,
    options: Partial<AdaptiveOptions> = {},
  ) {
    this.o = { ...ADAPTIVE_DEFAULTS, ...options };
    this.times = store.load().slice(-this.o.keep);
    this.current = this.choose();
  }

  delay() {
    return this.current * 1000;
  }

  away(t: number) {
    this.closeLong(t);
    this.leftAt ??= t; // (left again before coming back: the period goes on from the first leaving)
  }

  back(t: number, _hidden: boolean) {
    if (this.leftAt === null) return;
    // how long they were away, whether the panel had hidden or not (the user's coming back is taken
    // not to depend on it); under a jitter's length it was the pointer at the border, not a period
    const x = (t - this.leftAt) / 1000;
    this.leftAt = null;
    if (x >= MIN_AWAY) this.record(x);
  }

  /** The away times it has (s), oldest first. */
  get history(): readonly AwayTime[] {
    return this.times;
  }

  /** An away period longer than the cap ends there, unseen (the user left, or worked elsewhere). */
  private closeLong(t: number) {
    if (this.leftAt !== null && (t - this.leftAt) / 1000 >= this.o.cap) {
      this.leftAt = null;
      this.record(this.o.cap);
    }
  }

  private record(x: number) {
    this.times.push(Math.min(Math.max(0, x), this.o.cap));
    if (this.times.length > this.o.keep) this.times.splice(0, this.times.length - this.o.keep);
    this.store.save(this.times);
    this.current = this.choose();
  }

  private choose(): number {
    const n = this.times.length;
    if (n < this.o.minSamples) return this.o.fallback;
    // the latest counts 1, one halfLife periods older ½, and so on
    const weights = this.times.map((_, i) => 0.5 ** ((n - 1 - i) / this.o.halfLife));
    return bestDelay(this.times, weights, this.o);
  }
}
