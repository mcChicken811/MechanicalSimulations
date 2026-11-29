/**
 * Backgrounds for drawing tests: every scene at times of day, in every weather, still and
 * animated, drawn frame after frame on a canvas (2D) by a clock the test moves on. Not part of
 * the app.
 *
 * @module
 */
import { Backdrop, DEFAULT_ANIM, SCENES, type BackgroundState } from '../background/background';
import { WEATHERS as KINDS, type WeatherMode } from '../background/weather';
import type { View } from '../render/render';

export interface TestBackdrop {
  name: string;
  state: BackgroundState;
}

const WEATHERS: WeatherMode[] = ['random', ...KINDS.map((k) => k.id)];

/** Each scene by day and by night, still or animated, each that has weather in every weather (and a custom one over a scene). */
export function* testBackdrops(): Generator<TestBackdrop> {
  for (const sc of SCENES)
    for (const hour of [2, 6.5, 12, 19])
      for (const weather of sc.weather ? WEATHERS : (['clear'] as WeatherMode[])) {
        const anim = { ...DEFAULT_ANIM, hour, weather, dayLength: 60 };
        yield { name: `${sc.id} ${hour}h ${weather}`, state: { kind: sc.id, base: 'none', layers: [], opacity: 0.8, anim } };
      }
  for (const sc of SCENES.slice(0, 3)) yield { name: `${sc.id} still`, state: { kind: sc.id, base: 'none', layers: [], opacity: 0.8, anim: { ...DEFAULT_ANIM, on: false } } };
  yield { name: 'custom over the first scene', state: { kind: 'custom', base: SCENES[0].id, layers: [], opacity: 0.6, anim: { ...DEFAULT_ANIM } } };
  yield { name: 'none', state: { kind: 'none', base: 'none', layers: [], opacity: 0.7, anim: { ...DEFAULT_ANIM } } };
}

/** Draws a background for `frames` frames, 50 ms apart by `clock` (which performance.now is expected to read), on `ctx`. */
export function drawFrames(b: Backdrop, ctx: CanvasRenderingContext2D, clock: { t: number }, frames: number, view: View = { scale: 120, ox: 400, oy: 300 }): void {
  for (let k = 0; k < frames; k++) {
    clock.t += 50;
    b.draw(ctx, 800, 600, view);
  }
}
