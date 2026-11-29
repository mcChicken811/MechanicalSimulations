// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { recordingContext } from '../../testing/canvas';
import { drawLearningCurve } from './LearningCurve';

function draw(rows: Parameters<typeof drawLearningCurve>[1]) {
  const cv = document.createElement('canvas');
  const rec = recordingContext(0, 0, cv);
  cv.getContext = (() => rec.ctx) as unknown as HTMLCanvasElement['getContext'];
  drawLearningCurve(cv, rows);
  return { texts: rec.named('fillText').map((c) => String(c.args[0])), arcs: rec.named('arc').length, lines: rec.named('lineTo').length };
}

test('no metrics yet: says so', () => {
  expect(draw([]).texts).toEqual(['No metrics yet.']);
});

test('the training returns as a line, each evaluation that is a number as a dot, steps shortened, a legend', () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({ step: i * 250_000, time: i, ...(i % 3 ? { return: i } : {}), ...(i % 4 === 0 ? { eval_return: i === 8 ? NaN : -i } : {}) }));
  const d = draw(rows);
  expect(d.lines).toBeGreaterThanOrEqual(rows.filter((r) => r.return !== undefined).length - 1); // the curve, and the gridlines
  expect(d.arcs).toBe(3 + 1); // evaluations 0, 4 and 12 (8 is not a number), and the legend's dot
  expect(d.texts).toEqual(expect.arrayContaining(['0', '1M', '2M', 'evaluation', 'return of recent training episodes, by training step']));
});

test('a flat curve still gets a range', () => {
  const d = draw([{ step: 0, time: 0, return: 5 }, { step: 10, time: 1, return: 5 }]);
  expect(d.texts).toContain('5');
});
