/**
 * Backgrounds behind the drawing, in layers at a distance: a scene drawn by the app (sky with
 * clouds, a city, a night sky, a sunset, mountains, a blueprint, graph paper), or a custom one,
 * a scene to build on with images of the user's own placed over it.
 *
 * Every layer lies at a distance z from the viewer, in units of the drawing's own distance:
 *  - z = 1 moves with the drawing exactly (an image to trace over, at its true size);
 *  - z = 2 moves half as far when the view pans, and zooms less, as something twice as far away
 *    does; and so on: parallax, moving by 1/z of the view;
 *  - z = ∞ (null) stays put: a sky.
 * For a layer placed with the view centred on c₀ at s₀ px/m, a point p of it (m, in its own
 * plane as if at z = 1 then) is drawn at
 *     screen = centre + (p − c₀) s₀ f − (c − c₀) s / z,   f = (s/s₀)^(1/z),
 * for the view now centred on c at s px/m: for z = 1 that is the drawing's own map, for z = ∞
 * the place it was put on the screen. The scenes' layers are at the distances their parts would
 * be (clouds far, near buildings close), each a tile in the scene's own space placed in the world
 * the same way (so they zoom with the view as well as pan, by their distance), repeating sideways
 * and running on below, so the view never runs out of them.
 *
 * The state is plain data (the images as data URLs), saved with projects.
 *
 * @module
 */
import { toWorld, type View } from '../render/render';
import { turnedArea } from '../render/turned';
import { Weather, type WeatherLevels, type WeatherMode } from './weather';
import { Painter2D, type Light, type Painter, type RGBA, type ShapeBatch } from './painter';
import type { GLPainter } from './backdropgl';
import type { Soundscape } from '../audio/sound';
import type { InkStyle, InkStyleName } from '../render/inkstyle';

/** An image layer of a custom background. */
export interface ImageLayer {
  id: string;
  name: string;
  /** The image, as a data URL, and its shape (height over width). */
  image: string;
  aspect: number;
  /** Its distance (1: with the drawing; null: infinitely far, fixed on the screen). */
  depth: number | null;
  /** The view it was placed in: its centre (m) and scale (px/m). */
  ref: { cx: number; cy: number; s: number };
  /** Its top-left corner and width (m), in that view's frame. */
  rect: { x: number; y: number; w: number };
}

/**
 * The background brought to life: the time of day turning (the sky, the sun and moon, stars,
 * the scenery lit warm at dawn and dusk and dark at night, windows lit after dark), clouds
 * drifting, birds flocking, shooting stars at night.
 */
export interface BackgroundAnim {
  on: boolean;
  /** How long a day lasts (s); 0: the time stands still. */
  dayLength: number;
  /** The time of day (hours, 0–24) when it was set. */
  hour: number;
  birds: boolean;
  /** The weather (ui/weather.ts): changing by itself, or one kind all the time. */
  weather: WeatherMode;
  /** Whether the background is heard: its scene's sounds and its weather (with sound effects on). */
  sound: boolean;
}

export const DEFAULT_ANIM: BackgroundAnim = { on: true, dayLength: 300, hour: 10, birds: true, weather: 'random', sound: true };

export interface BackgroundState {
  /** 'none', a scene's id, or 'custom' (the scene `base` with the `layers` over it). */
  kind: string;
  base: string;
  layers: ImageLayer[];
  /** How strongly it shows, 0–1. */
  opacity: number;
  anim: BackgroundAnim;
  /**
   * Whether the machine is drawn in the paper's style (ui/inkstyle.ts), by paper: 'blueprint'
   * (as a blueprint), 'paper' and 'none' (in pencil). Unset: on for the blueprint and graph paper,
   * off for plain paper.
   */
  style?: Record<string, boolean>;
}

export const NO_BACKGROUND: BackgroundState = { kind: 'none', base: 'none', layers: [], opacity: 0.7, anim: { ...DEFAULT_ANIM } };

/** The papers the machine can be drawn in the style of: the style, its colour (the page's own for plain paper), and whether it is on unless set. */
const PAPERS: Record<string, { style: InkStyleName; color: string | null; on: boolean }> = {
  blueprint: { style: 'blueprint', color: '#2a5d9c', on: true },
  paper: { style: 'sketch', color: '#fbf8ef', on: true },
  none: { style: 'sketch', color: null, on: false },
};
/** The paper a background is (a custom one's base): the key of its machine style, or null if it has none. */
export const paperOf = (b: BackgroundState): string | null => {
  const id = b.kind === 'custom' ? b.base : b.kind;
  return id in PAPERS ? id : null;
};
/** The style the machine could be drawn in over a background (null: none for it). */
export const inkStyleOf = (b: BackgroundState): InkStyleName | null => PAPERS[paperOf(b) ?? '']?.style ?? null;
/** Whether the machine is drawn in the background's style. */
export const inkOn = (b: BackgroundState): boolean => {
  const k = paperOf(b);
  return !!k && (b.style?.[k] ?? PAPERS[k].on);
};
/**
 * How the machine is drawn over a background: its style and the paper's colour as it shows
 * (the background at its strength over the page, `page`), or null to draw it as it is.
 */
export function inkFor(b: BackgroundState, page: string): InkStyle | null {
  const k = paperOf(b);
  if (!k || !inkOn(b)) return null;
  const p = PAPERS[k];
  return { style: p.style, paper: p.color ? mix(page, p.color, Math.min(1, Math.max(0, b.opacity))) : page };
}

// ---- the time of day: the sky's colours, the sun and moon, how dark and how warm it is ----
/** The sky through the day: hour → colours at the top, the middle and the horizon. */
const SKY_KEYS: [number, string, string, string][] = [
  [0, '#08122b', '#13234a', '#1f3462'],
  [4.5, '#0d1a3c', '#1d2d5c', '#34477a'],
  [5.8, '#2d3a6e', '#6a5f93', '#e48b6a'],
  [6.8, '#5f8fcf', '#a8c3e3', '#fbcf9a'],
  [8.5, '#4f9be3', '#9fcff3', '#e3f2fb'],
  [12, '#4796e2', '#99ccf3', '#e6f4fc'],
  [16.5, '#5592d6', '#a2cbec', '#f4e0bc'],
  [18, '#5e6fb0', '#c98fa0', '#f59a62'],
  [19.2, '#2b2f63', '#6b4f7f', '#c0647a'],
  [20.5, '#0f1a3e', '#1d2b58', '#2f3e6c'],
  [24, '#08122b', '#13234a', '#1f3462'],
];

/** A colour's red, green and blue: from #rrggbb or rgb(r,g,b). */
const hex = (c: string) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g)!.slice(0, 3).map(Number));
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
};

/** A CSS colour (#rrggbb or rgb()) as [r, g, b, 1]. */
const rgbOf = (c: string): RGBA => [...hex(c), 1] as RGBA;

/** The sky's three colours at an hour. */
function skyAt(hour: number): [string, string, string] {
  const h = ((hour % 24) + 24) % 24;
  let k = 0;
  while (k < SKY_KEYS.length - 2 && SKY_KEYS[k + 1][0] <= h) k++;
  const [a, b] = [SKY_KEYS[k], SKY_KEYS[k + 1]];
  const t = (h - a[0]) / (b[0] - a[0] || 1);
  const ease = t * t * (3 - 2 * t);
  return [mix(a[1], b[1], ease), mix(a[2], b[2], ease), mix(a[3], b[3], ease)];
}

const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
/** How dark it is, 0 (day) to 1 (night). */
export function darkness(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return h < 12 ? 1 - ramp(h, 5, 7.2) : ramp(h, 17.6, 20.4);
}
/** How warm the light is (dawn and dusk), 0–1. */
function warmth(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return Math.max(Math.exp(-(((h - 6.4) / 0.8) ** 2)), Math.exp(-(((h - 18.4) / 0.9) ** 2)));
}

/** Time of day in words: 10:30. */
export const clockText = (hour: number) => {
  const h = ((hour % 24) + 24) % 24;
  return `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
};

// ---- birds: a flock by Reynolds' boids rules, in the scene's space at a distance ----
interface Bird {
  x: number;
  y: number;
  vx: number;
  vy: number;
  flap: number;
  size: number;
}

/**
 * A flock: each bird steers by what its neighbours do (Reynolds 1987). It keeps clear of those
 * too close (separation), heads the way those near it head (alignment) and towards their middle
 * (cohesion), stays in the sky's band of the scene and in view (sideways, it wraps round what is
 * seen), and wanders a little; its speed kept between a glide and a dash.
 */
class Flock {
  birds: Bird[] = [];
  private rnd = seeded(77);

  spawn(n: number, u0: number, u1: number) {
    const cx = (u0 + u1) / 2;
    this.birds = Array.from({ length: n }, () => ({ x: cx + (this.rnd() - 0.5) * 220, y: 150 + this.rnd() * 120, vx: 45 + this.rnd() * 20, vy: (this.rnd() - 0.5) * 10, flap: this.rnd() * 6.28, size: 0.8 + this.rnd() * 0.5 }));
  }

  /** The flocking force on a bird (reused: no garbage). */
  private readonly force = { x: 0, y: 0 };

  /** One step of dt s; u0…u1 the units in view across, the sky's band top…bottom down. */
  step(dt: number, u0: number, u1: number, top: number, bottom: number) {
    for (const b of this.birds) {
      const f = this.flocking(b);
      // stay in the sky's band (a soft wall), and wander
      if (b.y < top) f.y += (top - b.y) * 2;
      if (b.y > bottom) f.y -= (b.y - bottom) * 2;
      f.x += (this.rnd() - 0.5) * 30;
      f.y += (this.rnd() - 0.5) * 30;
      b.vx += f.x * dt;
      b.vy += f.y * dt;
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy) || 1;
      const k = v > 85 ? 85 / v : v < 38 ? 38 / v : 1;
      b.vx *= k;
      b.vy *= k * (1 - 1.5 * dt); // (birds fly level more than not)
    }
    for (const b of this.birds) this.fly(b, dt, u0, u1);
  }

  /**
   * Separation from birds within 24 units, alignment with those within 70, cohesion with those
   * within 95. (Plain scalars: this runs for every pair of birds every frame, and array
   * destructuring here made megabytes of garbage a second.)
   */
  private flocking(b: Bird): { x: number; y: number } {
    let sx = 0, sy = 0, ax = 0, ay = 0, cx = 0, cy = 0, na = 0, nc = 0;
    for (const o of this.birds) {
      if (o === b) continue;
      const dx = o.x - b.x;
      const dy = o.y - b.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 24 && d > 0) {
        sx -= dx / d / d;
        sy -= dy / d / d;
      }
      if (d < 70) {
        ax += o.vx;
        ay += o.vy;
        na++;
      }
      if (d < 95) {
        cx += o.x;
        cy += o.y;
        nc++;
      }
    }
    const f = this.force;
    f.x = sx * 1800; // separation
    f.y = sy * 1800;
    if (na) {
      f.x += (ax / na - b.vx) * 0.9; // alignment
      f.y += (ay / na - b.vy) * 0.9;
    }
    if (nc) {
      f.x += (cx / nc - b.x) * 0.35; // cohesion
      f.y += (cy / nc - b.y) * 0.35;
    }
    return f;
  }

  /** A bird moved on, its wings beating, round the view sideways (out on one side, in on the other). */
  private fly(b: Bird, dt: number, u0: number, u1: number) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.flap += dt * (9 + Math.abs(b.vy) * 0.1);
    const span = u1 - u0 + 160;
    if (b.x > u1 + 80) b.x -= span;
    if (b.x < u0 - 80) b.x += span;
  }
}

/** A small seeded random generator (mulberry32): the same scene every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const vertical = (c: CanvasRenderingContext2D, h: number, stops: [number, string][]) => {
  const g = c.createLinearGradient(0, 0, 0, h);
  for (const [at, col] of stops) g.addColorStop(at, col);
  return g;
};

/** A soft cloud of overlapping puffs, about `size` px across, its base at y. */
function cloud(c: CanvasRenderingContext2D, x: number, y: number, size: number, rnd: () => number, tint = '255,255,255') {
  const puffs = 5 + Math.floor(rnd() * 4);
  c.fillStyle = `rgba(${tint},0.92)`;
  c.beginPath();
  for (let i = 0; i < puffs; i++) {
    const u = i / (puffs - 1) - 0.5;
    const r = size * (0.16 + 0.14 * Math.sin(Math.PI * (u + 0.5)) + 0.05 * rnd());
    c.moveTo(x + u * size * 0.8 + r, y - r * 0.6);
    c.arc(x + u * size * 0.8, y - r * 0.6, r, 0, Math.PI * 2);
  }
  c.fill();
  c.fillStyle = 'rgba(160,180,205,0.18)';
  c.beginPath();
  c.ellipse(x, y - size * 0.04, size * 0.46, size * 0.07, 0, 0, Math.PI * 2);
  c.fill();
}

/** Rolling hills: a smooth band of colour from height `base` (fraction of h) down, seamless across w. */
function hills(c: CanvasRenderingContext2D, w: number, h: number, base: number, amp: number, color: string, rnd: () => number) {
  const k = 2 + Math.floor(rnd() * 3); // whole waves across: it repeats without a seam
  const ph = rnd() * Math.PI * 2;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, h);
  for (let x = 0; x <= w; x += 6) c.lineTo(x, h * base - amp * h * (0.5 + 0.5 * Math.sin((x / w) * Math.PI * 2 * k + ph)) * (0.75 + 0.25 * Math.sin((x / w) * Math.PI * 2 * (k + 2) + ph * 2)));
  c.lineTo(w, h);
  c.closePath();
  c.fill();
}

/** Clouds across a strip, repeating every w. */
function cloudStrip(c: CanvasRenderingContext2D, w: number, h: number, seed: number, count: number, top: number, spread: number, tint?: string) {
  const rnd = seeded(seed);
  for (let i = 0; i < count; i++) {
    const size = 110 + 120 * rnd();
    const [x, y] = [((i + 0.3 + 0.5 * rnd()) / count) * w, Math.max(size * 0.45, h * (top + spread * rnd()))]; // all of it inside its tile
    for (const dx of [-w, 0, w]) cloud(c, x + dx, y, size, seeded(seed * 31 + i), tint); // across the seam too
  }
}

/** A layer of a scene: its distance (null: fixed), its painter (w × h px), and the colour it runs on with below. */
interface SceneLayer {
  depth: number | null;
  paint: (c: CanvasRenderingContext2D, w: number, h: number) => void;
  below?: string;
  /** The sky itself: when the day turns (animated), the moving sky is drawn in its place. */
  sky?: boolean;
  /** Drifting (animated): units per second, sideways. */
  drift?: number;
  /** Drawn over the layer by night (animated), as bright as it is dark: lit windows. */
  glow?: (c: CanvasRenderingContext2D, w: number, h: number) => void;
}

interface SceneDef {
  name: string;
  strength: number;
  layers: SceneLayer[];
  /** Animated: whether its sky turns with the time of day, whether birds fly in it, whether it has weather. */
  cycle?: boolean;
  birds?: boolean;
  weather?: boolean;
  /** What it sounds like, each 0–1 at its fullest (birds by day, crickets and owls by night, traffic busier by day). */
  sounds?: { breeze?: number; birds?: number; crickets?: number; owls?: number; stream?: number; traffic?: number };
}

const SCENE_DEFS: Record<string, SceneDef> = {
  sky: {
    name: 'Blue sky with clouds',
    sounds: { breeze: 0.6, birds: 1, crickets: 0.7, owls: 0.3 },
    weather: true,
    strength: 0.75,
    cycle: true,
    birds: true,
    layers: [
      { depth: null, sky: true, paint: (c, w, h) => ((c.fillStyle = vertical(c, h, [[0, '#5aa5e6'], [0.55, '#a9d4f5'], [1, '#eaf6fd']])), c.fillRect(0, 0, w, h)) },
      { depth: 14, drift: 5, paint: (c, w, h) => cloudStrip(c, w, h, 7, Math.max(3, Math.round(w / 420)), 0.12, 0.25) },
      { depth: 6, drift: 9, paint: (c, w, h) => cloudStrip(c, w, h, 9, Math.max(3, Math.round(w / 380)), 0.38, 0.3) },
    ],
  },
  city: {
    name: 'City skyline',
    sounds: { breeze: 0.2, birds: 0.3, crickets: 0.2, traffic: 1 },
    weather: true,
    strength: 0.7,
    cycle: true,
    birds: true,
    layers: [
      { depth: null, sky: true, paint: (c, w, h) => ((c.fillStyle = vertical(c, h, [[0, '#8fbbe6'], [0.6, '#d9e6f2'], [1, '#f6e3c8']])), c.fillRect(0, 0, w, h)) },
      { depth: 16, drift: 6, paint: (c, w, h) => cloudStrip(c, w, h, 11, 2, 0.12, 0.12) },
      { depth: 6, paint: (c, w, h) => buildings(c, w, h, 21, '#b4c3d4', 0.42, false), below: '#b4c3d4', glow: (c, w, h) => buildings(c, w, h, 21, '#b4c3d4', 0.42, false, true) },
      { depth: 3, paint: (c, w, h) => buildings(c, w, h, 22, '#73859c', 0.55, true), below: '#73859c', glow: (c, w, h) => buildings(c, w, h, 22, '#73859c', 0.55, true, true) },
    ],
  },
  night: {
    name: 'Night sky',
    sounds: { breeze: 0.4, crickets: 1, owls: 1 },
    weather: true,
    strength: 0.55,
    layers: [
      {
        depth: null,
        paint: (c, w, h) => {
          const rnd = seeded(23);
          c.fillStyle = vertical(c, h, [[0, '#0b1633'], [0.7, '#1f3462'], [1, '#3b4f7e']]);
          c.fillRect(0, 0, w, h);
          for (let i = 0; i < (w * h) / 2600; i++) {
            c.fillStyle = `rgba(255,255,240,${0.35 + 0.65 * rnd()})`;
            c.beginPath();
            c.arc(rnd() * w, rnd() * h * 0.85, 0.4 + 1.1 * rnd() ** 3, 0, Math.PI * 2);
            c.fill();
          }
          const [mx, my, r] = [w * 0.8, h * 0.18, Math.min(w, h) * 0.05];
          const glow = c.createRadialGradient(mx, my, r, mx, my, r * 4);
          glow.addColorStop(0, 'rgba(255,250,220,0.25)');
          glow.addColorStop(1, 'rgba(255,250,220,0)');
          c.fillStyle = glow;
          c.fillRect(mx - r * 4, my - r * 4, r * 8, r * 8);
          c.fillStyle = '#f7f1d8';
          c.beginPath();
          c.arc(mx, my, r, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = 'rgba(200,190,160,0.35)';
          for (const [dx, dy, s] of [[-0.3, -0.2, 0.22], [0.25, 0.2, 0.16], [0.1, -0.35, 0.1]]) (c.beginPath(), c.arc(mx + dx * r, my + dy * r, s * r, 0, Math.PI * 2), c.fill());
        },
      },
      { depth: 4, paint: (c, w, h) => hills(c, w, h, 0.94, 0.08, '#16223f', seeded(24)), below: '#16223f' },
    ],
  },
  sunset: {
    name: 'Sunset over hills',
    sounds: { breeze: 0.5, birds: 0.6, crickets: 0.6, owls: 0.3 },
    weather: true,
    strength: 0.7,
    birds: true,
    layers: [
      {
        depth: null,
        paint: (c, w, h) => {
          c.fillStyle = vertical(c, h, [[0, '#f28a5b'], [0.45, '#ffc58f'], [0.75, '#ffe6c2'], [1, '#fff4e3']]);
          c.fillRect(0, 0, w, h);
          const [sx, sy, r] = [w * 0.62, h * 0.66, Math.min(w, h) * 0.11];
          const glow = c.createRadialGradient(sx, sy, r * 0.8, sx, sy, r * 4);
          glow.addColorStop(0, 'rgba(255,235,170,0.7)');
          glow.addColorStop(1, 'rgba(255,235,170,0)');
          c.fillStyle = glow;
          c.fillRect(0, 0, w, h);
          c.fillStyle = '#fff1c4';
          c.beginPath();
          c.arc(sx, sy, r, 0, Math.PI * 2);
          c.fill();
        },
      },
      { depth: 18, drift: 5, paint: (c, w, h) => cloudStrip(c, w, h, 5, 2, 0.22, 0.12, '255,214,190') },
      { depth: 9, paint: (c, w, h) => hills(c, w, h, 0.8, 0.1, '#d9876e', seeded(51)), below: '#d9876e' },
      { depth: 5, paint: (c, w, h) => hills(c, w, h, 0.88, 0.09, '#a8607c', seeded(52)), below: '#a8607c' },
      { depth: 2.5, paint: (c, w, h) => hills(c, w, h, 0.96, 0.07, '#6e4a72', seeded(53)), below: '#6e4a72' },
    ],
  },
  mountains: {
    name: 'Mountains',
    sounds: { breeze: 1, birds: 0.6, crickets: 0.4, owls: 0.4, stream: 0.6 },
    weather: true,
    strength: 0.7,
    cycle: true,
    birds: true,
    layers: [
      { depth: null, sky: true, paint: (c, w, h) => ((c.fillStyle = vertical(c, h, [[0, '#7fb2e0'], [0.6, '#cfe3f3'], [1, '#eef5ea']])), c.fillRect(0, 0, w, h)) },
      { depth: 20, drift: 4, paint: (c, w, h) => cloudStrip(c, w, h, 3, 2, 0.1, 0.15) },
      { depth: 10, paint: (c, w, h) => range(c, w, h, 31, '#9fb3c8', 0.3, 0.7, 0), below: '#9fb3c8' },
      { depth: 6, paint: (c, w, h) => range(c, w, h, 32, '#7a92ac', 0.42, 0.8, 1), below: '#7a92ac' },
      { depth: 4, paint: (c, w, h) => range(c, w, h, 33, '#5b7389', 0.6, 0.9, 2), below: '#5b7389' },
      { depth: 2, paint: (c, w, h) => hills(c, w, h, 0.96, 0.05, '#7fa56a', seeded(34)), below: '#7fa56a' },
    ],
  },
  blueprint: {
    name: 'Blueprint',
    strength: 0.6,
    layers: [{ depth: null, paint: (c, w, h) => grid(c, w, h, '#2a5d9c', '255,255,255', [[20, 0.1], [100, 0.22]]) }],
  },
  paper: {
    name: 'Graph paper',
    strength: 0.8,
    layers: [{ depth: null, paint: (c, w, h) => grid(c, w, h, '#fbf8ef', '110,160,140', [[10, 0.12], [50, 0.3]]) }],
  },
};

function grid(c: CanvasRenderingContext2D, w: number, h: number, fill: string, ink: string, steps: [number, number][]) {
  c.fillStyle = fill;
  c.fillRect(0, 0, w, h);
  c.lineWidth = 1;
  for (const [step, alpha] of steps) {
    c.strokeStyle = `rgba(${ink},${alpha})`;
    c.beginPath();
    for (let x = 0.5; x < w; x += step) (c.moveTo(x, 0), c.lineTo(x, h));
    for (let y = 0.5; y < h; y += step) (c.moveTo(0, y), c.lineTo(w, y));
    c.stroke();
  }
}

/** A row of buildings across w (repeating), rising from the bottom to as high as `top` (fraction of h). */
function buildings(c: CanvasRenderingContext2D, w: number, h: number, seed: number, color: string, top: number, lit: boolean, glowOnly = false) {
  // (glowOnly: just the windows lit at night, in the same places: the same random draws, nothing else painted)
  const rnd = seeded(seed);
  const night = seeded(seed + 1000); // which windows are lit at night
  for (let x = 0; x < w; ) {
    const bw = building(c, { x, w, h, color, top, lit, glowOnly, rnd, night });
    x += bw + 2 + rnd() * 10;
  }
}

/** One building at x (its width returned) with an aerial now and then, and its windows. */
function building(c: CanvasRenderingContext2D, o: { x: number; w: number; h: number; color: string; top: number; lit: boolean; glowOnly: boolean; rnd: () => number; night: () => number }): number {
  const { x, h, rnd, glowOnly } = o;
  const bw = Math.min(40 + rnd() * 70, o.w - x);
  const bh = h * (1 - o.top) * (0.35 + 0.65 * rnd());
  const y = h - bh;
  c.fillStyle = o.color;
  if (!glowOnly) c.fillRect(x, y, bw, bh);
  if (rnd() < 0.3 && !glowOnly) c.fillRect(x + bw * 0.4, y - 18, 3, 18);
  for (let wy = y + 10; wy < h - 12; wy += o.lit ? 16 : 22) for (let wx = x + 7; wx < x + bw - 10; wx += o.lit ? 13 : 17) windowAt(c, wx, wy, o);
  return bw;
}

/** A window: by day (lit buildings) bright or pale; at night (glowOnly) lit or dark. The same random draws either way. */
function windowAt(c: CanvasRenderingContext2D, wx: number, wy: number, { lit, glowOnly, rnd, night }: { lit: boolean; glowOnly: boolean; rnd: () => number; night: () => number }) {
  const day = lit ? rnd() : 1;
  if (glowOnly) {
    if (night() >= (lit ? 0.45 : 0.25)) return;
    c.fillStyle = lit ? 'rgba(255,214,120,0.95)' : 'rgba(255,220,150,0.7)';
    c.fillRect(wx, wy, lit ? 6 : 4, lit ? 8 : 5);
  } else if (lit) {
    c.fillStyle = day < 0.35 ? 'rgba(255,233,160,0.85)' : 'rgba(225,232,240,0.45)';
    c.fillRect(wx, wy, 6, 8);
  }
}

/** A mountain range across w (repeating), peaks between `top` and `low` (fractions of h), snow on the far ones. */
function range(c: CanvasRenderingContext2D, w: number, h: number, seed: number, color: string, top: number, low: number, k: number) {
  const rnd = seeded(seed);
  const peaks: [number, number][] = [];
  // (the last at least a normal gap before the next tile's first, at w: no needle-thin peak at the seam)
  for (let x = 0; x < w - 90; x += 90 + rnd() * 140) peaks.push([x, h * (top + (low - top) * rnd() * 0.6)]);
  const all = [...peaks.map(([x, y]) => [x - w, y] as [number, number]), ...peaks, ...peaks.map(([x, y]) => [x + w, y] as [number, number])]; // across the seam
  const valley = h * (low - 0.05 * k);
  // each peak's two flanks run down to the valleys halfway to its neighbours
  const flanks = all.map(([x, y], i) => ({ x, y, left: ((all[i - 1]?.[0] ?? x - 200) + x) / 2, right: (x + (all[i + 1]?.[0] ?? x + 200)) / 2 }));
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(-w, h);
  for (const f of flanks) {
    c.lineTo(f.x, f.y);
    c.lineTo(f.right, valley);
  }
  c.lineTo(2 * w, h);
  c.closePath();
  c.fill();
  if (k < 2) {
    // snow on the far ranges: a cap down each peak's own flanks (so it fits however steep the
    // peak is), its lower edge jagged and dipping into the mountain, never past its sides
    c.fillStyle = 'rgba(255,255,255,0.85)';
    const capRnd = seeded(seed + 7);
    for (const f of flanks) {
      const tall = valley - f.y;
      if (tall < 8) continue;
      const depth = Math.min(tall * 0.32, (h * 0.07) / (1 + k)); // how far down the snow reaches
      const t = depth / tall;
      const [lx, ly] = [f.x + (f.left - f.x) * t, f.y + tall * t]; // on the left flank
      const [rx, ry] = [f.x + (f.right - f.x) * t, f.y + tall * t]; // on the right flank
      // the snow line's teeth, all downwards: below the line between the flanks the mountain is
      // only wider, so they stay inside it (the middle one shallower: a notch between two teeth)
      const dip = (u: number) => depth * (u === 0.5 ? 0.06 + 0.08 * capRnd() : 0.2 + 0.3 * capRnd());
      c.beginPath();
      c.moveTo(f.x, f.y);
      c.lineTo(lx, ly);
      for (const u of [0.25, 0.5, 0.75]) c.lineTo(lx + (rx - lx) * u, ly + (ry - ly) * u + dip(u));
      c.lineTo(rx, ry);
      c.closePath();
      c.fill();
    }
  }
}

/**
 * The scenes' own space: each layer at a distance is a tile TILE_W × TILE_H units across,
 * repeating sideways, placed in the world as an image would be at that distance, centred on the
 * world's origin at a zoom of SCENE_SCALE px per metre: one unit is one pixel at that zoom.
 */
const TILE_W = 1200;
const TILE_H = 800;
const SCENE_SCALE = 170;
/** The birds' distance: in front of the far scenery, behind the near. */
const BIRD_DEPTH = 5;
/** The most canvas px across a tile is drawn with (re-drawn sharper when zoomed in, within this). */
const MAX_TILE_PX = 2400;
/**
 * A tile's resolution (canvas px per unit): about as many pixels as it covers on the screen, in
 * steps of two (so it is redrawn seldom as the view zooms), at most MAX_TILE_PX across: a tile
 * 4800 px across (61 MB) per layer would only weigh on the graphics card.
 */
const tileRes = (unit: number, dpr: number) => Math.min(MAX_TILE_PX / TILE_W, Math.max(0.5, 2 ** Math.ceil(Math.log2(Math.max(1e-3, unit * dpr) * 0.9))));

/** A scene tile at distance z, as an image layer: where it lies in the world, for layerRect. */
function sceneTile(z: number): ImageLayer {
  return { id: '', name: '', image: '', aspect: TILE_H / TILE_W, depth: z, ref: { cx: 0, cy: 0, s: SCENE_SCALE }, rect: { x: -TILE_W / 2 / SCENE_SCALE, y: TILE_H / 2 / SCENE_SCALE, w: TILE_W / SCENE_SCALE } };
}

/** The scenes: id, name, their usual strength, and how many layers deep. */
export const SCENES = Object.entries(SCENE_DEFS).map(([id, s]) => ({ id, name: s.name, strength: s.strength, layers: s.layers.length, cycle: !!s.cycle, birds: !!s.birds, weather: !!s.weather, sounds: !!s.sounds, alive: !!s.cycle || !!s.birds || !!s.weather || s.layers.some((l) => l.drift) || id === 'night' }));

/**
 * An image file for a layer, as a data URL: an SVG as it is; a picture scaled down to at most
 * `most` px across (kept in the browser and in projects, so not too big), as PNG if it may have
 * transparency to keep, else JPEG. Its shape too.
 */
export async function imageFileToDataUrl(file: File, most = 2048): Promise<{ url: string; aspect: number }> {
  const raw = await readDataUrl(file);
  const img = await loadImage(raw);
  const [w0, h0] = [img.naturalWidth || 1000, img.naturalHeight || 750];
  const k = Math.min(1, most / Math.max(w0, h0));
  // kept as it is: a drawing (SVG), or one small enough
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name) || (k === 1 && file.size < 1.5e6)) return { url: raw, aspect: h0 / w0 };
  return shrunk(img, file.type, w0 * k, h0 * k);
}

function readDataUrl(file: File): Promise<string> {
  return new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error(`could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

/** An image redrawn at w × h: as a PNG if it may have transparency (PNG, WebP, GIF), else a JPEG. */
function shrunk(img: HTMLImageElement, type: string, w: number, h: number): { url: string; aspect: number } {
  const cv = document.createElement('canvas');
  [cv.width, cv.height] = [Math.round(w), Math.round(h)];
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  const png = ['image/png', 'image/webp', 'image/gif'].includes(type);
  return { url: cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86), aspect: cv.height / cv.width };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('not an image this browser can show'));
    img.src = url;
  });
}

/** Where a layer is on a w × h screen in view v (CSS px): its top-left corner and size. */
export function layerRect(l: ImageLayer, v: View, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const [cx, cy] = toWorld(v, [w / 2, h / 2]);
  const z = l.depth ?? Infinity;
  const far = !Number.isFinite(z);
  const k = l.ref.s * (far ? 1 : (v.scale / l.ref.s) ** (1 / z)); // px per metre of the layer
  const [sx, sy] = far ? [0, 0] : [((cx - l.ref.cx) * v.scale) / z, ((cy - l.ref.cy) * v.scale) / z];
  return { x: w / 2 + (l.rect.x - l.ref.cx) * k - sx, y: h / 2 - (l.rect.y - l.ref.cy) * k + sy, w: l.rect.w * k, h: l.rect.w * l.aspect * k };
}

/** Put a layer at screen rectangle r (its shape kept) in view v: placed afresh, from this view. */
export function placeLayer(l: ImageLayer, r: { x: number; y: number; w: number }, v: View, w: number, h: number) {
  const [cx, cy] = toWorld(v, [w / 2, h / 2]);
  const s = v.scale;
  l.ref = { cx, cy, s };
  l.rect = { x: cx + (r.x - w / 2) / s, y: cy - (r.y - h / 2) / s, w: Math.max(r.w, 4) / s };
}

/** A layer as drawn: its distance, its place among those at that distance, and how it paints (ui/painter.ts). */
type Item = { depth: number; k: number; run: (p: Painter) => void };

/**
 * The weather's clouds: a ceiling of grey cloud across the top of the tile, its underside ragged
 * with heavy clouds hanging from it, all one shape in one shading (no seams): paler above,
 * darker beneath.
 */
function overcast(c: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const rnd = seeded(seed);
  const base = h * 0.14;
  c.fillStyle = vertical(c, h, [[0, 'rgb(152,160,172)'], [0.14, 'rgb(136,144,158)'], [0.3, 'rgb(98,106,120)'], [1, 'rgb(98,106,120)']]);
  c.beginPath();
  c.rect(0, 0, w, base);
  const count = Math.max(7, Math.round(w / 120));
  for (let i = 0; i < count; i++) {
    const size = 130 + 160 * rnd();
    const x = ((i + rnd()) / count) * w;
    const y = base + h * 0.13 * rnd();
    const puffs = 6 + Math.floor(rnd() * 4);
    const shape = Array.from({ length: puffs }, (_, k) => {
      const u = k / (puffs - 1) - 0.5;
      return [u * size * 0.85, size * (0.15 + 0.13 * Math.sin(Math.PI * (u + 0.5)) + 0.05 * rnd())] as const;
    });
    for (const dx of [-w, 0, w]) {
      for (const [ux, r] of shape) (c.moveTo(x + dx + ux + r, y - r * 0.55), c.arc(x + dx + ux, y - r * 0.55, r, 0, Math.PI * 2));
      c.rect(x + dx - size * 0.42, 0, size * 0.84, y - size * 0.2); // (hanging from the ceiling)
    }
  }
  c.fill();
}

/** What a frame of the background is drawn with (Backdrop.frame). */
interface Frame {
  w: number;
  h: number;
  v: View;
  /** Time since the last frame (s, at most 0.05), and now (s). */
  dt: number;
  secs: number;
  dpr: number;
  sceneId: string;
  scene: SceneDef | undefined;
  /** Whether it moves; whether its sky turns with the time of day. */
  anim: boolean;
  turning: boolean;
  hour: number;
  dark: number;
  warm: number;
  /** Whether weather is falling or clouding it now. */
  wet: boolean;
  lightOf: (cloud: boolean) => Light | null;
}

/** How quiet the weather makes birds and crickets, 1 (as ever) to 0: they fall quiet in the rain, hail and snow. */
function hushOf(wx: WeatherLevels | null): number {
  return wx ? Math.max(0, 1 - 1.6 * (wx.rain + wx.hail) - 1.2 * wx.snow) : 1;
}

/** The weather heard: rain, hail, and the wind under the clouds; none without weather. */
function weatherSounds(wx: WeatherLevels | null): Pick<Soundscape, 'rain' | 'hail' | 'wind'> {
  if (!wx) return { rain: 0, hail: 0, wind: 0 };
  return { rain: wx.rain, hail: wx.hail, wind: Math.max(0, wx.wind - 0.15) * wx.cover };
}

/** Where the weather goes among the layers (distances): its clouds, the bolt, and the rain, hail and snow far and near. */
const WEATHER_DEPTH = { highCloud: 18, lowCloud: 8, bolt: 13, farFall: 7, nearFall: 1.6 };

/** The background as drawn: its state, its images once loaded, and each scene's layers drawn once per window size. */
export class Backdrop {
  state: BackgroundState = { ...NO_BACKGROUND };
  private images = new Map<string, HTMLImageElement>();
  private cache = new Map<string, HTMLCanvasElement>();
  private painter2d: Painter2D | null = null;
  /** The time of day: what it was at `at` (ms), running on at the day's length. */
  private clock = { at: performance.now(), hour: DEFAULT_ANIM.hour, dayLength: DEFAULT_ANIM.dayLength };
  private flock = new Flock();
  private lastDraw = performance.now();
  private meteor: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
  private meteorClock = 3;
  /** The weather (ui/weather.ts), stepped as it is drawn. */
  readonly weather = new Weather();

  /** Set the background (images load in the background; until then they do not show). */
  set(state: BackgroundState) {
    const anim = { ...DEFAULT_ANIM, ...state.anim };
    // a new time of day, or day length: the clock starts from it
    if (anim.hour !== this.state.anim?.hour || anim.dayLength !== this.clock.dayLength || !this.state.anim) this.clock = { at: performance.now(), hour: anim.hour, dayLength: anim.dayLength };
    this.state = { ...state, anim, layers: state.layers.map((l) => ({ ...l, ref: { ...l.ref }, rect: { ...l.rect } })) };
    for (const l of this.state.layers) {
      const fix = (img: HTMLImageElement) => {
        // a layer whose shape was not known (an older save): from the image itself
        if (!(l.aspect > 0) && img.naturalWidth) l.aspect = img.naturalHeight / img.naturalWidth;
      };
      const have = this.images.get(l.image);
      if (have) fix(have);
      else
        loadImage(l.image).then(
          (img) => {
            this.images.set(l.image, img);
            fix(img);
          },
          () => {},
        );
    }
  }

  get name(): string {
    const s = this.state;
    if (s.kind === 'custom') {
      const base = SCENE_DEFS[s.base]?.name;
      const n = s.layers.length;
      return `custom: ${[base, n && `${n} image${n === 1 ? '' : 's'}`].filter(Boolean).join(' + ') || 'empty'}`;
    }
    return s.kind === 'none' ? '' : (SCENE_DEFS[s.kind]?.name ?? '');
  }

  /**
   * A scene layer drawn: a fixed one at the screen's size; one at a distance as its tile in the
   * scene's own space (TILE_W × TILE_H units) at `res` canvas px per unit.
   */
  private sceneCanvas(id: string, i: number, w: number, h: number, res: number, painter?: SceneLayer['paint']): HTMLCanvasElement {
    const key = `${id}:${i}:${w}x${h}@${res}`;
    let cv = this.cache.get(key);
    if (cv) return cv;
    if (this.cache.size > 40) this.cache.clear();
    cv = document.createElement('canvas');
    [cv.width, cv.height] = [Math.round(w * res), Math.round(h * res)];
    const c = cv.getContext('2d')!;
    c.scale(res, res);
    (painter ?? SCENE_DEFS[id].layers[i].paint)(c, w, h);
    this.cache.set(key, cv);
    return cv;
  }

  /** Draw it with a 2D canvas, over the page already there (where there is no WebGL). */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, v: View) {
    if (!this.painter2d || (this.painter2d as unknown as { ctx: CanvasRenderingContext2D }).ctx !== ctx) this.painter2d = new Painter2D(ctx);
    this.render(this.painter2d, w, h, v);
  }

  /** Draw it with WebGL (ui/backdropgl.ts), the page and all, on its own canvas behind the drawing. */
  drawGL(gp: GLPainter, w: number, h: number, v: View) {
    const t = v.rot ? turnedArea(v, w, h) : null; // (a turned view: the area that covers it, turned)
    gp.setTurn(t && { turn: -v.rot!, w, h });
    if (!this.render(gp, t?.size ?? w, t?.size ?? h, t?.view ?? v)) gp.clearPage();
  }

  /**
   * Paint it (w × h CSS px), for view v, living if animated: every layer in one list sorted by
   * distance and painted far to near, so a nearer one always covers a farther one. The list
   * holds the sky (∞: when the day turns, its colours, stars, the sun or moon and shooting
   * stars), the scene's layers, the user's images, the birds (at BIRD_DEPTH) and the weather;
   * at the same distance, the sky first, then the scene's layers in their order, the birds, the
   * images (the first in the editor's list last, on top: as it picks and lists them). Each piece
   * of scenery is lit on its own (warm at dawn and dusk, greyed by the weather, white with lying
   * snow, dark at night, and its windows lit over that), so the lighting keeps the order.
   * Whether there was anything to paint.
   */
  private render(p: Painter, w: number, h: number, v: View): boolean {
    const f = this.frame(w, h, v);
    const items: Item[] = [];
    this.skyItems(f, items);
    this.sceneryItems(f, items);
    this.birdItems(f, items);
    if (f.wet) this.weatherItems(items, v, w, h, f.dt, f.dark);
    this.imageItems(f, items);
    if (!items.length) return false;
    p.begin(w, h); // the layers at full strength, then the whole at its strength
    items.sort((x, y) => y.depth - x.depth || x.k - y.k);
    for (const it of items) it.run(p);
    // lightning: a flash over everything
    if (f.wet && this.weather.flash > 0.01) p.fill([232, 238, 255, 1], 0.28 * this.weather.flash);
    p.end(this.state.opacity);
    return true;
  }

  /** A turning sky (and its shooting stars moving on); the night scene's own twinkling and shooting stars, just in front of it. */
  private skyItems(f: Frame, items: Item[]) {
    if (f.turning) items.push(this.skyItem(f));
    if (f.anim && f.dark > 0.3) this.stepMeteor(f.w, f.h, f.dt);
    if (f.anim && !f.turning && f.dark > 0.3) items.push({ depth: Infinity, k: 0.5, run: (q) => q.shapes((b) => this.nightSky(b, f.w, f.h, f.dark)) });
  }

  /** What this frame is drawn with: the time passed, the scene, the time of day, the weather (stepped on), the light. */
  private frame(w: number, h: number, v: View): Frame {
    const s = this.state;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.lastDraw) / 1000));
    this.lastDraw = now;
    const sceneId = s.kind === 'custom' ? s.base : s.kind;
    const scene = SCENE_DEFS[sceneId];
    const anim = s.anim.on && !!scene;
    const turning = anim && !!scene?.cycle; // its sky follows the time of day
    const hour = this.hour;
    const dark = turning ? darkness(hour) : sceneId === 'night' ? 1 : 0;
    const warm = turning ? warmth(hour) : 0;
    const wet = this.stepWeather(anim && !!scene?.weather, dt);
    return { w, h, v, dt, secs: now / 1000, dpr: window.devicePixelRatio || 1, sceneId, scene, anim, turning, hour, dark, warm, wet, lightOf: this.lighting(turning, wet, warm, dark) };
  }

  /** The weather stepped on where the scene has it and moves (else cleared); whether there is weather now. */
  private stepWeather(on: boolean, dt: number): boolean {
    if (on) this.weather.step(dt, this.state.anim.weather);
    else this.weather.clear();
    return on && this.weather.active;
  }

  /** The light the scenery is in (null: as it is): the time of day, the weather, lying snow (none on clouds). */
  private lighting(turning: boolean, wet: boolean, warm: number, dark: number): (cloud: boolean) => Light | null {
    const wx = this.weather;
    return (cloud) => (turning || wet ? { warm, gloom: wet ? wx.now.gloom : 0, cloud: cloud && wet ? wx.now.cover : 0, snow: !cloud && wet ? wx.settled : 0, dark } : null);
  }

  /** The sky itself, then (in front) its stars, the sun or moon, shooting stars. */
  private skyItem(f: Frame): Item {
    const { w, h, hour, dark } = f;
    return {
      depth: Infinity,
      k: -1,
      run: (p) => {
        const [top, mid, low] = skyAt(hour).map(rgbOf);
        p.fill([[0, top], [0.55, mid], [1, low]]);
        if (dark > 0.02) p.screen(this.starCanvas(w, h), { alpha: dark });
        p.shapes((b) => {
          this.sunMoon(b, w, h, hour);
          if (dark > 0.3) this.nightSky(b, w, h, dark);
        });
      },
    };
  }

  /** The scene's layers, each at its distance (its sky left out under a turning sky). */
  private sceneryItems(f: Frame, items: Item[]) {
    f.scene?.layers.forEach((layer, i) => {
      if (f.turning && layer.sky) return; // the moving sky above stands in for it
      const z = layer.depth ?? Infinity;
      if (Number.isFinite(z)) items.push(this.tileItem(f, layer, i, z));
      else items.push({ depth: z, k: i, run: (p) => p.screen(this.sceneCanvas(f.sceneId, i, f.w, f.h, f.dpr)) }); // infinitely far: the screen
    });
  }

  /**
   * A scene layer at distance z, in the scene's own space: its tile placed in the world like an
   * image at that distance (so it pans by 1/z and zooms by (s/s₀)^(1/z)), repeating across, its
   * ground running on below; drifting if it does, lit, its windows glowing by night.
   */
  private tileItem(f: Frame, layer: SceneLayer, i: number, z: number): Item {
    const r = layerRect(sceneTile(z), f.v, f.w, f.h);
    const unit = r.w / TILE_W;
    if (f.anim && layer.drift) r.x += ((f.secs * layer.drift) % TILE_W) * unit; // drifting along
    const res = tileRes(unit, f.dpr);
    const glows = f.anim && !!layer.glow && f.dark > 0.02;
    return {
      depth: z,
      k: i,
      run: (p) =>
        p.tile(this.sceneCanvas(f.sceneId, i, TILE_W, TILE_H, res), r.x, r.y, r.w, r.h, {
          below: layer.below ? rgbOf(layer.below) : null,
          light: f.lightOf(!!layer.drift), // (the scene's clouds: greyed as the sky clouds over)
          // lit windows: over its darkening, as bright as it is dark (and under anything nearer)
          glow: glows ? { src: this.sceneCanvas(f.sceneId, -1 - i, TILE_W, TILE_H, res, layer.glow), amount: f.dark } : null,
        }),
    };
  }

  /** Birds by day, flying at their distance in the scene's space (sheltering from the rain, hail and snow). */
  private birdItems(f: Frame, items: Item[]) {
    const n = this.weather.now;
    const shelter = f.wet ? Math.min(1, 1.6 * (n.rain + n.hail) + 1.1 * n.snow) : 0;
    if (!f.anim || !f.scene?.birds || !this.state.anim.birds || f.dark >= 0.9 || shelter >= 0.98) return;
    const birds = this.stepBirds(f.v, f.w, f.h, f.dt);
    const ink: RGBA = [38, 42, 52, 0.85 * (1 - f.dark) * (1 - shelter)];
    items.push({ depth: BIRD_DEPTH, k: 1000, run: (p) => p.shapes((b) => birds.forEach((l) => b.line(l.pts, l.width, ink))) });
  }

  /** A custom background's images, each at its distance, in the scenery's light (the first in the editor's list on top at its distance). */
  private imageItems(f: Frame, items: Item[]) {
    const s = this.state;
    if (s.kind !== 'custom') return;
    s.layers.forEach((l, n) => {
      const img = this.images.get(l.image);
      if (!img) return;
      items.push({
        depth: l.depth ?? Infinity,
        k: 2000 + (s.layers.length - 1 - n),
        run: (p) => {
          const r = layerRect(l, f.v, f.w, f.h);
          p.image(img, r.x, r.y, r.w, r.h, { light: f.lightOf(false) });
        },
      });
    });
  }

  /**
   * The weather's layers, each at its distance: the overcast sky (in front of the sky, hiding the
   * sun and stars) and the sky lit by lightning behind the scenery, the clouds high and low
   * (drifting with the wind, lit like the scenery), the bolt, and the rain, hail and snow far and near.
   */
  private weatherItems(items: Item[], v: View, w: number, h: number, dt: number, dark: number) {
    const wx = this.weather;
    const n = wx.now;
    const dpr = window.devicePixelRatio || 1;
    items.push({
      depth: Infinity,
      k: 0.6,
      run: (p) => {
        // the sky clouded over: grey by day, near black by night, darker as the storm is
        const day = mix('#9aa4b0', '#59626e', Math.min(1, n.gloom * 1.3));
        p.fill(rgbOf(mix(day, '#151a24', dark)), Math.min(1, n.cover));
        // lightning lights the clouds from within: brightest high up
        if (wx.flash > 0.01) p.fill([[0, [225, 232, 255, 0.75 * wx.flash]], [1, [225, 232, 255, 0.25 * wx.flash]]]);
      },
    });
    const place = (z: number) => {
      const r = layerRect(sceneTile(z), v, w, h);
      return { r, unit: r.w / TILE_W };
    };
    const lightOf = (): Light => ({ warm: 0, gloom: n.gloom, cloud: 0, snow: 0, dark });
    ([[WEATHER_DEPTH.highCloud, 0.6, 61], [WEATHER_DEPTH.lowCloud, 1, 63]] as const).forEach(([z, speed, seed]) => {
      const { r, unit } = place(z);
      r.x += ((wx.drift * speed) % TILE_W) * unit;
      const res = tileRes(unit, dpr);
      const alpha = Math.min(1, 1.15 * n.cover * (z === WEATHER_DEPTH.lowCloud ? Math.max(0, n.cover - 0.4) / 0.6 : 1));
      items.push({
        depth: z,
        k: 900,
        // (above the tile: the ceiling carries on)
        run: (p) => p.tile(this.sceneCanvas('weather', seed, TILE_W, TILE_H, res, (cc, tw, th) => overcast(cc, tw, th, seed)), r.x, r.y, r.w, r.h, { alpha, above: [150, 158, 170, 1], light: lightOf() }),
      });
    });
    if (wx.bolt) {
      const { r, unit } = place(WEATHER_DEPTH.bolt);
      const lines = wx.boltLines(r.x, r.y, unit, -r.x / unit, (w - r.x) / unit);
      if (lines.length) items.push({ depth: WEATHER_DEPTH.bolt, k: 900, run: (p) => p.shapes((b) => lines.forEach((l) => b.line(l.pts, l.width, l.color))) });
    }
    if (n.rain > 0.01 || n.hail > 0.01 || n.snow > 0.01)
      for (const near of [false, true]) {
        const z = near ? WEATHER_DEPTH.nearFall : WEATHER_DEPTH.farFall;
        const { r, unit } = place(z);
        const falls = wx.falls(w, h, r.x, r.y, unit, near, dt, dark);
        items.push({ depth: z, k: 950, run: (p) => falls.forEach((f) => p.fall(f)) });
      }
  }

  /** The sun by day and the moon by night, each along its arc across the sky (with a glow). */
  private sunMoon(b: ShapeBatch, w: number, h: number, hour: number) {
    const H = ((hour % 24) + 24) % 24;
    const arc = (t: number) => [w * (0.08 + 0.84 * t), h * 0.78 - Math.sin(Math.PI * t) * h * 0.62] as const;
    const sunT = (H - 5.6) / 13.4; // up from 5:36 to 19:00
    if (sunT > 0 && sunT < 1) {
      const [x, y] = arc(sunT);
      const r = Math.min(w, h) * 0.045;
      const low = 1 - Math.sin(Math.PI * sunT); // redder near the horizon
      b.disc(x, y, r, [255, 244 - 70 * low, 200 - 110 * low, 1]);
      b.glow(x, y, r * 0.6, r * 5, [255, 230 - 60 * low, 160 - 80 * low, 0.55]);
    }
    const moonT = ((H - 18.6 + 24) % 24) / 11.4; // up from 18:36 to 6:00
    if (moonT > 0 && moonT < 1) {
      const [x, y] = arc(moonT);
      const r = Math.min(w, h) * 0.035;
      b.disc(x, y, r, [244, 239, 214, 1]);
      b.glow(x, y, r, r * 4, [255, 250, 220, 0.22]);
    }
  }

  /** The stars of a turning sky, drawn once per screen size (shown as dark as it is). */
  private starCanvas(w: number, h: number): HTMLCanvasElement {
    const dpr = window.devicePixelRatio || 1;
    const key = `stars:${w}x${h}@${dpr}`;
    let cv = this.cache.get(key);
    if (cv) return cv;
    cv = document.createElement('canvas');
    [cv.width, cv.height] = [Math.round(w * dpr), Math.round(h * dpr)];
    const c = cv.getContext('2d')!;
    c.scale(dpr, dpr);
    const rnd = seeded(29);
    for (let i = 0; i < (w * h) / 2400; i++) {
      c.fillStyle = `rgba(255,255,240,${0.35 + 0.65 * rnd()})`;
      c.beginPath();
      c.arc(rnd() * w, rnd() * h * 0.8, 0.4 + 1.1 * rnd() ** 3, 0, Math.PI * 2);
      c.fill();
    }
    this.cache.set(key, cv);
    return cv;
  }

  /** Shooting stars: one every few seconds, a streak across the upper sky. */
  private stepMeteor(w: number, h: number, dt: number) {
    this.meteorClock -= dt;
    if (this.meteorClock <= 0 && !this.meteor) {
      this.meteor = { x: Math.random() * w * 0.8 + w * 0.1, y: Math.random() * h * 0.3, vx: (Math.random() < 0.5 ? -1 : 1) * (500 + Math.random() * 300), vy: 180 + Math.random() * 120, life: 0.9 };
      this.meteorClock = 4 + Math.random() * 8;
    }
    const m = this.meteor;
    if (!m) return;
    m.life -= dt;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    if (m.life <= 0) this.meteor = null;
  }

  /** Twinkling stars (over the still ones) and the shooting star, if one is crossing (screen space, as the night sky). */
  private nightSky(b: ShapeBatch, w: number, h: number, dark: number) {
    const t = performance.now() / 1000;
    const rnd = seeded(41);
    for (let i = 0; i < 40; i++) {
      const [x, y, f, ph] = [rnd() * w, rnd() * h * 0.6, 1 + rnd() * 3, rnd() * 6.28];
      const a = dark * (0.5 + 0.5 * Math.sin(t * f + ph)) ** 3;
      if (a >= 0.05) b.disc(x, y, 1.6, [255, 255, 235, a]);
    }
    const m = this.meteor;
    if (m) {
      const a = Math.max(0, m.life / 0.9) * dark;
      b.line([[m.x, m.y], [m.x - m.vx * 0.18, m.y - m.vy * 0.18]], 2, [255, 255, 240, a], [255, 255, 240, 0]);
    }
  }

  /** The flock stepped on, at its distance (BIRD_DEPTH) in the scene's space: each bird's wings as a line, beating as it flies. */
  private stepBirds(v: View, w: number, h: number, dt: number): { pts: [number, number][]; width: number }[] {
    const r = layerRect(sceneTile(BIRD_DEPTH), v, w, h);
    const unit = r.w / TILE_W;
    // the units in view across, and the sky's band of the tile
    const [u0, u1] = [(0 - r.x) / unit, (w - r.x) / unit];
    if (!this.flock.birds.length || this.flock.birds.every((b) => b.x < u0 - 400 || b.x > u1 + 400)) this.flock.spawn(16, u0, u1);
    this.flock.step(dt, u0, u1, TILE_H * 0.1, TILE_H * 0.42);
    const width = Math.max(1, 1.6 * unit);
    // each bird's line, filled in place every frame (no garbage): a quadratic curve for each wing,
    // 6 points for the left (tip to body) and 5 more for the right (body to tip)
    const B = this.flock.birds;
    while (this.birdLines.length < B.length) this.birdLines.push({ pts: Array.from({ length: 11 }, () => [0, 0] as [number, number]), width });
    this.birdLines.length = B.length;
    const curve = (pts: [number, number][], at: number, ax: number, ay: number, cx: number, cy: number, ex: number, ey: number, from: number) => {
      for (let k = from; k <= 5; k++) {
        const t = k / 5;
        const p = pts[at + k - from];
        p[0] = (1 - t) ** 2 * ax + 2 * (1 - t) * t * cx + t * t * ex;
        p[1] = (1 - t) ** 2 * ay + 2 * (1 - t) * t * cy + t * t * ey;
      }
    };
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      const line = this.birdLines[i];
      const x = r.x + b.x * unit;
      const y = r.y + b.y * unit;
      const span = 8 * b.size * unit;
      const lift = Math.sin(b.flap) * span * 0.55; // wings up and down
      const dir = Math.sign(b.vx) || 1;
      const bodyX = x + dir * span * 0.08;
      curve(line.pts, 0, x - span, y - lift, x - span * 0.45, y - lift * 0.2 - span * 0.15, bodyX, y, 0);
      curve(line.pts, 6, bodyX, y, x + span * 0.45, y - lift * 0.2 - span * 0.15, x + span, y - lift, 1);
      line.width = width;
    }
    return this.birdLines;
  }

  /** The birds' lines, kept from frame to frame and refilled (see stepBirds). */
  private readonly birdLines: { pts: [number, number][]; width: number }[] = [];

  /**
   * What the background sounds like now: its scene's sounds by the time of day (birds singing by
   * day and loudest at dawn, crickets and owls by night, traffic quieter at night), hushed by the
   * weather (birds and crickets fall quiet in the rain, hail and snow), and the weather's own. Null
   * if it has none (no scene, or one without sounds, or still).
   */
  get soundscape(): Soundscape | null {
    const s = this.state;
    const id = s.kind === 'custom' ? s.base : s.kind;
    const scene = SCENE_DEFS[id];
    if (!scene?.sounds || !s.anim.on) return null;
    const { day, dawn } = this.daylight(id, !!scene.cycle);
    const wx = scene.weather ? this.weather.now : null;
    const so = scene.sounds;
    const creatures = (level: number | undefined, when: number, after = 1) => (level ?? 0) * when * hushOf(wx) * after;
    return {
      ...weatherSounds(wx),
      breeze: so.breeze ?? 0,
      birds: creatures(so.birds, (s.anim.birds ? 1 : 0) * Math.min(1, day * (0.7 + 0.6 * dawn))),
      crickets: creatures(so.crickets, 1 - day, wx ? 1 - Math.min(1, wx.snow * 2) : 1),
      owls: creatures(so.owls, 1 - day),
      stream: so.stream ?? 0,
      traffic: (so.traffic ?? 0) * (0.4 + 0.6 * day),
    };
  }

  /** How much it is day (the night scene: night; the sunset: dusk), and the dawn chorus (for a turning sky). */
  private daylight(id: string, turning: boolean): { day: number; dawn: number } {
    if (!turning) return { day: id === 'night' ? 0 : id === 'sunset' ? 0.5 : 1, dawn: 0 };
    const hour = this.hour;
    return { day: 1 - darkness(hour), dawn: Math.exp(-(((hour - 6.6) / 1.1) ** 2)) };
  }

  /** The time of day now (hours, 0–24). */
  get hour(): number {
    const a = this.state.anim;
    const passed = a.on && a.dayLength > 0 ? ((performance.now() - this.clock.at) / 1000 / a.dayLength) * 24 : 0;
    return (((this.clock.hour + passed) % 24) + 24) % 24;
  }
}
