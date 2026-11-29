/**
 * The weather over a background scene: clear, cloudy, rain, storm, thunderstorm, hail or snow, held
 * fixed or changing by itself (spells of clear sky of random length, broken by weather of a random
 * kind lasting a random time, which now and then turns into another before it clears). Any
 * weather can also be started by hand, for a random while, a set time or until stopped, after
 * which the weather goes back to its own ways; and lightning can be made to strike.
 *
 * The weather is a handful of levels, each easing towards what the weather of the moment wants
 * (so a storm rolls in and clears away rather than switching): how much of the sky is overcast,
 * how gloomy the light is, how hard it rains, hails and snows, how windy it is, and whether lightning
 * strikes. ui/background.ts draws them in their places among the scene's layers: the overcast
 * sky and its clouds, the scenery greyed (and whitened as snow settles on it, melting after),
 * rain, hail and snow falling at two distances (slanted by the
 * wind, the nearer faster and longer), and lightning: a forked bolt at a distance, the sky lit
 * up behind the scenery and a flash over all, the thunder following it after the time its sound
 * takes to arrive.
 *
 * @module
 */
import type { FallParams, RGBA } from './painter';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'thunder' | 'hail' | 'snow';
/** 'random': changing by itself; otherwise that weather all the time. */
export type WeatherMode = 'random' | WeatherKind;

export const WEATHERS: { id: WeatherKind; name: string }[] = [
  { id: 'clear', name: 'Clear' },
  { id: 'cloudy', name: 'Cloudy' },
  { id: 'rain', name: 'Rain' },
  { id: 'storm', name: 'Storm' },
  { id: 'thunder', name: 'Thunderstorm' },
  { id: 'hail', name: 'Hail' },
  { id: 'snow', name: 'Snow' },
];
export const WEATHER_MODES: { id: WeatherMode; name: string }[] = [{ id: 'random', name: 'Changing (random)' }, ...WEATHERS];
export const isWeatherMode = (m: unknown): m is WeatherMode => WEATHER_MODES.some((x) => x.id === m);

/** The levels of a weather, each 0–1. */
export interface WeatherLevels {
  /** How much of the sky is overcast. */
  cover: number;
  /** How grey and dim the light is. */
  gloom: number;
  rain: number;
  hail: number;
  snow: number;
  wind: number;
}

const TARGETS: Record<WeatherKind, WeatherLevels> = {
  clear: { cover: 0, gloom: 0, rain: 0, hail: 0, snow: 0, wind: 0.1 },
  cloudy: { cover: 0.75, gloom: 0.3, rain: 0, hail: 0, snow: 0, wind: 0.3 },
  rain: { cover: 0.9, gloom: 0.45, rain: 0.55, hail: 0, snow: 0, wind: 0.25 },
  storm: { cover: 1, gloom: 0.65, rain: 1, hail: 0, snow: 0, wind: 1 },
  thunder: { cover: 1, gloom: 0.75, rain: 0.9, hail: 0, snow: 0, wind: 0.75 },
  hail: { cover: 0.95, gloom: 0.55, rain: 0.25, hail: 1, snow: 0, wind: 0.5 },
  snow: { cover: 1, gloom: 0.3, rain: 0, hail: 0, snow: 1, wind: 0.2 },
};
/** How quickly each level follows (s): the sky clouds over slowly, the rain starts sooner. */
const EASE: Record<keyof WeatherLevels, number> = { cover: 7, gloom: 7, rain: 4, hail: 3, snow: 6, wind: 5 };
/** How long snow takes to settle fully, and to melt away (s). */
const SETTLE = 90;
const MELT = 120;

const between = (a: number, b: number) => a + Math.random() * (b - a);
function pick<T extends string>(weights: Partial<Record<T, number>>): T {
  const all = Object.entries(weights) as [T, number][];
  let r = Math.random() * all.reduce((s, [, p]) => s + p, 0);
  for (const [k, p] of all) if ((r -= p) <= 0) return k;
  return all[all.length - 1][0];
}

/** After a spell of weather: what it may turn into (the rest of the time it clears). */
const NEXT: Partial<Record<WeatherKind, Partial<Record<WeatherKind, number>>>> = {
  cloudy: { rain: 0.3, clear: 0.7 },
  rain: { thunder: 0.15, storm: 0.1, cloudy: 0.25, clear: 0.5 },
  storm: { thunder: 0.25, rain: 0.25, clear: 0.5 },
  thunder: { rain: 0.3, hail: 0.1, clear: 0.6 },
  hail: { rain: 0.3, snow: 0.15, clear: 0.55 },
  snow: { cloudy: 0.3, clear: 0.7 },
};

/** A lightning bolt: its path (scene units, from where it strikes), how old it is (s) and how far (for the thunder). */
interface Bolt {
  /** Where it strikes: across the view (0–1), fixed in the scene (units) once first drawn. */
  x: number;
  u?: number;
  paths: { pts: [number, number][]; w: number }[];
  age: number;
  far: number;
}

/** Rain, hail or snow at one distance: how far it has fallen and drifted (px, kept as the speed changes). */
interface Fall {
  y: number;
  x: number;
}


/**
 * Each fall far and near: speed (px/s: at least [0], else [1] per unit of the layer), streak
 * length or radius (px: at least [0], else [1] per unit), drops per px², seed, opacity (and by
 * night), sway (px per unit).
 */
const RAIN = {
  far: { speed: [420, 900], len: [5, 18], density: 0.0005, seed: 199, alpha: 0.35, darkAlpha: 0.3 },
  near: { speed: [700, 1500], len: [9, 38], density: 0.00028, seed: 211, alpha: 0.55, darkAlpha: 0.45 },
};
const HAIL = {
  far: { speed: [320, 650], r: [1, 2], density: 0.0002, seed: 301, alpha: 0.6 },
  near: { speed: [520, 1050], r: [1.6, 3.6], density: 0.00012, seed: 307, alpha: 0.9 },
};
const SNOW = {
  far: { speed: [32, 65], r: [0.9, 1.6], density: 0.00035, seed: 397, alpha: 0.7, sway: 9 },
  near: { speed: [55, 120], r: [1.5, 3], density: 0.00016, seed: 401, alpha: 0.92, sway: 18 },
};

/** Where and how a fall is drawn this frame (see Weather.falls). */
interface FallAt {
  w: number;
  h: number;
  unit: number;
  near: boolean;
  dt: number;
  dark: number;
  /** Sideways per down. */
  slant: number;
  base: Omit<FallParams, 'kind' | 'count' | 'seed' | 'W' | 'H' | 'shiftX' | 'shiftY' | 'fx' | 'fy' | 'kMin' | 'kSpan' | 'color'>;
}

export class Weather {
  /** The weather of the moment, and how long it has left (s; changing weather only). */
  kind: WeatherKind = 'clear';
  left = between(20, 60);
  /** The levels now, easing towards the weather's. */
  now: WeatherLevels = { ...TARGETS.clear };
  /** The clouds' drift (scene units), faster in the wind. */
  drift = 0;
  bolt: Bolt | null = null;
  /** The lightning's brightness now, 0–1 (a flash, a flicker, then gone). */
  flash = 0;
  private nextStrike = between(2, 6);
  private falls_: Fall[] = [0, 1, 2, 3, 4, 5].map(() => ({ x: 0, y: 0 }));
  /** How much snow lies on the scenery, 0–1: settling while it snows, melting after. */
  settled = 0;
  /** Thunder, when lightning strikes: after `delay` s, `loud` 0–1. */
  onThunder: ((delay: number, loud: number) => void) | null = null;
  private mode: WeatherMode = 'random';
  /** A weather started by hand, and how long it has left (s; Infinity: until stopped); then back to the mode's. */
  triggered: { kind: WeatherKind; left: number } | null = null;

  /** Whether there is any weather to draw (anything but a clear sky, or still clearing). */
  get active(): boolean {
    const n = this.now;
    return n.cover > 0.005 || n.rain > 0.005 || n.hail > 0.005 || n.snow > 0.005 || this.settled > 0.005 || !!this.bolt;
  }

  get name(): string {
    return WEATHERS.find((x) => x.id === this.kind)!.name;
  }

  /** Step dt s on, in mode: change the weather when its time is up, ease the levels, strike lightning. */
  step(dt: number, mode: WeatherMode) {
    if (mode !== this.mode) this.setMode(mode);
    this.choose(dt, mode);
    const target = TARGETS[this.kind];
    for (const k of Object.keys(EASE) as (keyof WeatherLevels)[]) this.now[k] += (target[k] - this.now[k]) * (1 - Math.exp(-dt / EASE[k]));
    this.drift += (6 + 40 * this.now.wind) * dt;
    // snow settles while it snows hard enough, and melts away (rain melts it faster)
    const n = this.now;
    this.settled = Math.min(1, Math.max(0, this.settled + (n.snow > 0.3 ? (n.snow * dt) / SETTLE : -((1 + 3 * n.rain) * dt) / MELT)));
    this.lightning(dt);
  }

  /** A new mode: a set weather is that weather; changing weather starts from the weather it is. A weather chosen ends one started by hand. */
  private setMode(mode: WeatherMode) {
    this.mode = mode;
    this.triggered = null;
    if (mode !== 'random') this.kind = mode;
    this.left = this.kind === 'clear' ? between(20, 60) : between(30, 80);
  }

  /** The weather now: one started by hand while it lasts; changing weather moving on when its spell is up. */
  private choose(dt: number, mode: WeatherMode) {
    if (this.triggered) {
      this.kind = this.triggered.kind;
      if ((this.triggered.left -= dt) <= 0) this.endTrigger();
    } else if (mode === 'random' && (this.left -= dt) <= 0) {
      this.kind = this.kind === 'clear' ? pick<WeatherKind>({ cloudy: 0.3, rain: 0.24, storm: 0.1, thunder: 0.14, hail: 0.1, snow: 0.12 }) : pick<WeatherKind>(NEXT[this.kind]!);
      // clear spells last longer than the weather between them
      this.left = spell(this.kind);
    }
  }

  /** Lightning: in a thunderstorm once the sky has clouded over, every few seconds (sometimes one after another); its flash. */
  private lightning(dt: number) {
    if (this.bolt) {
      this.bolt.age += dt;
      if (this.bolt.age > 1.2) this.bolt = null;
    }
    if (this.kind === 'thunder' && this.now.cover > 0.8 && (this.nextStrike -= dt) <= 0) {
      this.nextStrike = Math.random() < 0.25 ? between(0.6, 1.5) : between(3, 11);
      this.strike();
    }
    this.flash = this.bolt ? flashAt(this.bolt.age) * (1 - 0.6 * this.bolt.far) : 0;
  }

  /**
   * Start a weather now, by hand: for `secs` s (Infinity: until stopped; by default, a while as
   * long as it would last by itself). It eases in as ever; when it ends, the weather goes back to
   * its mode (changing weather: a clear spell; a set one: that weather).
   */
  trigger(kind: WeatherKind, secs?: number) {
    this.triggered = { kind, left: secs && secs > 0 ? secs : spell(kind) };
    this.kind = kind;
    if (kind === 'thunder') this.nextStrike = Math.min(this.nextStrike, between(1, 3)); // (the first strike soon after it has clouded over)
  }

  /** End the weather started by hand, at once (it eases out as ever). */
  endTrigger() {
    if (!this.triggered) return;
    this.triggered = null;
    this.kind = this.mode === 'random' ? 'clear' : this.mode;
    this.left = between(40, 180);
  }

  /** Lightning, now, whatever the weather: a bolt from the blue if need be. */
  strikeNow() {
    this.strike();
  }

  /** A bolt: a jagged path down from the cloud base with a few forks, somewhere in view (set by the drawing). */
  private strike() {
    const rnd = Math.random;
    const paths: Bolt['paths'] = [];
    const branch = (x: number, y: number, bottom: number, w: number, depth: number) => {
      const pts: [number, number][] = [[x, y]];
      while (y < bottom) {
        y += 14 + rnd() * 26;
        x += (rnd() - 0.5) * 38;
        pts.push([x, y]);
        if (depth < 2 && rnd() < 0.12) branch(x, y, y + 60 + rnd() * 160, w * 0.5, depth + 1);
      }
      paths.push({ pts, w });
    };
    branch(0, 70, 560 + rnd() * 120, 3, 0);
    const far = rnd();
    this.bolt = { x: rnd(), paths, age: 0, far };
    // the thunder: the nearer, the sooner and louder (sound takes ~3 s a km)
    this.onThunder?.(0.15 + far * 3.5, 1 - 0.65 * far);
  }

  /**
   * Rain, hail and snow at one distance this frame, to draw (ui/painter.ts), and the fall moved on
   * by dt. Over the screen w × h px; (ox, oy): where the layer's tile is on the screen (so it pans
   * with its distance), unit: px per scene unit there; near: the nearer of the two distances
   * (faster, longer, bigger, fewer); dark: how dark it is (0–1).
   */
  falls(w: number, h: number, ox: number, oy: number, unit: number, near: boolean, dt: number, dark: number): FallParams[] {
    const n = this.now;
    const at: FallAt = { w, h, unit, near, dt, dark, slant: n.wind * 0.55, base: { ox, oy, t: performance.now() / 1000, len: 0, slant: 0, lw: 1, r: 1, rA: 1, rB: 0, amp: 0, fb: 0, fs: 0 } };
    const out: FallParams[] = [];
    if (n.rain > 0.01) out.push(this.rain(at, n.rain));
    if (n.hail > 0.01) out.push(this.hail(at, n.hail));
    if (n.snow > 0.01) out.push(this.snow(at, n.snow, n.wind));
    return out;
  }

  /** Raindrops: streaks slanting with the wind. */
  private rain({ w, h, unit, near, dt, dark, slant, base }: FallAt, level: number): FallParams {
    const q = RAIN[near ? 'near' : 'far'];
    const f = this.falls_[near ? 1 : 0];
    const speed = Math.max(q.speed[0], q.speed[1] * unit);
    const len = Math.min(70, Math.max(q.len[0], q.len[1] * unit));
    f.y += speed * dt;
    f.x += speed * slant * dt;
    const pad = slant * len + 30;
    const color: RGBA = dark > 0.5 ? [160, 175, 200, q.darkAlpha * (1 - 0.4 * dark)] : [215, 225, 240, q.alpha];
    return { ...base, kind: 'rain', count: level * q.density * w * h, seed: q.seed, W: w + pad, H: h + len, shiftX: pad, shiftY: len, fx: f.x, fy: f.y, kMin: 0.8, kSpan: 0.4, len, slant, lw: near ? Math.min(2, Math.max(1, 1.4 * unit)) : 1, color };
  }

  /** Hailstones, tumbling a little as they fall. */
  private hail({ w, h, unit, near, dt, dark, slant, base }: FallAt, level: number): FallParams {
    const q = HAIL[near ? 'near' : 'far'];
    const f = this.falls_[near ? 3 : 2];
    const speed = Math.max(q.speed[0], q.speed[1] * unit);
    const r = Math.min(4.5, Math.max(q.r[0], q.r[1] * unit));
    f.y += speed * dt;
    f.x += speed * slant * 0.5 * dt;
    const color: RGBA = dark > 0.5 ? [190, 198, 212, q.alpha] : [246, 249, 252, q.alpha];
    return { ...base, kind: 'hail', count: level * q.density * w * h, seed: q.seed, W: w + 40, H: h + 20, shiftX: 20, shiftY: 10, fx: f.x, fy: f.y, kMin: 0.85, kSpan: 0.3, r, rA: 0.75, rB: 0.25, amp: r, fb: 7, fs: 0, color };
  }

  /** Snowflakes drifting down slowly, swaying side to side, carried by the wind. */
  private snow({ w, h, unit, near, dt, dark, base }: FallAt, level: number, wind: number): FallParams {
    const q = SNOW[near ? 'near' : 'far'];
    const f = this.falls_[near ? 5 : 4];
    const speed = Math.max(q.speed[0], q.speed[1] * unit);
    const r = Math.min(4.5, Math.max(q.r[0], q.r[1] * unit));
    f.y += speed * dt;
    f.x += speed * (0.3 + 2.5 * wind) * dt;
    const sway = q.sway * Math.max(0.5, unit);
    const color: RGBA = dark > 0.5 ? [200, 208, 224, q.alpha] : [255, 255, 255, q.alpha];
    return { ...base, kind: 'snow', count: level * q.density * w * h, seed: q.seed, W: w + 2 * sway + 20, H: h + 20, shiftX: sway + 10, shiftY: 10, fx: f.x, fy: f.y, kMin: 0.7, kSpan: 0.6, r, rA: 0.6, rB: 0.4, amp: sway, fb: 0.5, fs: 1, color };
  }

  /** The bolt at its distance, as lines to draw (a soft glow, then its white core): (ox, oy, unit) as for falls, u0…u1 the scene units in view across. */
  boltLines(ox: number, oy: number, unit: number, u0: number, u1: number): { pts: [number, number][]; width: number; color: RGBA }[] {
    const b = this.bolt;
    if (!b) return [];
    const a = boltAt(b.age);
    if (a < 0.02) return [];
    b.u ??= u0 + (0.12 + 0.76 * b.x) * (u1 - u0);
    const x0 = ox + b.u * unit;
    const out: { pts: [number, number][]; width: number; color: RGBA }[] = [];
    for (const pass of [0, 1])
      for (const p of b.paths)
        out.push({
          pts: p.pts.map(([x, y]) => [x0 + x * unit, oy + y * unit]),
          width: Math.max(pass ? 0.8 : 3, p.w * unit * (pass ? 1 : 4)),
          color: pass ? [255, 255, 255, a] : [170, 190, 255, 0.35 * a],
        });
    return out;
  }

  /** Back to a clear sky at once (a new background). */
  clear() {
    this.now = { ...TARGETS.clear };
    this.settled = 0;
    this.bolt = null;
    this.flash = 0;
    this.triggered = null;
    if (this.mode === 'random') {
      this.kind = 'clear';
      this.left = between(20, 60);
    }
  }
}

/** How long a spell of a weather lasts by itself (s): clear spells longest, snow longer than showers. */
function spell(kind: WeatherKind): number {
  return kind === 'clear' ? between(40, 180) : kind === 'cloudy' ? between(30, 100) : kind === 'snow' ? between(40, 120) : between(25, 90);
}

/** The lightning's brightness over its life: a flash, a dimmer second one, gone in a second. */
function flashAt(age: number): number {
  return Math.min(1, Math.exp(-age / 0.06) + (age > 0.16 ? 0.7 * Math.exp(-(age - 0.16) / 0.09) : 0) + (age > 0.42 ? 0.35 * Math.exp(-(age - 0.42) / 0.12) : 0));
}
/** The bolt's own brightness: lit while it flashes, flickering. */
function boltAt(age: number): number {
  if (age > 0.75) return 0;
  return Math.min(1, flashAt(age) * 1.6 + (age < 0.5 ? 0.25 : 0));
}
