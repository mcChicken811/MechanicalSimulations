/**
 * What the background is drawn with: a few operations that say what to draw, not how, so the
 * same background draws through WebGL (ui/backdropgl.ts: fast, everything on the graphics card)
 * or, where there is no WebGL, through a 2D canvas (Painter2D, here).
 *
 *  - fill: the whole screen in a colour, or in colours top to bottom;
 *  - tile: a picture repeating across (a scene's layer), a colour carrying on above and below;
 *  - screen: a picture fixed on the screen (the stars, a fixed sky);
 *  - image: a picture in a rectangle (the user's images);
 *  - shapes: discs, glows and lines (the sun and moon, twinkling stars, birds, lightning);
 *  - fall: rain, hail or snow, each drop placed by its own seed.
 * Pictures can be lit (`Light`): warmed at dawn and dusk, greyed by the weather, whitened by
 * lying snow, darkened at night, and lit windows over that, as if each were painted apart.
 * Colours are [r, g, b, a], 0–255 and alpha 0–1.
 *
 * @module
 */
export type RGBA = [number, number, number, number];
/** A picture: a canvas or an image, drawn once and kept (as a texture, in WebGL). */
export type Source = HTMLCanvasElement | HTMLImageElement;

/** How a picture is lit: each tint's strength, 0–1 (0 throughout: as it is). */
export interface Light {
  /** Dawn's and dusk's warm light. */
  warm: number;
  /** The weather's grey. */
  gloom: number;
  /** Clouds greyed as the sky clouds over. */
  cloud: number;
  /** Snow lying on it. */
  snow: number;
  /** Night. */
  dark: number;
}
export const NO_LIGHT: Light = { warm: 0, gloom: 0, cloud: 0, snow: 0, dark: 0 };
export const isLit = (l?: Light | null): l is Light => !!l && (l.warm > 0.004 || l.gloom > 0.004 || l.cloud > 0.004 || l.snow > 0.004 || l.dark > 0.004);
/** The tints, and how strongly each goes over at full strength (as `source-atop` fills in turn). */
export const TINTS: { key: keyof Light; color: RGBA; most: number }[] = [
  { key: 'warm', color: [255, 128, 70, 1], most: 0.2 },
  { key: 'gloom', color: [58, 66, 80, 1], most: 0.5 },
  { key: 'cloud', color: [112, 120, 134, 1], most: 0.7 },
  { key: 'snow', color: [238, 242, 248, 1], most: 0.55 },
  { key: 'dark', color: [14, 22, 58, 1], most: 0.62 },
];

export interface TileOpts {
  /** The colour it carries on in below its tile (the ground), and above (a ceiling of cloud). */
  below?: RGBA | null;
  above?: RGBA | null;
  alpha?: number;
  light?: Light | null;
  /** Lit windows: a picture over it (after its lighting), as strong as `amount`. */
  glow?: { src: Source; amount: number } | null;
}

/** Rain, hail or snow at one distance, as ui/weather.ts works it out each frame. */
export interface FallParams {
  kind: 'rain' | 'hail' | 'snow';
  count: number;
  /** The drops' own seed (the same drops every frame). */
  seed: number;
  /** The area they wrap round (px), and how far it reaches past the screen's left and top. */
  W: number;
  H: number;
  shiftX: number;
  shiftY: number;
  /** How far they have fallen and drifted (px), and where their layer is (it pans with its distance). */
  fx: number;
  fy: number;
  ox: number;
  oy: number;
  /** Each drop's own speed: kMin + kSpan × its random. */
  kMin: number;
  kSpan: number;
  /** Rain: a streak `len` long, sideways `slant` per down, `lw` wide. */
  len: number;
  slant: number;
  lw: number;
  /** Hail and snow: a disc r × (rA + rB × k), swaying amp × sin(t × (fb + fs × random) + phase). */
  r: number;
  rA: number;
  rB: number;
  amp: number;
  fb: number;
  fs: number;
  t: number;
  color: RGBA;
}

/** Shapes, drawn together. */
export interface ShapeBatch {
  disc(x: number, y: number, r: number, c: RGBA): void;
  /** A soft glow: `c` within r0, fading to nothing at r1. */
  glow(x: number, y: number, r0: number, r1: number, c: RGBA): void;
  /** A line through the points, `width` wide, its colour going from c to c1 along it. */
  line(pts: [number, number][], width: number, c: RGBA, c1?: RGBA): void;
}

export interface Painter {
  /** Start a frame w × h (CSS px): cleared, to draw the layers on. */
  begin(w: number, h: number): void;
  /** Finish it: the layers put on the page at `opacity`. */
  end(opacity: number): void;
  fill(c: RGBA | [number, RGBA][], alpha?: number): void;
  tile(src: Source, x0: number, y: number, tw: number, th: number, o?: TileOpts): void;
  screen(src: Source, o?: { alpha?: number; light?: Light | null }): void;
  image(src: Source, x: number, y: number, w: number, h: number, o?: { light?: Light | null }): void;
  shapes(draw: (b: ShapeBatch) => void): void;
  fall(f: FallParams): void;
}

export const rgba = (c: RGBA, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${+(c[3] * a).toFixed(4)})`;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** A small seeded random generator (mulberry32): the same drops in the same places every frame. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The background through a 2D canvas (where there is no WebGL): the layers put together on a
 * canvas of their own, each lit picture lit on a second canvas before it goes in its place, then
 * the whole on the page at its strength. Correct, but every lit picture costs two copies of the
 * screen: slow with many lit layers (the weather lights them all).
 */
export class Painter2D implements Painter {
  private layered: HTMLCanvasElement | null = null;
  private apart: HTMLCanvasElement | null = null;
  private out!: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  constructor(private ctx: CanvasRenderingContext2D) {}

  /** A canvas the screen's size, cleared (sharp at its pixel density). */
  private canvas(which: 'layered' | 'apart'): CanvasRenderingContext2D {
    const dpr = window.devicePixelRatio || 1;
    const cv = (this[which] ??= document.createElement('canvas'));
    if (cv.width !== Math.round(this.w * dpr) || cv.height !== Math.round(this.h * dpr)) [cv.width, cv.height] = [Math.round(this.w * dpr), Math.round(this.h * dpr)];
    const c = cv.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    return c;
  }

  begin(w: number, h: number) {
    [this.w, this.h] = [w, h];
    this.out = this.canvas('layered');
  }

  end(opacity: number) {
    this.ctx.save();
    this.ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
    this.ctx.drawImage(this.out.canvas, 0, 0, this.w, this.h);
    this.ctx.restore();
  }

  /** Draw with `paint` on the layers, or (lit) apart: tinted where it is, its windows over that, then in its place. */
  private lit(light: Light | null | undefined, paint: (c: CanvasRenderingContext2D) => void, glow?: (c: CanvasRenderingContext2D) => void) {
    if (!isLit(light)) {
      paint(this.out);
      glow?.(this.out);
      return;
    }
    const sc = this.canvas('apart');
    paint(sc);
    sc.save();
    sc.globalCompositeOperation = 'source-atop';
    for (const t of TINTS) if (light[t.key] > 0.004) (sc.fillStyle = rgba(t.color, t.most * light[t.key])), sc.fillRect(0, 0, this.w, this.h);
    sc.restore();
    glow?.(sc);
    this.out.drawImage(sc.canvas, 0, 0, this.w, this.h);
  }

  fill(c: RGBA | [number, RGBA][], alpha = 1) {
    const o = this.out;
    if (typeof c[0] === 'number') o.fillStyle = rgba(c as RGBA, alpha);
    else {
      const g = o.createLinearGradient(0, 0, 0, this.h);
      for (const [at, col] of c as [number, RGBA][]) g.addColorStop(at, rgba(col, alpha));
      o.fillStyle = g;
    }
    o.fillRect(0, 0, this.w, this.h);
  }

  tile(src: Source, x0: number, y: number, tw: number, th: number, o: TileOpts = {}) {
    const first = x0 - Math.ceil(x0 / tw) * tw;
    const tiles = (c: CanvasRenderingContext2D, s: Source) => {
      for (let x = first; x < this.w; x += tw) c.drawImage(s, x, y, tw + 0.6, th); // (a hair over: no seams)
    };
    this.lit(
      o.light,
      (c) => {
        c.globalAlpha = o.alpha ?? 1;
        tiles(c, src);
        if (o.below && y + th < this.h) (c.fillStyle = rgba(o.below)), c.fillRect(0, y + th - 0.5, this.w, this.h - (y + th) + 0.5);
        if (o.above && y > 0) (c.fillStyle = rgba(o.above)), c.fillRect(0, 0, this.w, y + 0.5);
        c.globalAlpha = 1;
      },
      o.glow && o.glow.amount > 0.004
        ? (c) => {
            c.globalAlpha = o.glow!.amount;
            tiles(c, o.glow!.src);
            c.globalAlpha = 1;
          }
        : undefined,
    );
  }

  screen(src: Source, o: { alpha?: number; light?: Light | null } = {}) {
    this.lit(o.light, (c) => {
      c.globalAlpha = o.alpha ?? 1;
      c.drawImage(src, 0, 0, this.w, this.h);
      c.globalAlpha = 1;
    });
  }

  image(src: Source, x: number, y: number, w: number, h: number, o: { light?: Light | null } = {}) {
    this.lit(o.light, (c) => {
      c.imageSmoothingQuality = 'high';
      c.drawImage(src, x, y, w, h);
    });
  }

  shapes(draw: (b: ShapeBatch) => void) {
    const c = this.out;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    draw({
      disc(x, y, r, col) {
        c.fillStyle = rgba(col);
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      },
      glow(x, y, r0, r1, col) {
        const g = c.createRadialGradient(x, y, r0, x, y, r1);
        g.addColorStop(0, rgba(col));
        g.addColorStop(1, rgba(col, 0));
        c.fillStyle = g;
        c.fillRect(x - r1, y - r1, 2 * r1, 2 * r1);
      },
      line(pts, width, col, col1) {
        if (pts.length < 2) return;
        if (col1) {
          const [a, b] = [pts[0], pts[pts.length - 1]];
          const g = c.createLinearGradient(a[0], a[1], b[0], b[1]);
          g.addColorStop(0, rgba(col));
          g.addColorStop(1, rgba(col1));
          c.strokeStyle = g;
        } else c.strokeStyle = rgba(col);
        c.lineWidth = width;
        c.beginPath();
        pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.stroke();
      },
    });
    c.restore();
  }

  fall(f: FallParams) {
    const c = this.out;
    const rnd = seeded(f.seed);
    c.save();
    c.beginPath();
    for (let i = 0; i < f.count; i++) {
      const [x0, y0, kr, ph, fr] = [rnd(), rnd(), rnd(), rnd() * 6.283, rnd()];
      const k = f.kMin + f.kSpan * kr;
      if (f.kind === 'rain') {
        const x = mod(x0 * f.W + f.fx * k + f.ox, f.W) - f.shiftX;
        const y = mod(y0 * f.H + f.fy * k + f.oy, f.H) - f.shiftY;
        c.moveTo(x, y);
        c.lineTo(x + f.slant * f.len * k, y + f.len * k);
      } else {
        const x = mod(x0 * f.W + f.fx * k + f.ox + Math.sin(f.t * (f.fb + f.fs * fr) + ph) * f.amp, f.W) - f.shiftX;
        const y = mod(y0 * f.H + f.fy * k + f.oy, f.H) - f.shiftY;
        const r = f.r * (f.rA + f.rB * k);
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    if (f.kind === 'rain') {
      c.strokeStyle = rgba(f.color);
      c.lineWidth = f.lw;
      c.lineCap = 'round';
      c.stroke();
    } else {
      c.fillStyle = rgba(f.color);
      c.fill();
    }
    c.restore();
  }
}
