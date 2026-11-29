// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { drawFrames, testBackdrops } from '../testing/backdrops';
import { fakeCanvases, recordingContext } from '../testing/canvas';
import { Backdrop, clockText, darkness, DEFAULT_ANIM, imageFileToDataUrl } from './background';

fakeCanvases();
const clock = { t: 1000 };
beforeEach(() => vi.spyOn(performance, 'now').mockImplementation(() => clock.t));
afterEach(() => vi.restoreAllMocks());

test('every scene draws at every time of day, in every weather, frame after frame', () => {
  for (const { name, state } of testBackdrops()) {
    const b = new Backdrop();
    b.set(state);
    const r = recordingContext();
    expect(() => drawFrames(b, r.ctx, clock, 30), name).not.toThrow();
    if (state.kind !== 'none') expect(r.calls.length, name).toBeGreaterThan(0);
    expect(typeof b.name).toBe('string');
    b.soundscape; // eslint-disable-line @typescript-eslint/no-unused-expressions
  }
});

test('the time of day: dark at night, light by day, and named as a clock', () => {
  expect(darkness(2)).toBeGreaterThan(0.9);
  expect(darkness(12)).toBeLessThan(0.1);
  expect(clockText(13.5)).toMatch(/1[3:]|1:30/);
});

/** Images that load at once (jsdom decodes none), `w` × `h`, or fail for a URL with "bad" in it. */
function stubImages(w = 400, h = 300) {
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = w;
    naturalHeight = h;
    set src(url: string) {
      queueMicrotask(() => (url.includes('bad') ? this.onerror?.() : this.onload?.()));
    }
  }
  vi.stubGlobal('Image', FakeImage);
}

test('a custom background: its images load, take their shape from themselves if unknown, and draw in their layers', async () => {
  stubImages();
  const layer = (image: string, depth?: number) => ({ image, aspect: 0, depth, ref: { scale: 100, ox: 0, oy: 0 }, rect: { x: 0, y: 0, w: 2 } });
  const b = new Backdrop();
  const state = { kind: 'custom', base: 'none', layers: [layer('data:a'), layer('data:b', 5), layer('data:bad')], opacity: 0.7, anim: { ...DEFAULT_ANIM } } as never;
  b.set(state);
  await new Promise((r) => setTimeout(r, 0));
  expect(b.state.layers[0].aspect).toBeCloseTo(0.75);
  b.set(state); // loaded already: its shape at once
  expect(b.name).toBe('custom: 3 images');
  const r = recordingContext();
  drawFrames(b, r.ctx, clock, 2);
  expect(r.named('drawImage').length).toBeGreaterThan(0);
  vi.unstubAllGlobals();
});

test('an image file kept as it is when small, redrawn smaller when large', async () => {
  stubImages(4000, 2000);
  const big = await imageFileToDataUrl(new File([new Uint8Array(10)], 'photo.jpg', { type: 'image/jpeg' }));
  expect(big.aspect).toBeCloseTo(0.5);
  const svg = await imageFileToDataUrl(new File(['<svg/>'], 'drawing.svg', { type: 'image/svg+xml' }));
  expect(svg.url.startsWith('data:')).toBe(true);
  stubImages(100, 100);
  const small = await imageFileToDataUrl(new File([new Uint8Array(10)], 'icon.png', { type: 'image/png' }));
  expect(small.aspect).toBe(1);
  vi.unstubAllGlobals();
});

test('a long night: shooting stars come and go', () => {
  const b = new Backdrop();
  b.set({ kind: 'night', base: 'none', layers: [], opacity: 0.8, anim: { ...DEFAULT_ANIM } });
  const r = recordingContext();
  drawFrames(b, r.ctx, clock, 600); // 30 s
  expect(r.calls.length).toBeGreaterThan(600);
});
