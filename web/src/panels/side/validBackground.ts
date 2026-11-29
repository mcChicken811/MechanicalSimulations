/**
 * A background read from storage or a project, made safe: each setting checked (a default where it
 * is missing or wrong), images that are not good layers dropped, and older forms brought up to date.
 *
 * @module
 */
import { type BackgroundState, DEFAULT_ANIM, type ImageLayer, SCENES } from '../../background/background';
import { isWeatherMode } from '../../background/weather';

type Anim = BackgroundState['anim'];

/** A scene's id if there is one, else none. */
const scene = (id: unknown) => (SCENES.some((x) => x.id === id) ? (id as string) : 'none');

/** v if it is a boolean, else `or`. */
const bool = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or);

/** Whether v is a finite number. */
const finite = (v: unknown): v is number => Number.isFinite(v);

/** The animation's settings checked; the sounds saved before the scenes had their own as "weather sounds". */
function validAnim(raw: unknown): Anim {
  const a = (raw ?? {}) as Partial<Anim> & { weatherSound?: unknown };
  return {
    on: bool(a.on, DEFAULT_ANIM.on),
    dayLength: finite(a.dayLength) && a.dayLength >= 0 ? a.dayLength : DEFAULT_ANIM.dayLength,
    hour: finite(a.hour) ? ((a.hour % 24) + 24) % 24 : DEFAULT_ANIM.hour,
    birds: bool(a.birds, DEFAULT_ANIM.birds),
    weather: isWeatherMode(a.weather) ? a.weather : DEFAULT_ANIM.weather,
    sound: bool(a.sound, bool(a.weatherSound, DEFAULT_ANIM.sound)),
  };
}

/** Whether s is an image as a data URL. */
const isImage = (s: unknown): s is string => typeof s === 'string' && s.startsWith('data:image/');

/** Whether a layer's distance is one: none (in the drawing), or at least 1. */
const goodDepth = (d: ImageLayer['depth']) => d === null || (finite(d) && d >= 1);

/** Whether the view a layer was placed in is one: its centre, and a positive scale. */
const goodRef = (r: ImageLayer['ref'] | undefined) => !!r && [r.cx, r.cy, r.s].every(finite) && r.s > 0;

/** Whether a layer's place is one: its corner, and a positive width. */
const goodRect = (r: ImageLayer['rect'] | undefined) => !!r && [r.x, r.y, r.w].every(finite) && r.w > 0;

/** Whether a layer's numbers can be drawn: its shape, distance, the view it was placed in and its place. */
const goodPlace = (l: ImageLayer) => finite(l.aspect) && l.aspect >= 0 && goodDepth(l.depth) && goodRef(l.ref) && goodRect(l.rect);

/** Whether a layer is good: an image, where it can be drawn. */
export const okLayer = (l: ImageLayer | null | undefined): boolean => !!l && isImage(l.image) && goodPlace(l);

/** The machine drawn in the paper's style, by paper (only those set); undefined if none are. */
function validStyle(raw: unknown): BackgroundState['style'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const style = Object.fromEntries(Object.entries(raw).filter(([k, on]) => ['blueprint', 'paper', 'none'].includes(k) && typeof on === 'boolean'));
  return Object.keys(style).length ? style : undefined;
}

/** A background read from storage or a project, made safe (older ones brought up to date): null if it is not one. */
export function validBackground(raw: unknown): BackgroundState | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<BackgroundState> & { image?: string; rect?: { x: number; y: number; w: number } };
  const opacity = finite(b.opacity) ? Math.min(1, Math.max(0.05, b.opacity)) : 0.7;
  const anim = validAnim(b.anim);
  // the earlier single image, placed in the drawing: a custom background with it at distance 1 (its shape: from the image, once loaded)
  if (b.kind === 'image' && isImage(b.image) && b.rect) return { kind: 'custom', base: 'none', opacity, anim, layers: [{ id: 'img', name: 'image', image: b.image, aspect: 0, depth: 1, ref: { cx: 0, cy: 0, s: 100 }, rect: { ...b.rect } }] };
  const layers = Array.isArray(b.layers) ? b.layers.filter(okLayer).map((l) => ({ ...l, name: String(l.name ?? 'image'), id: String(l.id ?? Math.random()) })) : [];
  const style = validStyle(b.style);
  return { kind: b.kind === 'custom' ? 'custom' : scene(b.kind), base: scene(b.base), layers, opacity, anim, ...(style ? { style } : {}) };
}
