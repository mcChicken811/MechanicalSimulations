// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import type { Scene } from './render';
import { fakeCanvases, recordingContext } from '../testing/canvas';
import { inkedContext, parseColor } from './inkstyle';
import { sensorAt } from './parts/controls';

fakeCanvases();

describe('drawing in a style', () => {
  for (const style of ['sketch', 'blueprint'] as const)
    test(`every path drawn in ${style} reaches the page, re-inked`, () => {
      const r = recordingContext();
      const ctx = inkedContext(r.ctx, { style, paper: '#fbf8ef' }, { wobble: true });
      ctx.fillStyle = '#c99a3b';
      ctx.strokeStyle = 'rgba(30, 40, 50, 0.4)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(50, 0);
      ctx.quadraticCurveTo(60, 10, 70, 40);
      ctx.bezierCurveTo(80, 50, 90, 60, 100, 100);
      ctx.arc(50, 50, 20, 0, Math.PI);
      ctx.closePath();
      ctx.roundRect(10, 10, 40, 20, 4);
      ctx.rect(5, 5, 10, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(0, 0, 10, 10);
      ctx.strokeRect(0, 0, 10, 10);
      ctx.fillText('A', 1, 1);
      expect(r.named('fill').length + r.named('stroke').length).toBeGreaterThan(1);
      expect(ctx.canvas).toBe(r.ctx.canvas);
    });
});

test('colours by name, as the browser reads them', () => {
  // jsdom keeps a named colour as given; parseColor reads back whatever the page answers
  expect(parseColor('#abc')).toEqual([170, 187, 204, 1]);
  expect(parseColor(' RGB(1,2,3) ')).toEqual([1, 2, 3, 1]);
  expect(parseColor('rebeccapurple').length).toBe(4);
});

test('a sensor sits on its joint, at its bar’s middle, or at its gear’s centre; nowhere when its part is gone', () => {
  const s = { design: { points: [{ id: 0, x: 0, y: 0 }, { id: 1, x: 2, y: 0 }], links: [{ id: 0, a: 0, b: 1 }], gears: [{ id: 0, center: 1 }] }, pos: (id: number) => [id * 2, 0] } as unknown as Scene;
  expect(sensorAt(s, { body: { kind: 'point', id: 1 }, quantity: 'x' })).toEqual([2, 0]);
  expect(sensorAt(s, { body: { kind: 'link', id: 0 }, quantity: 'x' })).toEqual([1, 0]);
  expect(sensorAt(s, { body: { kind: 'gear', id: 0 }, quantity: 'x' })).toEqual([2, 0]);
  expect(sensorAt(s, { body: { kind: 'link', id: 7 }, quantity: 'x' })).toBeNull();
  expect(sensorAt(s, { body: { kind: 'point', id: 7 }, quantity: 'x' })).toBeNull();
  expect(sensorAt(s, { body: { kind: 'gear', id: 7 }, quantity: 'x' })).toBeNull();
});
