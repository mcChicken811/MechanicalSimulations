import { expect, it, vi } from 'vitest';
import { toScreen, toWorld, type Vec, type View } from './render';
import { drawTurned, textTurn, turnedArea } from './turned';

const v: View = { scale: 120, ox: 300, oy: 250, rot: 0.7 };
const points: Vec[] = [[0, 0], [1, 0], [-0.4, 2], [3, -1.5]];

it('a turned view: the world about its origin, anticlockwise for rot > 0, and back', () => {
  expect(toScreen({ scale: 100, ox: 10, oy: 20, rot: Math.PI / 2 }, [1, 0]).map(Math.round)).toEqual([10, -80]); // x → up
  for (const p of points) toWorld(v, toScreen(v, p)).forEach((c, i) => expect(c).toBeCloseTo(p[i], 12));
  expect(toScreen({ scale: 100, ox: 10, oy: 20 }, [1, 2])).toEqual([110, -180]);
  expect(toWorld({ scale: 100, ox: 10, oy: 20, rot: 0 }, [110, -180])).toEqual([1, 2]);
});

it('the area a turned drawing is drawn on covers the screen, and turned is the turned view', () => {
  const [w, h] = [800, 500];
  const { size, view } = turnedArea(v, w, h);
  expect(size).toBeGreaterThanOrEqual(Math.hypot(w, h));
  for (const p of points) {
    const [x, y] = toScreen(view, p).map((c) => c - size / 2);
    const at = [w / 2 + x * Math.cos(-v.rot!) - y * Math.sin(-v.rot!), h / 2 + x * Math.sin(-v.rot!) + y * Math.cos(-v.rot!)];
    toScreen(v, p).forEach((c, i) => expect(c).toBeCloseTo(at[i], 9));
  }
});

it('text on a turned drawing: upright, or along what it is drawn along, the right way up', () => {
  expect(textTurn(-2, -2)).toBe(2); // plain
  expect(textTurn(-2 + 2 * Math.PI, -2)).toBe(2);
  expect(textTurn(0.4, -2)).toBe(0); // along a part, already the right way up
  expect(textTurn(2.5, -2)).toBe(Math.PI);
});

it('an upright view is drawn as it is; a turned one with its text turned about its middle, the canvas’s own text back after, even if the drawing fails', () => {
  const calls: unknown[][] = [];
  const write = vi.fn();
  class Canvas {
    fillText(...a: unknown[]) { write(...a); }
    strokeText(...a: unknown[]) { write(...a); }
    measureText() { return { actualBoundingBoxLeft: 0, actualBoundingBoxRight: 40, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }; }
    getTransform() { return { a: Math.cos(-0.7), b: Math.sin(-0.7) }; }
    save() { calls.push(['save']); }
    restore() { calls.push(['restore']); }
    translate(x: number, y: number) { calls.push(['translate', x, y]); }
    rotate(a: number) { calls.push(['rotate', a]); }
  }
  const ctx = new Canvas() as unknown as CanvasRenderingContext2D;
  drawTurned(ctx, 800, 500, { scale: 1, ox: 0, oy: 0 }, (w, h, _v, level) => level(() => expect([w, h]).toEqual([800, 500])));
  expect(calls).toEqual([]);
  drawTurned(ctx, 800, 500, v, (w, h, av, level) => {
    expect([w, h, av.rot]).toEqual([944, 944, undefined]);
    calls.length = 0;
    ctx.fillText('A', 100, 50);
    expect(calls).toEqual([['save'], ['translate', 120, 47], ['rotate', 0.7], ['translate', -120, -47], ['restore']]);
    level(() => calls.push(['level']));
  });
  expect(write).toHaveBeenCalledWith('A', 100, 50, undefined);
  expect(Object.keys(ctx)).toEqual([]);
  expect(() => drawTurned(ctx, 800, 500, v, () => { throw new Error('no'); })).toThrow('no');
  expect(Object.keys(ctx)).toEqual([]);
});
